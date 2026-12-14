import { useState } from 'react'
import { ArrowRightLeft, Ban, Banknote, CalendarX2, CloudRain, CalendarDays, ClipboardCheck, CreditCard, History, Mail, MapPin, MessageCircle, Pencil, RefreshCw, Trash2, Truck, Undo2, Users, Wallet, type LucideIcon } from 'lucide-react'
import { useAdmin } from '../context'
import { CopyReportButton } from '../CopyReport'
import { useAction, useQuery } from '../hooks'
import { api } from '../api'
import { APPROVAL, ATTENDANCE, BOOKING_STATUS, CANCEL_CATEGORY, CHANGE_KINDS, COMMISSION_STATUS, LEDGER_KIND, LEDGER_STATUS, PAY_METHODS, PAYMENT_STATUS, SALE_CHANNEL, SLOTS, SOURCES, SLOT_TIME, expLabel } from '../labels'
import { day, documentText, money, peopleText, stamp, timeLabel, todayIso } from '../format'
import { ChatLink } from '../ChatLink'
import { SendChat } from '../SendChat'
import { CancelActivityModal, ClassifyCancelModal, TransferBalanceModal, TransfersList, type Transfer } from '../Cancellation'
import { auditSummary, type AuditRow } from '../audit'
import { changeTimeText, rescheduleMessage } from '../rescheduleMessage'
import { AttendanceBar, ChangeModal, OperatorLossModal, ConfirmBoldPaymentModal, DeleteBookingsModal, EditBookingModal, ManualPaymentModal, ModalFooter, ReasonModal, RefundModal } from '../Actions'
import { Button, ChannelBadge, ErrorState, Field, Loading, Modal, Notice, StatusBadge, TextArea, TextInput } from '../ui'
import { useApprovePayment } from '../PaymentApproval'
import { ReceivedByChangeModal } from '../ReceivedByChange'
import { PaymentCorrectionModal, canCorrectPayment } from '../PaymentCorrection'
import { LodgingModal } from '../LodgingChange'
import { receiverLabel, receiverTone } from '../receivedBy'
import { FulfillmentSection, type Assignment } from '../AltOperator'
import { clientUnpaidCop } from '../settlements/closingReport'

interface Full {
  id: string; created_at: string; date: string; slot_id: string; experience_id: string; pax: number; adults: number; children: number; infants?: number
  holder_name: string; holder_email: string; holder_phone: string; holder_document?: string | null; lodging: string
  source?: string; sale_channel?: string; plan_name?: string | null; hotel_name?: string | null; check_out?: string | null; start_time?: string | null
  booking_status: string; attendance_status: string; payment_status: string; online_status: string
  total_cop: number; discount_cop: number; payable_cop: number; unit_price_cop: number | null; deposit_cop: number
  received_cop: number; refunded_cop: number; net_paid_cop: number; unverified_cop: number; balance_due_cop: number
  original_date: string | null; reschedule_count: number; cancel_reason: string | null; notes: string | null
  us_collected_cop?: number; provider_collected_cop?: number; provider_net_cop?: number | null
  provider_id: string | null; provider_name: string | null; advisor_id: string | null; advisor_name: string | null
  commission_cop: number | null; commission_rule: { kind?: string; percent_bp?: number; amount_cop?: number; experience_id?: string | null; reason?: string; source?: string } | null
  commission_status: string; settlement_id: string | null; origin: string; bold_payment_id: string | null
  // Cancelación con motivo y traslados de saldo (sin la migración 20270220000000 no llegan)
  cancel_category?: string | null; cancel_provider_id?: string | null; cancel_provider_name?: string | null
  transfer_in_cop?: number; transfer_out_cop?: number; transfer_value_cop?: number
}
interface Pay { id: string; kind: string; status: string; amount_cop: number; method: string | null; provider_txn_id: string | null; reference: string | null; occurred_at: string; verification_result: string | null; error: string | null; note: string | null; received_by?: string; reported_by_name?: string | null; verified_by_name?: string | null }
interface Chg { id: string; kind: string; reason: string; reported_at: string; original_date: string | null; new_date: string | null; original_slot_id?: string | null; new_slot_id?: string | null; original_start_time?: string | null; new_start_time?: string | null; approval_status: string; admin_comment: string | null; reported_by_name?: string | null; decided_by_name?: string | null; decided_at: string | null }
/** «Perdida por el operador»: la venta se cayó porque el operador no la reportó a tiempo (sin cupo). */
interface OperatorLoss { provider_name: string; reason: string; marked_at: string; was_cancelled: boolean }
interface Detail { booking: Full; payments: Pay[]; changes: Chg[]; audit: AuditRow[]; operator_loss?: OperatorLoss | null; transfers?: Transfer[]; assignments?: Assignment[] }

