import { useEffect, useState } from 'react'
import { Check, Copy, Gift, MessageCircle } from 'lucide-react'
import { business } from '../../config/business'
import { referralInvite, referralMessage, referralOffer } from '../../lib/referrals'
import { api } from '../api'
import { money } from '../format'
import { ChatLink } from '../ChatLink'
import { useAction } from '../hooks'
import { Button, Notice } from '../ui'
import type { ReferralInfo } from './ReferralField'

/** Lo que devuelve customer_referral: el programa, el código del cliente con sus cifras y quién lo recomendó a él. */
export interface CustomerReferralData {
  enabled: boolean
  percent: number | string
  reward_cop: number
  code: (ReferralInfo & { friends: number; traveled: number; earned_cop: number; paid_cop: number }) | null
  referred_by: { code: string; name: string } | null
}

const firstName = (n: string): string => n.trim().split(/\s+/)[0] ?? ''

/**
 * Referidos en la ficha del cliente (Reservas → Clientes): su código para recomendar (o «Crear su código»), cuántos amigos trajo y su
 * premio, el mensaje para mandárselo por WhatsApp y, si a él lo recomendó alguien, quién.
 */
export function CustomerReferral({ phone, name }: { phone: string; name: string }) {
  const [data, setData] = useState<CustomerReferralData | null>(null)
  const [tick, setTick] = useState(0)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let off = false
    api.rpc<CustomerReferralData>('customer_referral', { p_phone: phone }).then((r) => { if (!off) setData(r.result) }, () => undefined)
    return () => { off = true }
  }, [phone, tick])
  const create = useAction(async () => {
    await api.rpc('create_referral_code', { p_phone: phone, p_name: name.trim() || null })
    setTick((t) => t + 1)
  })
  if (!data || (!data.code && !data.referred_by && !data.enabled)) return null
  const c = data.code
  const invite = c ? referralInvite(firstName(name), c.code, c.percent, c.reward_cop, business.whatsappNumber) : ''
  const copy = async () => {
    if (!c) return
    try {
      await navigator.clipboard.writeText(referralMessage(c.code, c.percent, business.whatsappNumber))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }
  return (
    <section aria-label="Referidos" className="space-y-2 rounded-2xl bg-emerald-50/70 p-3 ring-1 ring-emerald-200">
      <h3 className="flex items-center gap-1.5 font-brand text-base text-navy"><Gift className="size-4 text-emerald-700" aria-hidden /> Referidos</h3>
      {data.referred_by && <p className="text-sm text-emerald-900">Lo recomendó <b>{data.referred_by.name || 'otro cliente'}</b> (código <span className="font-mono">{data.referred_by.code}</span>).</p>}
      {c ? (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Su código: <span className="rounded-xl border-2 border-dashed border-emerald-600 bg-white px-2.5 py-0.5 font-mono text-base font-bold tracking-wider text-navy">{c.code}</span>
            {!c.active && <span className="text-xs font-bold text-red-700">desactivado</span>}
          </p>
          <p className="text-xs text-slate-700">
            {c.friends ? `${c.friends} amigo${c.friends === 1 ? '' : 's'} compraron con su código · ${c.traveled} ya viajaron` : 'Ningún amigo ha comprado con su código todavía'}
            {c.earned_cop ? ` · premio ganado ${money(c.earned_cop)}${c.paid_cop ? ` (pagado ${money(c.paid_cop)})` : ''}` : ''}.
          </p>
          {c.active && data.enabled && (
            <>
              <p className="text-xs text-slate-600">Con su código, {referralOffer(c.percent, c.reward_cop, 'staff')}.</p>
              <div className="flex flex-wrap gap-2">
                <ChatLink phone={phone} name={name} text={invite} label="Enviarle su código" className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700"><MessageCircle className="size-4" aria-hidden /> Enviarle su código</ChatLink>
                <Button small onClick={() => void copy()}>{copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? 'Copiado' : 'Copiar mensaje para sus amigos'}</Button>
              </div>
            </>
          )}
        </>
      ) : data.enabled ? (
        <>
          <p className="text-xs text-slate-700">Dale su código para que recomiende a sus amigos: {referralOffer(data.percent, data.reward_cop, 'staff')}.</p>
          <Button small variant="primary" busy={create.busy} onClick={() => void create.run()}><Gift className="size-4" aria-hidden /> Crear su código</Button>
          {create.error && <Notice tone="danger">{create.error}</Notice>}
        </>
      ) : null}
    </section>
  )
}
