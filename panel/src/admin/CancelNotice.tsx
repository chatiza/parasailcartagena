import { useState } from 'react'
import { Ban, CheckCircle2, MessageCircle, RotateCcw } from 'lucide-react'
import { api } from './api'
import { useAction } from './hooks'
import { Button, Field, Modal, Notice, TextArea } from './ui'

/** Por qué no salió el aviso de reserva cancelada (lo que responde /cancel-notice con ok: false). */
const FAIL: Record<string, string> = {
  template_not_configured: 'Falta la plantilla «Reserva cancelada» (Comunicación → WhatsApp → Plantillas).',
  template_pending: 'La plantilla «reserva_cancelada» aún no está aprobada por Meta.',
  already_sent: 'Ya se le había avisado.',
  paid: 'El cliente tiene pagos: no se le dice «por falta de pago».',
  invalid_phone: 'El celular no es válido.',
  no_whatsapp_chat: 'No hay chat de WhatsApp para este cliente.',
  rate_limited: 'Superchat está ocupado. Reintenta en un minuto.',
  network_error: 'Sin conexión con Superchat. Reintenta.',
  rejected: 'Superchat no lo aceptó. Revisa el número.',
}

/**
 * Anular una reserva o una cotización con su motivo y, si el cliente no pagó nada, avisarle por WhatsApp que su reserva fue cancelada por
 * falta de pago (plantilla `reserva_cancelada`). La casilla viene marcada: al anular, el aviso sale en ese momento. Si el aviso no sale,
 * lo anulado queda anulado y se puede reintentar el aviso.
 */
export function CancelWithNotice({ title, confirm, hint, notify, onCancel, onClose, onDone, extra, ready = true, reasonLabel = 'Motivo', minReason = 3 }: {
  title: string
  confirm: string
  hint?: string
  /** Campos propios encima del motivo (p. ej. la categoría de la cancelación de una reserva). */
  extra?: React.ReactNode
  /** false mientras falte algo de `extra`. */
  ready?: boolean
  reasonLabel?: string
  /** Letras mínimas del motivo (0 = opcional). */
  minReason?: number
  /** A quién y por dónde avisar; null si no aplica (ya pagó algo o no hay a quién escribirle). */
  notify: { name: string; path: string } | null
  onCancel: (reason: string) => Promise<unknown>
  onClose: () => void
  onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const [send, setSend] = useState(true)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const notice = useAction(async () => {
    try {
      const r = await api.post<{ ok: boolean; reason?: string }>(notify!.path, {})
      setResult(r.ok ? { ok: true, text: `Le avisamos a ${notify!.name} por WhatsApp.` } : { ok: false, text: FAIL[r.reason ?? ''] ?? 'No salió el aviso. Reintenta.' })
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : 'No salió el aviso. Reintenta.' })
    }
  })
  const run = useAction(async () => {
    await onCancel(reason.trim())
    setCancelled(true)
    if (notify && send) await notice.run()
    else onDone()
  })

  if (cancelled) {
    return (
      <Modal title={title} onClose={onDone}>
        <div className="space-y-3">
          <Notice tone="success"><CheckCircle2 className="mr-1 inline size-4" aria-hidden />Anulada.</Notice>
          {notice.busy && <Notice>Avisándole a {notify?.name}…</Notice>}
          {result && <Notice tone={result.ok ? 'success' : 'warning'}>{result.ok ? result.text : <>El aviso no salió: {result.text}</>}</Notice>}
          <div className="grid grid-cols-2 gap-2">
            {result && !result.ok ? <Button busy={notice.busy} onClick={() => void notice.run()}><RotateCcw className="size-4" aria-hidden /> Reintentar aviso</Button> : <span />}
            <Button variant="primary" disabled={notice.busy} onClick={onDone}>Listo</Button>
          </div>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run.run() }}>
        {extra}
        <Field label={reasonLabel} hint={hint}>{(id) => <TextArea id={id} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus={!extra} required={minReason > 0} minLength={minReason || undefined} maxLength={300} />}</Field>
        {notify && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-emerald-50 px-3 py-2.5 ring-1 ring-emerald-200">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={send} onChange={(e) => setSend(e.target.checked)} />
            <span className="text-sm font-bold text-emerald-900"><MessageCircle className="mr-1 inline size-4 align-[-3px]" aria-hidden />Avisarle a {notify.name} por WhatsApp que su reserva fue cancelada por falta de pago</span>
          </label>
        )}
        {run.error && <Notice tone="danger">{run.error}</Notice>}
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="danger" busy={run.busy} disabled={!ready || reason.trim().length < minReason}><Ban className="size-4" aria-hidden /> {confirm}</Button>
        </div>
      </form>
    </Modal>
  )
}
