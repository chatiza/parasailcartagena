import { useState, type ReactNode } from 'react'
import { Check, Wallet } from 'lucide-react'
import { DateField } from '../components/DateField'
import { api, ApiFail, type Page } from './api'
import { useAction, useQuery } from './hooks'
import { CHANGE_KINDS, ERRORS, EXPERIENCES, PAY_METHODS, slotOptions, slotText } from './labels'
import { day, documentText, money, normalizeDocument, peopleText, todayIso } from './format'
import { PeopleFields } from './PeopleFields'
import { useApprovePayment } from './PaymentApproval'
import { receiverOptions, type Receiver, receiverLayout } from './receivedBy'
import { DateInWords, Button, Field, Modal, Notice, Select, TextArea, TextInput, cx } from './ui'

export interface Provider {
  id: string
  name: string
  active: boolean
  contact_name?: string | null
  phone?: string | null
  email?: string | null
  notes?: string | null
}
export const useProviders = () => useQuery<Page<Provider>>('providers', { size: 100 })

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Algo salió mal.')

/**
 * Pie de los modales: la acción principal a la derecha en escritorio; en el celular los botones van a todo el ancho y la principal
 * queda arriba (al alcance del pulgar), con «Volver» debajo.
 */
export function ModalFooter({ children }: { children: ReactNode }) {
  return <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">{children}</div>
}

/**
 * La pasarela (Bold o Wompi) aprobó el pago pero su aviso no llegó: el administrador confirma a mano. Al confirmar, el sistema hace lo mismo que el aviso de
 * Bold: deja la reserva pagada y envía el WhatsApp y el correo de confirmación al cliente (y el aviso de venta al asesor).
 */
