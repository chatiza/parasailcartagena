import { EXPERIENCES, PAY_METHODS } from '../../src/admin/labels.js'
import { peopleText } from '../../src/admin/format.js'
import { productName, timeOf, type ReportBooking } from '../../src/admin/saleReport.js'
import { clientUnpaidCop, receiverName } from '../../src/admin/settlements/closingReport.js'
import { MASCOTS } from './report-art.js'
import { buildPdf, C, cap, fmt, H, header, IN, M, money, paginate, rowKV, sectionTitle, W, type Canvas, type Item, type Logo } from './report-canvas.js'

/**
 * El PDF de una liquidación para mandárselo al proveedor (Proveedores → Liquidaciones → abrir una → «Descargar PDF»). Dice, en este orden:
 *  · la cuenta: valor neto del proveedor − lo que ya cobró él (o el dueño) − los saldos de los clientes que cobra él ± ajustes = quién le
 *    paga a quién y cuánto; y si está en borrador (por pagar) o ya pagada (cuándo, con qué y la referencia);
 *  · una tabla con una fila por reserva (la misma cuenta, reserva por reserva);
 *  · el detalle de cada reserva: cada pago del cliente con la fecha, el medio, quién lo recibió y la referencia.
 * Es la misma regla de la base (client_unpaid_cop y pay_settlement, migración 20270304000000): Parasail Cartagena solo le debe al proveedor lo que
 * Parasail Cartagena recibió menos su parte. En un borrador las cifras salen con los pagos de HOY (lo mismo que se cobra al marcarla pagada); en una
 * pagada, el total es lo que se pagó.
 */

export interface SettlementRecord {
  id: string
  status: string
  period_from: string
  period_to: string
  commission_total_cop: number
  adjustments_cop: number
  collected_cop?: number | null
  net_cop?: number | null
  total_cop: number
  paid_at: string | null
  payment_method: string | null
  payment_reference: string | null
  experience_id?: string | null
  only_attended?: boolean | null
  provider: { name: string } | null
}
export interface SettlementBooking {
  id: string
  date: string
  experience_id: string
  plan_name?: string | null
  slot_id?: string | null
  start_time?: string | null
  holder_name: string
  adults: number
  children: number
  infants?: number | null
  payable_cop: number | null
  net_paid_cop: number | null
  commission_cop: number | null
  attendance_status: string
  booking_status: string
  provider_collected_cop: number | null
  transfer_in_cop?: number | null
  transfer_out_cop?: number | null
}
export interface SettlementPayment {
  booking_id: string
  kind: string
  status: string
  amount_cop: number
  method: string | null
  received_by: string | null
  occurred_at: string | null
  reference: string | null
}
export interface SettlementAdjustment { amount_cop: number; reason: string; created_at: string }

export interface SettlementRow {
  n: number
  id: string
  code: string
  date: string
  holder: string
  pax: number
  people: string
  attendance: string
  product: string
  time: string
  payable: number
  commission: number
  /** «(2 × $200.000)» cuando el neto se reparte parejo por persona. */
  perPax: string
  /** Una línea por pago, ya escrita: «10 nov · $200.000 · Transferencia · lo recibió Parasail Cartagena · ref. 123». */
  payments: string[]
  transferIn: number
  transferOut: number
  /** Dinero del proveedor que llegó por un traslado de otra actividad (parte de `collected`). */
  byTransfer: number
  /** Lo que el proveedor (o el dueño) ya tiene de esta reserva: lo que le pagó el cliente y lo que le llegó por traslados. */
  collected: number
  /** El saldo que el cliente no le pagó a Parasail Cartagena: lo cobra el proveedor. */
  unpaid: number
  /** Valor neto − ya cobrado − saldo del cliente: positivo, Parasail Cartagena le paga al proveedor; negativo, el proveedor le paga a Parasail Cartagena. */
  owes: number
}

/** Lo que recibió cada uno (Parasail Cartagena, el proveedor, el dueño) de los clientes de estas reservas, por medio de pago. */
export interface ReceivedBy {
  who: 'us' | 'provider' | 'owner'
  name: string
  transfer: number
  cash: number
  /** Nequi, datáfono, Bold, Wompi, otro. */
  other: number
  /** «Bold $1.200.000 · Nequi $100.000». */
  otherDetail: string
  total: number
  /** Cuántos pagos. */
  n: number
  /** Los pagos en efectivo y por otros medios a mano (Nequi, datáfono, otro), con la reserva de cada uno: para saber de dónde sale cada valor. */
  items: { method: string; holder: string; date: string; amount: number }[]
}

