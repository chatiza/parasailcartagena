/* Compartido: lo usan el panel (carga del archivo, constructor y vista previa) y el servidor (validación, armado y envío de campañas). */
/**
 * Comunicación → Campañas: envío masivo de plantillas de WhatsApp (Marketing) con Superchat.
 * Aquí vive lo que debe dar IGUAL en el navegador y en el servidor: cómo se lee una fila del archivo (teléfono, fechas, ciudad,
 * autorización), qué columna es qué campo, los segmentos de fechas, cómo se llenan las variables de la plantilla y qué categoría
 * tiene una plantilla. Sin dependencias: funciones puras.
 */

/* ============================== Campos de un contacto ============================== */

export const CONTACT_FIELDS = ['phone', 'name', 'city', 'arrival_date', 'departure_date', 'client_type', 'contact_status', 'notes', 'tags', 'consent'] as const
export type ContactField = (typeof CONTACT_FIELDS)[number]
/** A qué va cada columna del archivo: un campo, una columna extra (se guarda con su nombre y sirve de variable) o se ignora. */
export type ColumnTarget = ContactField | 'extra' | 'ignore'

export const FIELD_INFO: Record<ContactField, { label: string; help: string; synonyms: string[] }> = {
  phone: { label: 'Número de WhatsApp', help: 'Obligatorio. De Colombia tal cual (300 123 4567); de otro país, con su indicativo.', synonyms: ['whatsapp', 'numero de whatsapp', 'celular', 'telefono', 'movil', 'numero', 'phone', 'tel', 'cel', 'contacto whatsapp', 'numero celular', 'telefono celular', 'wa'] },
  name: { label: 'Nombre del cliente', help: 'Se usa para saludarlo («Hola, Ana»).', synonyms: ['nombre', 'nombre del cliente', 'cliente', 'nombre completo', 'name', 'nombres', 'pasajero', 'huesped', 'titular'] },
  city: { label: 'Ciudad de origen', help: 'Desde dónde viaja.', synonyms: ['ciudad', 'ciudad de origen', 'origen', 'procedencia', 'ciudad origen', 'city', 'desde'] },
  arrival_date: { label: 'Fecha de llegada', help: 'Llegada a Cartagena.', synonyms: ['llegada', 'fecha de llegada', 'fecha llegada', 'llegada a cartagena', 'fecha de llegada a cartagena', 'check in', 'checkin', 'arrival', 'ingreso', 'fecha ingreso', 'fecha de ingreso'] },
  departure_date: { label: 'Fecha de salida', help: 'Salida de Cartagena, si se conoce.', synonyms: ['salida', 'fecha de salida', 'fecha salida', 'check out', 'checkout', 'departure', 'regreso', 'fecha de regreso'] },
  client_type: { label: 'Tipo de cliente', help: 'Por ejemplo: familia, pareja, grupo, corporativo.', synonyms: ['tipo', 'tipo de cliente', 'tipo cliente', 'segmento', 'categoria', 'perfil'] },
  contact_status: { label: 'Estado del contacto', help: 'Por ejemplo: interesado, cotizó, cliente antiguo.', synonyms: ['estado', 'estado del contacto', 'estado contacto', 'status', 'etapa'] },
  notes: { label: 'Observaciones', help: 'Texto libre del equipo.', synonyms: ['observaciones', 'observacion', 'notas', 'nota', 'comentarios', 'comentario', 'notes'] },
  tags: { label: 'Etiquetas', help: 'Varias separadas por coma (interesado en experiencias, vip…).', synonyms: ['etiquetas', 'etiqueta', 'tags', 'tag', 'intereses', 'interes'] },
  consent: { label: 'Autorizó mensajes comerciales', help: 'Sí / No. Con «No» el número pasa a «no contactar».', synonyms: ['autorizacion', 'autoriza', 'autorizo', 'consentimiento', 'acepta publicidad', 'acepta mensajes', 'opt in', 'optin', 'habeas data', 'autoriza comunicaciones', 'acepta comunicaciones'] },
}

/** «Fecha de Llegada » → «fecha de llegada» (sin tildes, mayúsculas ni signos). */
export function normKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Relaciona cada columna con su campo por el nombre del encabezado (sinónimos, sin tildes ni mayúsculas). Un campo se asigna a una sola
 * columna (la primera que coincida exacto; si no, la primera que lo contenga). Lo que no se reconoce queda como columna extra.
 */
export function autoMap(headers: string[]): ColumnTarget[] {
  const keys = headers.map(normKey)
  const out: ColumnTarget[] = keys.map((k) => (k ? 'extra' : 'ignore'))
  const taken = new Set<ContactField>()
  for (const pass of ['exact', 'contains'] as const) {
    keys.forEach((k, i) => {
      if (!k || out[i] !== 'extra') return
      const field = CONTACT_FIELDS.find((f) => !taken.has(f) && FIELD_INFO[f].synonyms.some((s) => (pass === 'exact' ? k === s : (` ${k} `).includes(` ${s} `))))
      if (field) {
        out[i] = field
        taken.add(field)
      }
    })
  }
  return out
}

