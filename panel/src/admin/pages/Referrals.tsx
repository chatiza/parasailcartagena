import { useState } from 'react'
import { Gift, HandCoins, MessageCircle, Plane, Settings2, ShoppingBag, Ticket, Users } from 'lucide-react'
import { percentText } from '../../lib/referrals'
import { api } from '../api'
import { day, money, num, stamp } from '../format'
import { ChatLink } from '../ChatLink'
import { useAction, useQuery } from '../hooks'
import { Panel } from './ads/kit'
import { Badge, Button, DataTable, Empty, ErrorState, Field, Kpi, Loading, Notice, PageTitle, TextInput, cx, type Col } from '../ui'

/**
 * Postventa → Referidos (solo el administrador): cada cliente feliz recomienda a sus amigos con su código. El amigo tiene un descuento en
 * su primera compra y quien lo recomendó gana un premio cuando el amigo viaja. Aquí se ven los códigos, cuánto le vendieron sus amigos,
 * los premios por pagar (y se marcan pagados) y los ajustes del programa (referrals_board en la base).
 */

export interface ReferralSettings { enabled: boolean; friend_percent: number | string; reward_cop: number }
export interface CodeRow {
  id: string; code: string; name: string; phone: string; source: 'review' | 'staff' | 'rebuy'; active: boolean; created_at: string
  friends: number; sold_cop: number; to_pay_cop: number; paid_cop: number
}
export type ReferralState = 'pending' | 'earned' | 'paid' | 'void'
export interface ReferralRow {
  id: string; code: string; referrer: string; referrer_phone: string; friend: string; created_at: string; plans: string | null; first_date: string | null
  sold_cop: number; discount_cop: number; reward_cop: number; status: ReferralState; paid_at: string | null
}
export interface ReferralsBoard {
  settings: ReferralSettings
  totals: { codes: number; codes_review: number; friends: number; sold_cop: number; pending: number; to_pay: number; to_pay_cop: number; paid_cop: number; open_quotes: number }
  codes: CodeRow[]
  referrals: ReferralRow[]
}

export const STATE: Record<ReferralState, { label: string; tone: 'info' | 'warning' | 'success' | 'neutral' }> = {
  pending: { label: 'Aún no viaja', tone: 'info' },
  earned: { label: 'Por pagar', tone: 'warning' },
  paid: { label: 'Pagado', tone: 'success' },
  void: { label: 'Anulado', tone: 'neutral' },
}

/** De dónde salió el código: la encuesta de Postventa, el equipo (ficha del cliente) o la recompra automática. */
const SOURCE: Record<CodeRow['source'], string> = { review: 'Encuesta', staff: 'Equipo', rebuy: 'Recompra' }

const firstName = (n: string): string => n.trim().split(/\s+/)[0] ?? ''

/** «Ganaste tu premio»: el mensaje para avisarle a quien recomendó (se abre en WhatsApp; el equipo lo envía). */
export const prizeMessage = (r: Pick<ReferralRow, 'referrer' | 'friend' | 'reward_cop'>): string =>
  `Hola${firstName(r.referrer) ? ` ${firstName(r.referrer)}` : ''} 🪂 ¡Gracias por recomendarnos! ${firstName(r.friend) || 'Tu amigo'} ya viajó con Parasail Cartagena y ganaste ${money(r.reward_cop)}. ¿A qué Nequi o cuenta te lo enviamos?`