export interface SettlementView {
  id: string
  code: string
  provider: string
  /** «Parasail · solo las que asistieron» (vacío si fue de todo). */
  scope: string
  period: string
  status: 'draft' | 'paid' | 'void' | string
  rows: SettlementRow[]
  adjustments: { amount: number; reason: string; when: string }[]
  totals: {
    n: number; pax: number; commission: number; collected: number; unpaid: number; adjustments: number; live: number; net: number; stored: number
    /** Lo que cobró el proveedor, lo que cobró el dueño y el dinero del proveedor que llegó por traslados (las tres partes de `collected`). */
    byProvider: number; byOwner: number; byTransfer: number
  }
  /** Siempre tres: Parasail Cartagena, el proveedor y el dueño (aunque alguno no haya recibido nada). Solo pagos aprobados. */
  received: ReceivedBy[]
  /** Pagos que esperan verificación (no entran en `received`). */
  unverified: number
  /** Reembolsos aprobados a clientes de estas reservas. */
  refunds: number
  /** Saldos traídos de otras actividades menos los pasados a otras (neto). */
  transfersNet: number
  /** «3 dic 2026 · Transferencia · ref. 123» si ya se pagó. */
  paid: string
  generated: string
  fileName: string
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const ATTENDANCE: Record<string, string> = { attended: 'Asistió', no_show: 'No asistió', incident: 'Incidencia operativa', pending: 'Asistencia sin marcar' }

/** Un instante → «10 nov» en hora de Colombia. */
function shortStamp(iso: string | null | undefined, year = false): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const d = new Date(t - 5 * 3_600_000).toISOString()
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}${year ? ` ${d.slice(0, 4)}` : ''}`
}

/** El signo menos del PDF: las fuentes no dibujan «−» (U+2212); la raya corta se ve igual. */
const MINUS = '–'

const longDate = (iso: string): string => fmt(iso, { day: 'numeric', month: 'long', year: 'numeric' })

/** «del 1 al 30 de noviembre de 2026», «del 28 de octubre al 3 de noviembre de 2026», «del 8 de noviembre de 2026». */
export function periodText(from: string, to: string): string {
  if (from === to) return `del ${longDate(from)}`
  if (from.slice(0, 7) === to.slice(0, 7)) return `del ${Number(from.slice(8, 10))} al ${longDate(to)}`
  if (from.slice(0, 4) === to.slice(0, 4)) return `del ${fmt(from, { day: 'numeric', month: 'long' })} al ${longDate(to)}`
  return `del ${longDate(from)} al ${longDate(to)}`
}

const fileSafe = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'Proveedor'

const methodName = (p: SettlementPayment): string => PAY_METHODS[p.method ?? ''] ?? (p.kind === 'online' ? 'Pago en línea' : p.method ?? '')

/** Los datos de la liquidación (como salen de la base) → lo que dice el PDF, ya calculado. `today`: hoy en Colombia (AAAA-MM-DD). */
export function settlementView(d: { settlement: SettlementRecord; bookings: SettlementBooking[]; payments: SettlementPayment[]; adjustments: SettlementAdjustment[] }, today: string): SettlementView {
  const s = d.settlement
  const prov = s.provider?.name?.trim() || 'el proveedor'
  const rows = d.bookings.map((b, i): SettlementRow => {
    const pays = d.payments.filter((p) => p.booking_id === b.id && (p.status === 'approved' || p.status === 'pending_verification'))
    // Lo pagado por el cliente como lo cuenta la base: lo aprobado y los traslados (net_paid) más lo que espera verificación.
    const pending = pays.filter((p) => p.status === 'pending_verification' && p.kind !== 'refund').reduce((n, p) => n + p.amount_cop, 0)
    const paid = (b.net_paid_cop ?? 0) + pending
    const payable = b.payable_cop ?? 0
    const commission = b.commission_cop ?? 0
    const unpaid = clientUnpaidCop(b, paid, today)
    const collected = b.provider_collected_cop ?? 0
    const fromPayments = pays.filter((p) => p.status === 'approved' && p.kind !== 'refund' && (p.received_by === 'provider' || p.received_by === 'owner')).reduce((n, p) => n + p.amount_cop, 0)
    const pax = b.adults + b.children
    return {
      n: i + 1,
      id: b.id,
      code: b.id.slice(0, 8).toUpperCase(),
      date: b.date,
      holder: b.holder_name.trim(),
      pax,
      people: peopleText(b.adults, b.children, b.infants),
      attendance: b.booking_status === 'cancelled' ? 'Cancelada' : ATTENDANCE[b.attendance_status] ?? ATTENDANCE.pending!,
      product: productName({ ...b, slot_id: b.slot_id ?? '' } as unknown as ReportBooking),
      time: timeOf({ ...b, slot_id: b.slot_id ?? '' } as unknown as ReportBooking),
      payable,
      commission,
      perPax: pax > 1 && commission > 0 && commission % pax === 0 ? ` (${pax} × ${money(commission / pax)})` : '',
      payments: pays.map((p) => {
        const bits = [shortStamp(p.occurred_at), p.kind === 'refund' ? `Reembolso ${MINUS}${money(p.amount_cop)}` : money(p.amount_cop), methodName(p)]
        if (p.kind !== 'refund') bits.push(`lo recibió ${receiverName(p.received_by, prov)}`)
        if (p.reference?.trim()) bits.push(`ref. ${p.reference.trim()}`)
        return `${bits.filter(Boolean).join(' · ')}${p.status === 'pending_verification' ? ' (por verificar)' : ''}`
      }),
      transferIn: b.transfer_in_cop ?? 0,
      transferOut: b.transfer_out_cop ?? 0,
      byTransfer: collected - fromPayments,
      collected,
      unpaid,
      owes: commission - collected - unpaid,
    }
  })
  const sum = (f: (r: SettlementRow) => number) => rows.reduce((n, r) => n + f(r), 0)
  const adjustments = d.adjustments.reduce((n, a) => n + a.amount_cop, 0)
  const commission = sum((r) => r.commission)
  const collected = sum((r) => r.collected)
  const unpaid = sum((r) => r.unpaid)
  const live = commission + adjustments - collected - unpaid
  const stored = s.net_cop ?? s.total_cop
  const mine = new Set(d.bookings.map((b) => b.id))
  const bookingOf = new Map(d.bookings.map((b) => [b.id, b]))
  const approved = d.payments.filter((p) => mine.has(p.booking_id) && p.status === 'approved')
  const received = (['us', 'provider', 'owner'] as const).map((who): ReceivedBy => {
    const list = approved.filter((p) => p.kind !== 'refund' && (p.received_by ?? 'us') === who)
    const by = (f: (p: SettlementPayment) => boolean) => list.filter(f).reduce((n, p) => n + p.amount_cop, 0)
    const others = new Map<string, number>()
    for (const p of list) if (p.method !== 'transferencia' && p.method !== 'efectivo') others.set(methodName(p), (others.get(methodName(p)) ?? 0) + p.amount_cop)
    return {
      who,
      name: receiverName(who, prov),
      transfer: by((p) => p.method === 'transferencia'),
      cash: by((p) => p.method === 'efectivo'),
      other: by((p) => p.method !== 'transferencia' && p.method !== 'efectivo'),
      otherDetail: [...others].map(([k, n]) => `${k} ${money(n)}`).join(' · '),
      total: by(() => true),
      n: list.length,
      items: list
        .filter((p) => p.method !== 'transferencia' && p.kind !== 'online')
        .map((p) => ({ method: methodName(p), holder: bookingOf.get(p.booking_id)?.holder_name.trim() ?? '', date: bookingOf.get(p.booking_id)?.date ?? '', amount: p.amount_cop }))
        .sort((a, b) => a.date.localeCompare(b.date) || a.holder.localeCompare(b.holder)),
    }
  })
  const byProvider = received.find((r) => r.who === 'provider')!.total
  const byOwner = received.find((r) => r.who === 'owner')!.total
  const exp = s.experience_id ? EXPERIENCES[s.experience_id] ?? s.experience_id : ''
  const paid = s.status === 'paid'
    ? [shortStamp(s.paid_at, true), PAY_METHODS[s.payment_method ?? ''] ?? s.payment_method ?? '', s.payment_reference ? `ref. ${s.payment_reference}` : ''].filter(Boolean).join(' · ')
    : ''
  return {
    id: s.id,
    code: s.id.slice(0, 8).toUpperCase(),
    provider: prov,
    scope: [exp, s.only_attended ? 'solo las que asistieron' : ''].filter(Boolean).join(' · '),
    period: periodText(s.period_from, s.period_to),
    status: s.status,
    rows,
    adjustments: d.adjustments.map((a) => ({ amount: a.amount_cop, reason: a.reason, when: shortStamp(a.created_at) })),
    totals: { n: rows.length, pax: sum((r) => r.pax), commission, collected, unpaid, adjustments, live, net: s.status === 'paid' ? stored : live, stored, byProvider, byOwner, byTransfer: collected - byProvider - byOwner },
    // «Dueño de la embarcación» solo si de verdad recibió algo (en Parasail no hay dueño aparte: nunca sale una fila en $0).
    received: received.filter((r) => r.who !== 'owner' || r.n > 0),
    unverified: d.payments.filter((p) => mine.has(p.booking_id) && p.status === 'pending_verification' && p.kind !== 'refund').reduce((n, p) => n + p.amount_cop, 0),
    refunds: approved.filter((p) => p.kind === 'refund').reduce((n, p) => n + p.amount_cop, 0),
    transfersNet: sum((r) => r.transferIn - r.transferOut),
    paid,
    generated: longDate(today),
    fileName: `Liquidacion-${fileSafe(prov)}${exp ? `-${fileSafe(exp)}` : ''}-${s.period_from}.pdf`,
  }
}

/* ------------------------------------------------------------------ Dibujo ------------------------------------------------------------------ */

const COVER = 112
const ROW = 25
/** Las columnas de la tabla de reservas (bordes derechos de las cifras). */
const COL = { n: M + 7, date: M + 22, client: M + 56, net: M + 250, collected: M + 312, unpaid: M + 374, owes: W - M - 8 }

const signed = (n: number): string => (n < 0 ? `${MINUS}${money(-n)}` : money(n))
const minus = (n: number): string => (n ? `${MINUS}${money(n)}` : '—')
const shortDay = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`
const weekday = (iso: string): string => fmt(iso, { weekday: 'short' }).replace(/\./g, '')

