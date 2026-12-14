import { waDigits } from '../lib/superchatLinks.js'

export { superchatLink, superchatConversationLink, waDigits } from '../lib/superchatLinks.js'

const cop = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 })
/** Pesos colombianos enteros: $1.250.000. */
export const money = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : cop.format(n))
export const num = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : new Intl.NumberFormat('es-CO').format(n))

/**
 * Documento del cliente (opcional): sin puntos, guiones, comas ni espacios y en mayúsculas, igual que lo guarda la base.
 * Es válido si queda vacío (no se pidió) o tiene de 4 a 20 letras o números (cédula, pasaporte o NIT).
 */
export function normalizeDocument(raw: string): { value: string | null; valid: boolean } {
  const value = raw.replace(/[\s.,-]/g, '').toUpperCase() || null
  return { value, valid: value === null || /^[A-Z0-9]{4,20}$/.test(value) }
}
/** «1234567890» → «1.234.567.890» (los de letras, como un pasaporte, se dejan igual). */
export const documentText = (doc: string | null | undefined): string => (!doc ? '' : /^\d+$/.test(doc) ? doc.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : doc)

/** «2 adultos · 1 niño · 1 infante» (lo que está en 0 no se escribe; siempre sale al menos los adultos). */
export function peopleText(adults: number | null | undefined, children: number | null | undefined, infants?: number | null): string {
  const a = adults ?? 0
  const c = children ?? 0
  const i = infants ?? 0
  const parts = [`${a} ${a === 1 ? 'adulto' : 'adultos'}`]
  if (c > 0) parts.push(`${c} ${c === 1 ? 'niño' : 'niños'}`)
  if (i > 0) parts.push(`${i} ${i === 1 ? 'infante' : 'infantes'}`)
  return parts.join(' · ')
}

/** "2026-10-31" → "vie 31 oct 2026" sin pasar por zonas horarias (la fecha de una actividad es un día del calendario). */
export function day(iso: string | null | undefined, withYear = true): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return iso
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}

/** "2026-11-09" → "lunes 9 de noviembre de 2026" (un día del calendario: no se corre por la zona horaria). */
export function longDay(iso: string | null | undefined): string {
  const [y, m, d] = (iso ?? '').slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return ''
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Días que faltan desde hoy (Colombia) hasta la fecha: 0 = hoy, 1 = mañana, −1 = ayer. */
export const daysFromToday = (iso: string, today: string = todayIso()): number => Math.round((Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

/** «hoy», «mañana», «ayer», «en 9 días», «hace 3 días». */
export function relativeDay(iso: string, today: string = todayIso()): string {
  const n = daysFromToday(iso, today)
  if (n === 0) return 'hoy'
  if (n === 1) return 'mañana'
  if (n === -1) return 'ayer'
  return n > 0 ? `en ${n} días` : `hace ${-n} días`
}

/** "2026-10-01" → "1 oct" (para espacios angostos). */
export function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return iso
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/**
 * Zona horaria del panel: SIEMPRE la de Colombia (UTC−5, sin horario de verano), sin importar la del celular o el computador de quien
 * lo abre. Los instantes se muestran con esta zona; las fechas de una actividad son días del calendario y no se mueven.
 */
export const ZONA_COLOMBIA = 'America/Bogota'

/** Instante → hora de Colombia: "31 oct, 5:40 p. m.". */
export function stamp(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: ZONA_COLOMBIA })
}

export const todayIso = (): string => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10)
export const addDays = (iso: string, n: number): string => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10)
export const monthStart = (iso: string): string => `${iso.slice(0, 8)}01`
export function monthEnd(iso: string): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10)
}
export const monthLabel = (period: string): string =>
  new Date(`${period.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Enlace de WhatsApp a un teléfono guardado con indicativo. */
export const waLink = (phone: string | null | undefined, text?: string): string | null => {
  const d = waDigits(phone)
  return d ? `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null
}

/** «17:00» → «5:00 p. m.» */
export const timeLabel = (hhmm: string | null | undefined): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
  if (!m) return ''
  const h = Number(m[1])
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'p. m.' : 'a. m.'}`
}
