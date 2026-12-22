/**
 * Calendario de Colombia y el «mejor día para volver a escribirle» a un cliente potencial.
 *
 * La fecha que el asesor guarda en Superchat («Fecha Xperiences») es el día de la EXPERIENCIA, no el día de contacto. Con ella se propone
 * el recontacto:
 *  1. Anticipación según qué tan lejos está la experiencia (ver `LEAD_RULES`).
 *  2. Si llega en temporada alta (puente festivo, Semana Santa, vacaciones de fin y de mitad de año) la anticipación se duplica: los cupos se
 *     agotan antes.
 *  3. Si el día propuesto es domingo o festivo, se adelanta al día hábil anterior (sin pasar de hoy); si ya es hoy, se corre al siguiente hábil
 *     antes de la experiencia.
 *
 * Los festivos se calculan para cualquier año (Ley 51 de 1983, «Ley Emiliani», y los que dependen de la Pascua). Sin servicios externos: lo usan
 * igual el servidor (webhook de Superchat) y el panel.
 */

const DAY = 86_400_000
const toMs = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
const toIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
export const plusDays = (iso: string, n: number): string => toIso(toMs(iso) + n * DAY)
export const daysBetween = (from: string, to: string): number => Math.round((toMs(to) - toMs(from)) / DAY)
/** 0 = domingo … 6 = sábado. */
const weekday = (iso: string): number => new Date(toMs(iso)).getUTCDay()