/** Quién le paga a quién: «Parasail Cartagena le paga a Marine Parasail», «Marine Parasail le pagó a Parasail Cartagena», «A paz y salvo». */
function direction(v: SettlementView, net: number): string {
  const done = v.status === 'paid'
  if (net === 0) return 'A paz y salvo'
  if (net > 0) return `Parasail Cartagena ${done ? 'le pagó' : 'le paga'} a ${v.provider}`
  return `${v.provider} ${done ? 'le pagó' : 'le paga'} a Parasail Cartagena`
}

function cover(c: Canvas, v: SettlementView, logo: Logo): void {
  c.band(COVER, { shift: 140 })
  const lh = 54
  const lw = (logo.width / logo.height) * lh
  c.page.drawImage(logo, { x: M - 4, y: H - 10 - lh, width: lw, height: lh })
  const tx = M + lw + 8
  c.ribbon('LIQUIDACIÓN DE PROVEEDOR', tx, 27, { fill: C.sun })
  c.text(v.provider, tx, 51, { f: c.fonts.brand, size: c.fit(v.provider, c.fonts.brand, 20, W - M - tx, 11), color: C.white, max: W - M - tx })
  c.text(cap(`reservas ${v.period}`), tx, 65, { f: c.fonts.b, size: 8.3, color: C.navyText, max: W - M - tx })
  if (v.scope) c.text(cap(v.scope), tx, 77, { size: 8, color: C.navyText, max: W - M - tx })
}