function SettingsForm({ s, onSaved }: { s: ReferralSettings; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(s.enabled)
  const [percent, setPercent] = useState(String(Number(s.friend_percent)).replace('.', ','))
  const [reward, setReward] = useState(String(s.reward_cop))
  const pct = Number(percent.replace(',', '.'))
  const prize = Number(reward.replace(/\D/g, '')) || 0
  const pctOk = percent.trim() !== '' && Number.isFinite(pct) && pct >= 0 && pct <= 50
  const save = useAction(async () => {
    await api.rpc('save_referral_settings', { p_enabled: enabled, p_percent: pct, p_reward: prize })
    onSaved()
  })
  const dirty = enabled !== s.enabled || pct !== Number(s.friend_percent) || prize !== s.reward_cop
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      <label className="flex items-start gap-2.5 text-sm font-bold text-navy">
        <input type="checkbox" className="mt-0.5 size-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Programa de referidos encendido<span className="block text-xs font-medium text-slate-600">Los clientes que califican bien la encuesta reciben su código, y el equipo lo puede crear desde la ficha del cliente (Reservas → Clientes) y ponerlo al cotizar o vender.</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Descuento para el amigo (%)" hint="En su primera compra. El asesor lo ve aplicado y lo puede ajustar.">
          {(id) => <TextInput id={id} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} aria-invalid={!pctOk} maxLength={5} />}
        </Field>
        <Field label="Premio por cada amigo que viaja (COP)" hint="Para quien lo recomendó. 0 = sin premio.">
          {(id) => <TextInput id={id} inputMode="numeric" value={prize ? new Intl.NumberFormat('es-CO').format(prize) : reward.replace(/\D/g, '') === '0' ? '0' : ''} onChange={(e) => setReward(e.target.value)} maxLength={12} />}
        </Field>
      </div>
      {!pctOk && <p role="alert" className="text-xs font-semibold text-red-700">El descuento va de 0 a 50 %.</p>}
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" busy={save.busy} disabled={!dirty || !pctOk || prize > 2_000_000}>Guardar</Button>
      </div>
    </form>
  )
}

function PayButton({ r, onDone }: { r: ReferralRow; onDone: () => void }) {
  const act = useAction(async (paid: boolean) => {
    await api.rpc('mark_referral_paid', { p_id: r.id, p_paid: paid })
    onDone()
  })
  if (r.status === 'earned') {
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
<ChatLink phone={r.referrer_phone} text={prizeMessage(r)} label="Avisarle" className="inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50"><MessageCircle className="size-4" aria-hidden /> Avisarle</ChatLink>
        <Button small variant="primary" busy={act.busy} onClick={() => void act.run(true)}>Marcar pagado</Button>
        {act.error && <span role="alert" className="w-full text-right text-xs font-semibold text-red-700">{act.error}</span>}
      </div>
    )
  }
  if (r.status === 'paid') return <Button small variant="ghost" busy={act.busy} onClick={() => void act.run(false)}>Deshacer pago</Button>
  return null
}

function CodeToggle({ c, onDone }: { c: CodeRow; onDone: () => void }) {
  const act = useAction(async () => {
    await api.rpc('set_referral_code_active', { p_id: c.id, p_active: !c.active })
    onDone()
  })
  return <Button small variant="ghost" busy={act.busy} onClick={() => void act.run()}>{c.active ? 'Desactivar' : 'Activar'}</Button>
}