/* ============================== Valores de una fila ============================== */

/**
 * Celular en formato E.164 («+573001234567») o null si no parece un número de WhatsApp:
 *  - con «+» o «00» delante se respeta el indicativo;
 *  - 10 dígitos que empiezan por 3 son de Colombia (+57); 12 que empiezan por 57 y un 3, también;
 *  - otros de 11 a 15 dígitos se toman como ya con indicativo. Un número en notación científica (lo hace Excel) no es válido.
 */
export function normalizePhone(raw: unknown): string | null {
  const s = String(raw ?? '').trim()
  if (!s || /e\+?\d/i.test(s.replace(/\s/g, '')) && /[.,]/.test(s)) return null
  const digits = s.replace(/\D/g, '')
  if (/^(\+|00)/.test(s)) {
    const d = digits.replace(/^00/, '')
    return d.length >= 8 && d.length <= 15 && !d.startsWith('0') ? `+${d}` : null
  }
  if (/^3\d{9}$/.test(digits)) return `+57${digits}`
  if (/^573\d{9}$/.test(digits)) return `+${digits}`
  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) return `+${digits}`
  return null
}

/** Meta no entrega plantillas de marketing a números de Estados Unidos (+1). */
export const isUsNumber = (e164: string): boolean => e164.startsWith('+1')

const MONTHS: Record<string, number> = {
  ene: 1, enero: 1, jan: 1, january: 1, feb: 2, febrero: 2, february: 2, mar: 3, marzo: 3, march: 3, abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5, jun: 6, junio: 6, june: 6, jul: 7, julio: 7, july: 7, ago: 8, agosto: 8, aug: 8, august: 8, sep: 9, sept: 9, septiembre: 9,
  setiembre: 9, september: 9, oct: 10, octubre: 10, october: 10, nov: 11, noviembre: 11, november: 11, dic: 12, diciembre: 12, dec: 12, december: 12,
}

const iso = (y: number, m: number, d: number): string | null => {
  if (y < 100) y += 2000
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null
}

/**
 * Fecha del archivo → «AAAA-MM-DD», o null. Acepta: número de serie de Excel (45999), 2026-12-20, 20/12/2026 (día primero, como en
 * Colombia; si el segundo número pasa de 12 se entiende mes/día), 20-12-26, «20 de diciembre de 2026», «20 dic 2026» y «dic 20, 2026».
 * Sin año («20 de diciembre») toma el año de `today` (o el siguiente si esa fecha ya pasó hace más de 2 meses).
 */
export function parseDate(raw: unknown, today?: string): string | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const n = Math.floor(Number(s))
    if (n < 36_000 || n > 80_000) return null // 1998 a 2119: lo demás no es una fecha de viaje
    return new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10)
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s)
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!)
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(s)
  if (m) {
    const a = +m[1]!
    const b = +m[2]!
    return b > 12 && a <= 12 ? iso(+m[3]!, a, b) : iso(+m[3]!, b, a)
  }
  const words = normKey(s).replace(/\bde(l)?\b/g, ' ').replace(/\s+/g, ' ').trim()
  const yearOf = (d: number, mo: number): number => {
    const ref = today ?? new Date().toISOString().slice(0, 10)
    const y = +ref.slice(0, 4)
    const cand = iso(y, mo, d)
    return cand && cand < addDaysIso(ref, -60) ? y + 1 : y
  }
  m = /^(?:[a-z]+ )?(\d{1,2}) ([a-z]+)(?: (\d{2}|\d{4}))?$/.exec(words)
  if (m && MONTHS[m[2]!]) return iso(m[3] ? +m[3] : yearOf(+m[1]!, MONTHS[m[2]!]!), MONTHS[m[2]!]!, +m[1]!)
  m = /^([a-z]+) (\d{1,2})(?: (\d{2}|\d{4}))?$/.exec(words)
  if (m && MONTHS[m[1]!]) return iso(m[3] ? +m[3] : yearOf(+m[2]!, MONTHS[m[1]!]!), MONTHS[m[1]!]!, +m[2]!)
  return null
}

export const addDaysIso = (isoDay: string, n: number): string => new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Ciudad para agrupar: sin tildes ni mayúsculas, y «Bogotá D.C.» = «Bogotá». */
export function cityKey(city: string): string {
  return normKey(city).replace(/\s+d\s*c$/, '').replace(/\s+colombia$/, '').slice(0, 80)
}

/** «Sí», «x», «autorizo» → yes · «No» → no · lo demás → unknown (sin dato). */
export function parseConsent(raw: unknown): 'yes' | 'no' | 'unknown' {
  const k = normKey(String(raw ?? ''))
  if (!k) return 'unknown'
  if (/^(no|n|0|false|falso|no autoriza|no autorizo|no acepta|rechaza)$/.test(k)) return 'no'
  if (/^(si|s|x|1|yes|y|true|verdadero|ok|autoriza|autorizo|autorizado|acepta|acepto)$/.test(k)) return 'yes'
  return 'unknown'
}

