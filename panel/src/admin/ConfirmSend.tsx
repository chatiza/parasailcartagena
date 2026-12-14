import { useState, type ReactNode } from 'react'
import { Send } from 'lucide-react'
import { Button, Modal } from './ui'

/**
 * Reconfirmación antes de enviar algo al cliente (mensajes automáticos, plantillas o PDF): a quién y qué, y «Sí, enviar». Corta a
 * propósito: un vistazo y un toque más, para no mandarle algo al cliente equivocado.
 *
 *   const confirm = useConfirmSend()
 *   <Button onClick={() => confirm.ask({ to: 'Ana Ruiz', what: 'Solo el PDF' }, () => send())}>…</Button>
 *   {confirm.dialog}
 */
export interface ConfirmSendOpts {
  /** A quién: nombre del cliente o «48 clientes». */
  to: string
  /** Qué sale, en pocas palabras: «Cotización completa (4 mensajes)». */
  what: ReactNode
  /** Texto del botón (por defecto «Sí, enviar»). */
  ok?: string
}

export function useConfirmSend(): { ask: (opts: ConfirmSendOpts, onYes: () => void) => void; dialog: ReactNode } {
  const [pending, setPending] = useState<{ opts: ConfirmSendOpts; onYes: () => void } | null>(null)
  const close = () => setPending(null)
  const dialog = pending && (
    <Modal title={`¿Enviar a ${pending.opts.to}?`} onClose={close}>
      <p className="text-sm text-slate-700">{pending.opts.what}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button className="min-h-12" onClick={close}>Cancelar</Button>
        <Button variant="whatsapp" className="min-h-12" onClick={() => { const yes = pending.onYes; close(); yes() }}>
          <Send className="size-4" aria-hidden /> {pending.opts.ok ?? 'Sí, enviar'}
        </Button>
      </div>
    </Modal>
  )
  return { ask: (opts, onYes) => setPending({ opts, onYes }), dialog }
}
