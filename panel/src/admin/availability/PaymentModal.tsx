import { useEffect, useState } from 'react'
import { ChevronRight, Wallet } from 'lucide-react'
import { DateField } from '../../components/DateField'
import { api } from '../api'
import { money, todayIso } from '../format'
import { useAction } from '../hooks'
import { PAY_METHODS } from '../labels'
import { Button, Field, Modal, Notice, Select, TextInput, cx } from '../ui'
import { hasOwner, receiverOptions, type Receiver, receiverLayout } from '../receivedBy'

/** Pagos por verificar de las reservas que se ven (para mostrarlos y no registrarlos dos veces). */
export interface PendingPay { booking_id: string; amount: number; method: string; received_by: Receiver; mine: boolean; created_at: string }

export function usePendingPayments(ids: string[]) {
  const key = [...new Set(ids)].sort().join(',')
  const [rows, setRows] = useState<PendingPay[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!key) return
    let off = false
    api.rpc<PendingPay[]>('availability_pending_payments', { p_ids: key.split(',') })
      .then((r) => { if (!off) setRows(Array.isArray(r.result) ? r.result : []) })
      .catch(() => undefined)
    return () => { off = true }
  }, [key, tick])
  const byBooking = new Map<string, number>()
  if (key) for (const p of rows) byBooking.set(p.booking_id, (byBooking.get(p.booking_id) ?? 0) + p.amount)
  return { pendingOf: (id: string) => byBooking.get(id) ?? 0, reload: () => setTick((t) => t + 1) }
}

/**
 * El cliente llegó con saldo y pagó: el proveedor registra el pago y QUIÉN recibió el dinero, igual que un asesor.
 * Queda «por verificar» y no cuenta como pagado hasta que el administrador lo apruebe.
 */
export function AvailabilityPaymentModal({ bookingId, name, balance, experienceId, onClose, onDone }: { bookingId: string; name: string; balance: number; experienceId?: string | null; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(balance || ''))
  const [method, setMethod] = useState('efectivo')
  const [receivedBy, setReceivedBy] = useState<Receiver>('provider')
  // En el parasail hay tres: el operador (Marine Parasail), el dueño (el dueño) y Parasail Cartagena. En lo demás, «Yo» (el proveedor) o Parasail Cartagena.
  const receivers: [Receiver, string][] = hasOwner(experienceId)
    ? receiverOptions(experienceId).sort(([a], [b]) => (a === 'us' ? 1 : 0) - (b === 'us' ? 1 : 0))
    : [['provider', 'Yo'], ['us', 'Parasail Cartagena']]
  const [date, setDate] = useState(todayIso())
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const value = Number(amount.replace(/\D/g, ''))
  const act = useAction(async () => {
    const occurred = date === todayIso() ? new Date().toISOString() : `${date}T12:00:00-05:00`
    await api.rpc('availability_report_payment', { p_booking: bookingId, p_amount: value, p_method: method, p_received_by: receivedBy, p_reference: reference.trim() || null, p_note: note.trim() || null, p_occurred: occurred })
    onDone()
    onClose()
  })
  return (
    // Título corto (un nombre largo lo partía en 2 renglones): el cliente va en el aviso.
    <Modal title="Registrar pago" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Notice><b>{name}</b> · saldo <b>{money(balance)}</b>. El administrador lo confirma después: mientras tanto queda «por verificar».</Notice>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Valor que recibiste">{(id) => <TextInput id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />}</Field>
          <Field label="Medio">
            {(id) => (
              <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>
                {['efectivo', 'transferencia', 'nequi', 'datafono', 'otro'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1 text-xs font-extrabold text-navy">¿Quién recibió el dinero?</legend>
          <div className={cx('grid gap-2', receiverLayout(receivers.length).grid)}>
            {receivers.map(([v, l]) => (
              <label key={v} className={cx('flex min-h-11 cursor-pointer rounded-2xl border-2 text-sm font-bold', receiverLayout(receivers.length).label, receivedBy === v ? 'border-deep bg-sea-50 text-deep' : 'border-navy/15 bg-white text-slate-700')}>
                <input type="radio" name="received_by" className="size-4 shrink-0" checked={receivedBy === v} onChange={() => setReceivedBy(v)} /> <span className="min-w-0 break-words">{l}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <details className="group rounded-2xl border-2 border-navy/10 px-3 py-2">
          <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-deep [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition group-open:rotate-90" aria-hidden /> Más datos (opcional)
          </summary>
          <div className="mt-3 grid gap-3">
            <Field label="Fecha del pago">{(id) => <DateField id={id} value={date} max={todayIso()} onChange={setDate} required placeholder="Elige la fecha" />}</Field>
            <Field label="Referencia / comprobante">{(id) => <TextInput id={id} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />}</Field>
            <Field label="Nota">{(id) => <TextInput id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />}</Field>
          </div>
        </details>
        {value > balance && <Notice tone="danger">No puede ser más que el saldo ({money(balance)}).</Notice>}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        {/* En el celular, «Registrar pago» a todo el ancho y «Cancelar» debajo; en el computador, juntos a la derecha. */}
        <div className="grid gap-2 pt-1 sm:flex sm:flex-row-reverse sm:justify-start">
          <Button type="submit" variant="primary" busy={act.busy} disabled={!value || value > balance}><Wallet className="size-4" aria-hidden /> Registrar pago</Button>
          <Button onClick={onClose}>Cancelar</Button>
        </div>
      </form>
    </Modal>
  )
}