/** «vip, interesado; familia» → ['vip', 'interesado', 'familia'] (máx. 20, de hasta 40 letras). */
export function parseTags(raw: unknown): string[] {
  return [...new Set(String(raw ?? '').split(/[,;|/]/).map((t) => t.trim().replace(/\s+/g, ' ').slice(0, 40)).filter(Boolean))].slice(0, 20)
}

const clip = (s: unknown, n: number): string => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, n)

/** Un contacto listo para guardar (lo que viaja del navegador al servidor). */
export interface ImportContact {
  phone: string
  name: string
  city: string
  city_key: string
  arrival_date: string | null
  departure_date: string | null
  client_type: string
  contact_status: string
  notes: string
  tags: string[]
  extra: Record<string, string>
  consent: 'yes' | 'no' | 'unknown'
}

export interface ImportIssues {
  /** Filas sin número o con un número que no es de WhatsApp. */
  invalidPhone: number
  /** El mismo número otra vez en el archivo (se toma la primera fila). */
  duplicates: number
  /** Números de EE. UU. (+1): Meta no les entrega marketing; se guardan, pero no entrarán a campañas. */
  usNumbers: number
  /** Celdas de fecha que no se pudieron leer (quedan vacías). */
  badDates: number
  /** Filas con «No» en la autorización (pasan a «no contactar»). */
  consentNo: number
  /** Filas a las que les falta el nombre. */
  noName: number
  /** Algunas filas con número inválido, para mostrarlas. */
  invalidSamples: { row: number; value: string }[]
}

/**
 * Convierte las filas del archivo en contactos según el mapeo de columnas. `rows` NO incluye la fila de encabezados; `row` en los
 * ejemplos es el número de fila en Excel (encabezado = 1).
 */
export function buildContacts(headers: string[], rows: string[][], mapping: ColumnTarget[], today?: string): { contacts: ImportContact[]; issues: ImportIssues } {
  const issues: ImportIssues = { invalidPhone: 0, duplicates: 0, usNumbers: 0, badDates: 0, consentNo: 0, noName: 0, invalidSamples: [] }
  const seen = new Set<string>()
  const contacts: ImportContact[] = []
  const col = (f: ContactField): number => mapping.indexOf(f)
  const idx = Object.fromEntries(CONTACT_FIELDS.map((f) => [f, col(f)])) as Record<ContactField, number>
  rows.forEach((r, i) => {
    const cell = (f: ContactField): string => (idx[f] >= 0 ? String(r[idx[f]] ?? '').trim() : '')
    if (r.every((v) => !String(v ?? '').trim())) return
    const phone = normalizePhone(cell('phone'))
    if (!phone) {
      issues.invalidPhone++
      if (issues.invalidSamples.length < 5) issues.invalidSamples.push({ row: i + 2, value: cell('phone').slice(0, 30) || '(vacío)' })
      return
    }
    if (seen.has(phone)) {
      issues.duplicates++
      return
    }
    seen.add(phone)
    if (isUsNumber(phone)) issues.usNumbers++
    const date = (f: 'arrival_date' | 'departure_date'): string | null => {
      const v = cell(f)
      if (!v) return null
      const d = parseDate(v, today)
      if (!d) issues.badDates++
      return d
    }
    const extra: Record<string, string> = {}
    mapping.forEach((t, j) => {
      const h = clip(headers[j], 40)
      const v = clip(r[j], 200)
      if (t === 'extra' && h && v && Object.keys(extra).length < 15) extra[h] = v
    })
    const consent = parseConsent(cell('consent'))
    if (consent === 'no') issues.consentNo++
    const name = clip(cell('name'), 120)
    if (!name) issues.noName++
    const city = clip(cell('city'), 80)
    contacts.push({
      phone,
      name,
      city,
      city_key: cityKey(city),
      arrival_date: date('arrival_date'),
      departure_date: date('departure_date'),
      client_type: clip(cell('client_type'), 60),
      contact_status: clip(cell('contact_status'), 60),
      notes: clip(cell('notes'), 500),
      tags: parseTags(cell('tags')),
      extra,
      consent,
    })
  })
  return { contacts, issues }
}

/* ============================== Segmentos y filtros ============================== */

export const DATE_SEGMENTS = ['all', 'upcoming', 'in_island', 'leaving', 'past', 'range'] as const
export type DateSegment = (typeof DATE_SEGMENTS)[number]
export const DATE_SEGMENT_INFO: Record<DateSegment, { label: string; help: (days: number) => string; defaultDays: number }> = {
  all: { label: 'Todas las fechas', help: () => 'Sin filtrar por fecha de viaje.', defaultDays: 0 },
  upcoming: { label: 'Próximos a llegar', help: (d) => `Llegan a Cartagena en los próximos ${d} días (desde mañana).`, defaultDays: 7 },
  in_island: { label: 'Ya llegaron', help: (d) => `Están en Cartagena hoy (llegaron y no han salido; sin fecha de salida, si llegaron hace ${d} días o menos).`, defaultDays: 5 },
  leaving: { label: 'Por salir', help: (d) => `Salen de Cartagena hoy o en los próximos ${d} días.`, defaultDays: 2 },
  past: { label: 'Antiguos (recontacto)', help: (d) => `Su viaje terminó hace ${d} días o más.`, defaultDays: 30 },
  range: { label: 'Llegada entre fechas', help: () => 'Llegan entre las dos fechas que elijas.', defaultDays: 0 },
}

