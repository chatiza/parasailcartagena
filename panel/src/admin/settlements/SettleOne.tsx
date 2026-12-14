import { useState } from 'react'
import { Check, HandCoins } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../hooks'
import { PAY_METHODS, expLabel } from '../labels'
import { day, money } from '../format'
import { CopyClosingButton } from './CopyClosing'
import { Button, Field, Modal, Notice, Select, TextInput, cx } from '../ui'

/**
 * «Liquidar esta reserva»: una sola reserva, sin esperar al cierre del mes (migración 20270303000000, settle_booking). Si el cliente le
 * pagó a Parasail Cartagena, se le transfiere al proveedor su valor neto; si le pagó al proveedor (o a el dueño), el proveedor nos devuelve la
 * diferencia. Parasail Cartagena solo debe lo que recibió menos su parte: el saldo que el cliente no le pagó a Parasail Cartagena lo cobra el proveedor y
 * también se descuenta (20270304000000). Se marca pagada en el mismo paso (medio y referencia) o se deja en borrador. Al terminar, el
 * mensaje para el grupo.
 */

export interface SettleRow {
  id: string; date: string; experience_id: string; plan_name: string | null; holder_name: string; pax: number
  commission_cop: number; provider_collected_cop: number; unverified_n: number; balance_cop: number
  /** El saldo del cliente que se da por cobrado por el proveedor (desde 20270304000000; sin esa migración no viene). */
  client_unpaid_cop?: number
}
interface SettleResult { settlement_id: string; status: string; net_cop: number; payment_method: string | null; payment_reference: string | null }

/** Quién le paga a quién por una reserva (valor neto del proveedor − lo que él o el dueño ya cobraron − el saldo del cliente que cobra él). */
export function whoPays(net: number, provName: string): string {
  if (net > 0) return `Parasail Cartagena le debe a ${provName} ${money(net)}`
  if (net < 0) return `${provName} le debe a Parasail Cartagena ${money(-net)}`
  return 'Nadie le debe a nadie'
}