/** La cuenta: neto − ya cobrado − saldos ± ajustes = quién le paga a quién; y el estado (borrador o pagada). */
function summary(v: SettlementView): Item {
  const t = v.totals
  const lines: [string, string][] = [
    ['Reservas', `${t.n} · ${t.pax} ${t.pax === 1 ? 'pasajero' : 'pasajeros'}`],
    [`Valor neto de ${v.provider}`, money(t.commission)],
    [`Ya cobró ${v.provider}`, minus(t.byProvider)],
  ]
  if (t.byOwner) lines.push(['Ya cobró el dueño', minus(t.byOwner)])
  if (t.byTransfer) lines.push([`${v.provider} ya lo tiene de otras actividades`, signed(-t.byTransfer)])
  lines.push([`Saldos de clientes que cobra ${v.provider}`, minus(t.unpaid)])
  if (t.adjustments) lines.push(['Ajustes autorizados', signed(t.adjustments)])
  const differs = v.status !== 'void' && t.stored !== t.live
  const note = !differs ? '' : v.status === 'paid'
    ? `Se pagó ${signed(t.stored)} con los pagos registrados ese día; con los registrados después, la cuenta da ${signed(t.live)}.`
    : `Cuenta actualizada con los pagos registrados hasta hoy (al crear la liquidación daba ${signed(t.stored)}). Es la que queda al marcarla pagada.`
  // Encabezado (42) + las líneas + el resultado (48) + el estado (15) + la nota, si hay + el margen de abajo.
  const h = 42 + lines.length * 15 + 48 + 15 + (note ? 22 : 0) + 11
  return {
    h: h + 14,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.white })
      c.text('La cuenta', M + 12, top + 21, { f: c.fonts.brand, size: 13, color: C.navy })
      const tag = v.status === 'paid' ? { t: 'PAGADA', fill: C.palm } : v.status === 'void' ? { t: 'ANULADA', fill: C.gray } : { t: 'BORRADOR · POR PAGAR', fill: C.sun }
      c.ribbon(tag.t, W - M - 10, top + 19.5, { fill: tag.fill, color: C.navy, size: 6.2, align: 'right' })
      let y = top + 42
      lines.forEach(([k, val], i) => {
        rowKV(c, M + 12, y, IN - 24, k, val, { line: i < lines.length - 1 })
        y += 15
      })
      // El resultado, grande: quién le paga a quién.
      const by = y + 2
      const bad = t.net < 0
      c.rect(M + 10, by, IN - 20, 46, { fill: bad ? C.badBg : C.cream, stroke: C.navy, sw: 0.9, r: 9 })
      c.text(direction(v, t.net).toUpperCase(), M + 22, by + 19, { f: c.fonts.k, size: 7, color: bad ? C.bad : C.navy, track: 0.5, max: IN - 190 })
      c.text(v.status === 'paid' ? 'Valor pagado' : 'Valor a transferir', M + 22, by + 33, { size: 7, color: C.muted })
      c.text(money(Math.abs(t.net)), W - M - 22, by + 31, { f: c.fonts.brand, size: c.fit(money(Math.abs(t.net)), c.fonts.brand, 22, 160, 12), color: bad ? C.coralStrong : C.navy, align: 'right' })
      y = by + 46 + 15
      const state = v.status === 'paid'
        ? `Pagada${v.paid ? `: ${v.paid}` : ''}.`
        : v.status === 'void' ? 'Esta liquidación fue anulada: no se paga.' : 'Borrador para revisar: aún no se ha pagado.'
      c.text(state, M + 12, y, { f: c.fonts.b, size: 7.6, color: C.ink, max: IN - 24 })
      if (note) c.para(note, M + 12, y + 12, IN - 24, { size: 6.8, color: C.muted, lh: 8.6, maxLines: 2 })
    },
  }
}

