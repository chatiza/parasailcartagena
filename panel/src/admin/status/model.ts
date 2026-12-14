/**
 * Ventas → Estatus: el avance de cada negocio. Las etapas salen solas de los datos (status_board, en la base): nadie las mueve a mano.
 *  · Cotizada: se le cotizó en el chat (potencial abierto) y aún no tiene cotización formal en PDF.
 *  · Preconfirmada: ya tiene la cotización formal; falta el pago (o hay una transferencia por verificar).
 *  · Confirmada: pagó en línea o por transferencia (o se vendió con pago al guía): tiene su reserva. Se separa cómo pagó.
 *  · Reconfirmada: el cliente asistió.
 *  · Cancelada: anulada, cancelada, perdida o no asistió.
 */
export type Stage = 'quoted' | 'preconfirmed' | 'confirmed' | 'reconfirmed' | 'cancelled'
/** Cómo pagó: completo, abono, paga al guía o en destino (nada a nosotros), o un pago por verificar. */
export type Pay = 'paid' | 'deposit' | 'onsite' | 'verifying' | 'unpaid'

export interface StatusCard {
  key: string
  kind: 'prospect' | 'quote' | 'booking'
  id: string
  quote_id: string | null
  number: number | null
  stage: Stage
  name: string
  phone: string | null
  owner_id: string | null
  owner_name: string | null
  trip_date: string | null
  trip_end: string | null
  created_date: string
  event_date: string
  amount_cop: number
  paid_cop: number
  balance_cop: number
  bookings: number
  plans: string | null
  pay: Pay
  tag: 'expired' | 'no_show' | 'booking_cancelled' | 'quote_cancelled' | 'prospect_lost' | null
  reason: string | null
  valid_until?: string | null
  views?: number
  sent?: boolean
  pax?: number | null
  followup_date?: string | null
  note?: string | null
}

export interface StatusData { month: string; basis: 'trip' | 'sale'; today: string; cards: StatusCard[] }

export const STAGES: { id: Stage; label: string; hint: string; head: string; dot: string; auto?: boolean }[] = [
  { id: 'quoted', label: 'Cotizada', hint: 'Se cotizó en el chat; sin cotización formal (PDF)', head: 'bg-sky-50 text-sky-900 border-sky-400', dot: 'bg-sky-500' },
  { id: 'preconfirmed', label: 'Preconfirmada', hint: 'Con cotización formal; falta el pago', head: 'bg-violet-50 text-violet-900 border-violet-400', dot: 'bg-violet-500' },
  { id: 'confirmed', label: 'Confirmada', hint: 'Pagó (completo o abono) o paga al guía: tiene reserva', head: 'bg-amber-50 text-amber-900 border-amber-400', dot: 'bg-amber-500', auto: true },
  { id: 'reconfirmed', label: 'Reconfirmada', hint: 'El cliente asistió', head: 'bg-emerald-50 text-emerald-900 border-emerald-500', dot: 'bg-emerald-500', auto: true },
  { id: 'cancelled', label: 'Cancelada', hint: 'Anulada, cancelada, perdida o no asistió', head: 'bg-rose-50 text-rose-900 border-rose-400', dot: 'bg-rose-500' },
]
export const stageOf = (id: Stage) => STAGES.find((s) => s.id === id)!

/** Los tres tipos de confirmada (y la transferencia por verificar), con su color: así se distinguen de un vistazo. */
export const PAY: Record<Exclude<Pay, 'unpaid'>, { label: string; chip: string; edge: string }> = {
  paid: { label: 'Pago completo', chip: 'bg-emerald-100 text-emerald-800', edge: 'border-l-emerald-500' },
  deposit: { label: 'Abono', chip: 'bg-amber-100 text-amber-900', edge: 'border-l-amber-500' },
  onsite: { label: 'Paga al guía / destino', chip: 'bg-sky-100 text-sky-900', edge: 'border-l-sky-500' },
  verifying: { label: 'Pago por verificar', chip: 'bg-violet-100 text-violet-900', edge: 'border-l-violet-500' },
}
export const PAY_ORDER = ['paid', 'deposit', 'onsite', 'verifying'] as const

export const TAG: Record<NonNullable<StatusCard['tag']>, string> = {
  expired: 'Vencida',
  no_show: 'No asistió',
  booking_cancelled: 'Reserva cancelada',
  quote_cancelled: 'Cotización anulada',
  prospect_lost: 'Perdido',
}

/** Tarjetas de cada etapa, en el orden de las columnas. */
export function byStage(cards: StatusCard[]): Record<Stage, StatusCard[]> {
  const out = { quoted: [], preconfirmed: [], confirmed: [], reconfirmed: [], cancelled: [] } as Record<Stage, StatusCard[]>
  for (const c of cards) out[c.stage]?.push(c)
  return out
}

export interface PaySummary { n: number; amount: number; paid: number; balance: number }
/** Confirmadas por tipo de pago: cuántas, cuánto venden, cuánto entró y cuánto falta. */
export function paySummary(cards: StatusCard[]): Record<(typeof PAY_ORDER)[number], PaySummary> {
  const out = Object.fromEntries(PAY_ORDER.map((k) => [k, { n: 0, amount: 0, paid: 0, balance: 0 }])) as Record<(typeof PAY_ORDER)[number], PaySummary>
  for (const c of cards) {
    if (c.stage !== 'confirmed' || c.pay === 'unpaid') continue
    const s = out[c.pay]
    s.n++
    s.amount += c.amount_cop
    s.paid += c.paid_cop
    s.balance += c.balance_cop
  }
  return out
}

/** Valor que suma una etapa (las canceladas también, para ver cuánto se perdió). */
export const stageTotal = (cards: StatusCard[]): number => cards.reduce((t, c) => t + (c.amount_cop || 0), 0)

/** «2026-12-01» → «2026-11-01» o «2027-01-01». */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 1 + n, 1))
  return d.toISOString().slice(0, 10)
}

/** Semanas del calendario (lunes a domingo) que cubren el mes: cada día con su fecha ISO y si es del mes. */
export function monthGrid(month: string): { iso: string; inMonth: boolean }[][] {
  const [y, m] = month.split('-').map(Number)
  const first = new Date(Date.UTC(y!, m! - 1, 1))
  const lead = (first.getUTCDay() + 6) % 7 // lunes = 0
  const start = Date.UTC(y!, m! - 1, 1 - lead)
  const weeks: { iso: string; inMonth: boolean }[][] = []
  for (let w = 0; w < 6; w++) {
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start + (w * 7 + i) * 86_400_000)
      return { iso: d.toISOString().slice(0, 10), inMonth: d.getUTCMonth() === m! - 1 }
    })
    if (w > 0 && !week.some((d) => d.inMonth)) break
    weeks.push(week)
  }
  return weeks
}

/** Viajes por día (fecha del viaje), sin los cancelados salvo que se pidan. */
export function tripsByDay(cards: StatusCard[], withCancelled = false): Map<string, StatusCard[]> {
  const out = new Map<string, StatusCard[]>()
  for (const c of cards) {
    if (!c.trip_date || (!withCancelled && c.stage === 'cancelled')) continue
    out.set(c.trip_date, [...(out.get(c.trip_date) ?? []), c])
  }
  return out
}

/** Busca por nombre, teléfono, número de cotización o experiencia (sin tildes). */
export function matches(c: StatusCard, q: string): boolean {
  if (!q) return true
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const needle = norm(q.trim())
  return [c.name, c.phone ?? '', c.plans ?? '', c.number ? `#${c.number} ${c.number}` : ''].some((v) => norm(v).includes(needle))
}