export interface CampaignFilters {
  /** Cargas (archivos) de donde salen los contactos; vacío = toda la base. */
  imports: string[]
  dates: DateSegment
  days: number
  from: string | null
  to: string | null
  cities: string[]
  types: string[]
  statuses: string[]
  tags: string[]
  /** Solo quien autorizó, o también quien no tiene el dato (nunca quien dijo que no). */
  consent: 'yes' | 'yes_unknown'
  /** No escribirle a quien ya tiene una actividad comprada (desde hoy). */
  excludeBuyers: boolean
}

export const EMPTY_FILTERS: CampaignFilters = { imports: [], dates: 'all', days: 0, from: null, to: null, cities: [], types: [], statuses: [], tags: [], consent: 'yes', excludeBuyers: true }

/** Lo que se necesita de un contacto para filtrarlo y escribirle. */
export interface FilterContact {
  id: string
  phone: string
  name: string
  city: string
  city_key: string
  arrival_date: string | null
  departure_date: string | null
  client_type: string
  contact_status: string
  tags: string[]
  extra: Record<string, unknown>
  consent: 'yes' | 'no' | 'unknown'
  import_id: string | null
  last_campaign_at: string | null
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const strList = (v: unknown, max = 50, len = 80): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, len)).filter(Boolean))].slice(0, max) : []

/** Filtros que llegan del navegador → filtros válidos (lo desconocido toma su valor de partida). */
export function sanitizeFilters(raw: unknown): CampaignFilters {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const dates = DATE_SEGMENTS.includes(r.dates as DateSegment) ? (r.dates as DateSegment) : 'all'
  const days = Number(r.days)
  const from = typeof r.from === 'string' && ISO_DAY.test(r.from) ? r.from : null
  const to = typeof r.to === 'string' && ISO_DAY.test(r.to) ? r.to : null
  return {
    imports: strList(r.imports, 50, 40),
    dates,
    days: Number.isInteger(days) && days >= 0 && days <= 365 ? days : DATE_SEGMENT_INFO[dates].defaultDays,
    from,
    to,
    cities: strList(r.cities),
    types: strList(r.types),
    statuses: strList(r.statuses),
    tags: strList(r.tags),
    consent: r.consent === 'yes_unknown' ? 'yes_unknown' : 'yes',
    excludeBuyers: r.excludeBuyers !== false,
  }
}

/** ¿El contacto entra en el segmento de fechas? `today` en hora de Colombia. */
export function matchesDates(c: Pick<FilterContact, 'arrival_date' | 'departure_date'>, f: Pick<CampaignFilters, 'dates' | 'days' | 'from' | 'to'>, today: string): boolean {
  const a = c.arrival_date
  const d = c.departure_date
  switch (f.dates) {
    case 'all':
      return true
    case 'upcoming':
      return !!a && a > today && a <= addDaysIso(today, Math.max(f.days, 1))
    case 'in_island':
      return !!a && a <= today && (d ? d >= today : a >= addDaysIso(today, -Math.max(f.days, 0)))
    case 'leaving':
      return !!d && d >= today && d <= addDaysIso(today, Math.max(f.days, 0))
    case 'past': {
      const end = d ?? a
      return !!end && end <= addDaysIso(today, -Math.max(f.days, 0))
    }
    case 'range':
      return !!a && (!f.from || a >= f.from) && (!f.to || a <= f.to)
  }
}

/** ¿El contacto cumple los filtros del constructor? (fechas, cargas, ciudad, tipo, estado y etiquetas). La autorización va aparte. */
export function matchesFilters(c: FilterContact, f: CampaignFilters, today: string): boolean {
  if (f.imports.length && (!c.import_id || !f.imports.includes(c.import_id))) return false
  if (!matchesDates(c, f, today)) return false
  if (f.cities.length && !f.cities.includes(c.city_key)) return false
  if (f.types.length && !f.types.includes(c.client_type)) return false
  if (f.statuses.length && !f.statuses.includes(c.contact_status)) return false
  if (f.tags.length && !c.tags.some((t) => f.tags.includes(t))) return false
  return true
}

/* ============================== Variables de la plantilla ============================== */

export const VAR_SOURCES = ['first_name', 'name', 'city', 'arrival_long', 'arrival_short', 'departure_long', 'departure_short', 'client_type', 'contact_status', 'text'] as const
export type BaseVarSource = (typeof VAR_SOURCES)[number]
/** Un campo del contacto, un texto fijo o una columna extra del archivo («extra:Ciudad»). */
export type VarSource = BaseVarSource | `extra:${string}`