/** Columnas del cuadro «Lo que recibió cada uno» (bordes derechos de las cifras). */
const RCOL = { who: M + 12, transfer: M + 205, cash: M + 275, other: M + 345, total: W - M - 12 }

/**
 * Lo que recibió cada uno de los clientes de estas reservas (Parasail Cartagena, el proveedor y el dueño), por transferencia, efectivo y otros medios;
 * debajo, el saldo de los clientes que cobra el proveedor y lo que no entra en el cuadro (por verificar, reembolsos, traslados).
 */
function receivedBlock(v: SettlementView): Item {
  const RH = 27
  const notes: string[] = []
  const t = v.totals
  if (t.unpaid) notes.push(`Saldo de los clientes que no está registrado (lo cobra ${v.provider}): ${money(t.unpaid)}.`)
  if (v.unverified) notes.push(`Pagos por verificar, no incluidos en el cuadro: ${money(v.unverified)}.`)
  if (v.refunds) notes.push(`Reembolsos a clientes: ${MINUS}${money(v.refunds)}.`)
  if (v.transfersNet) notes.push(`Saldos ${v.transfersNet > 0 ? 'traídos de' : 'pasados a'} otras actividades: ${money(Math.abs(v.transfersNet))}.`)
  // De qué reserva sale cada pago en efectivo (o Nequi, datáfono…): hasta 10; el resto está en el detalle de cada reserva.
  const items = v.received.flatMap((r) => r.items.map((i) => ({ ...i, who: r.name })))
  const shown = items.slice(0, 10)
  const itemsH = items.length ? 14 + shown.length * 11 + (items.length > shown.length ? 11 : 0) + 4 : 0
  const h = 58 + v.received.length * RH + 22 + itemsH + notes.length * 11 + 10
  return {
    h: h + 14,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.white })
      c.text('Lo que recibió cada uno', M + 12, top + 21, { f: c.fonts.brand, size: 13, color: C.navy })
      c.text('Pagos de los clientes de estas reservas, por medio de pago', M + 12, top + 33, { size: 7, color: C.muted, max: IN - 24 })
      const by = top + 40
      c.rect(M + 8, by, IN - 16, 16, { fill: C.navy, r: 8 })
      const hd = (s: string, x: number, align: 'left' | 'right' = 'right') => c.text(s, x, by + 10.5, { f: c.fonts.k, size: 5.8, color: C.white, track: 0.4, align })
      hd('QUIÉN', RCOL.who, 'left')
      hd('TRANSFERENCIA', RCOL.transfer)
      hd('EFECTIVO', RCOL.cash)
      hd('OTROS', RCOL.other)
      hd('TOTAL', RCOL.total)
      const cell = (n: number, x: number, base: number) => c.text(n ? money(n) : '—', x, base, { f: c.fonts.b, size: 7.8, color: n ? C.ink : C.gray, align: 'right' })
      let y = by + 16
      for (const r of v.received) {
        const l1 = y + 12
        c.text(r.name, RCOL.who, l1, { f: c.fonts.xb, size: 8.4, color: C.navy, max: RCOL.transfer - RCOL.who - 70 })
        const sub = r.n ? `${r.n} ${r.n === 1 ? 'pago' : 'pagos'}${r.otherDetail ? ` · ${r.otherDetail}` : ''}` : 'No recibió pagos'
        c.text(sub, RCOL.who, l1 + 9.5, { size: 6.2, color: C.muted, max: IN - 24 })
        cell(r.transfer, RCOL.transfer, l1)
        cell(r.cash, RCOL.cash, l1)
        cell(r.other, RCOL.other, l1)
        c.text(money(r.total), RCOL.total, l1, { f: c.fonts.k, size: 8.2, color: r.total ? C.navy : C.gray, align: 'right' })
        c.line(M + 10, y + RH, W - M - 10, y + RH, C.line, 0.5)
        y += RH
      }
      const sumOf = (f: (r: ReceivedBy) => number) => v.received.reduce((n, r) => n + f(r), 0)
      c.line(M + 10, y, W - M - 10, y, C.navy, 1)
      const base = y + 14
      c.text('Total recibido', RCOL.who, base, { f: c.fonts.k, size: 7.8, color: C.navy })
      c.text(money(sumOf((r) => r.transfer)), RCOL.transfer, base, { f: c.fonts.xb, size: 7.8, align: 'right' })
      c.text(money(sumOf((r) => r.cash)), RCOL.cash, base, { f: c.fonts.xb, size: 7.8, align: 'right' })
      c.text(money(sumOf((r) => r.other)), RCOL.other, base, { f: c.fonts.xb, size: 7.8, align: 'right' })
      c.text(money(sumOf((r) => r.total)), RCOL.total, base, { f: c.fonts.brand, size: 9.5, color: C.navy, align: 'right' })
      let ny = base + 18
      if (items.length) {
        c.text('Efectivo y otros pagos a mano, de qué reserva es cada uno:', M + 12, ny, { f: c.fonts.xb, size: 7.2, color: C.navy, max: IN - 24 })
        ny += 12
        for (const i of shown) {
          c.circle(M + 15, ny - 2.6, 1.4, { fill: C.coral })
          c.text(`${i.who} · ${i.method} ${money(i.amount)} · ${i.holder}${i.date ? `, reserva del ${shortDay(i.date)}` : ''}`, M + 21, ny, { size: 7, color: C.ink, max: IN - 33 })
          ny += 11
        }
        if (items.length > shown.length) {
          c.text(`y ${items.length - shown.length} más: están en «Detalle de cada reserva».`, M + 21, ny, { size: 6.8, color: C.muted, max: IN - 33 })
          ny += 11
        }
        ny += 4
      }
      for (const n of notes) {
        c.text(n, M + 12, ny, { size: 6.9, color: C.ink, max: IN - 24 })
        ny += 11
      }
    },
  }
}