export function SettleOneModal({ row, provName, onClose, onDone }: { row: SettleRow; provName: string; onClose: () => void; onDone: () => void }) {
  const unpaid = row.client_unpaid_cop ?? 0
  const net = row.commission_cop - row.provider_collected_cop - unpaid
  const [paidNow, setPaidNow] = useState(true)
  const [method, setMethod] = useState('transferencia')
  const [reference, setReference] = useState('')
  const [done, setDone] = useState<SettleResult | null>(null)
  const blocked = row.unverified_n > 0
  const act = useAction(async () => {
    const res = await api.rpc<SettleResult>('settle_booking', {
      p_booking: row.id, p_paid: paidNow,
      ...(paidNow ? { p_method: net === 0 ? 'otro' : method, ...(reference.trim() ? { p_reference: reference.trim() } : {}) } : {}),
    })
    setDone(res.result)
  })
  const close = () => { if (done) onDone(); onClose() }

  if (done) {
    const paid = done.status === 'paid'
    return (
      <Modal title={`Liquidada · ${row.holder_name}`} onClose={close}>
        <div className="space-y-3">
          <Notice tone="success">
            <b>{row.holder_name}</b> quedó liquidada{paid ? ' y pagada' : ' en borrador (la marcas pagada en Liquidaciones)'}.
            {paid && net !== 0 && <> {net > 0 ? `Parasail Cartagena le transfirió a ${provName}` : `${provName} le pagó a Parasail Cartagena`} {money(Math.abs(net))}{done.payment_reference ? ` · ref. ${done.payment_reference}` : ''}.</>}
          </Notice>
          <p className="text-sm text-slate-700">Copia el mensaje y pégalo en el grupo de WhatsApp{paid && net !== 0 ? ', con la foto del comprobante' : ''}. Lleva cada pago, quién lo recibió y las cuentas con {provName}.</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button onClick={close}><Check className="size-4" aria-hidden /> Listo · seguir</Button>
            <CopyClosingButton bookingId={row.id} eager version={done.settlement_id} small={false} />
          </div>
        </div>
      </Modal>
    )
  }

  const choices: [boolean, string][] = [
    [true, net > 0 ? `Sí, ya le transferí a ${provName}` : net < 0 ? `Sí, ${provName} ya nos pagó` : 'Sí, cerrarla ya'],
    [false, 'Todavía no: dejarla en borrador'],
  ]
  return (
    <Modal title={`Liquidar · ${row.holder_name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <p className="text-sm font-semibold text-slate-600">{day(row.date, false)} · {expLabel(row.experience_id, row.plan_name)} · {row.pax} pers.</p>
        <dl className="divide-y divide-navy/5 rounded-2xl bg-white text-sm ring-2 ring-navy/10">
          <div className="flex justify-between gap-2 px-3 py-2"><dt>Valor neto de {provName}</dt><dd className="font-bold tabular-nums">{money(row.commission_cop)}</dd></div>
          <div className="flex justify-between gap-2 px-3 py-2"><dt>Ya lo cobró {provName}</dt><dd className="font-bold tabular-nums">− {money(row.provider_collected_cop)}</dd></div>
          {unpaid > 0 && <div className="flex justify-between gap-2 px-3 py-2"><dt>Saldo del cliente, lo cobra {provName}</dt><dd className="font-bold tabular-nums">− {money(unpaid)}</dd></div>}
          <div className={cx('flex justify-between gap-2 rounded-b-2xl px-3 py-2 font-extrabold', net < 0 ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900')}>
            <dt>{net > 0 ? `Parasail Cartagena le paga a ${provName}` : net < 0 ? `${provName} le paga a Parasail Cartagena` : 'Nadie le debe a nadie'}</dt>
            <dd className="tabular-nums">{money(Math.abs(net))}</dd>
          </div>
        </dl>
        {blocked && <Notice tone="danger">Esta reserva tiene un pago por verificar. Apruébalo o recházalo antes de liquidarla (si no, las cuentas quedarían mal).</Notice>}
        {!blocked && unpaid > 0 && <Notice tone="info">El cliente no le pagó {money(unpaid)} a Parasail Cartagena: se da por cobrado por {provName} (lo paga allá). Si después te lo paga a ti, ese dinero se lo debes a {provName}.</Notice>}
        {!blocked && unpaid === 0 && row.balance_cop > 0 && <Notice tone="warning">El cliente todavía debe {money(row.balance_cop)}. Lo que pague después ya no cambia esta liquidación.</Notice>}

        {!blocked && (
          <>
            <fieldset>
              <legend className="mb-1 text-sm font-bold text-navy">¿Ya se hizo el pago?</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {choices.map(([v, l]) => (
                  <label key={String(v)} className={cx('flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border-2 px-3 text-sm font-bold', paidNow === v ? 'border-deep bg-sea-50 text-deep' : 'border-navy/15 bg-white text-slate-700')}>
                    <input type="radio" name="settle_paid" className="size-4 shrink-0" checked={paidNow === v} onChange={() => setPaidNow(v)} /> <span className="min-w-0 break-words">{l}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {paidNow && net !== 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={net < 0 ? 'Medio con que nos pagó' : 'Medio de pago'}>{(id) => (
                  <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>{['transferencia', 'nequi', 'efectivo', 'otro'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>
                )}</Field>
                <Field label="Referencia (opcional)">{(id) => <TextInput id={id} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="p. ej. número de la transferencia" />}</Field>
              </div>
            )}
            <p className="text-xs text-slate-600">
              {paidNow ? 'Queda pagada: ya no se puede anular ni cambiar quién recibió los pagos de esta reserva.' : 'Queda en borrador: la marcas pagada después en Liquidaciones, o la anulas si te equivocaste.'}
            </p>
          </>
        )}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={blocked}>
            <HandCoins className="size-4" aria-hidden /> {!paidNow ? 'Liquidar (pagar después)' : net === 0 ? 'Liquidar (a paz y salvo)' : 'Liquidar y marcar pagada'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
