import { experienceById } from '../../src/config/experiences.js'
import type { ExperienceConfig, SlotId } from '../../src/config/types.js'
import { addDaysISO, parseISODate } from '../../src/lib/dates.js'
import { isValidPhone, formatPhone } from '../../src/lib/phone.js'
import { isSlotOpen } from '../../src/lib/cutoff.js'
import { computePricing, depositAmount } from '../../src/lib/pricing.js'
import { COUNTRY_DIAL } from '../../src/config/countries.js'
import { resolveChannel } from '../../src/lib/channel.js'
import { ApiError } from './http.js'
import { env } from './env.js'

/** Tope de infantes por actividad (igual que la web). */
export const MAX_INFANTS = 10

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** Un texto que empieza por = + - @ se interpreta como fórmula en hojas de cálculo y CSV: no es un nombre ni un alojamiento. */
const FORMULA_START = /^[=+\-@\t\r]/
/** Tope de cordura por solicitud cuando el negocio no ha definido cupo (`maxPassengers: null`). */
const SANITY_MAX_PAX = 50

export interface CheckoutInput {
  /** Primera actividad (las demás, si las hay, están en `items`). */
  experience: ExperienceConfig
  date: string
  slotId: SlotId
  durationId: string
  adults: number
  children: number
  /** Todas las actividades de la compra, de 1 a MAX_ITEMS. */
  items: ItemInput[]
  lang: 'es' | 'en'
  holder: { fullName: string; email: string; phone: string; lodging: string }
  /** Origen del visitante (UTM, clics de anuncios). Solo texto corto y saneado. */
  attribution: Record<string, string>
  /** Total oficial de TODA la compra recalculado en el servidor (COP). */
  total: number
}

/** Hoy en Colombia (UTC-5, sin horario de verano), formato YYYY-MM-DD. */
/** Hora actual en Colombia (0-23). */
export const hourInColombia = (now = Date.now()): number => new Date(now - 5 * 3600_000).getUTCHours()

export const todayInColombia = (now = Date.now()): string => new Date(now - 5 * 3600_000).toISOString().slice(0, 10)

const ATTRIBUTION_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'fbp', 'fbc', 'ga_client_id', 'landing', 'origen', 'ref', 'referrer'] as const

/** Solo claves conocidas, solo texto, sin caracteres de control y con tope de largo: nunca falla la reserva por esto. */
export function sanitizeAttribution(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  const o = raw as Record<string, unknown>
  for (const k of ATTRIBUTION_KEYS) {
    const v = o[k]
    if (typeof v !== 'string') continue
    // eslint-disable-next-line no-control-regex
    const t = v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200)
    if (t) out[k] = t
  }
  // El canal lo decide el servidor (nunca el que mande el navegador). Si no hay utm_source, se usa el canal como fuente: así los
  // reportes que ya agrupan por utm_source («origen») muestran Google búsqueda, ficha, Instagram o recomendado en vez de «directo».
  out.canal = resolveChannel(out)
  if (!out.utm_source && out.canal !== 'directo') out.utm_source = out.canal
  return out
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : NaN)

export interface ItemInput {
  experience: ExperienceConfig
  date: string
  slotId: SlotId
  durationId: string
  adults: number
  children: number
  /** Infantes de 0 a 4 años: gratis y sin cupo; solo se registran. */
  infants: number
  /** Total oficial de esta actividad recalculado en el servidor (COP). */
  total: number
}

export interface HolderInput {
  fullName: string
  email: string
  phone: string
  lodging: string
}

const bad = (code: string) => new ApiError(400, code)

