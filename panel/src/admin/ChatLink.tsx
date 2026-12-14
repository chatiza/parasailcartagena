import { useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api } from './api'
import { useMaybeAdmin } from './context'
import { copyText } from './CopyReport'
import { superchatLink, waDigits, waLink } from './format'
import { SUPERCHAT_APP } from '../lib/superchatLinks'
import { Button, LINK_BTN_MD, Modal, Notice } from './ui'

/**
 * El botón para escribirle a un cliente. Para el administrador y los asesores abre SU conversación en Superchat (la bandeja del equipo), así
 * todo queda en el mismo chat del cliente. Superchat no deja el mensaje escrito: si hay un mensaje sugerido, el toque lo copia para pegarlo
 * allá. Los demás roles (operación, conductor, aliados) no usan Superchat: abren WhatsApp con el mensaje escrito, como siempre.
 *
 * El workspace de Superchat es compartido con otras marcas y el «Superchat Link» por celular deja que Superchat escoja la conversación: abría
 * chats de otros buzones. Por eso el panel le pregunta al servidor (`POST /api/admin/chat-open`) por la conversación del cliente en el canal de
 * Parasail Cartagena y abre ESA. La consulta empieza al acercar el dedo o el mouse (y se guarda unos minutos): si ya está lista al tocar, abre directo;
 * si no, abre en cuanto llega, y si el navegador bloquea esa ventana (Safari), muestra «Abrir en Superchat» para tocarlo.
 */
export function useChatHref(): (phone: string | null | undefined, opts?: { name?: string | null; text?: string }) => { href: string; superchat: boolean } | null {
  const role = useMaybeAdmin()?.me.role
  const sc = role === 'admin' || role === 'advisor'
  return (phone, opts = {}) => {
    const href = sc ? superchatLink(phone, opts.name) : waLink(phone, opts.text)
    return href ? { href, superchat: sc } : null
  }
}

/** Lo que respondió el servidor (ver `chatOpen` en api/_lib/admin/saleChat.ts). */
export interface ChatTarget {
  url: string
  match: 'empresa' | 'new' | 'other' | 'unknown'
}

const TTL_MS = 5 * 60_000
const found = new Map<string, { at: number; promise: Promise<ChatTarget>; value?: ChatTarget }>()

/** La conversación del cliente en Superchat (una consulta por celular cada 5 minutos). Si el servidor falla, el enlace por celular. */
export function chatTarget(phone: string, name?: string | null): { promise: Promise<ChatTarget>; value?: ChatTarget } {
  const key = waDigits(phone) ?? phone
  const hit = found.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit
  const entry: { at: number; promise: Promise<ChatTarget>; value?: ChatTarget } = { at: Date.now(), promise: Promise.resolve({ url: '', match: 'unknown' }) }
  entry.promise = api.post<ChatTarget>('chat-open', { phone, name: name ?? null }).then(
    (r) => (entry.value = r),
    () => {
      found.delete(key)
      return { url: superchatLink(phone, name) ?? SUPERCHAT_APP, match: 'unknown' as const }
    },
  )
  found.set(key, entry)
  return entry
}

/** Solo para las pruebas. */
export const forgetChatTargets = () => found.clear()

