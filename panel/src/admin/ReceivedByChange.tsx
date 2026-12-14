import { useState } from 'react'
import { api } from './api'
import { useAction } from './hooks'
import { money } from './format'
import { receiverOptions, type Receiver, receiverLayout } from './receivedBy'
import { Button, Field, Modal, Notice, TextArea, cx } from './ui'

/**
 * Corregir quién recibió un pago ya registrado (solo administrador), para dejar organizadas también las reservas anteriores.
 * En el parasail: Parasail Cartagena · Marine Parasail · el dueño; en lo demás: nosotros o el proveedor. La base exige motivo (queda en Auditoría) y no
 * deja cambiarlo si la reserva ya está en una liquidación o el mes está cerrado.
 */
export function ReceivedByChangeModal({ paymentId, amount, current, experienceId, providerName, onClose, onDone }: {
  paymentId: string; amount: number; current: string | null | undefined; experienceId?: string | null; providerName?: string | null; onClose: () => void; onDone: () => void
}) {
  const options = receiverOptions(experienceId, providerName)
  const [to, setTo] = useState<Receiver>(current === 'provider' || current === 'owner' ? current : 'us')
  const [reason, setReason] = useState('')
  const changed = to !== (current ?? 'us')
  const act = useAction(async () => {
    await api.rpc('set_payment_received_by', { p_id: paymentId, p_received_by: to, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  return (
    <Modal title={`¿Quién recibió ${money(amount)}?`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <fieldset>
          <legend className="mb-1 text-xs font-extrabold text-navy">Lo recibió</legend>
          <div className={cx('grid gap-2', receiverLayout(options.length).grid)}>
            {options.map(([v, l]) => (
              <label key={v} className={cx('flex min-h-11 cursor-pointer rounded-2xl border-2 text-sm font-bold', receiverLayout(options.length).label, to === v ? 'border-deep bg-sea-50 text-deep' : 'border-navy/15 bg-white text-slate-700')}>
                <input type="radio" name="change_received_by" className="size-4 shrink-0" checked={to === v} onChange={() => setTo(v)} /> <span className="min-w-0 break-words">{l}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Motivo del cambio">{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={500} placeholder="Ej.: lo recibió Marine Parasail por transferencia" />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={!changed || reason.trim().length < 3}>Guardar</Button>
        </div>
      </form>
    </Modal>
  )
}
