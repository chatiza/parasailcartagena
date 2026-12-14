import { ApiError } from '../http.js'
import { todayInColombia } from '../validate.js'

/**
 * Periodo de las pantallas de «Anuncios». Dos formas (nunca las dos a la vez):
 *   · `?month=AAAA-MM`          un mes calendario (sin mes: el mes en curso); un mes en curso llega hasta hoy.
 *   · `?from=AAAA-MM-DD&to=AAAA-MM-DD`   un rango cualquiera (Hoy, Ayer, 7 y 15 días, personalizado).
 * Límites (los mismos de la base): hasta 24 meses atrás, nunca después de hoy (hora de Colombia) y de máximo 400 días.
 * Formato mal escrito → `invalid_data`; fuera de los límites → `invalid_date`.
 */
export interface Period {
  from: string
  to: string
  /** AAAA-MM del mes en que empieza el periodo. */
  month: string
  /** `true` cuando el periodo se pidió como un mes calendario (`?month=` o sin parámetros). */
  isMonth: boolean
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export const MAX_DAYS = 400
const MONTHS_BACK = 24

const toMs = (iso: string): number => Date.parse(`${iso}T00:00:00Z`)
const validDay = (iso: string): boolean => DAY.test(iso) && !Number.isNaN(toMs(iso)) && new Date(toMs(iso)).toISOString().slice(0, 10) === iso
const lastDay = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10)
}
const monthsBetween = (a: string, b: string): number => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))

export function parsePeriod(p: URLSearchParams, today: string = todayInColombia()): Period {
  const month = p.get('month')
  const from = p.get('from')
  const to = p.get('to')
  if (month && (from || to)) throw new ApiError(400, 'invalid_data')
  if (from || to) {
    if (!from || !to || !validDay(from) || !validDay(to)) throw new ApiError(400, 'invalid_data')
    if (from > to || to > today || monthsBetween(from.slice(0, 7), today.slice(0, 7)) > MONTHS_BACK || (toMs(to) - toMs(from)) / 86_400_000 > MAX_DAYS) throw new ApiError(400, 'invalid_date')
    return { from, to, month: from.slice(0, 7), isMonth: false }
  }
  if (month && !MONTH.test(month)) throw new ApiError(400, 'invalid_data')
  const ym = month ?? today.slice(0, 7)
  // Un mes por venir no tiene datos; y más de 24 meses atrás queda fuera de lo que consulta el resto de la pantalla.
  if (ym > today.slice(0, 7) || monthsBetween(ym, today.slice(0, 7)) > MONTHS_BACK) throw new ApiError(400, 'invalid_date')
  const end = lastDay(ym)
  return { from: `${ym}-01`, to: end < today ? end : today, month: ym, isMonth: true }
}