export const VAR_SOURCE_LABEL: Record<BaseVarSource, string> = {
  first_name: 'Primer nombre (Ana)',
  name: 'Nombre completo (Ana Pérez)',
  city: 'Ciudad de origen',
  arrival_long: 'Llegada · «sábado 19 de diciembre»',
  arrival_short: 'Llegada · «19 de diciembre»',
  departure_long: 'Salida · «sábado 26 de diciembre»',
  departure_short: 'Salida · «26 de diciembre»',
  client_type: 'Tipo de cliente',
  contact_status: 'Estado del contacto',
  text: 'Texto fijo (el mismo para todos)',
}

export interface VarMapping {
  position: number
  source: VarSource
  /** El texto, si `source` es «text». */
  text?: string
  /** Si el contacto no tiene el dato: este texto. Sin respaldo, el contacto queda fuera (WhatsApp no acepta variables vacías). */
  fallback?: string
}

export function sanitizeMapping(raw: unknown, positions: number): VarMapping[] | null {
  if (!Array.isArray(raw)) return null
  const out: VarMapping[] = []
  for (let p = 1; p <= positions; p++) {
    const m = raw.find((x) => x && typeof x === 'object' && (x as VarMapping).position === p) as Record<string, unknown> | undefined
    if (!m) return null
    const source = typeof m.source === 'string' ? m.source : ''
    const valid = (VAR_SOURCES as readonly string[]).includes(source) || /^extra:.{1,40}$/.test(source)
    if (!valid) return null
    const text = clip(m.text, 200)
    if (source === 'text' && !text) return null
    out.push({ position: p, source: source as VarSource, ...(source === 'text' ? { text } : {}), ...(clip(m.fallback, 200) ? { fallback: clip(m.fallback, 200) } : {}) })
  }
  return out
}

/** «2026-12-19» → «sábado 19 de diciembre» (largo) o «19 de diciembre» (corto). */
export function dayInWords(isoDay: string, long: boolean): string {
  const date = new Date(`${isoDay}T12:00:00Z`)
  const parts = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(date)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return long ? `${get('weekday')} ${get('day')} de ${get('month')}` : `${get('day')} de ${get('month')}`
}

const firstName = (full: string): string => full.trim().split(/\s+/)[0] ?? ''
/** «ANA maría» → «Ana María» (los archivos suelen venir en mayúsculas). */
const prettyName = (s: string): string => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())

function rawValue(c: Pick<FilterContact, 'name' | 'city' | 'arrival_date' | 'departure_date' | 'client_type' | 'contact_status' | 'extra'>, m: VarMapping): string {
  switch (m.source) {
    case 'first_name': return prettyName(firstName(c.name))
    case 'name': return prettyName(c.name)
    case 'city': return c.city
    case 'arrival_long': return c.arrival_date ? dayInWords(c.arrival_date, true) : ''
    case 'arrival_short': return c.arrival_date ? dayInWords(c.arrival_date, false) : ''
    case 'departure_long': return c.departure_date ? dayInWords(c.departure_date, true) : ''
    case 'departure_short': return c.departure_date ? dayInWords(c.departure_date, false) : ''
    case 'client_type': return c.client_type
    case 'contact_status': return c.contact_status
    case 'text': return m.text ?? ''
    default: {
      const v = c.extra?.[m.source.slice(6)]
      return typeof v === 'string' || typeof v === 'number' ? String(v) : ''
    }
  }
}

/** Valores de las variables para un contacto, en orden. `missing`: posiciones sin dato ni respaldo (el contacto no se puede incluir). */
export function resolveVariables(mapping: VarMapping[], c: Parameters<typeof rawValue>[0]): { values: string[]; missing: number[] } {
  const values: string[] = []
  const missing: number[] = []
  for (const m of [...mapping].sort((a, b) => a.position - b.position)) {
    const v = clip(rawValue(c, m), 200) || clip(m.fallback, 200)
    if (!v) missing.push(m.position)
    values.push(v)
  }
  return { values, missing }
}

/** Reemplaza {{1}}, {{2}}… del cuerpo por los valores (para la vista previa). */
export const renderTemplate = (body: string, values: string[]): string => body.replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n: string) => values[Number(n) - 1] ?? all)

/**
 * Propone de dónde sale cada variable: primero por su nombre en Superchat («nombre», «fecha de llegada»…) y, si se llama «Comodín» o no
 * dice nada, por el texto que tiene justo antes en el cuerpo («¡Hola, {{1}}» → nombre; «para el {{2}}» → llegada; «desde {{3}}» → ciudad).
 */
export function guessSource(displayName: string | undefined, extras: string[] = [], body?: string, position?: number): VarSource | null {
  return guessByName(displayName, extras) ?? (body && position ? guessByContext(body, position) : null)
}

