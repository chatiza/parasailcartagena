import { useId, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, MessageCircle, Send } from 'lucide-react'
import { api } from './api'
import { ChatLink } from './ChatLink'
import { useMaybeAdmin } from './context'
import { useAction } from './hooks'
import { Button, Modal, Notice, TextArea } from './ui'

/**
 * «Enviar por WhatsApp» un mensaje sugerido (avisar un cambio, el saludo de una cotización, «Sin pagar», Postventa, la sugerencia de la IA)
 * DIRECTO en la conversación del cliente en Superchat, sin plantilla: primero se ve y se puede corregir, y sale con «Enviar». El servidor
 * busca el número en el registro (con la sesión de quien envía) y espera a que WhatsApp lo confirme.
 * Si el cliente no ha escrito en 24 h, WhatsApp no deja mensajes libres: lo dice y ofrece abrir el chat en Superchat (para una plantilla).
 * Los roles que no usan Superchat (operación, conductor, aliados) siguen con WhatsApp y el mensaje escrito.
 */

export type ChatKind = 'booking' | 'quote' | 'prospect' | 'lead' | 'review'
interface SendResult { ok: boolean; confirmed?: boolean; reason?: string }

const FAIL: Record<string, string> = {
  window_closed: 'La conversación está cerrada: el cliente no ha escrito en las últimas 24 horas. Ábrela en Superchat y envíale una plantilla.',
  not_delivered: 'WhatsApp no lo entregó (lo más común: el cliente no ha escrito en 24 horas). Ábrela en Superchat y envíale una plantilla.',
  rate_limited: 'Superchat está recibiendo muchos mensajes. Espera un momento y vuelve a intentar.',
  network_error: 'No hubo conexión con Superchat. Vuelve a intentar.',
  rejected: 'Superchat no aceptó el mensaje. Revísalo en Auditoría → Errores de integración.',
}

function SendModal({ kind, id, phone, name, text, onClose, onSent }: {
  kind: ChatKind; id: string; phone: string | null | undefined; name?: string | null; text: string; onClose: () => void; onSent?: () => void
}) {
  const [msg, setMsg] = useState(text)
  const [result, setResult] = useState<SendResult | null>(null)
  const boxId = useId()
  const send = useAction(async () => {
    const r = await api.post<SendResult>('chat-send', { kind, id, text: msg.trim() })
    setResult(r)
    if (r.ok) onSent?.()
  })
  const done = result?.ok === true
  return (
    <Modal title={`Enviar por WhatsApp${name ? ` a ${name}` : ''}`} onClose={onClose}>
      <div className="space-y-3">
        {!done && (
          <>
            <label htmlFor={boxId} className="block text-sm font-bold text-navy">Mensaje (puedes corregirlo antes de enviarlo)</label>
            <TextArea id={boxId} value={msg} onChange={(e) => setMsg(e.target.value)} rows={6} maxLength={1000} />
            <p className="text-xs text-slate-600">Sale por Superchat, en su conversación de WhatsApp. Solo llega si el cliente escribió en las últimas 24 horas.</p>
          </>
        )}
        {done && (
          <p role="status" className="flex items-start gap-1.5 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-900 ring-1 ring-emerald-200">
            <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
            {result?.confirmed ? 'Enviado: WhatsApp se lo entregó.' : 'Enviado: Superchat lo recibió (WhatsApp todavía no confirma la entrega).'}
          </p>
        )}
        {result && !result.ok && (
          <p role="alert" className="flex items-start gap-1.5 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800 ring-1 ring-red-200">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {FAIL[result.reason ?? ''] ?? 'No se pudo enviar. Vuelve a intentar.'}
          </p>
        )}
        {send.error && <Notice tone="danger">{send.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          {done ? (
            <Button variant="primary" onClick={onClose}>Listo</Button>
          ) : (
            <>
              <Button onClick={onClose}>Cancelar</Button>
              <ChatLink phone={phone} of={kind === 'quote' || kind === 'prospect' || kind === 'booking' ? { kind, id } : undefined} name={name} text={msg.trim()} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-white px-4 text-sm font-bold text-emerald-800 ring-2 ring-inset ring-emerald-200 hover:bg-emerald-50">
                <MessageCircle className="size-4" aria-hidden /> Abrir conversación
              </ChatLink>
              <Button variant="primary" busy={send.busy} disabled={!msg.trim()} onClick={() => void send.run()}>
                <Send className="size-4" aria-hidden /> Enviar
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function SendChat({ kind, id, phone, name, text, label, className, onSent, children }: {
  kind: ChatKind
  /** El registro (reserva, cotización…): de ahí sale el número, con los permisos de quien envía. */
  id: string
  phone: string | null | undefined
  name?: string | null
  text: string
  /** Para lectores de pantalla. */
  label?: string
  className?: string
  onSent?: () => void
  children: ReactNode
}) {
  const role = useMaybeAdmin()?.me.role
  const [open, setOpen] = useState(false)
  // Operación, conductor y aliados: WhatsApp con el mensaje escrito (no usan Superchat).
  if (role !== 'admin' && role !== 'advisor') return <ChatLink phone={phone} name={name} text={text} label={label} className={className}>{children}</ChatLink>
  return (
    <>
      <button type="button" className={className} aria-label={label ? `${label}: enviar por WhatsApp` : undefined} onClick={(e) => { e.stopPropagation(); setOpen(true) }}>
        {children}
      </button>
      {open && <SendModal kind={kind} id={id} phone={phone} name={name} text={text} onClose={() => setOpen(false)} onSent={onSent} />}
    </>
  )
}
