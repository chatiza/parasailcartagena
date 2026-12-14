import { useState, type ReactNode } from 'react'
import { MessageCircle, MessageCircleOff } from 'lucide-react'
import { api } from './api'
import { useAction } from './hooks'
import { day } from './format'
import { expLabel } from './labels'
import { Button, Modal, Notice } from './ui'

/** Lo que responde la base cuando aprobar un pago deja la reserva pagada (y el cliente aún no recibió el «pago recibido»). */
export interface ClosesSale { booking_id: string; holder_name: string; plan_name: string | null; experience_id: string; date: string; amount: number; old: boolean }

/**
 * La pregunta del pago total: con este pago la reserva queda pagada, ¿le mandamos al cliente el WhatsApp de «pago recibido»?
 * Sirve para no escribirles a clientes de reservas viejas que solo se están organizando. Las dos respuestas aprueban el pago.
 */
export function SendReceivedQuestion({ info, value, onChange }: { info: Pick<ClosesSale, 'holder_name' | 'plan_name' | 'experience_id' | 'date' | 'old'>; value: boolean | null; onChange: (send: boolean) => void }) {
  const opt = (send: boolean, label: string, Icon: typeof MessageCircle) => (
    <label className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border-2 px-3 text-sm font-bold ${value === send ? 'border-deep bg-sea-50 text-deep' : 'border-navy/15 bg-white text-slate-700'}`}>
      <input type="radio" name="send_received" className="size-4" checked={value === send} onChange={() => onChange(send)} />
      <Icon className="size-4" aria-hidden /> {label}
    </label>
  )
  return (
    <fieldset className="space-y-2 rounded-2xl bg-cream/60 p-3 ring-2 ring-navy/10">
      <legend className="sr-only">¿Le enviamos el mensaje de pago recibido al cliente?</legend>
      <p className="text-sm text-slate-800">
        Con este pago la reserva de <b>{info.holder_name}</b> ({expLabel(info.experience_id, info.plan_name)} · {day(info.date, false)}) queda <b>pagada por completo</b>.
        ¿Le enviamos por WhatsApp el mensaje de <b>«pago recibido»</b>?
      </p>
      {info.old && <Notice tone="warning">La actividad ya pasó hace más de 3 días: si solo estás organizando una reserva vieja, no hace falta enviarlo.</Notice>}
      <div className="grid grid-cols-2 gap-2">
        {opt(true, 'Sí, enviar', MessageCircle)}
        {opt(false, 'No enviar', MessageCircleOff)}
      </div>
    </fieldset>
  )
}

/**
 * Aprobar un pago (lista de Pagos, ficha de la reserva y «Registrar pago» con «aprobar de una vez»). Si con él la reserva queda
 * pagada, antes pregunta si se le manda el «pago recibido» al cliente; si no la completa, aprueba directo, como siempre.
 * `onCancel`: se volvió atrás en la pregunta (el pago sigue «por verificar»).
 */
export function useApprovePayment(onDone: () => void, onCancel?: () => void): { approve: (id: string, comment?: string) => Promise<void>; busy: boolean; error: string | null; modal: ReactNode } {
  const [ask, setAsk] = useState<{ id: string; comment?: string; info: ClosesSale } | null>(null)
  const [send, setSend] = useState<boolean | null>(null)
  const act = useAction(async (id: string, comment: string | undefined, notify?: boolean) => {
    if (notify === undefined) {
      // Si la base aún no sabe responder (o falla la consulta), se aprueba como siempre: nunca bloquea la aprobación.
      const closes = await api.rpc<ClosesSale | null>('payment_closes_sale', { p_id: id }).then((r) => r.result, () => null)
      if (closes) {
        setSend(null)
        setAsk({ id, comment, info: closes })
        return
      }
    }
    await api.rpc('verify_payment', { p_id: id, p_approve: true, ...(comment ? { p_comment: comment } : {}), ...(notify === undefined ? {} : { p_notify: notify }) })
    setAsk(null)
    onDone()
  })
  const cancel = () => { setAsk(null); onCancel?.() }
  const modal = ask && (
    <Modal title="Aprobar pago · reserva pagada" onClose={cancel}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (send !== null) void act.run(ask.id, ask.comment, send) }}>
        <SendReceivedQuestion info={ask.info} value={send} onChange={setSend} />
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button onClick={cancel}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={send === null}>{send === false ? 'Aprobar sin enviar' : send ? 'Aprobar y enviar' : 'Aprobar'}</Button>
        </div>
      </form>
    </Modal>
  )
  return { approve: async (id, comment) => { await act.run(id, comment) }, busy: act.busy, error: ask ? null : act.error, modal }
}