function guessByContext(body: string, position: number): VarSource | null {
  const at = body.search(new RegExp(`\\{\\{\\s*${position}\\s*\\}\\}`))
  if (at < 0) return null
  // Solo el texto desde la variable anterior: «regresas el {{4}}. {{5}}» no hace de {{5}} una fecha de salida.
  const prev = body.lastIndexOf('}}', at)
  const start = Math.max(0, at - 40, prev < 0 ? 0 : prev + 2)
  const before = normKey(body.slice(start, at)).split(' ').slice(-4).join(' ')
  if (/(hola|querid[oa]|estimad[oa]|buen[oa]s? (dias|tardes|noches)|saludos)$/.test(before)) return 'first_name'
  if (/(salida|regreso|regresas|sales|partida)\b.*$/.test(before)) return 'departure_short'
  if (/(llegada|llegas|llegando|para el|el dia|fecha)\b.*$/.test(before)) return 'arrival_short'
  if (/(desde|ciudad|origen|vienes de|viajando de)$/.test(before)) return 'city'
  return null
}

function guessByName(displayName: string | undefined, extras: string[]): VarSource | null {
  const k = normKey(displayName ?? '')
  if (!k || /^(comodin|variable|wildcard|var)( \d+)?$/.test(k)) return null
  const extra = extras.find((e) => normKey(e) === k)
  if (extra) return `extra:${extra}`
  if (/nombre completo/.test(k)) return 'name'
  if (/nombre|name|cliente/.test(k)) return 'first_name'
  if (/ciudad|origen|desde|city/.test(k)) return 'city'
  if (/llegada|arrival|ingreso|check ?in/.test(k)) return 'arrival_short'
  if (/salida|regreso|departure|check ?out/.test(k)) return 'departure_short'
  if (/tipo/.test(k)) return 'client_type'
  if (/estado/.test(k)) return 'contact_status'
  return null
}

/* ============================== Plantillas ============================== */

export type CategoryGroup = 'marketing' | 'utility' | 'authentication' | 'unknown'
export const CATEGORY_LABEL: Record<CategoryGroup, string> = { marketing: 'Marketing', utility: 'Utilidad', authentication: 'Autenticación', unknown: 'Sin categoría' }

/**
 * Categoría de Meta de una plantilla de Superchat. Superchat devuelve la categoría en minúsculas y, en plantillas viejas, una subcategoría
 * de utilidad («reservation_update», «payment_update»…): todas esas son Utilidad. «otp» y «authentication» son Autenticación.
 */
export function categoryGroup(category: string | null | undefined): CategoryGroup {
  const c = (category ?? '').trim().toLowerCase()
  if (!c) return 'unknown'
  if (c === 'marketing') return 'marketing'
  if (c === 'otp' || c === 'authentication') return 'authentication'
  return 'utility'
}

/**
 * Qué plantillas sirven para campañas: las APROBADAS de Marketing o de Utilidad (decisión del administrador: también se usan las de
 * Utilidad, p. ej. `seguimiento_llegada_san_andres`). Las de Autenticación (códigos) y las que Meta aún no aprueba nunca salen.
 */
export function templateBlocker(t: { status?: string | null; category?: string | null }): string | null {
  if ((t.status ?? '').toLowerCase() !== 'approved') return 'Meta todavía no la aprueba'
  const g = categoryGroup(t.category)
  if (g === 'authentication') return 'Es de Autenticación: no sirve para campañas'
  if (g === 'unknown') return 'Superchat no dice su categoría'
  return null
}

/**
 * Aviso (no bloquea) para una plantilla de Utilidad en una campaña: Meta solo admite Utilidad para mensajes informativos de algo que el
 * cliente ya tiene con la empresa; si la usa con fines comerciales puede pasarla a Marketing (y cobrarla como tal) o pausarla.
 */
export function templateWarning(t: { category?: string | null }): string | null {
  return categoryGroup(t.category) === 'utility'
    ? 'Es de Utilidad: úsala solo para mensajes informativos sobre el viaje del cliente. Si Meta ve que es comercial, puede pasarla a Marketing o pausarla.'
    : null
}