/** Valida UNA actividad del cuerpo y recalcula su precio: el monto del navegador NUNCA se usa. */
export function validateItem(raw: unknown, now = Date.now()): ItemInput {
  if (!raw || typeof raw !== 'object') throw bad('invalid_body')
  const b = raw as Record<string, unknown>

  const experience = experienceById(str(b.experienceId, 20) as never)
  if (!experience) throw bad('experience')

  const date = str(b.date, 10)
  if (!parseISODate(date) || date < addDaysISO(todayInColombia(now), env.minAdvanceDays())) throw bad('date')

  const slotId = str(b.slotId, 20) as SlotId
  const slot = experience.slots.find((s) => s.id === slotId)
  if (!slot) throw bad('slot')
  // El horario cierra unas horas antes de la actividad (regla única compartida con la web).
  if (!isSlotOpen(date, slot, now)) throw bad('slot_closed')
  const durationId = str(b.durationId, 20)
  if (!experience.durations.some((d) => d.id === durationId)) throw bad('duration')

  const adults = int(b.adults)
  const children = int(b.children)
  const cap = experience.maxPassengers ?? SANITY_MAX_PAX
  if (!(adults >= 1) || !(children >= 0) || adults + children > cap) throw bad('passengers')

  // Infantes: opcionales (versiones anteriores de la web no los envían). No pagan ni cuentan para el cupo.
  const infants = b.infants === undefined ? 0 : int(b.infants)
  if (!(infants >= 0 && infants <= MAX_INFANTS)) throw bad('passengers')

  const pricing = computePricing(experience, { durationId, slotId, adults, children, extraIds: [] })
  if (!pricing.complete || pricing.total === null || pricing.total <= 0) throw new ApiError(422, 'pricing_unavailable')
  return { experience, date, slotId, durationId, adults, children, infants, total: pricing.total }
}

/** Valida los datos del titular y el consentimiento. */
export function validateHolder(b: Record<string, unknown>): HolderInput {
  const h = (b.holder ?? {}) as Record<string, unknown>
  const fullName = str(h.fullName, 120).replace(/\s+/g, ' ')
  if (fullName.length < 3 || !fullName.includes(' ')) throw bad('fullName')
  if (FORMULA_START.test(fullName)) throw bad('fullName')
  const email = str(h.email, 200)
  if (!EMAIL.test(email)) throw bad('email')
  const phoneCountry = str(h.phoneCountry, 2).toUpperCase()
  if (!(phoneCountry in COUNTRY_DIAL)) throw bad('phone')
  const phoneParts = { phoneCountry, phone: str(h.phone, 30) }
  if (!isValidPhone(phoneParts)) throw bad('phone')
  const lodging = str(h.lodging, 200)
  if (lodging.length < 3) throw bad('lodging')
  if (FORMULA_START.test(lodging)) throw bad('lodging')
  if (b.consent !== true) throw bad('consent')
  return { fullName, email, phone: formatPhone(phoneParts), lodging }
}

/** Máximo de actividades distintas en una sola compra. */
export const MAX_ITEMS = 3

/**
 * Actividades del cuerpo: `items` (carrito de 1 a MAX_ITEMS) o, como siempre, los campos de una sola actividad sueltos en el cuerpo.
 * Dos veces la misma actividad el mismo día y horario no se admite (sería el mismo cupo contado dos veces).
 */
export function validateItems(b: Record<string, unknown>, now = Date.now()): ItemInput[] {
  const list = Array.isArray(b.items) ? b.items : [b]
  if (list.length < 1 || list.length > MAX_ITEMS) throw bad('items')
  const items = list.map((x) => validateItem(x, now))
  const keys = new Set(items.map((i) => `${i.experience.id}|${i.date}|${i.slotId}`))
  if (keys.size !== items.length) throw bad('items_duplicated')
  return items
}

/** Valida el cuerpo del cliente y recalcula el precio: el monto del navegador NUNCA se usa. */
export function validateCheckout(raw: unknown, now = Date.now()): CheckoutInput {
  if (!raw || typeof raw !== 'object') throw bad('invalid_body')
  const b = raw as Record<string, unknown>
  const items = validateItems(b, now)
  const holder = validateHolder(b)
  const first = items[0]!
  return {
    ...first,
    items,
    lang: b.lang === 'en' ? 'en' : 'es',
    holder,
    attribution: sanitizeAttribution(b.attribution),
    total: items.reduce((sum, i) => sum + i.total, 0),
  }
}

/** Monto a cobrar en línea según el porcentaje configurado (redondeado a pesos enteros). */
export const amountDue = (total: number, percent = env.depositPercent()): number => depositAmount(total, percent)