export function ChatLink({ phone, name, text, className, label, stop, onOpen, children }: {
  phone: string | null | undefined
  /** Nombre del cliente (Superchat lo guarda si el contacto no tenía). */
  name?: string | null
  /** Mensaje sugerido: en WhatsApp va escrito; en Superchat se copia al tocar. */
  text?: string
  className?: string
  /** Para lectores de pantalla (p. ej. «Escribirle a Ana»). */
  label?: string
  /** No dejar que el toque abra la fila donde está el botón. */
  stop?: boolean
  /** Además de abrir el chat (p. ej. marcar «contactado»). */
  onOpen?: () => void
  children: ReactNode
}) {
  const link = useChatHref()(phone, { name, text })
  const [ready, setReady] = useState<ChatTarget | null>(null)
  const [busy, setBusy] = useState(false)
  const [sheet, setSheet] = useState<ChatTarget | null>(null)
  if (!link || !phone) return null
  const sc = link.superchat
  const hint = sc ? (text ? 'Abre su chat de Parasail Cartagena en Superchat. El mensaje sugerido queda copiado: pégalo allá.' : 'Abre su chat de Parasail Cartagena en Superchat.') : undefined
  const direct = ready && ready.match !== 'other' ? ready.url : null

  const prefetch = () => {
    if (!sc || ready) return
    const t = chatTarget(phone, name)
    if (t.value) setReady(t.value)
    else void t.promise.then((v) => setReady(v))
  }

  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (stop) e.stopPropagation()
    if (sc && text) void copyText(text)
    onOpen?.()
    if (!sc) return
    const t = chatTarget(phone, name)
    // Ya se sabe cuál es: el enlace sigue su camino normal (pestaña nueva), con la dirección de SU conversación.
    if (t.value && t.value.match !== 'other') {
      e.currentTarget.href = t.value.url
      return
    }
    e.preventDefault()
    if (busy) return // un doble toque mientras busca no abre dos ventanas
    if (t.value) {
      setSheet(t.value)
      return
    }
    setBusy(true)
    void t.promise.then((v) => {
      setBusy(false)
      setReady(v)
      if (v.match !== 'other') {
        const w = window.open(v.url, '_blank')
        if (w) {
          w.opener = null
          return
        }
      }
      setSheet(v)
    })
  }

  return (
    <>
      <a
        href={direct ?? link.href}
        target="_blank"
        rel="noreferrer"
        className={busy ? `${className ?? ''} animate-pulse` : className}
        title={hint}
        aria-label={label ? `${label}${sc ? ' en Superchat' : ' por WhatsApp'}` : undefined}
        aria-busy={busy || undefined}
        data-chat={sc ? 'superchat' : 'whatsapp'}
        onPointerEnter={prefetch}
        onPointerDown={prefetch}
        onFocus={prefetch}
        onClick={onClick}
      >
        {children}
      </a>
      {sheet && createPortal(<ChatSheet target={sheet} phone={phone} name={name} copied={!!text} onClose={() => setSheet(null)} />, document.body)}
    </>
  )
}

/** Cuando no se puede abrir directo: el chat es de otra marca, o el navegador bloqueó la ventana nueva. */
function ChatSheet({ target, phone, name, copied, onClose }: { target: ChatTarget; phone: string; name?: string | null; copied: boolean; onClose: () => void }) {
  const [numberCopied, setNumberCopied] = useState(false)
  const who = name?.trim() || 'Este cliente'
  const number = `+${waDigits(phone) ?? phone}`
  return (
    // Los toques dentro de la ventana no llegan a la fila donde está el botón.
    <div onClick={(e) => e.stopPropagation()}>
      {target.match === 'other' ? (
        <Modal title="Sin chat en Parasail Cartagena" onClose={onClose}>
          <div className="space-y-4 text-sm text-slate-700">
            <Notice tone="warning">
              <b>{who}</b> todavía no tiene conversación en el WhatsApp de Parasail Cartagena: su chat en Superchat es de otra marca, por eso no lo abrimos.
            </Notice>
            <p>
              Para escribirle desde Parasail Cartagena, en Superchat empieza una conversación nueva con su número (<b>{number}</b>) y elige el canal de
              WhatsApp de Parasail Cartagena.
            </p>
            {copied && <p>El mensaje sugerido ya quedó copiado.</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void copyText(number).then(setNumberCopied)}>{numberCopied ? 'Número copiado ✓' : 'Copiar su número'}</Button>
              <a className={LINK_BTN_MD} href={`${SUPERCHAT_APP}/inbox`} target="_blank" rel="noreferrer" onClick={onClose}>
                Abrir Superchat
              </a>
            </div>
          </div>
        </Modal>
      ) : (
        <Modal title="Su chat en Superchat" onClose={onClose}>
          <div className="space-y-4 text-sm text-slate-700">
            <p>
              {target.match === 'empresa'
                ? `Listo: es su conversación en el WhatsApp de Parasail Cartagena.`
                : target.match === 'new'
                  ? `${who} todavía no tiene conversación en Superchat: se empieza con su número.`
                  : 'No pudimos confirmar el buzón en Superchat: se abre su chat por su número.'}
              {copied ? ' El mensaje sugerido ya quedó copiado.' : ''}
            </p>
            <a className={LINK_BTN_MD} href={target.url} target="_blank" rel="noreferrer" onClick={onClose}>
              Abrir en Superchat
            </a>
          </div>
        </Modal>
      )}
    </div>
  )
}
