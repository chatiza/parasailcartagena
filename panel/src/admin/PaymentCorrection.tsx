import { useState } from 'react'
import { api } from './api'
import { useAction } from './hooks'
import { money } from './format'
import { PAY_METHODS } from './labels'
import { Button, Field, Modal, Notice, TextInput, cx } from './ui'

/**
 * «Corregir pago» (migración 20270305000000, correct_payment), solo el administrador:
 *  · el medio: p. ej. quedó en efectivo y fue por transferencia (pagos manuales y reembolsos; los de Bold / Wompi no). No cambia
 *    ninguna cuenta, también en una reserva ya liquidada;
 *  · el valor: un pago manual mal registrado (p. ej. $128.000 que no era). Pide motivo y no se puede si la reserva ya está en una
 *    liquidación con el proveedor (primero se anula). Cambia lo pagado y el saldo de la reserva;
 *  · la referencia (p. ej. el número de la transferencia).
 * Queda en Auditoría con el valor de antes y el de ahora.
 */
export const MANUAL_METHODS = ['efectivo', 'transferencia', 'nequi', 'datafono', 'otro'] as const

/** ¿Se puede corregir este pago? (lo mismo que revisa la base) */
export const canCorrectPayment = (p: { kind: string; status: string }): boolean => p.kind !== 'online' && p.status !== 'rejected'

const digits = (s: string): number => Number(s.replace(/\D/g, '')) || 0
const fmt = (s: string): string => (digits(s) ? new Intl.NumberFormat('es-CO').format(digits(s)) : '')

export function PaymentCorrectionModal({ paymentId, kind, amount, current, reference, settled = false, onClose, onDone }: {
  paymentId: string; kind: string; amount: number; current: string | null | undefined; reference?: string | null
  /** La reserva ya está en una liquidación: el valor no se cambia (solo el medio y la referencia). */
  settled?: boolean
  onClose: () => void; onDone: () => void
}) {
  const [to, setTo] = useState<string>(current && (MANUAL_METHODS as readonly string[]).includes(current) ? current : 'transferencia')
  const [value, setValue] = useState(String(amount))
  const [ref, setRef] = useState(reference ?? '')
  const [note, setNote] = useState('')
  const amountEditable = kind === 'manual' && !settled
  const newAmount = digits(value)
  const amountChanged = amountEditable && newAmount !== amount
  const refChanged = ref.trim() !== '' && ref.trim() !== (reference ?? '')
  const changed = to !== current || amountChanged || refChanged
  const ready = changed && (!amountChanged || (newAmount > 0 && note.trim().length >= 3))
  const act = useAction(async () => {
    await api.rpc('correct_payment', {
      p_id: paymentId, p_method: to,
      ...(amountChanged ? { p_amount: newAmount } : {}),
      ...(refChanged ? { p_reference: ref.trim() } : {}),
      ...(note.trim() ? { p_reason: note.trim() } : {}),
    })
    onDone()
    onClose()
  })
  return (
    <Modal title={`Corregir pago de ${money(amount)}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <p className="text-sm text-slate-700">Ahora dice <b>{money(amount)}</b> · <b>{PAY_METHODS[current ?? ''] ?? current ?? 'sin medio'}</b>{reference ? <> · ref. {reference}</> : null}. Quién lo recibió no cambia.</p>
        {amountEditable ? (
          <Field label="Valor (COP)" hint="Si lo cambias, cambia lo pagado y el saldo de la reserva.">
            {(id) => <TextInput id={id} inputMode="numeric" autoComplete="off" required value={fmt(value)} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />}
          </Field>
        ) : kind === 'manual' && settled ? (
          <Notice tone="info">La reserva ya está en una liquidación con el proveedor: el valor no se cambia aquí (primero se anula la liquidación). El medio y la referencia sí.</Notice>
        ) : null}
        <fieldset>
          <legend className="mb-1 text-xs font-extrabold text-navy">Fue por</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {MANUAL_METHODS.map((m) => (
              <label key={m} className={cx('flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border-2 px-3 text-sm font-bold', to === m ? 'border-deep bg-sea-50 text-deep' : 'border-navy/15 bg-white text-slate-700')}>
                <input type="radio" name="correct_method" className="size-4 shrink-0" checked={to === m} onChange={() => setTo(m)} /> {PAY_METHODS[m]}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Referencia (opcional)">{(id) => <TextInput id={id} value={ref} maxLength={120} onChange={(e) => setRef(e.target.value)} placeholder="p. ej. número de la transferencia" />}</Field>
        <Field label={amountChanged ? 'Motivo (obligatorio si cambias el valor)' : 'Nota (opcional)'}>
          {(id) => <TextInput id={id} value={note} maxLength={300} required={amountChanged} onChange={(e) => setNote(e.target.value)} placeholder={amountChanged ? 'p. ej. era $88.000, se registró mal' : 'p. ej. lo confirmé en el extracto'} />}
        </Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={!ready}>Guardar</Button>
        </div>
      </form>
    </Modal>
  )
}