const ruleText = (r: Full['commission_rule']): string => {
  if (!r) return 'Sin regla aplicada'
  if (r.kind === 'percent_of_sale') return `${(r.percent_bp ?? 0) / 100} % del valor de la reserva (regla anterior)`
  const from = r.source === 'product' ? ' (valor del producto)' : ''
  if (r.kind === 'fixed_per_pax') return `${money(r.amount_cop)} netos por pasajero${from}`
  if (r.kind === 'fixed_per_booking') return `${money(r.amount_cop)} netos por reserva${from}`
  if (r.kind === 'manual_override') return `Ajuste manual: ${r.reason ?? ''}`
  return '—'
}

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
    <dt className="text-slate-500">{k}</dt>
    <dd className="text-right font-medium text-slate-900">{v}</dd>
  </div>
)
/** Botón de la fila de acciones: en el celular, dos por fila (el que queda solo ocupa la fila entera); desde 640 px, su ancho natural. */
const HALF = 'flex-[1_1_40%] sm:flex-none'

/** Bloque con título e icono: separa visualmente cada tema de la ficha. */
const Section = ({ icon: Icon, title, count, children }: { icon: LucideIcon; title: string; count?: number; children: React.ReactNode }) => (
  <section className="rounded-2xl bg-white p-4 ring-1 ring-sea/30">
    <h3 className="mb-2 flex items-center gap-2 font-brand text-base leading-tight text-navy">
      <Icon className="size-4 shrink-0 text-deep" aria-hidden /> {title}
      {count ? <span className="rounded-full bg-sky-50 px-2 py-0.5 font-sans text-xs font-bold text-deep">{count}</span> : null}
    </h3>
    {children}
  </section>
)

