import type { Lang } from '../config/types.js'

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

const pad = (n: number) => String(n).padStart(2, '0')

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Parsea YYYY-MM-DD como fecha local (sin desfase de zona horaria). `null` si no es una fecha real. */
export function parseISODate(iso: string): Date | null {
  const m = ISO.exec(iso)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(y, mo - 1, d)
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null
}

export function addDaysISO(iso: string, days: number): string {
  const d = parseISODate(iso)
  if (!d) return iso
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

/** Primera fecha reservable: hoy + anticipación mínima. */
export function minBookableDate(now: Date, minAdvanceDays: number): string {
  return addDaysISO(toISODate(now), Math.max(0, minAdvanceDays))
}

export function formatLongDate(iso: string, lang: Lang): string {
  const d = parseISODate(iso)
  if (!d) return iso
  return new Intl.DateTimeFormat(lang === 'es' ? 'es-CO' : 'en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d)
}

/** "17:00" → "5:00 p. m." (es) / "5:00 PM" (en). */
export function formatTime(hhmm: string, lang: Lang): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return hhmm
  const h = Number(m[1])
  const h12 = h % 12 === 0 ? 12 : h % 12
  const pm = h >= 12
  const suffix = lang === 'es' ? (pm ? 'p. m.' : 'a. m.') : pm ? 'PM' : 'AM'
  return `${h12}:${m[2]} ${suffix}`
}
