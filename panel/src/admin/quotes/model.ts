import { payPlanOf, type PayPlan } from '../../lib/payPlans'
import { NEW_QUOTE_VALID_DAYS, type QuoteItemInput } from '../../lib/quotes'
import { addDays, todayIso } from '../format'
import type { ProspectRef } from '../prospectSale'

/** Cotización tal como la edita el panel (montos como texto mientras se escriben). */
export interface ItemDraft {
  key: string
  /** '' = sin elegir · '__other' = producto libre · uuid = producto del catálogo */
  productId: string
  name: string
  description: string
  date: string
  /**
   * «Por definir»: el asesor decidió que el cliente aún no sabe el día. Una fecha vacía sin esto es un olvido: no deja guardar hasta
   * elegir el día o marcar «Por definir».
   */
  dateTbd: boolean
  time: string
  adults: number
  children: number
  infants: number
  perPerson: boolean
  price: string
  discount: string
  /** El precio se tocó a mano: cambiar personas o producto ya no lo reemplaza por el del catálogo. */
  priceTouched: boolean
  /** Foto propia del producto en esta cotización (/fotos/…); vacía = la del catálogo (o ninguna si es libre). */
  photo: string
}

export interface QuoteDraft {
  channel: 'whatsapp' | 'call'
  first: string
  last: string
  phone: string
  /**
   * Usuario de WhatsApp, para quien escribe sin mostrar su número (opcional si hay celular) y el chat de Superchat de ese usuario (`ch_…`,
   * viene del potencial): por ahí se le envía la cotización.
   */
  waUsername?: string
  waHandleId?: string
  document: string
  email: string
  validUntil: string
  /**
   * Forma de pago (src/lib/payPlans.ts): 'deposit' abono en % · 'commission' solo la comisión · 'onsite' todo en la actividad. El resto
   * siempre se lo paga al guía del operador. Se guarda aparte de save_quote (set_quote_pay_plan). Vacía = 'deposit'.
   */
  payPlan?: PayPlan
  /** «Solo comisión»: true (o vacío) = el abono es la comisión calculada y se recalcula sola; false = la cifra que escribió el asesor. */
  depositAuto?: boolean
  /** 'total' = el cliente paga todo para confirmar · 'deposit' = paga un abono (en «Abono» y «Solo comisión»). */
  payMode: 'total' | 'deposit'
  deposit: string
  /**
   * El abono como porcentaje del total (20 % por defecto, el de la web): se recalcula solo al cambiar productos, personas, precios o
   * descuentos, también al editar una cotización guardada. `null` = una cifra fija que el asesor escribió (esa no se toca).
   */
  depositPct?: number | null
  message: string
  notes: string
  items: ItemDraft[]
  /** Hecha desde un potencial (Reservas → Potenciales → Vender → Cotizar): al guardarla queda enlazada a él. No viaja en save_quote. */
  prospect?: ProspectRef
  /** «Se va de Cartagena» (opcional): va a la ficha del cliente, no a la cotización. */
  stayUntil?: string
  /** Código de referido (Referidos): vacío = sin código. Se guarda aparte de save_quote (set_quote_referral). */
  referral?: string
}

export interface QuoteRow {
  id: string
  number: number
  token?: string
  status: 'open' | 'sold' | 'cancelled'
  channel: 'whatsapp' | 'call'
  first_name: string
  last_name: string
  phone: string
  document?: string | null
  email?: string | null
  message?: string | null
  notes?: string | null
  valid_until: string
  total_cop: number
  deposit_cop: number
  created_by: string | null
  created_by_name?: string | null
  created_at: string
  sent_at: string | null
  first_viewed_at: string | null
  last_viewed_at: string | null
  views: number
  sold_at: string | null
  cancelled_at?: string | null
  cancel_reason: string | null
  group_id: string | null
  online_paid_cop: number | null
  online_paid_at?: string | null
  convert_error: string | null
  /** Último envío por WhatsApp desde el panel (Superchat) y cuántas veces se envió. */
  wa_sent_at?: string | null
  wa_sends?: number
  /** «Recordarle al cliente un día antes de que venza» (lo activa el asesor) y cuándo salió. */
  remind_expiry?: boolean
  expiry_reminded_at?: string | null
  /** Vencida: el cliente pidió renovarla desde su enlace («Pedir que me la renueven»). Se borra al renovarla. */
  renew_requested_at?: string | null
  /** Sin celular: su usuario de WhatsApp y el chat de Superchat por donde se le escribe. */
  wa_username?: string | null
  wa_handle_id?: string | null
  /** El potencial desde el que se hizo (su chat de Superchat, si el cliente no dejó número). */
  prospect_id?: string | null
  /** La última vez que se le recordó confirmar su reserva (plantilla confirma_tu_reserva, desde la ficha). */
  confirm_reminded_at?: string | null
  /** Código de referido de la cotización (Referidos): al pagarse, la compra queda como del amigo referido. */
  referral_code?: string | null
  /** Forma de pago (la ficha la trae aparte: sin la migración llega como 'deposit'). */
  pay_plan?: string | null
  items?: { name: string; date: string | null; position: number }[]
}