/** Domingo de Pascua (algoritmo gregoriano anónimo). */
export function easter(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Si no cae en lunes, pasa al lunes siguiente (Ley Emiliani). */
const nextMonday = (iso: string): string => {
  const w = weekday(iso)
  return w === 1 ? iso : plusDays(iso, (8 - w) % 7)
}

const cache = new Map<number, Map<string, string>>()

/** Festivos de Colombia de un año: fecha (AAAA-MM-DD) → nombre. */
export function colombianHolidays(year: number): Map<string, string> {
  const hit = cache.get(year)
  if (hit) return hit
  const y = String(year)
  const out = new Map<string, string>()
  const fixed: [string, string][] = [
    ['01-01', 'Año Nuevo'], ['05-01', 'Día del Trabajo'], ['07-20', 'Independencia'], ['08-07', 'Batalla de Boyacá'],
    ['12-08', 'Inmaculada Concepción'], ['12-25', 'Navidad'],
  ]
  for (const [md, name] of fixed) out.set(`${y}-${md}`, name)
  const moved: [string, string][] = [
    ['01-06', 'Reyes Magos'], ['03-19', 'San José'], ['06-29', 'San Pedro y San Pablo'], ['08-15', 'Asunción de la Virgen'],
    ['10-12', 'Día de la Raza'], ['11-01', 'Todos los Santos'], ['11-11', 'Independencia de Cartagena'],
  ]
  for (const [md, name] of moved) out.set(nextMonday(`${y}-${md}`), name)
  const e = easter(year)
  out.set(plusDays(e, -3), 'Jueves Santo')
  out.set(plusDays(e, -2), 'Viernes Santo')
  out.set(plusDays(e, 43), 'Ascensión del Señor')
  out.set(plusDays(e, 64), 'Corpus Christi')
  out.set(plusDays(e, 71), 'Sagrado Corazón')
  cache.set(year, out)
  return out
}

/** Nombre del festivo de ese día, o null. */
export const holidayName = (iso: string): string | null => colombianHolidays(Number(iso.slice(0, 4))).get(iso.slice(0, 10)) ?? null
/** Domingo o festivo: no es buen día para escribirle a un cliente. */
export const isRestDay = (iso: string): boolean => weekday(iso) === 0 || holidayName(iso) !== null

/**
 * ¿La llegada cae en temporada alta? Devuelve el motivo o null:
 *  - Semana Santa (domingo de Ramos a domingo de Pascua);
 *  - vacaciones de fin de año (15 dic – 15 ene) y de mitad de año (15 jun – 31 jul);
 *  - puente festivo: llega viernes, sábado, domingo o lunes de un fin de semana con lunes festivo (o con viernes festivo).
 */
export function highSeason(iso: string): string | null {
  const d = iso.slice(0, 10)
  const year = Number(d.slice(0, 4))
  const e = easter(year)
  if (d >= plusDays(e, -7) && d <= e) return 'Semana Santa'
  const md = d.slice(5)
  if (md >= '12-15' || md <= '01-15') return 'temporada de fin de año'
  if (md >= '06-15' && md <= '07-31') return 'vacaciones de mitad de año'
  const w = weekday(d)
  // El fin de semana largo al que pertenece la fecha: del viernes al lunes.
  const friday = w === 5 ? d : w === 6 ? plusDays(d, -1) : w === 0 ? plusDays(d, -2) : w === 1 ? plusDays(d, -3) : null
  if (friday) {
    const monday = plusDays(friday, 3)
    const name = holidayName(monday) ?? holidayName(friday)
    if (name) return `puente festivo (${name})`
  }
  const own = holidayName(d)
  return own ? `festivo (${own})` : null
}

/** Anticipación base: hasta `upTo` días de la experiencia, se le escribe `before` días antes. */
export const LEAD_RULES: readonly { upTo: number; before: number }[] = [
  { upTo: 7, before: 1 },
  { upTo: 21, before: 3 },
  { upTo: 60, before: 7 },
  { upTo: Number.POSITIVE_INFINITY, before: 15 },
]

export interface Recontact {
  /** Día sugerido (AAAA-MM-DD). */
  date: string
  /** Por qué ese día, en palabras («7 días antes de la experiencia · es en Semana Santa · se adelantó por el festivo»). */
  reason: string
  /** Días antes de la experiencia (null si no hay fecha de la experiencia). */
  before: number | null
  /** Motivo de temporada alta de la experiencia, si aplica. */
  season: string | null
}

const beforeText = (n: number): string => (n === 0 ? 'el mismo día de la experiencia' : n === 1 ? 'la víspera de la experiencia' : `${n} días antes de la experiencia`)

/**
 * Mejor día para volver a escribirle. `arrival` es la fecha de la experiencia (puede faltar); `today` el día de hoy en Colombia.
 * Nunca devuelve un día en el pasado ni posterior a la experiencia.
 */
export function suggestRecontact(arrival: string | null | undefined, today: string): Recontact {
  // Sin fecha de la experiencia (o ya pasó): el próximo día hábil.
  if (!arrival || arrival < today) {
    let d = plusDays(today, 1)
    for (let i = 0; i < 7 && isRestDay(d); i++) d = plusDays(d, 1)
    return { date: d, reason: arrival ? 'La fecha de la experiencia ya pasó: el próximo día hábil' : 'Sin fecha de experiencia: el próximo día hábil', before: null, season: null }
  }
  const lead = daysBetween(today, arrival)
  const season = highSeason(arrival)
  if (lead <= 1) return { date: today, reason: lead === 0 ? 'Es hoy: escríbele ya' : 'Es mañana: escríbele hoy', before: lead, season }

  const rule = LEAD_RULES.find((r) => lead <= r.upTo)!
  const wanted = season ? rule.before * 2 : rule.before
  const parts: string[] = []
  // Lo más cerca posible de lo ideal, sin pasar de hoy ni del día de la experiencia.
  let date = plusDays(arrival, -Math.min(wanted, lead))
  const original = date
  // Domingo o festivo: un día antes (sin pasar de hoy).
  while (isRestDay(date) && date > today) date = plusDays(date, -1)
  // Si quedó en hoy y hoy no es buen día, el siguiente hábil antes de la experiencia.
  if (isRestDay(date)) {
    let d = date
    while (isRestDay(d) && d < plusDays(arrival, -1)) d = plusDays(d, 1)
    date = d
  }
  const before = daysBetween(date, arrival)
  parts.push(beforeText(before))
  if (season) parts.push(`es en ${season}`)
  if (date !== original) {
    const why = holidayName(original) ?? 'domingo'
    parts.push(`se movió por ${why === 'domingo' ? 'ser domingo' : `el festivo (${why})`}`)
  } else if (Math.min(wanted, lead) < wanted) {
    parts.push('lo antes posible')
  }
  return { date, reason: parts.join(' · ').replace(/^./, (c) => c.toUpperCase()), before, season }
}