/** Cómo se calcula, en una frase, para que el proveedor pueda revisar cada fila. */
function howTo(v: SettlementView): Item {
  return {
    h: 40,
    draw: (c, top) => {
      c.para(
        `Por cada reserva: el valor neto de ${v.provider}, menos lo que el cliente ya le pagó a ${v.provider}, menos el saldo que el cliente no le pagó a Parasail Cartagena (ese saldo lo cobra ${v.provider}). Así Parasail Cartagena solo transfiere lo que recibió menos su parte. Si el resultado es negativo, ${v.provider} le paga la diferencia a Parasail Cartagena.`,
        M + 2, top + 8, IN - 4, { size: 7, color: C.muted, lh: 9 },
      )
    },
  }
}

/** La tabla: una fila por reserva con la misma cuenta. Se parte entre páginas si hace falta. */
function table(v: SettlementView): Item {
  const head = (c: Canvas, top: number, continued: boolean): number => {
    const y = sectionTitle(c, continued ? 'Reservas (continúa)' : 'Reservas', null, top + 14, C.sea) + 6
    c.rect(M, y, IN, 16, { fill: C.navy, r: 8 })
    const hd = (s: string, x: number, align: 'left' | 'right' = 'right') => c.text(s, x, y + 10.5, { f: c.fonts.k, size: 5.8, color: C.white, track: 0.4, align })
    hd('#', COL.n, 'left')
    hd('FECHA', COL.date, 'left')
    hd('CLIENTE', COL.client, 'left')
    hd('NETO', COL.net)
    hd('YA COBRÓ', COL.collected)
    hd('SALDO CLIENTE', COL.unpaid)
    hd('A PAGAR', COL.owes)
    return y + 16
  }
  const rows = v.rows.map((r) => (c: Canvas, y: number) => {
    const l1 = y + 11
    const l2 = y + 20
    c.text(String(r.n), COL.n, l1, { f: c.fonts.b, size: 7, color: C.muted })
    c.text(shortDay(r.date), COL.date, l1, { f: c.fonts.xb, size: 7.6, color: C.navy })
    c.text(weekday(r.date), COL.date, l2, { size: 6.3, color: C.muted })
    c.text(r.holder, COL.client, l1, { f: c.fonts.xb, size: 7.6, max: COL.net - COL.client - 50 })
    c.text(`${r.pax} pax · ${r.attendance}`, COL.client, l2, { size: 6.3, color: C.muted, max: COL.net - COL.client - 50 })
    c.text(money(r.commission), COL.net, l1, { f: c.fonts.b, size: 7.6, align: 'right' })
    c.text(minus(r.collected), COL.collected, l1, { f: c.fonts.b, size: 7.6, color: r.collected ? C.ink : C.gray, align: 'right' })
    c.text(minus(r.unpaid), COL.unpaid, l1, { f: c.fonts.b, size: 7.6, color: r.unpaid ? C.ink : C.gray, align: 'right' })
    c.text(signed(r.owes), COL.owes, l1, { f: c.fonts.k, size: 7.8, color: r.owes < 0 ? C.coralStrong : C.navy, align: 'right' })
    c.line(M, y + ROW, W - M, y + ROW, C.line, 0.5)
  })
  const t = v.totals
  return {
    headH: 46,
    head,
    rowH: ROW,
    rows,
    tailH: t.adjustments ? 44 : 28,
    tail: (c, y) => {
      c.line(M, y, W - M, y, C.navy, 1.1)
      const base = y + 14
      c.text(`Total · ${t.n} ${t.n === 1 ? 'reserva' : 'reservas'}`, COL.date, base, { f: c.fonts.k, size: 7.8, color: C.navy })
      c.text(money(t.commission), COL.net, base, { f: c.fonts.xb, size: 7.6, align: 'right' })
      c.text(minus(t.collected), COL.collected, base, { f: c.fonts.xb, size: 7.6, align: 'right' })
      c.text(minus(t.unpaid), COL.unpaid, base, { f: c.fonts.xb, size: 7.6, align: 'right' })
      const rowsNet = t.commission - t.collected - t.unpaid
      c.text(signed(rowsNet), COL.owes, base, { f: c.fonts.k, size: 9, color: rowsNet < 0 ? C.coralStrong : C.navy, align: 'right' })
      if (t.adjustments) {
        c.text('Con los ajustes autorizados', COL.date, base + 15, { f: c.fonts.b, size: 7.2, color: C.muted })
        c.text(signed(t.live), COL.owes, base + 15, { f: c.fonts.k, size: 9, color: t.live < 0 ? C.coralStrong : C.navy, align: 'right' })
      }
    },
  }
}