export interface QuoteItemRow {
  id: string
  position: number
  product_id: string | null
  experience_id: string | null
  name: string
  description: string | null
  date: string | null
  start_time: string | null
  adults: number
  children: number
  infants: number
  per_person: boolean
  unit_price_cop: number
  discount_cop: number
  total_cop: number
  booking_id: string | null
  photo_url?: string | null
}

export interface QuoteDetailData {
  quote: QuoteRow & { slug: string }
  items: QuoteItemRow[]
  bookings: { id: string; plan_name: string | null; date: string; booking_status: string; payment_status: string | null; payable_cop: number | null; paid_cop: number | null }[]
  url: string | null
  /** PDF con la dirección de marca: /cot/<código>.pdf */
  pdf: string
  /** El último envío por WhatsApp (4 pasos): qué salió, cuál falló y si terminó. `null` si nunca se envió así. */
  last_send?: LastSend | null
}

/** Un envío por WhatsApp en 4 pasos (tabla quote_wa_sends). `steps`: {"1": {ok_at}, …} los que ya salieron. */
export interface LastSend {
  id: string
  started_at: string
  updated_at?: string
  steps: Record<string, { id?: string; ok_at?: string; confirmed?: boolean }>
  failed_step: number | null
  failed_reason: string | null
  done_at: string | null
}

export const digits = (s: string): number => Number(s.replace(/\D/g, '')) || 0

/** Atajos del abono (además de «Todo»). El 20 % es el de la web: el que sale al elegir «Abono» sin otro porcentaje. */
export const DEPOSIT_PCTS = [10, 20, 30, 50] as const
export const DEFAULT_DEPOSIT_PCT = 20
const pctOf = (total: number, pct: number): number => Math.round((total * pct) / 100)

/** Lo que el cliente paga para confirmar: todo, el porcentaje del total del momento o la cifra fija que escribió el asesor. */
export const depositOf = (d: Pick<QuoteDraft, 'payMode' | 'deposit' | 'depositPct'>, total: number): number =>
  d.payMode !== 'deposit' ? total : d.depositPct ? pctOf(total, d.depositPct) : digits(d.deposit)
export const fmtMoneyInput = (s: string): string => (digits(s) ? new Intl.NumberFormat('es-CO').format(digits(s)) : '')

let seq = 0
export const newItem = (): ItemDraft => ({ key: `i${++seq}`, productId: '', name: '', description: '', date: '', dateTbd: false, time: '', adults: 1, children: 0, infants: 0, perPerson: true, price: '', discount: '', priceTouched: false, photo: '' })

export const emptyQuote = (today = todayIso()): QuoteDraft => ({
  channel: 'whatsapp', first: '', last: '', phone: '', document: '', email: '', validUntil: addDays(today, NEW_QUOTE_VALID_DAYS),
  // Arranca en «Solo comisión» (pedido de Jaider, 15-dic-2026): el abono es la comisión de Parasail Cartagena y se calcula sola.
  payPlan: 'commission', depositAuto: true, payMode: 'deposit', deposit: '', depositPct: null, message: '', notes: '', items: [newItem()],
})

export const toInput = (i: ItemDraft): QuoteItemInput => ({
  product_id: i.productId && i.productId !== '__other' ? i.productId : null,
  name: i.name.trim(),
  description: i.description.trim(),
  date: i.date,
  start_time: i.time,
  adults: i.adults,
  children: i.children,
  infants: i.infants,
  per_person: i.perPerson,
  unit_price_cop: digits(i.price),
  discount_cop: digits(i.discount),
})

