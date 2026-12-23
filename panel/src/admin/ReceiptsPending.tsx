import { Check, MessageCircle, ReceiptText, X } from 'lucide-react'
import { api, type Page } from './api'
import { useAdmin } from './context'
import { money, num } from './format'
import { useAction, useQuery } from './hooks'
import { ago } from './pages/Today'
import { Panel } from './pages/ads/kit'
import { superchatConversationLink, superchatLink } from '../lib/superchatLinks'
import { Badge, Button, Notice } from './ui'

/**
 * Pendientes → «Comprobantes por verificar» (administrador): lo que la IA detectó en el chat como el pago de un cliente. Solo avisa: el pago
 * se registra en su cotización o reserva, después de ver la plata en el banco.
 */

export interface PendingReceipt {
  id: string; created_at: string; status: 'pending' | 'checking'; phone: string | null; customer_name: string | null; quote_id: string | null
  amount_cop: number | null; bank: string | null; paid_at: string | null; reference: string | null; recipient: string | null
  ai_error: string | null; conversation_id: string | null
}

function ReceiptRow({ r, onChanged }: { r: PendingReceipt; onChanged: () => void }) {
  const { go } = useAdmin()
  const resolve = useAction(async (status: 'verified' | 'discarded') => {
    await api.rpc('resolve_payment_receipt', { p_id: r.id, p_status: status })
    onChanged()
  })
  const name = r.customer_name || (r.phone ? `+${r.phone}` : 'Cliente de WhatsApp')
  const chat = superchatConversationLink(r.conversation_id) ?? superchatLink(r.phone, r.customer_name)
  const unread = !!r.ai_error || r.status === 'checking'
  const facts = [r.bank, r.paid_at, r.recipient ? `para ${r.recipient}` : null, r.reference ? `ref. ${r.reference}` : null].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-white p-3 ring-2 ring-crab/25">
      <div className="min-w-[13rem] flex-1">
        <p className="font-extrabold text-navy">{name}{r.customer_name && r.phone && <span className="ml-1.5 text-xs font-semibold text-slate-600">+{r.phone}</span>}</p>
        {unread
          ? <p className="mt-0.5"><Badge tone="warning">No se pudo leer: ábrelo en el chat</Badge></p>
          : <p className="text-lg font-extrabold text-ink">{r.amount_cop ? money(r.amount_cop) : 'Valor no legible'}</p>}
        {facts && <p className="break-words text-sm text-ink">{facts}</p>}
        <p className="mt-0.5 text-xs font-semibold text-slate-600">Llegó {ago(r.created_at)}</p>
        {resolve.error && <div className="mt-2"><Notice tone="danger">{resolve.error}</Notice></div>}
      </div>
      <div className="flex flex-wrap gap-2">
        {chat && (
          <a href={chat} target="_blank" rel="noreferrer" aria-label={`Abrir el chat de ${name} en Superchat`} className="inline-flex items-center gap-1.5 rounded-full bg-palm px-3 py-1.5 text-sm font-extrabold text-navy shadow-sm">
            <MessageCircle className="size-4" aria-hidden /> Abrir chat
          </a>
        )}
        {r.quote_id && <Button small variant="secondary" onClick={() => go('cotizaciones', r.quote_id!)}>Cotización</Button>}
        <Button small variant="primary" busy={resolve.busy} onClick={() => void resolve.run('verified')}><Check className="size-4" aria-hidden /> Ya lo verifiqué</Button>
        <Button small variant="ghost" disabled={resolve.busy} onClick={() => void resolve.run('discarded')}><X className="size-4" aria-hidden /> No es un pago</Button>
      </div>
    </li>
  )
}

export function ReceiptsPending() {
  const res = useQuery<Page<PendingReceipt>>('receipts', { size: 50 }, { refreshMs: 60_000 })
  const rows = res.data?.rows ?? []
  if (!rows.length) return null
  return (
    <section id="hoy-receipts" aria-label="Comprobantes por verificar" className="scroll-mt-24">
      <Panel title={<span className="flex flex-wrap items-baseline gap-x-2">Comprobantes por verificar<span className="font-sans text-sm font-bold text-navy/60">· {num(res.data?.total ?? rows.length)}</span></span>} icon={ReceiptText}>
        <p className="-mt-1 mb-3 text-sm text-slate-600">La IA los detectó en el chat. Mira en el banco que la plata haya llegado y registra el pago en su cotización.</p>
        <ul className="grid gap-2 xl:grid-cols-2">{rows.map((r) => <ReceiptRow key={r.id} r={r} onChanged={res.reload} />)}</ul>
      </Panel>
    </section>
  )
}