/** El detalle de cada reserva: los pagos (con quién los recibió y la referencia) y la cuenta de esa reserva. */
function details(v: SettlementView): Item[] {
  const LH = 10.5
  return v.rows.map((r, i) => {
    const extra: string[] = [...r.payments]
    if (!r.payments.length && !r.transferIn) extra.push('Sin pagos registrados')
    if (r.transferIn) extra.push(`Saldo traído de otra actividad: ${money(r.transferIn)}`)
    if (r.transferOut) extra.push(`Pasado a otra actividad: ${MINUS}${money(r.transferOut)}`)
    if (r.byTransfer) extra.push(`${v.provider} ya lo tiene de otra actividad: ${signed(r.byTransfer)}`)
    if (r.unpaid) extra.push(`Saldo del cliente: ${money(r.unpaid)} · lo cobra ${v.provider}`)
    const first = i === 0
    const titleH = first ? 30 : 0
    const h = titleH + 40 + extra.length * LH + 22
    return {
      h,
      draw: (c: Canvas, top: number) => {
        let y = top
        if (first) y = sectionTitle(c, 'Detalle de cada reserva', null, top + 14, C.coral) + 10
        const result = r.owes === 0 ? 'A PAZ Y SALVO' : r.owes > 0 ? `PARASAIL CARTAGENA LE PAGA ${money(r.owes)}` : `${v.provider.toUpperCase()} LE PAGA ${money(-r.owes)}`
        const tone = r.owes < 0 ? { fg: C.bad, bg: C.badBg } : r.owes === 0 ? { fg: C.good, bg: C.goodBg } : { fg: C.navy, bg: C.neutralBg }
        const bw = c.badge(result, W - M, y + 11, tone, 'right', 6)
        c.text(`${r.n}. ${cap(weekday(r.date))} ${shortDay(r.date)} · ${r.holder}`, M, y + 11, { f: c.fonts.xb, size: 8.6, color: C.navy, max: IN - bw - 10 })
        c.text([r.product, r.time, r.people, r.attendance, `Reserva ${r.code}`].filter(Boolean).join(' · '), M, y + 23, { size: 6.8, color: C.muted, max: IN })
        c.text(`Valor de la reserva: ${money(r.payable)} · Neto de ${v.provider}: ${money(r.commission)}${r.perPax}`, M, y + 35, { f: c.fonts.b, size: 7.2, max: IN })
        let ly = y + 47
        for (const line of extra) {
          c.circle(M + 4, ly - 2.6, 1.4, { fill: C.ocean })
          c.text(line, M + 10, ly, { size: 7, max: IN - 10 })
          ly += LH
        }
        const parts = [money(r.commission)]
        if (r.collected) parts.push(`${MINUS} ${money(r.collected)} ya cobrado`)
        if (r.unpaid) parts.push(`${MINUS} ${money(r.unpaid)} de saldo`)
        const res = r.owes === 0 ? 'nadie le debe a nadie' : r.owes > 0 ? `Parasail Cartagena le paga ${money(r.owes)}` : `${v.provider} le paga ${money(-r.owes)}`
        c.text(`Cuenta: ${parts.join(' ')} = ${res}`, M, ly + 2, { f: c.fonts.xb, size: 7.2, color: r.owes < 0 ? C.coralStrong : C.navy, max: IN })
        c.line(M, ly + 11, W - M, ly + 11, C.light, 0.7)
      },
    }
  })
}