export function ConfirmBoldPaymentModal({ bookingId, name, amount, gateway = 'Bold', onClose, onDone }: { bookingId: string; name: string; amount: number; gateway?: string; onClose: () => void; onDone: () => void }) {
  const [boldId, setBoldId] = useState('')
  const [reason, setReason] = useState(`${gateway} aprobó el pago pero el aviso no llegó`)
  const [result, setResult] = useState<{ kind: string; ok: boolean }[] | null>(null)
  const act = useAction(async () => {
    const r = await api.post<{ whatsapp: { kind: string; ok: boolean }[] }>('bookings/confirm-online', { booking_id: bookingId, reason: reason.trim(), ...(boldId.trim() ? { bold_payment_id: boldId.trim() } : {}) })
    setResult(r.whatsapp)
    onDone()
  })
  if (result) {
    const client = result.find((m) => m.kind === 'paidCustomer')
    return (
      <Modal title="Pago confirmado" onClose={onClose}>
        <div className="space-y-3">
          <Notice tone="success">La reserva de {name} quedó pagada y confirmada.</Notice>
          {client?.ok ? (
            <Notice tone="success">El WhatsApp de confirmación se envió al cliente. El correo y el aviso al asesor salen enseguida.</Notice>
          ) : (
            <Notice tone="danger">El WhatsApp al cliente NO se pudo enviar. Escríbele tú y revisa el motivo en Auditoría → Mensajes.</Notice>
          )}
          <ModalFooter><Button variant="primary" onClick={onClose}>Cerrar</Button></ModalFooter>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title={`Confirmar pago recibido en ${gateway}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Notice tone="warning">
          Úsalo solo si en {gateway} el pago de {name} por <b>{money(amount)}</b> figura como <b>aprobado</b> y aquí sigue pendiente. La reserva pasa a <b>pagada</b> y
          el cliente recibe el WhatsApp y el correo de confirmación. No registres además un abono manual: se contaría dos veces.
        </Notice>
        <Field label={`ID del pago en ${gateway} (opcional)`}>{(id) => <TextInput id={id} value={boldId} onChange={(e) => setBoldId(e.target.value)} maxLength={80} placeholder={`Está en el detalle de la transacción en ${gateway}`} />}</Field>
        <Field label="Motivo">{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={reason.trim().length < 3}>Confirmar pago</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

/** Modal con un motivo obligatorio (cancelaciones, rechazos, anulaciones…). */
export function ReasonModal({ title, label = 'Motivo', confirm, danger, min = 3, onSubmit, onClose }: {
  title: string
  label?: string
  confirm: string
  danger?: boolean
  min?: number
  onSubmit: (reason: string) => Promise<unknown>
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const act = useAction(async () => {
    await onSubmit(reason.trim())
    onClose()
  })
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void act.run()
        }}
      >
        <Field label={label}>{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus required minLength={min} maxLength={500} />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={act.busy} disabled={reason.trim().length < min}>
            {confirm}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

const PAY_DIGITS = (s: string): number => Number(s.replace(/\D/g, '')) || 0
/** «208000» → «208.000» mientras se escribe (vacío si no hay número). */
const payFmt = (s: string): string => (PAY_DIGITS(s) ? new Intl.NumberFormat('es-CO').format(PAY_DIGITS(s)) : '')
const MANUAL_METHODS = ['efectivo', 'transferencia', 'nequi', 'datafono', 'otro'] as const
/** Opción de un toque (medio de pago, monto rápido): pastilla blanca y la elegida en marino suave, como las pestañas del panel. */
const PILL = 'inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-extrabold transition active:scale-[0.97] has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-navy'
const PILL_ON = 'bg-navy-soft text-white shadow-sm'
const PILL_OFF = 'bg-white text-navy ring-2 ring-inset ring-navy/15 hover:ring-navy/35'

/**
 * Registrar un pago manual. Lo esencial, rápido y sin errores de ceros: el valor en grande y con puntos mientras se escribe, «Todo el
 * saldo» y «La mitad» de un toque, el medio con botones (no una lista) y el botón que dice cuánto se registra («Registrar $ 208.000»): se
 * revisa el monto antes de guardarlo sin otra pantalla. No deja registrar más que el saldo (la base tampoco lo acepta).
 * `simple` (asesor y Resumen): fecha, referencia y nota quedan en «Más datos». El administrador ve todo junto, como siempre.
 */
export function ManualPaymentModal({ bookingId, name, balance, isAdmin, providerName, experienceId, simple, onClose, onDone }: { bookingId: string; name: string; balance: number; isAdmin: boolean; providerName?: string | null; experienceId?: string | null; simple?: boolean; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(balance || ''))
  const [method, setMethod] = useState('efectivo')
  const [date, setDate] = useState(todayIso())
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [verify, setVerify] = useState(false)
  // El resto de una reserva con proveedor casi siempre lo cobra él; los abonos en línea los recibimos nosotros. En el parasail hay una
  // tercera opción: el dueño, el dueño de la embarcación (Parasail Cartagena · Marine Parasail · el dueño).
  const [receivedBy, setReceivedBy] = useState<Receiver>(providerName ? 'provider' : 'us')
  const receivers = receiverOptions(experienceId, providerName)
  const value = PAY_DIGITS(amount)
  // Sin saldo conocido (0) no se limita aquí: la base decide.
  const over = balance > 0 && value > balance
  const half = Math.round(balance / 2)
  const finish = () => { onDone(); onClose() }
  // «Aprobar de una vez»: si con este pago la reserva queda pagada, antes pregunta si el cliente recibe el «pago recibido» (las
  // reservas viejas no lo necesitan). Si se vuelve atrás en esa pregunta, el pago queda registrado «por verificar».
  const approval = useApprovePayment(finish, finish)
  // El pago ya registrado (si la aprobación falla, reintentar solo aprueba: no lo registra dos veces).
  const [saved, setSaved] = useState<string | null>(null)
  const act = useAction(async () => {
    const occurred = date === todayIso() ? new Date().toISOString() : `${date}T12:00:00-05:00`
    const id = saved ?? (await api.rpc<string>('report_manual_payment', { p_booking: bookingId, p_amount: value, p_method: method, p_occurred: occurred, p_reference: reference || null, p_note: note || null, p_received_by: receivedBy })).result
    setSaved(id)
    if (isAdmin && verify) return approval.approve(id, 'Registrado y verificado por el administrador')
    finish()
  })
  if (approval.modal) return approval.modal
  const valueField = (
    <div className="rounded-3xl bg-cream/70 p-3.5 ring-2 ring-navy/10">
      <Field label={simple ? 'Valor que recibiste' : 'Valor recibido (COP)'}>
        {(id) => (
          <div className="flex items-center gap-1 rounded-2xl bg-white px-3 ring-2 ring-navy/15 focus-within:ring-4 focus-within:ring-lagoon/40">
            <span aria-hidden className="font-brand text-2xl text-navy/45">$</span>
            <input
              id={id} inputMode="numeric" autoComplete="off" required placeholder="0" value={payFmt(amount)} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
              aria-invalid={over || undefined}
              className="min-h-14 w-full min-w-0 bg-transparent text-center font-brand text-[2rem] leading-tight tabular-nums text-navy outline-none placeholder:text-navy/25"
            />
          </div>
        )}
      </Field>
      {balance > 0 && (
        <div className="mt-2.5 space-y-2">
          <p className="text-center text-sm font-bold text-navy/75">Saldo pendiente: <b className="text-navy">{money(balance)}</b></p>
          <div role="group" aria-label="Montos rápidos" className="flex flex-wrap justify-center gap-1.5">
            <button type="button" aria-pressed={value === balance} onClick={() => setAmount(String(balance))} className={cx(PILL, value === balance ? PILL_ON : PILL_OFF)}>Todo el saldo</button>
            {half > 0 && half < balance && <button type="button" aria-pressed={value === half} onClick={() => setAmount(String(half))} className={cx(PILL, value === half ? PILL_ON : PILL_OFF)}>La mitad · {money(half)}</button>}
          </div>
        </div>
      )}
    </div>
  )
  const methodField = (
    <fieldset>
      <legend className="mb-1 text-xs font-extrabold text-navy">Medio</legend>
      <div className="flex flex-wrap gap-1.5">
        {MANUAL_METHODS.map((m) => (
          <label key={m} className={cx(PILL, method === m ? PILL_ON : PILL_OFF)}>
            <input type="radio" name="pay_method" value={m} checked={method === m} onChange={() => setMethod(m)} className="sr-only" />
            {method === m && <Check className="size-4" aria-hidden />}
            {PAY_METHODS[m]}
          </label>
        ))}
      </div>
    </fieldset>
  )
  const dateField = <Field label="Fecha del pago">{(id) => <DateField id={id} value={date} max={todayIso()} onChange={setDate} required placeholder="Elige la fecha" />}</Field>
  const referenceField = <Field label="Referencia / comprobante">{(id) => <TextInput id={id} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />}</Field>
  const noteField = <Field label="Nota (opcional)">{(id) => <TextInput id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />}</Field>
  return (
    <Modal title={`Registrar pago · ${name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        {valueField}
        {methodField}
        {!simple && <div className="grid gap-3 sm:grid-cols-2">{dateField}{referenceField}</div>}
        <fieldset>
          <legend className="mb-1 text-xs font-extrabold text-navy">{simple ? '¿Quién lo recibió?' : '¿Quién recibió el dinero?'}</legend>
          <div className={cx('grid gap-2', receiverLayout(receivers.length).grid)}>
            {receivers.map(([v, l]) => (
              <label key={v} className={cx('flex min-h-11 cursor-pointer rounded-2xl border-2 text-sm font-bold', receiverLayout(receivers.length).label, receivedBy === v ? 'border-deep bg-sea-50 text-deep' : 'border-navy/15 bg-white text-slate-700')}>
                <input type="radio" name="received_by" className="size-4 shrink-0" checked={receivedBy === v} onChange={() => setReceivedBy(v)} /> <span className="min-w-0 break-words">{l}</span>
              </label>
            ))}
          </div>
          {!simple && <p className="mt-1 text-xs text-slate-600">{receivers.length === 3 ? 'Lo que cobraron el operador o el dueño se descuenta de lo que se le debe al operador.' : 'Lo que cobró el proveedor se descuenta de lo que se le debe.'}</p>}
        </fieldset>
        {simple ? (
          <details className="rounded-2xl border-2 border-navy/10 px-3 py-2">
            <summary className="cursor-pointer text-sm font-bold text-deep">Más datos (opcional)</summary>
            <div className="mt-3 grid gap-3">{dateField}{referenceField}{noteField}</div>
          </details>
        ) : noteField}
        {isAdmin && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} className="size-4" /> Ya lo verifiqué: aprobar de una vez
          </label>
        )}
        {over && <Notice tone="danger">No puede ser más que el saldo ({money(balance)}).</Notice>}
        {simple
          ? <p className="text-xs font-semibold text-navy/70">El administrador lo confirma después.</p>
          : !(isAdmin && verify) && <p className="text-xs font-semibold text-navy/70">El pago queda «por verificar» y no cuenta como recaudo hasta que el administrador lo apruebe.</p>}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        {approval.error && <Notice tone="danger">El pago quedó registrado, pero no se pudo aprobar: {approval.error}</Notice>}
        <ModalFooter>
          <Button onClick={saved ? finish : onClose}>Volver</Button>
          {/* El botón dice cuánto se registra: la última revisión del monto, sin otra pantalla. */}
          <Button type="submit" variant="primary" busy={act.busy} disabled={!value || over} className="min-h-12 text-base"><Wallet className="size-4" aria-hidden /> {value ? `Registrar ${money(value)}` : 'Registrar'}</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

/**
 * «Perdida por el operador»: el asesor cerró la venta, se la enviamos al operador (p. ej. Marine Parasail en el parasail), no la reportó a tiempo y
 * se agotó el cupo. Si la reserva sigue activa se cancela; en el cierre del mes cuenta aparte («el cierre estuvo bien; falló el operador»).
 * Los pagos no se tocan: si se le devuelve al cliente, el reembolso se registra aparte.
 */
export function OperatorLossModal({ bookingId, name, providerId, cancelled, paid, onClose, onDone }: { bookingId: string; name: string; providerId: string | null; cancelled: boolean; paid: number; onClose: () => void; onDone: () => void }) {
  const providers = useProviders()
  const [provider, setProvider] = useState(providerId ?? '')
  const [reason, setReason] = useState('')
  const act = useAction(async () => {
    await api.rpc('mark_operator_loss', { p_booking: bookingId, p_provider: provider, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  const options = (providers.data?.rows ?? []).filter((p) => p.active || p.id === providerId)
  return (
    <Modal title={`Perdida por el operador · ${name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <p className="text-sm text-slate-700">Úsalo cuando la venta estaba cerrada y se cayó porque el operador no la reportó a tiempo y se agotó el cupo. En el cierre del mes sale aparte: el cierre del asesor cuenta como bueno.</p>
        <Field label="Operador que no la reportó">
          {(id) => (
            <Select id={id} value={provider} onChange={(e) => setProvider(e.target.value)} required>
              <option value="">Elige…</option>
              {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Qué pasó" hint="Ej. Se le envió el 3 de diciembre, no la reportó y el 5 ya no había cupo.">{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={500} />}</Field>
        <Notice tone="warning">{cancelled ? 'La reserva ya está cancelada: solo queda marcada.' : 'La reserva queda cancelada con este motivo.'}{paid > 0 ? ` El cliente tiene ${money(paid)} pagados: si se le devuelve, registra el reembolso.` : ''}</Notice>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={!provider || reason.trim().length < 5}>Marcar como perdida</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

export function RefundModal({ bookingId, name, paid, onClose, onDone }: { bookingId: string; name: string; paid: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(paid))
  const [method, setMethod] = useState('transferencia')
  const [reason, setReason] = useState('')
  const act = useAction(async () => {
    await api.rpc('register_refund', { p_booking: bookingId, p_amount: Number(amount.replace(/\D/g, '')), p_method: method, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  return (
    <Modal title={`Registrar reembolso · ${name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Notice tone="warning">Solo <b>registra</b> el reembolso (hecho o por hacer); no mueve dinero. Si fue en línea (Bold o Wompi), hazlo también en la pasarela. Pagado neto: <b>{money(paid)}</b>.</Notice>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Valor a reembolsar (COP)">{(id) => <TextInput id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />}</Field>
          <Field label="Medio">
            {(id) => (
              <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>
                {['transferencia', 'bold', 'efectivo', 'nequi', 'otro'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Motivo">{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={300} />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="danger" busy={act.busy} disabled={reason.trim().length < 5}>Registrar reembolso</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

export interface EditableBooking {
  id: string
  holder_name: string
  provider_id: string | null
  advisor_id: string | null
  discount_cop: number
  total_cop: number
  adults: number
  children: number
  /** Infantes de 0 a 4 años (gratis, sin cupo): solo se registran. */
  infants?: number
  /** Documento del cliente (opcional, ya normalizado). Solo lo trae la ficha del administrador. */
  holder_document?: string | null
  /** Lo pagado neto hasta ahora: permite avisar si el cambio de personas deja saldo por cobrar o dinero de más. */
  net_paid_cop?: number
  date: string
  notes: string | null
  commission_status: string
  source?: string
  experience_id?: string
  slot_id?: string
  start_time?: string | null
}

/**
 * ¿Se puede cambiar el horario de esta reserva? Reserva de la web: solo si su experiencia tiene más de un horario (hoy, la parasail;
 * el parasail y el parasail tienen uno solo). Venta manual: siempre, con la hora que se escribe. `slot_id === 'manual'` marca la venta manual.
 */
export const canChangeTime = (experienceId: string | undefined, slotId: string | undefined): boolean =>
  slotId === 'manual' || (!!experienceId && !!slotId && slotOptions(experienceId).length > 1)

/**
 * Elegir el horario nuevo. Reserva de la web → lista de horarios de su experiencia (`value` = id del horario); venta manual → hora libre
 * (`value` = «HH:MM»). Con `allowKeep` el primer renglón es «sin cambio» (para pedir solo la fecha); sin él, se elige entre todos.
 */
export function TimeField({ experienceId, slotId, value, onChange, allowKeep, label }: { experienceId: string; slotId: string; value: string; onChange: (v: string) => void; allowKeep?: boolean; label?: string }) {
  if (slotId === 'manual') {
    return <Field label={label ?? 'Nueva hora'} hint="Déjala vacía si la hora no cambia.">{(id) => <TextInput id={id} type="time" value={value} onChange={(e) => onChange(e.target.value)} />}</Field>
  }
  return (
    <Field label={label ?? 'Nuevo horario'}>
      {(id) => (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {allowKeep && <option value="">Sin cambio (ahora: {slotText(experienceId, slotId)})</option>}
          {slotOptions(experienceId, slotId).filter(([k]) => !allowKeep || k !== slotId).map(([k, t]) => <option key={k} value={k}>{t}{k === slotId ? ' (actual)' : ''}</option>)}
        </Select>
      )}
    </Field>
  )
}

/** Al cambiar las personas el valor cambia: avisa si queda saldo por cobrar o si ya se pagó más que el valor nuevo (hay que devolver). */
function paidNotice(paid: number | undefined, payable: number) {
  if (paid === undefined || paid <= 0) return null
  if (paid < payable) return <Notice tone="info">Con este cambio el valor es <b>{money(payable)}</b> y ya se pagó <b>{money(paid)}</b>: quedará un saldo por cobrar de <b>{money(payable - paid)}</b>.</Notice>
  if (paid > payable) return <Notice tone="warning">Ya se pagó <b>{money(paid)}</b>, más que el valor nuevo (<b>{money(payable)}</b>). Si hay que devolver dinero, registra el reembolso después de guardar.</Notice>
  return null
}

export function EditBookingModal({ b, onClose, onDone }: { b: EditableBooking; onClose: () => void; onDone: () => void }) {
  const providers = useProviders()
  const users = useQuery<{ rows: { user_id: string; full_name: string; role: string; active: boolean }[] }>('users')
  const timeEditable = canChangeTime(b.experience_id, b.slot_id)
  const timeNow = b.slot_id === 'manual' ? (b.start_time ?? '') : (b.slot_id ?? '')
  const [f, setF] = useState({ provider_id: b.provider_id ?? '', advisor_id: b.advisor_id ?? '', discount_cop: String(b.discount_cop), total_cop: String(b.total_cop), date: b.date, notes: b.notes ?? '', time: timeNow, document: b.holder_document ?? '' })
  const [reason, setReason] = useState('')
  const [people, setPeople] = useState({ adults: b.adults, children: b.children, infants: b.infants ?? 0 })
  const [totalTouched, setTotalTouched] = useState(false) // si el administrador escribió el precio, no se vuelve a proponer
  const locked = b.commission_status === 'in_settlement' || b.commission_status === 'paid'
  const webPrice = b.source === 'web' // lo comprado en línea tiene el precio fijo (salvo el total cuando cambian las personas)
  // Solo adultos y niños mueven el dinero (precio y comisión); los infantes (gratis, sin cupo) solo se registran.
  const peopleChanged = people.adults !== b.adults || people.children !== b.children
  const doc = normalizeDocument(f.document)
  const oldPax = b.adults + b.children
  const unitPrice = oldPax > 0 ? Math.round(b.total_cop / oldPax) : 0
  /** Cambia adultos y/o niños y propone el precio con el mismo valor por persona (editable). Si se vuelve al número original, vuelve el precio original. */
  const changePeople = (next: { adults: number; children: number; infants: number }) => {
    setPeople(next)
    const unchanged = next.adults === b.adults && next.children === b.children
    if (locked || (totalTouched && !(unchanged && webPrice))) return
    setF((cur) => ({ ...cur, total_cop: String(unchanged ? b.total_cop : Math.round((b.total_cop / Math.max(oldPax, 1)) * (next.adults + next.children))) }))
    if (unchanged) setTotalTouched(false)
  }
  const act = useAction(async () => {
    const patch: Record<string, unknown> = {}
    if (people.adults !== b.adults) patch.adults = people.adults
    if (people.children !== b.children) patch.children = people.children
    if (people.infants !== (b.infants ?? 0)) patch.infants = people.infants
    if (f.provider_id !== (b.provider_id ?? '')) patch.provider_id = f.provider_id || null
    if (f.advisor_id !== (b.advisor_id ?? '')) patch.advisor_id = f.advisor_id || null
    if (Number(f.discount_cop) !== b.discount_cop) patch.discount_cop = Number(f.discount_cop)
    if (Number(f.total_cop) !== b.total_cop) patch.total_cop = Number(f.total_cop)
    if (f.date !== b.date) patch.date = f.date
    if (timeEditable && f.time && f.time !== timeNow) patch[b.slot_id === 'manual' ? 'start_time' : 'slot_id'] = f.time
    if (f.notes !== (b.notes ?? '')) patch.notes = f.notes
    if (!doc.valid) throw new Error(ERRORS.invalid_document)
    if ((doc.value ?? '') !== (b.holder_document ?? '')) patch.holder_document = doc.value // vacío = borrarlo
    if (!Object.keys(patch).length) throw new Error('No hay cambios para guardar.')
    await api.rpc('admin_update_booking', { p_id: b.id, p_patch: patch, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal title={`Editar reserva · ${b.holder_name}`} onClose={onClose} wide>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        {webPrice && <Notice tone="info">Compra de la web: el precio y el descuento son fijos porque se pagó en línea. El precio total solo cambia si cambias las personas.</Notice>}
        {locked && <Notice tone="warning">La comisión ya está en una liquidación: no se puede cambiar proveedor, personas, precio ni descuento. Anula la liquidación o registra un ajuste.</Notice>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Proveedor">
            {(id) => (
              <Select id={id} value={f.provider_id} onChange={set('provider_id')} disabled={locked}>
                <option value="">Sin proveedor</option>
                {providers.data?.rows.filter((p) => p.active || p.id === b.provider_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Asesor responsable">
            {(id) => (
              <Select id={id} value={f.advisor_id} onChange={set('advisor_id')}>
                <option value="">Sin asesor (web)</option>
                {users.data?.rows.filter((u) => u.role !== 'provider' && (u.active || u.user_id === b.advisor_id)).map((u) => <option key={u.user_id} value={u.user_id}>{u.full_name}</option>)}
              </Select>
            )}
          </Field>
          <div className="sm:col-span-2">
            <PeopleFields adults={people.adults} children={people.children} infants={people.infants} onChange={changePeople} disabled={locked} />
            {peopleChanged && !locked && <p className="mt-1 text-xs text-slate-600">Antes: {peopleText(b.adults, b.children, b.infants)}.{b.provider_id ? ' El valor neto del proveedor se recalcula solo si cobra por pasajero.' : ''}</p>}
          </div>
          <Field label="Precio total (COP)" hint={peopleChanged && !locked ? `Mismo valor por persona (${money(unitPrice)}). Ajústalo si los niños pagan otra tarifa.` : 'No altera lo ya pagado.'}>{(id) => <TextInput id={id} inputMode="numeric" value={f.total_cop} onChange={(e) => { setTotalTouched(true); set('total_cop')(e) }} disabled={locked || (webPrice && !peopleChanged)} />}</Field>
          <Field label="Descuento (COP)">{(id) => <TextInput id={id} inputMode="numeric" value={f.discount_cop} onChange={set('discount_cop')} disabled={locked || webPrice} />}</Field>
          <Field label="Fecha de la actividad" hint="Queda como reprogramada; se guarda la original.">{(id) => <><DateField id={id} value={f.date} onChange={(v) => set('date')({ target: { value: v } })} placeholder="Elige la fecha" /><DateInWords iso={f.date} /></>}</Field>
          {timeEditable && b.experience_id && b.slot_id && (
            <TimeField experienceId={b.experience_id} slotId={b.slot_id} value={f.time} onChange={(v) => setF({ ...f, time: v })} label="Horario de la actividad" />
          )}
          <div className="sm:col-span-2">
            <Field label="Número de documento del cliente (opcional)" hint={b.holder_document ? `Guardado: ${documentText(b.holder_document)}. Vacío lo borra.` : 'Cédula, pasaporte o NIT.'}>
              {(id) => <TextInput id={id} value={f.document} onChange={set('document')} maxLength={30} autoComplete="off" autoCapitalize="characters" aria-invalid={!doc.valid} aria-describedby={doc.valid ? undefined : 'documento-error'} />}
            </Field>
            {!doc.valid && <p id="documento-error" role="alert" className="mt-1 text-xs font-semibold text-red-700">{ERRORS.invalid_document}</p>}
          </div>
        </div>
        {peopleChanged && !locked && paidNotice(b.net_paid_cop, Number(f.total_cop) - Number(f.discount_cop))}
        <Field label="Observaciones" hint="Las ven asesores y proveedores.">{(id) => <TextArea id={id} value={f.notes} onChange={set('notes')} maxLength={1000} />}</Field>
        <Field label="Motivo del cambio" hint="Queda en la auditoría.">{(id) => <TextInput id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={reason.trim().length < 3 || !doc.valid}>Guardar cambios</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

const RESCHEDULE = new Set(['weather_reschedule', 'client_reschedule', 'provider_reschedule'])

export function ChangeModal({ bookingId, name, currentExperience, slotId, role, onClose, onDone }: { bookingId: string; name: string; currentExperience: string; slotId?: string; role: string; onClose: () => void; onDone: () => void }) {
  const kinds = Object.entries(CHANGE_KINDS).filter(([k]) => k !== 'admin_reschedule' && !(role === 'provider' && k === 'client_cancel'))
  const [kind, setKind] = useState('weather_reschedule')
  const [reason, setReason] = useState('')
  const [newDate, setNewDate] = useState('')
  const [newTime, setNewTime] = useState('') // horario nuevo (reserva de la web: id del horario; venta manual: «HH:MM»)
  const [newExp, setNewExp] = useState('')
  const [evidence, setEvidence] = useState('')
  const [fix, setFix] = useState({ holder_name: '', holder_phone: '', lodging: '', notes: '' })
  const needsApproval = kind !== 'no_show' && kind !== 'other'
  // Con horario que se pueda cambiar, la fecha es opcional (puede cambiar solo la hora); si no, la fecha es obligatoria como siempre.
  const timeEditable = canChangeTime(currentExperience, slotId)
  const rescheduling = RESCHEDULE.has(kind)
  const nothingYet = rescheduling && !newDate && !(timeEditable && newTime)
  const act = useAction(async () => {
    const correction = kind === 'data_correction' ? Object.fromEntries(Object.entries(fix).filter(([, v]) => v.trim())) : undefined
    await api.rpc('report_change', {
      p_booking: bookingId,
      p_kind: kind,
      p_reason: reason.trim(),
      ...(rescheduling && newDate ? { p_new_date: newDate } : {}),
      ...(rescheduling && timeEditable && newTime ? (slotId === 'manual' ? { p_new_start_time: newTime } : { p_new_slot: newTime }) : {}),
      ...(kind === 'experience_change' ? { p_new_experience: newExp } : {}),
      ...(correction ? { p_correction: correction } : {}),
      ...(evidence.trim() ? { p_evidence: evidence.trim() } : {}),
    })
    onDone()
    onClose()
  })
  return (
    <Modal title={`Registrar novedad · ${name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Tipo de novedad">
          {(id) => (
            <Select id={id} value={kind} onChange={(e) => setKind(e.target.value)}>
              {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          )}
        </Field>
        {/* Fecha y hora nuevas, lado a lado cuando se pueden cambiar las dos. */}
        {rescheduling && (
          <div className={timeEditable && slotId ? 'grid gap-3 sm:grid-cols-2' : undefined}>
            <Field label={timeEditable ? 'Nueva fecha' : 'Nueva fecha propuesta'} hint={timeEditable ? 'Déjala vacía si solo cambia el horario.' : undefined}>
              {(id) => <><DateField id={id} min={todayIso()} value={newDate} onChange={setNewDate} required={!timeEditable} clearable={timeEditable} placeholder="Elige la fecha" /><DateInWords iso={newDate} /></>}
            </Field>
            {timeEditable && slotId && <TimeField experienceId={currentExperience} slotId={slotId} value={newTime} onChange={setNewTime} allowKeep />}
          </div>
        )}
        {rescheduling && !timeEditable && slotId && slotId !== 'manual' && slotOptions(currentExperience).length === 1 && (
          <p className="text-xs text-slate-600">{EXPERIENCES[currentExperience] ?? 'Esta experiencia'} solo tiene un horario ({slotText(currentExperience, slotId)}): aquí solo se puede cambiar la fecha.</p>
        )}
        {kind === 'experience_change' && (
          <Field label="Nueva experiencia">
            {(id) => (
              <Select id={id} value={newExp} onChange={(e) => setNewExp(e.target.value)} required>
                <option value="">Elige…</option>
                {Object.entries(EXPERIENCES).filter(([k]) => k !== currentExperience).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            )}
          </Field>
        )}
        {kind === 'data_correction' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nombre correcto">{(id) => <TextInput id={id} value={fix.holder_name} onChange={(e) => setFix({ ...fix, holder_name: e.target.value })} />}</Field>
            <Field label="WhatsApp correcto">{(id) => <TextInput id={id} value={fix.holder_phone} onChange={(e) => setFix({ ...fix, holder_phone: e.target.value })} />}</Field>
            <Field label="Alojamiento / recogida">{(id) => <TextInput id={id} value={fix.lodging} onChange={(e) => setFix({ ...fix, lodging: e.target.value })} />}</Field>
            <Field label="Nota para la reserva">{(id) => <TextInput id={id} value={fix.notes} onChange={(e) => setFix({ ...fix, notes: e.target.value })} />}</Field>
          </div>
        )}
        <Field label="Motivo">{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={500} />}</Field>
        <Field label="Evidencia u observaciones (opcional)">{(id) => <TextInput id={id} value={evidence} onChange={(e) => setEvidence(e.target.value)} maxLength={300} placeholder="Ej. captura de WhatsApp, parte meteorológico…" />}</Field>
        <Notice tone={needsApproval ? 'warning' : 'info'}>{needsApproval ? 'Queda pendiente: la reserva cambia cuando el administrador la apruebe.' : 'Se registra de inmediato en el historial de la reserva.'}</Notice>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={reason.trim().length < 3 || nothingYet}>Enviar</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

/** Botones de asistencia (asesor, proveedor y administrador). La incidencia pide una nota. */
/** `onDone` recibe el estado que quedó guardado («attended», «no_show», «incident» o «pending» si se deshizo). */
export function AttendanceBar({ bookingId, current, isAdmin, big, onDone }: { bookingId: string; current: string; isAdmin: boolean; big?: boolean; onDone: (status: string) => void }) {
  const [incident, setIncident] = useState(false)
  const act = useAction(async (status: string, note?: string) => {
    await api.rpc('set_attendance', { p_id: bookingId, p_status: status, ...(note ? { p_note: note } : {}) })
    onDone(status)
  })
  // La opción ya marcada va rellena y con su chulo (no apagada: se leía como «no disponible»); las otras siguen disponibles para corregir.
  const opt = (status: string, label: string, cls: string) => (
    <Button small={!big} busy={act.busy} disabled={current === status} aria-pressed={current === status} onClick={() => (status === 'incident' ? setIncident(true) : void act.run(status))} className={`${big ? 'min-h-12 w-full text-base' : ''} ${current === status ? `${cls} disabled:opacity-100!` : ''}`}>
      {current === status && !act.busy && <Check className="size-4 shrink-0" aria-hidden />}
      {label}
    </Button>
  )
  return (
    <div className={big ? 'w-full' : undefined}>
      <div className={big ? 'grid grid-cols-3 gap-2' : 'flex flex-wrap gap-2'}>
        {opt('attended', 'Asistió', 'bg-emerald-600! text-white! ring-emerald-600!')}
        {opt('no_show', 'No asistió', 'bg-rose-600! text-white! ring-rose-600!')}
        {opt('incident', 'Incidencia', 'bg-amber-400! text-navy! ring-amber-400!')}
        {isAdmin && current !== 'pending' && <Button small variant="ghost" onClick={() => void act.run('pending')}>Deshacer</Button>}
      </div>
      {act.error && <p role="alert" className="mt-1 text-xs text-rose-700">{act.error}</p>}
      {incident && (
        <ReasonModal title="Incidencia operativa" label="¿Qué pasó?" confirm="Registrar incidencia" onSubmit={(r) => act.run('incident', r)} onClose={() => setIncident(false)} />
      )}
    </div>
  )
}

/** Buscador de reservas por nombre / teléfono / correo (para novedades y pagos). */
export function BookingPicker({ onPick, ops }: { onPick: (b: { id: string; holder_name: string; experience_id: string; date: string; slot_id?: string; balance_due_cop?: number | null; provider_name?: string | null }) => void; ops?: boolean }) {
  const [q, setQ] = useState('')
  const term = q.trim().length >= 2 ? q.trim() : null
  const res = useQuery<Page<{ id: string; holder_name: string; experience_id: string; date: string; slot_id?: string; balance_due_cop?: number | null; provider_name?: string | null }>>(term ? (ops ? 'ops-bookings' : 'bookings') : null, { q: term ?? undefined, size: 8, ...(ops ? {} : { sales: 1 }) })
  return (
    <div className="space-y-2">
      <Field label="Buscar reserva">{(id) => <TextInput id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, teléfono o correo del cliente" autoFocus />}</Field>
      {res.error && <Notice tone="danger">{res.error.message}</Notice>}
      <ul className="divide-y divide-navy/5 rounded-2xl ring-1 ring-navy/10 empty:hidden">
        {res.data?.rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onPick(r)} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm first:rounded-t-2xl last:rounded-b-2xl hover:bg-sea-50">
              <span className="font-semibold text-navy">{r.holder_name}</span>
              <span className="shrink-0 text-xs font-semibold text-slate-600">{EXPERIENCES[r.experience_id] ?? r.experience_id} · {day(r.date)}</span>
            </button>
          </li>
        ))}
        {term && res.data && !res.data.rows.length && <li className="px-3 py-3 text-sm text-slate-600">Sin resultados.</li>}
      </ul>
    </div>
  )
}

const SKIP_TEXT: Record<string, string> = {
  commission_locked: 'ya está en una liquidación al proveedor',
  period_closed: 'es de un mes con cierre aprobado',
  not_found: 'ya no existe',
}

interface DeleteResult {
  deleted: string[]
  skipped: { id: string; reason: string }[]
  sheets: { status: 'removed' | 'not_configured' | 'failed'; removed: number }
}

/**
 * Eliminación de reservas (irreversible). Pide motivo y escribir ELIMINAR. Informa qué se borró, qué se omitió y qué pasó en Google Sheets.
 * `mode: 'cancelled'` borra todas las canceladas; `mode: 'ids'` las indicadas.
 */
export function DeleteBookingsModal({ mode, ids, count, onClose, onDone }: { mode: 'ids' | 'cancelled' | 'pending'; ids?: string[]; count: number; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(mode === 'cancelled' ? 'Limpieza de reservas canceladas' : mode === 'pending' ? 'Limpieza de reservas pendientes de pago' : '')
  const [confirm, setConfirm] = useState('')
  const [result, setResult] = useState<DeleteResult | null>(null)
  const act = useAction(async () => {
    const r = await api.post<DeleteResult>('bookings/delete', { mode, ...(mode === 'ids' ? { ids } : {}), reason: reason.trim(), confirm })
    setResult(r)
    onDone()
  })
  const what = mode === 'cancelled' ? `todas las reservas canceladas (${count})` : mode === 'pending' ? `todas las reservas pendientes de pago (${count})` :`${count} reserva${count === 1 ? '' : 's'}`
  if (result) {
    return (
      <Modal title="Eliminación terminada" onClose={onClose}>
        <div className="space-y-3 text-sm">
          <Notice tone="info"><b>{result.deleted.length}</b> {result.deleted.length === 1 ? 'reserva eliminada' : 'reservas eliminadas'}.</Notice>
          {result.sheets.status === 'removed' && <Notice tone="info">Google Sheets: {result.sheets.removed === 1 ? 'se quitó' : 'se quitaron'} <b>{result.sheets.removed}</b> {result.sheets.removed === 1 ? 'fila' : 'filas'}.</Notice>}
          {result.sheets.status === 'not_configured' && <Notice tone="warning">Google Sheets no está conectado: no se tocó la hoja.</Notice>}
          {result.sheets.status === 'failed' && <Notice tone="danger">No se pudo borrar de Google Sheets (¿publicaste la nueva versión del Apps Script?). Esas filas hay que quitarlas a mano; el detalle quedó en Auditoría → Errores de integración.</Notice>}
          {result.skipped.length > 0 && (
            <Notice tone="warning">
              <b>{result.skipped.length}</b> no se eliminaron:
              <ul className="mt-1 list-disc pl-5">{result.skipped.slice(0, 8).map((s) => <li key={s.id}>{s.id.slice(0, 8)}… — {SKIP_TEXT[s.reason] ?? s.reason}</li>)}</ul>
            </Notice>
          )}
          <ModalFooter><Button variant="primary" onClick={onClose}>Cerrar</Button></ModalFooter>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title="Eliminar reservas" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Notice tone="danger">
          Vas a eliminar <b>{what}</b>. <b>No se puede deshacer.</b> Se borran la reserva, sus pagos, novedades y la fila en Google Sheets. Si tenían dinero cobrado, ese dinero desaparece de los reportes.
        </Notice>
        <p className="text-xs text-slate-600">No se eliminan las que están en una liquidación a proveedor ni las de un mes con cierre aprobado. Queda una constancia sin datos personales (qué fue, cuánto dinero tenía, quién y por qué).</p>
        <Field label="Motivo">{(id) => <TextInput id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} placeholder="Ej. Reservas de prueba" />}</Field>
        <Field label="Escribe ELIMINAR para confirmar">{(id) => <TextInput id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        {act.busy && <Notice tone="info">Eliminando… primero se borra de la base y luego la fila de Google Sheets; puede tardar hasta 20 segundos. No cierres esta ventana.</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="danger" busy={act.busy} disabled={confirm !== 'ELIMINAR' || reason.trim().length < 3}>Eliminar definitivamente</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

export { ApiFail, msg }