/** Producto elegido sin fecha y sin «Por definir»: se le olvidó la fecha. */
export const dateMissing = (i: Pick<ItemDraft, 'productId' | 'date' | 'dateTbd'>): boolean => !!i.productId && !i.date && !i.dateTbd

/** La primera actividad de la cotización (de hoy en adelante), o null si ninguna tiene fecha. */
export const firstActivity = (items: Pick<ItemDraft, 'date'>[], today: string): string | null =>
  items.map((i) => i.date).filter((x) => !!x && x >= today).sort()[0] ?? null

/**
 * Vigencia automática (mientras el asesor no la cambie): vence hoy, el mismo día en que se envía (NEW_QUOTE_VALID_DAYS). Nunca después
 * del día de la primera actividad: una cotización que se puede pagar después del vuelo no tiene sentido.
 */
export function autoValidUntil(items: Pick<ItemDraft, 'date'>[], today: string): string {
  const def = addDays(today, NEW_QUOTE_VALID_DAYS)
  const first = firstActivity(items, today)
  return first && first < def ? first : def
}

/** Lo que recibe save_quote. */
export function toPayload(d: QuoteDraft, total: number): Record<string, unknown> {
  return {
    channel: d.channel,
    first_name: d.first.trim(),
    last_name: d.last.trim(),
    phone: d.phone.trim(),
    wa_username: (d.waUsername ?? '').trim(),
    wa_handle_id: d.waHandleId || null,
    document: d.document.trim(),
    email: d.email.trim(),
    message: d.message.trim(),
    notes: d.notes.trim(),
    valid_until: d.validUntil,
    deposit_cop: depositOf(d, total),
    items: d.items.map((i) => {
      const x = toInput(i)
      return { ...x, date: x.date || null, start_time: x.start_time || null, description: x.description || null, photo_url: i.photo || null }
    }),
  }
}

/**
 * Una cotización guardada, para editarla. La base guarda el abono en pesos: si es justo uno de los porcentajes (p. ej. el 20 % del total),
 * vuelve como ese porcentaje y se sigue recalculando al agregar o cambiar productos; si no, queda la cifra fija.
 */
export function fromDetail(q: QuoteRow, items: QuoteItemRow[]): QuoteDraft {
  const payPlan = payPlanOf(q.pay_plan)
  // «Todo en la actividad» guarda el abono en $0: al volver a «Abono» arranca en el 20 %.
  const partial = payPlan !== 'onsite' && q.deposit_cop < q.total_cop
  const pct = partial ? DEPOSIT_PCTS.find((p) => pctOf(q.total_cop, p) === q.deposit_cop) ?? null : DEFAULT_DEPOSIT_PCT
  return {
    channel: q.channel, first: q.first_name, last: q.last_name, phone: q.phone, waUsername: q.wa_username ?? '', waHandleId: q.wa_handle_id ?? '',
    document: q.document ?? '', email: q.email ?? '',
    validUntil: q.valid_until, payPlan, depositAuto: payPlan === 'commission' ? true : undefined, payMode: partial ? 'deposit' : 'total', deposit: partial ? String(q.deposit_cop) : '', depositPct: pct, message: q.message ?? '', notes: q.notes ?? '',
    referral: q.referral_code ?? '',
    items: items.map((i) => ({
      ...newItem(), productId: i.product_id ?? '__other', name: i.name, description: i.description ?? '', date: i.date ?? '', dateTbd: !i.date, time: i.start_time ?? '',
      adults: i.adults, children: i.children, infants: i.infants, perPerson: i.per_person, price: String(i.unit_price_cop), discount: i.discount_cop ? String(i.discount_cop) : '', priceTouched: true, photo: i.photo_url ?? '',
    })),
  }
}

/**
 * «Nueva cotización para este cliente» (desde una cotización vendida o anulada): los datos del cliente viajan a «Nueva venta → Cotizar».
 * Vive en memoria (no en el navegador): se usa una sola vez.
 */
let prefill: Partial<QuoteDraft> | null = null
export const setQuotePrefill = (p: Partial<QuoteDraft>): void => {
  prefill = p
}
export const takeQuotePrefill = (): Partial<QuoteDraft> | null => {
  const p = prefill
  prefill = null
  return p
}