/** Fijar a mano lo que se le paga al proveedor por una reserva (cuando no había un valor vigente ese día, o para corregirlo). Queda en el historial con su motivo. */
function ProviderValueModal({ id, name, provider, current, onClose, onDone }: { id: string; name: string; provider: string; current: number | null; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(current === null ? '' : String(current))
  const [reason, setReason] = useState('')
  const n = Number(amount.replace(/\D/g, ''))
  const valid = amount.trim() !== '' && Number.isFinite(n) && n >= 0 && reason.trim().length >= 5
  const save = useAction(async () => {
    await api.rpc('set_booking_commission', { p_id: id, p_amount: n, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  return (
    <Modal title="Valor a pagar al proveedor" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) void save.run() }}>
        <p className="text-sm text-slate-700">Lo que se le paga a <b>{provider}</b> por la reserva de <b>{name}</b>, en total (no por persona). Solo cambia esta reserva.</p>
        <Field label="Valor a pagar (COP)" hint={amount && Number.isFinite(n) ? money(n) : 'Total de la reserva. Ej.: 2 personas a $ 200.000 = 400000.'}>
          {(fid) => <TextInput id={fid} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} placeholder="400000" autoFocus />}
        </Field>
        <Field label="Motivo" hint="Queda en el historial. Mínimo 5 letras.">
          {(fid) => <TextArea id={fid} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: la tarifa del parasail empezó a regir un día después" />}
        </Field>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <ModalFooter><Button onClick={onClose}>Volver</Button><Button type="submit" variant="primary" busy={save.busy} disabled={!valid}>Guardar</Button></ModalFooter>
      </form>
    </Modal>
  )
}

export default function BookingDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { me } = useAdmin()
  const q = useQuery<Detail>(`bookings/${id}`)
  const [wasDeleted, setWasDeleted] = useState(false)
  const [modal, setModal] = useState<'edit' | 'pay' | 'refund' | 'change' | 'cancel' | 'delete' | 'bold' | 'value' | 'operator' | 'unoperator' | 'hotel' | 'classify' | 'transfer' | null>(null)
  const [voiding, setVoiding] = useState<Transfer | null>(null)
  const [allAudit, setAllAudit] = useState(false) // el historial empieza resumido (solo el último movimiento)
  const done = () => {
    q.reload()
    onChanged()
  }
  const decide = useAction(async (changeId: string, approve: boolean, comment?: string) => {
    await api.rpc('decide_change', { p_id: changeId, p_approve: approve, ...(comment ? { p_comment: comment } : {}) })
    done()
  })
  const verify = useAction(async (payId: string, approve: boolean, comment?: string) => {
    await api.rpc('verify_payment', { p_id: payId, p_approve: approve, ...(comment ? { p_comment: comment } : {}) })
    done()
  })
  // Aprobar: si el pago deja la reserva pagada, antes pregunta si el cliente recibe el «pago recibido».
  const approval = useApprovePayment(done)
  const [rejecting, setRejecting] = useState<{ kind: 'change' | 'payment'; id: string } | null>(null)
  const [recv, setRecv] = useState<Pay | null>(null)
  const [methodPay, setMethodPay] = useState<Pay | null>(null)
  const d = q.data
  const b = d?.booking
  // Pasarela del cobro en línea de esta reserva (su registro en el libro de pagos dice cuál): Bold o Wompi.
  const gatewayName = d?.payments.some((p) => p.kind === 'online' && p.method === 'wompi') ? 'Wompi' : 'Bold'
  const cancelled = b?.booking_status === 'cancelled'
  const autoCancelled = (b?.cancel_reason ?? '').startsWith('auto:')
  const transfers = d?.transfers ?? []
  const transferOut = b?.transfer_out_cop ?? 0
  const transferIn = b?.transfer_in_cop ?? 0
  // Se traslada dinero de una actividad cancelada con su motivo y con algo pagado (la base revisa de nuevo cuánto y a dónde).
  const canTransfer = !!b && cancelled && !!b.cancel_category && b.net_paid_cop > 0
  // Parasail Cartagena solo le debe al proveedor lo que recibió menos su parte: el saldo que el cliente no le pagó a Parasail Cartagena (actividad ya pasada,
  // el cliente no faltó) lo cobra el proveedor y se descuenta (misma regla que la base, 20270304000000).
  const unpaidToProvider = b?.provider_id ? clientUnpaidCop(b, b.net_paid_cop + b.unverified_cop) : 0
  const providerNet = b?.provider_net_cop === null || b?.provider_net_cop === undefined ? null : b.provider_net_cop - unpaidToProvider

  return (
    <Modal title={b ? b.holder_name : 'Reserva'} onClose={onClose} drawer>
      {q.loading && <Loading rows={8} />}
      {q.error && !d && <ErrorState message={q.error.message} onRetry={q.reload} />}
      {b && d && (
        <div className="space-y-4 pb-4">
          {['confirmed', 'rescheduled', 'reschedule_requested', 'completed'].includes(b.booking_status) && (
            <CopyReportButton ids={[b.id]} document={b.holder_document} />
          )}
          {/* Resumen: qué, cuándo, para quién y cómo va el cobro */}
          <div className="rounded-3xl bg-gradient-to-br from-sky-50 via-white to-white p-4 ring-1 ring-sea/40">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge dict={BOOKING_STATUS} value={b.booking_status} />
              <StatusBadge dict={PAYMENT_STATUS} value={b.payment_status} />
              {/* Como en la lista: la asistencia «Pendiente» de una actividad futura no dice nada (se marca abajo, en «Asistencia»). */}
              {(b.attendance_status !== 'pending' || b.date <= todayIso()) && <StatusBadge dict={ATTENDANCE} value={b.attendance_status} />}
              <ChannelBadge value={b.sale_channel} origin={b.origin} />
            </div>
            <p className="mt-3 font-brand text-xl leading-tight text-navy">{expLabel(b.experience_id, b.plan_name, b.hotel_name)}</p>
            <ul className="mt-2 space-y-1 text-sm font-medium text-slate-700">
              <li className="flex flex-wrap items-center gap-x-2"><CalendarDays className="size-4 shrink-0 text-deep" aria-hidden /> {day(b.date)}{b.check_out ? ` → ${day(b.check_out)}` : ''}{b.slot_id !== 'manual' && <span className="text-slate-500"> · {SLOTS[b.slot_id] ?? b.slot_id} {SLOT_TIME[b.experience_id]?.[b.slot_id] ?? ''}</span>}{b.slot_id === 'manual' && b.start_time && <span className="text-slate-500"> · {timeLabel(b.start_time)}</span>}{b.reschedule_count > 0 && <span className="ml-1.5 rounded-full bg-lagoon/30 px-1.5 text-xs font-bold text-navy">(reprog.)</span>}</li>
              <li className="flex items-center gap-2"><Users className="size-4 shrink-0 text-deep" aria-hidden /> {peopleText(b.adults, b.children, b.infants)}</li>
              {(b.lodging || !cancelled) && (
                <li className="flex flex-wrap items-center gap-x-2">
                  <MapPin className="size-4 shrink-0 text-deep" aria-hidden /> {b.lodging || <span className="font-semibold text-amber-700">Sin hotel registrado</span>}
                  {!cancelled && <button type="button" onClick={() => setModal('hotel')} className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-xs font-extrabold text-deep underline hover:bg-sea-50"><Pencil className="size-3.5" aria-hidden /> {b.lodging ? 'Cambiar hotel' : 'Agregar hotel'}</button>}
                </li>
              )}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <ChatLink phone={b.holder_phone} name={b.holder_name} label={`Escribirle a ${b.holder_name}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"><MessageCircle className="size-4" aria-hidden /> {b.holder_phone}</ChatLink>
              {b.reschedule_count > 0 && !cancelled && (
                <SendChat kind="booking" id={b.id} phone={b.holder_phone} name={b.holder_name} text={rescheduleMessage(b)} label="Avisar el cambio" className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-sm font-bold text-white hover:bg-emerald-700"><MessageCircle className="size-4" aria-hidden /> Avisar el cambio</SendChat>
              )}
              {b.holder_email && <a href={`mailto:${b.holder_email}`} className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-sea-50"><Mail className="size-4 shrink-0" aria-hidden /> <span className="truncate">{b.holder_email}</span></a>}
            </div>
          </div>

          {d.operator_loss && (
            <div className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-300">
              <p className="flex items-center gap-2 font-brand text-base text-amber-900"><CalendarX2 className="size-4 shrink-0" aria-hidden /> Perdida por el operador · {d.operator_loss.provider_name}</p>
              <p className="mt-1 text-sm text-amber-900">{d.operator_loss.reason}</p>
              <p className="mt-1 text-xs text-amber-800">Marcada el {stamp(d.operator_loss.marked_at)}. El cierre del asesor estuvo bien: en el cierre del mes cuenta aparte, como venta perdida por el operador.</p>
              {d.booking.net_paid_cop > 0 && <p className="mt-1 text-xs font-bold text-amber-900">El cliente tiene {money(d.booking.net_paid_cop)} pagados: si se le devuelve, registra el reembolso.</p>}
              <Button small className="mt-2" onClick={() => setModal('unoperator')}>Quitar la marca</Button>
            </div>
          )}

          {/* Actividad no realizada: su motivo y qué pasó con el dinero. Sin motivo, se pide registrarlo (no desaparece de los reportes). */}
          {cancelled && !autoCancelled && (
            <div className="rounded-2xl bg-sky-50 p-4 ring-1 ring-sea/40">
              <p className="flex items-center gap-2 font-brand text-base text-navy"><CloudRain className="size-4 shrink-0" aria-hidden /> {b.cancel_category ? CANCEL_CATEGORY[b.cancel_category]?.label : 'Cancelada sin motivo clasificado'}</p>
              {b.cancel_category && b.cancel_provider_name && <p className="mt-1 text-sm text-slate-700">Operador: <b>{b.cancel_provider_name}</b></p>}
              <p className="mt-1 text-xs text-slate-600">
                Venta original {money(b.payable_cop)}{transferOut > 0 ? <> · trasladado a otra actividad <b>{money(transferOut)}</b></> : null}{b.refunded_cop - transferOut > 0 ? <> · reembolsado {money(b.refunded_cop - transferOut)}</> : null}{b.net_paid_cop > 0 ? <> · <b>pagado sin usar {money(b.net_paid_cop)}</b></> : null}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {canTransfer && <Button small variant="primary" onClick={() => setModal('transfer')}><ArrowRightLeft className="size-4" aria-hidden /> Trasladar saldo a otra actividad</Button>}
                <Button small onClick={() => setModal('classify')}>{b.cancel_category ? 'Cambiar motivo' : 'Registrar motivo'}</Button>
              </div>
              {!b.cancel_category && b.net_paid_cop > 0 && <p className="mt-2 text-xs font-bold text-slate-700">Para trasladar el dinero a otra actividad, primero registra el motivo.</p>}
            </div>
          )}

          {/* Cobro de un vistazo */}
          <div>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-2xl bg-white p-3 ring-1 ring-sea/30"><dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Valor</dt><dd className="mt-1 text-base font-bold tabular-nums text-ink sm:text-lg">{money(b.payable_cop)}</dd>{(b.transfer_value_cop ?? 0) > 0 && <dd className="text-[11px] font-medium text-slate-500">original {money(b.payable_cop - (b.transfer_value_cop ?? 0))}</dd>}</div>
              <div className="rounded-2xl bg-white p-3 ring-1 ring-sea/30"><dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Pagado</dt><dd className="mt-1 text-base font-bold tabular-nums text-emerald-700 sm:text-lg">{money(b.net_paid_cop)}</dd></div>
              <div className={`rounded-2xl p-3 ring-1 ${b.balance_due_cop > 0 ? 'bg-amber-50 ring-amber-200' : 'bg-emerald-50 ring-emerald-200'}`}><dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Saldo</dt><dd className={`mt-1 text-base font-bold tabular-nums sm:text-lg ${b.balance_due_cop > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>{money(b.balance_due_cop)}</dd></div>
            </dl>
            {transferIn > 0 && <div className="mt-2"><Notice>Incluye <b>{money(transferIn)}</b> trasladados de otra actividad del cliente que no se realizó (no es un pago nuevo).</Notice></div>}
            {b.unverified_cop > 0 && <div className="mt-2"><Notice tone="warning">Hay <b>{money(b.unverified_cop)}</b> por verificar: no cuenta como pagado hasta que se apruebe.</Notice></div>}
          </div>

          {/* Acciones: la principal destacada; las delicadas, al final */}
          {/* En el celular: la principal a todo el ancho y las demás de a dos (la que queda sola ocupa la fila). */}
          <div className="flex flex-wrap gap-2">
            {!cancelled && <Button variant="primary" className="basis-full sm:basis-auto" onClick={() => setModal('pay')}><Banknote className="size-4" aria-hidden /> Registrar pago</Button>}
            <Button className={HALF} onClick={() => setModal('edit')}><Pencil className="size-4" aria-hidden /> Editar</Button>
            <Button className={HALF} onClick={() => setModal('change')}><RefreshCw className="size-4" aria-hidden /> Novedad</Button>
            {b.net_paid_cop > 0 && <Button className={HALF} onClick={() => setModal('refund')}><Undo2 className="size-4" aria-hidden /> Reembolso</Button>}
            {me.role === 'admin' && !cancelled && (b.online_status === 'pending_payment' || b.online_status === 'expired' || b.online_status === 'payment_failed') && <Button className={HALF} onClick={() => setModal('bold')}><CreditCard className="size-4" aria-hidden /> Confirmar pago de {gatewayName}</Button>}
          </div>

          {(b.attendance_status !== 'pending' || !cancelled) && (
            <Section icon={ClipboardCheck} title="Asistencia">
              {!cancelled ? <AttendanceBar bookingId={b.id} current={b.attendance_status} isAdmin onDone={done} /> : <p className="text-sm text-slate-500">La reserva está cancelada.</p>}
            </Section>
          )}

          <Section icon={CalendarDays} title="Detalle de la reserva">
            <dl className="divide-y divide-slate-100">
              <Row k="Registrada" v={stamp(b.created_at)} />
              {b.holder_document && <Row k="Documento del cliente" v={documentText(b.holder_document)} />}
              <Row k="Canal" v={b.sale_channel && b.sale_channel !== 'web' ? `Venta por ${SALE_CHANNEL[b.sale_channel]}` : 'Compra en la web (pago en línea)'} />
              {(!b.sale_channel || b.sale_channel === 'web') && b.origin && <Row k="¿De dónde llegó?" v={SOURCES[b.origin] ?? b.origin} />}
              {b.original_date && <Row k="Fecha original" v={`${day(b.original_date)} (${b.reschedule_count} cambio${b.reschedule_count === 1 ? '' : 's'})`} />}
              {!b.original_date && b.reschedule_count > 0 && <Row k="Reprogramada" v={`${b.reschedule_count} cambio${b.reschedule_count === 1 ? '' : 's'} de horario`} />}
              {b.cancel_reason && <Row k="Motivo de cancelación" v={b.cancel_reason.replace(/^auto: /, '')} />}
              <Row k="Proveedor" v={b.provider_name ?? 'Sin proveedor'} />
              <Row k="Asesor" v={b.advisor_name ?? 'Sin asesor (reserva web)'} />
              {b.notes && <Row k="Observaciones" v={<span className="whitespace-pre-line">{b.notes}</span>} />}
            </dl>
          </Section>

          <Section icon={Wallet} title="Dinero">
            <dl className="divide-y divide-slate-100">
              <Row k="Precio unitario" v={money(b.unit_price_cop)} />
              <Row k="Precio total" v={money(b.total_cop)} />
              {b.discount_cop > 0 && <Row k="Descuento" v={`− ${money(b.discount_cop)}`} />}
              <Row k="Anticipo en línea (esperado)" v={money(b.deposit_cop)} />
              {b.refunded_cop - transferOut > 0 && <Row k="Reembolsado" v={money(b.refunded_cop - transferOut)} />}
              {transferOut > 0 && <Row k="Trasladado a otra actividad" v={`− ${money(transferOut)}`} />}
              {transferIn > 0 && <Row k="Recibido por traslado" v={money(transferIn)} />}
              {(b.transfer_value_cop ?? 0) > 0 && <Row k="Valor original (antes del traslado)" v={money(b.payable_cop - (b.transfer_value_cop ?? 0))} />}
              <Row k="Cobrado por nosotros" v={money(b.us_collected_cop ?? 0)} />
              <Row k="Cobrado por el proveedor" v={money(b.provider_collected_cop ?? 0)} />
            </dl>
          </Section>

          {/* Capacidad habitual u operador alternativo (venta por fuera de capacidad): quién la opera, valor y utilidad, y cambiarlo. */}
          <FulfillmentSection bookingId={b.id} experience={b.experience_id} saleValue={b.payable_cop} assignments={d.assignments ?? []} cancelled={cancelled} onChanged={done}
            trip={{ holder: b.holder_name, plan: expLabel(b.experience_id, b.plan_name, b.hotel_name), date: b.date, time: b.start_time ?? null, people: peopleText(b.adults, b.children, b.infants), lodging: b.lodging?.trim() || null }} />

          <Section icon={Truck} title="Pago al proveedor (valor neto)">
            <dl className="divide-y divide-slate-100">
              <Row k="Valor a pagar" v={b.commission_cop === null ? '—' : money(b.commission_cop)} />
              {b.provider_id && <Row k="Ya cobrado por el proveedor" v={money(b.provider_collected_cop ?? 0)} />}
              {b.provider_id && unpaidToProvider > 0 && <Row k="Saldo del cliente (lo cobra el proveedor)" v={`− ${money(unpaidToProvider)}`} />}
              {b.provider_id && providerNet !== null && (
                <Row k="Saldo con el proveedor" v={<b className={providerNet < 0 ? 'text-rose-700' : 'text-emerald-700'}>{providerNet < 0 ? `Nos debe ${money(-providerNet)}` : providerNet === 0 ? 'Cruzado' : `Le debemos ${money(providerNet)}`}</b>} />
              )}
              <Row k="Estado de liquidación" v={<StatusBadge dict={COMMISSION_STATUS} value={b.commission_status} />} />
              <Row k="Regla aplicada" v={ruleText(b.commission_rule)} />
            </dl>
            {b.provider_id && b.commission_status === 'none' && b.booking_status !== 'cancelled' && (
              <div className="mt-2"><Notice tone="warning">El proveedor no tenía un valor neto vigente <b>el día de esta actividad</b>, así que la reserva quedó sin valor a pagar. Ponlo aquí; un valor nuevo en Proveedores no cambia las reservas que ya existen.</Notice></div>
            )}
            {/* El administrador puede fijar (o corregir) a mano lo que se le paga al proveedor por ESTA reserva, mientras no esté liquidada. */}
            {me.role === 'admin' && b.provider_id && b.booking_status !== 'cancelled' && b.commission_status !== 'in_settlement' && b.commission_status !== 'paid' && (
              <div className="mt-3"><Button small variant={b.commission_status === 'none' ? 'primary' : 'secondary'} onClick={() => setModal('value')}><Truck className="size-4" aria-hidden /> {b.commission_status === 'none' ? 'Poner el valor a pagar' : 'Cambiar valor'}</Button></div>
            )}
          </Section>

          {transfers.length > 0 && (
            <Section icon={ArrowRightLeft} title="Traslados de saldo" count={transfers.length}>
              <TransfersList transfers={transfers} onVoid={setVoiding} />
            </Section>
          )}

          <Section icon={CreditCard} title="Pagos" count={d.payments.length}>
            {d.payments.length === 0 ? <p className="text-sm text-slate-500">Sin pagos registrados.</p> : (
              <ul className="space-y-2">
                {d.payments.map((p) => (
                  <li key={p.id} className="rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold tabular-nums">{p.kind === 'refund' ? '−' : ''}{money(p.amount_cop)} <span className="font-medium text-slate-600">· {LEDGER_KIND[p.kind]}{p.method ? ` · ${PAY_METHODS[p.method] ?? p.method}` : ''}</span></span>
                      <span className="flex items-center gap-1.5">
                        {p.kind !== 'refund' && <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${receiverTone(p.received_by)}`}>Recibió: {receiverLabel(p.received_by, b.experience_id, b.provider_name)}</span>}
                        <StatusBadge dict={LEDGER_STATUS} value={p.status} />
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {stamp(p.occurred_at)}{p.provider_txn_id ? ` · ${p.method === 'wompi' ? 'Wompi' : 'Bold'} ${p.provider_txn_id.replace(/^wompi:/, '')}` : ''}{p.reference ? ` · ref. ${p.reference}` : ''}
                      {p.reported_by_name ? ` · reportó ${p.reported_by_name}` : ''}{p.verified_by_name ? ` · verificó ${p.verified_by_name}` : ''}
                    </p>
                    {p.error && <p className="mt-1 text-xs text-rose-700">{p.error}</p>}
                    {p.note && <p className="mt-1 text-xs text-slate-600">{p.note}</p>}
                    {me.role === 'admin' && (canCorrectPayment(p) || (p.kind === 'manual' && b.commission_status !== 'in_settlement' && b.commission_status !== 'paid')) && (
                      <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                        {p.kind === 'manual' && b.commission_status !== 'in_settlement' && b.commission_status !== 'paid' && (
                          <button type="button" className="text-xs font-semibold text-deep underline-offset-2 hover:underline" onClick={() => setRecv(p)}>Cambiar quién lo recibió</button>
                        )}
                        {/* El valor (mal registrado) o el medio (p. ej. quedó en efectivo y fue por transferencia). */}
                        {canCorrectPayment(p) && <button type="button" className="text-xs font-semibold text-deep underline-offset-2 hover:underline" onClick={() => setMethodPay(p)}>Corregir pago (valor o medio)</button>}
                      </span>
                    )}
                    {p.status === 'pending_verification' && (
                      <div className="mt-2 flex gap-2">
                        <Button small variant="primary" busy={approval.busy} onClick={() => void approval.approve(p.id)}>Aprobar</Button>
                        <Button small onClick={() => setRejecting({ kind: 'payment', id: p.id })}>Rechazar</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {(verify.error ?? approval.error) && <div className="mt-2"><Notice tone="danger">{verify.error ?? approval.error}</Notice></div>}
          </Section>

          <Section icon={RefreshCw} title="Novedades" count={d.changes.length}>
            {d.changes.length === 0 ? <p className="text-sm text-slate-500">Sin novedades.</p> : (
              <ul className="space-y-2">
                {d.changes.map((c) => (
                  <li key={c.id} className="rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">{CHANGE_KINDS[c.kind] ?? c.kind}</span>
                      <StatusBadge dict={APPROVAL} value={c.approval_status} />
                    </div>
                    <p className="mt-1">{c.reason}</p>
                    <p className="mt-1 text-xs text-slate-600">{stamp(c.reported_at)} · {c.reported_by_name ?? '—'}{c.new_date ? ` · ${day(c.original_date)} → ${day(c.new_date)}` : ''}{changeTimeText(c, d.booking.experience_id) ? ` · Horario: ${changeTimeText(c, d.booking.experience_id)}` : ''}</p>
                    {c.decided_at && <p className="text-xs text-slate-600">Resuelta por {c.decided_by_name ?? '—'} el {stamp(c.decided_at)}{c.admin_comment ? ` · «${c.admin_comment}»` : ''}</p>}
                    {c.approval_status === 'pending' && (
                      <div className="mt-2 flex gap-2">
                        <Button small variant="primary" busy={decide.busy} onClick={() => void decide.run(c.id, true)}>Aprobar</Button>
                        <Button small onClick={() => setRejecting({ kind: 'change', id: c.id })}>Rechazar</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {decide.error && <div className="mt-2"><Notice tone="danger">{decide.error}</Notice></div>}
          </Section>

          <Section icon={History} title="Historial de modificaciones" count={d.audit.length}>
            {d.audit.length === 0 ? <p className="text-sm text-slate-500">Sin movimientos.</p> : (
              <>
              {/* Resumido por defecto: la lista viene del más reciente al más antiguo, así que el primero es el último movimiento. */}
              <ol className="space-y-3 border-l-2 border-sea/50 pl-4">
                {(allAudit ? d.audit : d.audit.slice(0, 1)).map((a) => {
                  const s = auditSummary(a, d.booking.experience_id)
                  return (
                    <li key={a.id} className="relative text-sm">
                      <span className="absolute -left-[1.4rem] top-1.5 size-2.5 rounded-full bg-deep ring-2 ring-white" aria-hidden />
                      <p className="font-semibold text-slate-800">{s.title}</p>
                      <p className="text-xs text-slate-600">{stamp(a.at)} · {a.actor_id_name ?? (a.actor_role === 'system' ? 'Sistema' : a.actor_role)}</p>
                      {s.changes.map((c) => <p key={c} className="text-xs text-slate-700">{c}</p>)}
                      {a.reason && <p className="text-xs italic text-slate-500">Motivo: {a.reason}</p>}
                    </li>
                  )
                })}
              </ol>
              {d.audit.length > 1 && (
                <Button small className="mt-3" aria-expanded={allAudit} onClick={() => setAllAudit(!allAudit)}>
                  {allAudit ? 'Mostrar solo el último' : `Ver todo el historial (${d.audit.length})`}
                </Button>
              )}
              </>
            )}
          </Section>

          {/* Acciones delicadas, separadas de las de uso diario */}
          <div className="rounded-2xl bg-rose-50/60 p-4 ring-1 ring-rose-200">
            <h3 className="text-xs font-bold uppercase tracking-wide text-rose-800">Acciones delicadas</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              {!cancelled && <Button variant="danger" onClick={() => setModal('cancel')}><Ban className="size-4" aria-hidden /> Cancelar / no realizada</Button>}
              {!d.operator_loss && <Button onClick={() => setModal('operator')}><CalendarX2 className="size-4" aria-hidden /> Perdida por el operador</Button>}
              <Button onClick={() => setModal('delete')}><Trash2 className="size-4" aria-hidden /> Eliminar</Button>
            </div>
          </div>
        </div>
      )}

      {b && modal === 'edit' && <EditBookingModal b={b} onClose={() => setModal(null)} onDone={done} />}
      {approval.modal}
      {b && modal === 'pay' && <ManualPaymentModal bookingId={b.id} name={b.holder_name} balance={b.balance_due_cop} isAdmin={me.role === 'admin'} providerName={b.provider_name} experienceId={b.experience_id} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'bold' && <ConfirmBoldPaymentModal bookingId={b.id} name={b.holder_name} amount={b.payable_cop} gateway={gatewayName} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'value' && <ProviderValueModal id={b.id} name={b.holder_name} provider={b.provider_name ?? 'el proveedor'} current={b.commission_cop} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'refund' && <RefundModal bookingId={b.id} name={b.holder_name} paid={b.net_paid_cop} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'hotel' && <LodgingModal bookingId={b.id} name={b.holder_name} current={b.lodging || null} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'change' && <ChangeModal bookingId={b.id} name={b.holder_name} currentExperience={b.experience_id} slotId={b.slot_id} role={me.role} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'delete' && <DeleteBookingsModal mode="ids" ids={[b.id]} count={1} onClose={() => { setModal(null); if (wasDeleted) onClose() }} onDone={() => { setWasDeleted(true); onChanged() }} />}
      {b && modal === 'operator' && <OperatorLossModal bookingId={b.id} name={b.holder_name} providerId={b.provider_id} cancelled={cancelled} paid={b.net_paid_cop} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'unoperator' && (
        <ReasonModal title="Quitar «Perdida por el operador»" confirm="Quitar la marca" onClose={() => setModal(null)}
          onSubmit={async (reason) => { await api.rpc('unmark_operator_loss', { p_booking: b.id, p_reason: reason }); done() }} />
      )}
      {b && modal === 'cancel' && (
        <CancelActivityModal bookingId={b.id} providerId={b.provider_id} onClose={() => setModal(null)} onDone={done}
          // Sin pagos y con celular: al cancelar se le avisa por WhatsApp (reserva_cancelada). Si pagó algo, «por falta de pago» no aplica.
          notify={b.net_paid_cop === 0 && b.holder_phone.trim() ? { name: b.holder_name.trim().split(/\s+/)[0] ?? b.holder_name, path: `bookings/${b.id}/cancel-notice` } : null} />
      )}
      {b && modal === 'classify' && <ClassifyCancelModal bookingId={b.id} name={b.holder_name} providerId={b.cancel_provider_id ?? b.provider_id} current={b.cancel_category ?? null} onClose={() => setModal(null)} onDone={done} />}
      {b && modal === 'transfer' && <TransferBalanceModal bookingId={b.id} name={b.holder_name} experience={expLabel(b.experience_id, b.plan_name)} onClose={() => setModal(null)} onDone={done} />}
      {voiding && (
        <ReasonModal title="Anular traslado de saldo" confirm="Anular traslado" danger onClose={() => setVoiding(null)}
          onSubmit={async (reason) => { await api.rpc('void_balance_transfer', { p_id: voiding.id, p_reason: reason }); done() }} />
      )}
      {b && methodPay && <PaymentCorrectionModal paymentId={methodPay.id} kind={methodPay.kind} amount={methodPay.amount_cop} current={methodPay.method} reference={methodPay.reference} settled={b.commission_status === 'in_settlement' || b.commission_status === 'paid'} onClose={() => setMethodPay(null)} onDone={done} />}
      {b && recv && <ReceivedByChangeModal paymentId={recv.id} amount={recv.amount_cop} current={recv.received_by} experienceId={b.experience_id} providerName={b.provider_name} onClose={() => setRecv(null)} onDone={done} />}
      {rejecting && (
        <ReasonModal title={rejecting.kind === 'payment' ? 'Rechazar pago' : 'Rechazar novedad'} label="Comentario" confirm="Rechazar" danger onClose={() => setRejecting(null)}
          onSubmit={(reason) => (rejecting.kind === 'payment' ? verify.run(rejecting.id, false, reason) : decide.run(rejecting.id, false, reason))} />
      )}
    </Modal>
  )
}