export default function Referrals() {
  const res = useQuery<ReferralsBoard>('referrals', {}, { refreshMs: 300_000 })
  const d = res.data
  const refCols: Col<ReferralRow>[] = [
    { key: 'friend', header: 'Amigo', mobile: 'title', wrap: true, render: (r) => <span><b className="font-extrabold text-navy">{r.friend || 'Sin nombre'}</b>{r.plans ? <span className="block text-xs text-slate-600">{r.plans}{r.first_date ? ` · ${day(r.first_date, false)}` : ''}</span> : null}</span> },
    { key: 'referrer', header: 'Lo recomendó', wrap: true, render: (r) => <span>{r.referrer || 'Sin nombre'} <span className="font-mono text-xs text-slate-600">{r.code}</span></span> },
    { key: 'sold', header: 'Compró', align: 'right', render: (r) => <span className="tabular-nums">{money(r.sold_cop)}{r.discount_cop ? <span className="block text-xs text-slate-500">desc. {money(r.discount_cop)}</span> : null}</span> },
    { key: 'reward', header: 'Premio', align: 'right', render: (r) => <b className={cx('tabular-nums', r.status === 'void' && 'text-slate-400 line-through')}>{money(r.reward_cop)}</b> },
    { key: 'status', header: 'Estado', mobile: 'subtitle', render: (r) => <span className="inline-flex flex-wrap items-center gap-1"><Badge tone={STATE[r.status].tone}>{STATE[r.status].label}</Badge>{r.paid_at ? <span className="text-xs text-slate-500">{stamp(r.paid_at)}</span> : null}</span> },
    { key: 'act', header: '', align: 'right', render: (r) => <PayButton r={r} onDone={res.reload} /> },
  ]
  const codeCols: Col<CodeRow>[] = [
    { key: 'name', header: 'Cliente', mobile: 'title', wrap: true, render: (c) => <span><b className="font-extrabold text-navy">{c.name || 'Sin nombre'}</b><span className="block text-xs tabular-nums text-slate-600">{c.phone}</span></span> },
    { key: 'code', header: 'Código', mobile: 'subtitle', render: (c) => <span className={cx('font-mono font-bold tracking-wider', !c.active && 'text-slate-400 line-through')}>{c.code}</span> },
    { key: 'source', header: 'Origen', render: (c) => SOURCE[c.source] ?? c.source },
    { key: 'friends', header: 'Amigos', align: 'right', render: (c) => <span className="tabular-nums">{num(c.friends)}</span> },
    { key: 'sold', header: 'Vendido', align: 'right', render: (c) => <span className="tabular-nums">{money(c.sold_cop)}</span> },
    { key: 'to_pay', header: 'Por pagar', align: 'right', render: (c) => <b className={cx('tabular-nums', c.to_pay_cop > 0 && 'text-crab-strong')}>{money(c.to_pay_cop)}</b> },
    { key: 'act', header: '', align: 'right', render: (c) => <CodeToggle c={c} onDone={res.reload} /> },
  ]
  return (
    <>
      <PageTitle title="Referidos" sub="Cada cliente feliz recomienda a sus amigos con su código: el amigo tiene descuento en su primera compra y quien lo recomendó gana un premio cuando el amigo viaja." />
      {res.loading && !d && <Loading rows={6} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {d && (
        <div className="space-y-4">
          {!d.settings.enabled && <Notice tone="warning">El programa está <b>apagado</b>: enciéndelo abajo, en <b>Ajustes</b>. Mientras tanto no se entregan ni se aceptan códigos.</Notice>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <Kpi label="Amigos que compraron" value={num(d.totals.friends)} hint={`${num(d.totals.codes)} códigos entregados${d.totals.open_quotes ? ` · ${num(d.totals.open_quotes)} cotizando` : ''}`} icon={Users} />
            <Kpi label="Vendido a referidos" value={money(d.totals.sold_cop)} hint="Valor neto" icon={ShoppingBag} tone={d.totals.sold_cop > 0 ? 'success' : undefined} />
            <Kpi label="Por viajar" value={num(d.totals.pending)} hint="Compraron y aún no viajan" icon={Plane} />
            <Kpi label="Premios por pagar" value={money(d.totals.to_pay_cop)} hint={`${num(d.totals.to_pay)} amigos ya viajaron`} icon={HandCoins} tone={d.totals.to_pay > 0 ? 'warning' : undefined} />
            <Kpi label="Premios pagados" value={money(d.totals.paid_cop)} hint="Hasta hoy" icon={Gift} />
          </div>

          <Panel title="Amigos referidos" icon={Gift} pad={false}>
            {d.referrals.length
              ? <DataTable cols={refCols} rows={d.referrals} />
              : <div className="p-4"><Empty title="Todavía nadie ha comprado con un código" hint="Cuando un asesor ponga un código al cotizar o vender, la compra aparece aquí." /></div>}
          </Panel>

          <Panel title="Códigos" icon={Ticket} pad={false}>
            {d.codes.length
              ? <DataTable cols={codeCols} rows={d.codes} />
              : <div className="p-4"><Empty title="Aún no hay códigos" hint="Salen solos cuando un cliente califica bien la encuesta, o créalos desde la ficha del cliente (Reservas → Clientes)." /></div>}
          </Panel>

          <Panel title="Ajustes" icon={Settings2}>
            <div className="mb-3 space-y-1 text-sm text-slate-700">
              <p>Hoy: el amigo tiene <b>{percentText(d.settings.friend_percent)}</b> de descuento en su primera compra y quien lo recomendó gana <b>{money(d.settings.reward_cop)}</b> cuando el amigo viaja.</p>
              <p className="text-xs text-slate-600">El código es para clientes nuevos (sin compras antes) y no sirve para el mismo cliente. El premio se gana cuando la experiencia del amigo ya pasó y asistió; si su venta se anula, el premio se cae solo. Un cambio aquí vale para las compras que vienen.</p>
            </div>
            {/* La «key» rearma el formulario cuando cambian los ajustes guardados. */}
            <SettingsForm key={JSON.stringify(d.settings)} s={d.settings} onSaved={res.reload} />
          </Panel>
        </div>
      )}
    </>
  )
}