/** Cuántas variables pide una plantilla: las del cuerpo ({{1}}…{{n}}) y una por cada botón de enlace dinámico, en las posiciones siguientes. */
export function templatePositions(t: { body?: string | null; variables?: { position: number }[]; buttons?: { type: string }[] }): { body: number; buttons: number; total: number } {
  const inBody = Math.max(0, ...[...(t.body ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))
  const declared = Math.max(0, ...(t.variables ?? []).map((v) => v.position))
  const body = Math.max(inBody, declared)
  const buttons = (t.buttons ?? []).filter((b) => b.type === 'dynamic_url').length
  return { body, buttons, total: body + buttons }
}

/* ============================== Bajas ============================== */

const OPT_OUT = [
  'baja', 'stop', 'parar', 'unsubscribe', 'darme de baja', 'dar de baja', 'quiero darme de baja', 'cancelar suscripcion',
  'no mas mensajes', 'no quiero mas mensajes', 'no quiero recibir mas mensajes', 'no quiero recibir mensajes', 'no me escriban', 'no me escribas',
  'no me envien mas mensajes', 'no me envien mensajes', 'no enviar mas', 'eliminar mi numero', 'borrar mi numero', 'no molestar', 'no me interesa recibir mensajes',
]

/**
 * ¿La respuesta del cliente pide no recibir más mensajes? Solo mensajes cortos que sean exactamente una de estas frases (o la frase con
 * «por favor»/«gracias»): «no me interesa el parasail» NO es una baja.
 */
export function isOptOutText(text: string | null | undefined): boolean {
  const k = normKey(text ?? '')
    .replace(/\b(por favor|porfa|gracias|ya|please)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return !!k && k.length <= 60 && OPT_OUT.includes(k)
}

/* ============================== Estados ============================== */

export const RECIPIENT_STATUS = ['pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'unknown', 'cancelled'] as const
export type RecipientStatus = (typeof RECIPIENT_STATUS)[number]
export const CAMPAIGN_STATUS = ['sending', 'paused', 'done', 'cancelled'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUS)[number]

/** Motivos de fallo de Superchat/Meta en palabras del equipo. */
export const ERROR_LABEL: Record<string, string> = {
  contact_received_too_many_templates: 'Meta frenó el envío: la persona ya recibió muchos mensajes de marketing',
  contact_not_available: 'El número no tiene WhatsApp o no está disponible',
  re_engagement_message: 'Meta no permite escribirle fuera de la ventana de 24 horas',
  parameters_not_matched: 'Las variables no coinciden con la plantilla',
  parameters_not_valid: 'Una variable no es válida',
  required_parameters_missing: 'Falta una variable',
  template_not_exists: 'La plantilla no existe o no está aprobada',
  translation_not_found_for_language: 'La plantilla no existe en ese idioma',
  message_rate_limit: 'Demasiados mensajes seguidos (límite de velocidad)',
  spam_rate_limit_hit: 'Meta marcó el número por spam: se pausó todo',
  payment_issue: 'Problema de pago en la cuenta de WhatsApp: se pausó todo',
  account_locked: 'La cuenta de WhatsApp está bloqueada: se pausó todo',
  newly_created_account_cant_send_template: 'La cuenta es nueva y aún no puede enviar plantillas',
  user_phone_in_experiment: 'Meta no entrega marketing a este número (experimento de Meta)',
  media_upload_issue: 'No se pudo cargar la imagen o archivo de la plantilla',
  temporary_channel_error: 'Falla temporal del canal',
  server_error: 'Falla de Superchat',
  sending_failed: 'Superchat no pudo enviarlo',
  interrupted: 'El envío se cortó antes de confirmar',
  opted_out: 'Pidió no recibir más mensajes',
  network_error: 'Sin respuesta de Superchat',
  rejected: 'Superchat rechazó el mensaje',
  retries_exhausted: 'Se agotaron los reintentos',
  sin_detalle: 'Sin detalle',
}
/** Motivo de un fallo en palabras del equipo. Un código de Superchat sin traducir (`http_500`) se dice como error de Superchat. */
export function errorLabel(code: string | null | undefined): string {
  if (!code) return 'Sin detalle'
  if (ERROR_LABEL[code]) return ERROR_LABEL[code]
  const http = /^(?:read_)?http_(\d{3})$/.exec(code)
  if (http) return `Superchat respondió con error ${http[1]}`
  const text = code.replace(/_/g, ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/* ============================== Ritmo de cada campaña ============================== */

/**
 * Cómo salen los mensajes de una campaña, para que no salgan todos de una:
 *  - fast:    lo más rápido posible (el ritmo máximo de Ajustes; aun así, uno a uno y repartidos dentro de cada minuto).
 *  - spread:  repartidos en `minutes` minutos (p. ej. 2 horas): salen unos total ÷ minutos por minuto.
 *  - batches: por tandas: `batchSize` mensajes y luego esperar `batchEvery` minutos.
 * `startAt` (opcional) programa desde cuándo puede salir. Siempre mandan también el horario, los días y los topes de Ajustes.
 */
export const PACE_MODES = ['fast', 'spread', 'batches'] as const
export type PaceMode = (typeof PACE_MODES)[number]

export interface Pace {
  mode: PaceMode
  /** spread: en cuántos minutos se reparten. */
  minutes: number | null
  /** batches: cuántos por tanda y cada cuántos minutos. */
  batchSize: number | null
  batchEvery: number | null
  /** ISO; null = ahora. */
  startAt: string | null
}

export const DEFAULT_PACE: Pace = { mode: 'spread', minutes: 120, batchSize: null, batchEvery: null, startAt: null }

/** Atajos de «repartir en…» (minutos). */
export const SPREAD_PRESETS = [30, 60, 120, 240, 480, 1440] as const
/** Atajos de «por tandas» (cada cuántos minutos). */
export const BATCH_EVERY_PRESETS = [5, 15, 30, 60] as const

/** «90» → «1 h 30 min»; «1440» → «1 día». */
export function minutesText(m: number): string {
  if (m < 60) return `${m} min`
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  const min = m % 60
  return [d ? `${d} ${d === 1 ? 'día' : 'días'}` : '', h ? `${h} h` : '', min ? `${min} min` : ''].filter(Boolean).join(' ')
}

const intIn = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/**
 * Ritmo que llega del navegador → ritmo válido, o null si no tiene sentido. La hora programada en el pasado (o a menos de un minuto)
 * cuenta como «ahora»; más de 60 días adelante no se acepta.
 */
export function sanitizePace(raw: unknown, now: number = Date.now()): Pace | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const mode = (PACE_MODES as readonly string[]).includes(r.mode as string) ? (r.mode as PaceMode) : null
  if (!mode) return null
  let startAt: string | null = null
  if (r.startAt !== undefined && r.startAt !== null && r.startAt !== '') {
    const t = typeof r.startAt === 'string' ? Date.parse(r.startAt) : NaN
    if (!Number.isFinite(t) || t > now + 60 * 86_400_000) return null
    startAt = t > now + 60_000 ? new Date(t).toISOString() : null
  }
  if (mode === 'fast') return { mode, minutes: null, batchSize: null, batchEvery: null, startAt }
  if (mode === 'spread') {
    const minutes = intIn(r.minutes, 5, 43_200)
    return minutes === null ? null : { mode, minutes, batchSize: null, batchEvery: null, startAt }
  }
  const batchSize = intIn(r.batchSize, 1, 5000)
  const batchEvery = intIn(r.batchEvery, 1, 1440)
  return batchSize === null || batchEvery === null ? null : { mode, minutes: null, batchSize, batchEvery, startAt }
}

/** En palabras, para la lista y el detalle: «Repartidos en 2 h», «50 cada 15 min», «Lo más rápido posible». */
export function paceLabel(p: { mode: PaceMode; minutes: number | null; batchSize: number | null; batchEvery: number | null }): string {
  if (p.mode === 'spread' && p.minutes) return `Repartidos en ${minutesText(p.minutes)}`
  if (p.mode === 'batches' && p.batchSize && p.batchEvery) return `Tandas de ${p.batchSize} cada ${minutesText(p.batchEvery)}`
  return 'Lo más rápido posible'
}

/**
 * Minutos de envío que tomaría la campaña con este ritmo y el ritmo máximo por minuto de Ajustes (sin contar el horario, los días ni
 * el tope diario, que pueden alargarlo). Si «repartir en…» pide más velocidad de la que permite el máximo, manda el máximo.
 */
export function paceEstimateMinutes(total: number, p: Pick<Pace, 'mode' | 'minutes' | 'batchSize' | 'batchEvery'>, perMinute: number): number {
  if (total <= 0) return 0
  const atMax = Math.ceil(total / Math.max(1, perMinute))
  if (p.mode === 'spread' && p.minutes) return Math.max(atMax, Math.ceil(total / Math.ceil(total / p.minutes)))
  if (p.mode === 'batches' && p.batchSize && p.batchEvery) {
    const batches = Math.ceil(total / p.batchSize)
    const perBatch = Math.ceil(Math.min(p.batchSize, total) / Math.max(1, perMinute))
    return (batches - 1) * Math.max(p.batchEvery, perBatch) + Math.ceil((total - (batches - 1) * p.batchSize) / Math.max(1, perMinute))
  }
  return atMax
}

/** Lo que guarda la base de cada campaña sobre su ritmo (columnas de `campaigns`). */
export interface PaceState {
  pace_mode: PaceMode
  pace_minutes: number | null
  batch_size: number | null
  batch_every: number | null
  start_at: string
  batch_left: number
  next_batch_at: string | null
  total: number
}

/**
 * Cuántos mensajes le tocan a una campaña en esta corrida (una por minuto), sin contar el máximo global:
 *  - programada y aún no es la hora → 0;
 *  - lo más rápido posible → `perMinute`;
 *  - repartida → ceil(total ÷ minutos), al menos 1;
 *  - por tandas → lo que quede de la tanda en curso; si se acabó y ya pasó la espera, empieza otra (`newBatch`).
 */
export function paceAllowance(c: PaceState, now: number, perMinute: number): { n: number; newBatch?: { left: number; nextAt: string } } {
  if (Date.parse(c.start_at) > now) return { n: 0 }
  if (c.pace_mode === 'spread' && c.pace_minutes) return { n: Math.max(1, Math.ceil(c.total / c.pace_minutes)) }
  if (c.pace_mode === 'batches' && c.batch_size && c.batch_every) {
    if (c.batch_left > 0) return { n: c.batch_left }
    if (c.next_batch_at && Date.parse(c.next_batch_at) > now) return { n: 0 }
    return { n: c.batch_size, newBatch: { left: c.batch_size, nextAt: new Date(now + c.batch_every * 60_000).toISOString() } }
  }
  return { n: perMinute }
}