function adjustmentsBlock(v: SettlementView): Item[] {
  if (!v.adjustments.length) return []
  return [{
    h: 36 + v.adjustments.length * 13,
    draw: (c, top) => {
      let y = sectionTitle(c, 'Ajustes autorizados', null, top + 14, C.sun) + 12
      for (const a of v.adjustments) {
        rowKV(c, M, y, IN, `${a.when ? `${a.when} · ` : ''}${a.reason}`, signed(a.amount), { line: true })
        y += 13
      }
    },
  }]
}

function closing(v: SettlementView): Item {
  return {
    h: 70,
    draw: (c, top) => {
      const t = top + 12
      c.sticker(M, t, IN, 50, { fill: C.cream })
      c.art(MASCOTS.paracaidas, M + 10, t + 12, 34)
      c.para(
        `Liquidación ${v.code} · generada el ${v.generated} desde el panel de Parasail Cartagena. Si algún pago o reserva no coincide, escríbanos con el número de la reserva y lo revisamos.`,
        M + 54, t + 20, IN - 66, { size: 7, color: C.ink, lh: 9, maxLines: 3 },
      )
    },
  }
}

/** El PDF de la liquidación (formato celular, como los demás reportes de Parasail Cartagena). */
export function renderSettlementPdf(v: SettlementView): Promise<Uint8Array> {
  // Primero lo que recibió cada uno; enseguida la cuenta, que termina en lo que se debe (lo más importante), y después el detalle.
  const list: Item[] = [receivedBlock(v), summary(v), howTo(v), table(v), ...details(v), ...adjustmentsBlock(v), closing(v)]
  const pages = paginate(list, COVER + 12, 96)
  const sub = [v.scope, `Reservas ${v.period}`].filter(Boolean).join(' · ')
  return buildPdf({
    title: `Liquidación ${v.provider} · ${v.period}`,
    footer: `Liquidación ${v.provider} · ${v.code}`,
    pages: pages.map((items, i) => (c: Canvas, logo: Logo) => {
      if (i === 0) cover(c, v, logo)
      else header(c, `Liquidación · ${v.provider}`, cap(sub), MASCOTS.simbolo, 70)
      for (const { piece, top } of items) piece.draw(c, top)
    }),
  })
}
