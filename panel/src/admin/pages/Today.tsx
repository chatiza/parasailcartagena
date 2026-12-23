import { useState, type ReactNode } from 'react'
import { CustomerName } from '../customers/CustomerDrawer'
import { BellRing, CalendarClock, Check, Flame, Globe, Hourglass, MessageCircle, Sparkles, Undo2, type LucideIcon } from 'lucide-react'
import { quoteCode } from '../../lib/quotes'
import { api, type Page } from '../api'
import { ChatLink } from '../ChatLink'
import { SendChat } from '../SendChat'
import { useAdmin } from '../context'
import { day, money, monthStart, num, relativeDay, stamp, todayIso } from '../format'
import { useAction, useQuery } from '../hooks'
import type { TeamMonthData } from '../goals'
import { MonthHero } from '../home/MonthHero'
import { Panel } from './ads/kit'
import { ProspectCard, type Prospect, type TeamMember } from './Prospects'
import { ReceiptsPending } from '../ReceiptsPending'
import { TodayTasks } from './TodayTasks'
import { signature, useAttended, type AttendedKind } from '../attended'
import { Badge, Button, Empty, ErrorState, Loading, Notice, PageTitle, RefreshButton, Select, TextInput, cx } from '../ui'

/**
 * Resumen → Hoy (administrador y asesores): lo que no puede esperar, ordenado por urgencia. Clientes que acaban de abrir su cotización,
 * cotizaciones que vencen hoy o mañana, los seguimientos de hoy (y atrasados) de cada quien, los potenciales que nadie ha tomado y los
 * «Sin pagar» de la web. Todo sale de crm_today (la base). El asesor ve lo suyo y lo que es de todos; el administrador, el equipo o una persona.
 */

export interface TodayQuote {
  id: string; number: number; first_name: string; last_name: string; phone: string; total_cop: number; valid_until: string
  /** Usuario de WhatsApp, si el cliente no muestra su número (sin celular no hay botón de WhatsApp: se le escribe por Superchat). */
  wa_username?: string | null
  sent_at: string | null; first_viewed_at: string | null; last_viewed_at: string | null; views: number
  remind_expiry: boolean; expiry_reminded_at: string | null; created_by: string | null; owner_name: string | null; prospect_id: string | null
  items: { name: string; date: string | null; adults: number; children: number }[]
}
export interface TodayLead { id: string; created_at: string; holder_name: string; holder_phone: string; summary: string; total_cop: number; activity_date: string | null }
export interface TodayData {
  user: string | null; today: string; whatsapp: string | null
  hot: TodayQuote[]; expiring: TodayQuote[]; due: Prospect[]; fresh: Prospect[]; leads: TodayLead[]
  counts: { hot: number; expiring: number; due: number; late: number; fresh: number; leads: number; total: number }
}

/** «hace un momento», «hace 12 min», «hace 3 h», «ayer», «hace 4 días». */
export function ago(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—'
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (min < 1) return 'hace un momento'
  if (min < 60) return `hace ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? 'ayer' : `hace ${d} días`
}

/** «Parasail» / «Parasail y 2 más». */
export const quotePlan = (items: TodayQuote['items']): string => (items[0] ? `${items[0].name}${items.length > 1 ? ` y ${items.length - 1} más` : ''}` : 'Cotización')

const firstName = (s: string): string => s.trim().split(/\s+/)[0] ?? s

function Section({ id, title, icon, hint, count, children }: { id: string; title: string; icon: LucideIcon; hint: ReactNode; count: number; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-24">
      <Panel title={<span className="flex flex-wrap items-baseline gap-x-2">{title}<span className="font-sans text-sm font-bold text-navy/60">· {num(count)}</span></span>} icon={icon}>
        <p className="-mt-1 mb-3 text-sm text-slate-600">{hint}</p>
        {children}
      </Panel>
    </section>
  )
}

/** «Ya lo atendí» / «Desmarcar»: lo marcado deja de contar en la bandeja hasta que cambie (p. ej., el cliente vuelve a abrir la cotización). */
function AttendButton({ done, onToggle, name }: { done: boolean; onToggle: () => void; name: string }) {
  return (
    <Button small variant={done ? 'ghost' : 'secondary'} onClick={onToggle} aria-pressed={done} aria-label={done ? `Desmarcar ${name}` : `Ya atendí a ${name}`}>
      {done ? <><Undo2 className="size-4" aria-hidden /> Desmarcar</> : <><Check className="size-4" aria-hidden /> Ya lo atendí</>}
    </Button>
  )
}

/** Una cotización por atender: cliente, valor, qué pasó con ella y los botones para escribirle o abrirla. */
function QuoteRow({ q, hot, team, onChanged, done, onToggle }: { q: TodayQuote; hot: boolean; team: boolean; onChanged: () => void; done: boolean; onToggle: () => void }) {
  const { me, go } = useAdmin()
  const remind = useAction(async () => {
    await api.rpc('set_quote_expiry_reminder', { p_id: q.id, p_on: true })
    onChanged()
  })
  const name = `${q.first_name} ${q.last_name}`.trim()
  const text = hot
    ? `Hola ${firstName(q.first_name)}, vi que revisaste la cotización 🙌 ¿Te ayudo con alguna duda para reservar?`
    : `Hola ${firstName(q.first_name)}, tu cotización vence ${relativeDay(q.valid_until)}. ¿Te ayudo a reservar?`
  const canRemind = me.role === 'admin' || q.created_by === me.id
  return (
    <li className={cx('flex flex-wrap items-start justify-between gap-3 rounded-2xl p-3 ring-2', done ? 'bg-slate-50 opacity-70 ring-navy/10' : hot ? 'bg-crab/5 ring-crab/25' : 'bg-white ring-navy/10')}>
      <div className="min-w-[13rem] flex-1">
        {done && <p className="mb-1"><Badge tone="success"><Check className="mr-1 size-3.5" aria-hidden /> Atendida</Badge></p>}
        <p className="font-extrabold text-navy"><CustomerName name={name} phone={q.phone} /><span className="ml-1.5 text-xs font-semibold text-slate-600">{q.phone || (q.wa_username ? `@${q.wa_username}` : '')}</span></p>
        <p className="text-sm text-ink">
          <b>{quoteCode(q.number)}</b> · {money(q.total_cop)} · {quotePlan(q.items)}
        </p>
        <p className="mt-0.5 text-xs font-semibold text-slate-600">
          {hot ? (
            <span className="font-extrabold text-crab-strong">🔥 La abrió {ago(q.last_viewed_at)}{q.views > 1 ? ` · ${num(q.views)} veces` : ''}</span>
          ) : (
            <>{q.first_viewed_at ? `La abrió ${stamp(q.first_viewed_at)}` : q.sent_at ? 'Enviada, sin abrir' : 'Sin enviar'}</>
          )}
          {' · '}vence {relativeDay(q.valid_until)} ({day(q.valid_until, false)})
          {team && q.owner_name && <> · de {q.owner_name}</>}
        </p>
        {!hot && (
          <p className="mt-1.5">
            {q.remind_expiry ? (
              <Badge tone="success">
                <BellRing className="mr-1 size-3.5" aria-hidden />
                {q.expiry_reminded_at ? `Se le recordó ${stamp(q.expiry_reminded_at)}` : 'Se le recordará por WhatsApp un día antes'}
              </Badge>
            ) : canRemind ? (
              <Button small variant="secondary" busy={remind.busy} onClick={() => void remind.run()}>
                <BellRing className="size-4" aria-hidden /> Recordarle
              </Button>
            ) : null}
          </p>
        )}
        {remind.error && <div className="mt-2"><Notice tone="danger">{remind.error}</Notice></div>}
      </div>
      <div className="flex shrink-0 gap-2">
        <SendChat kind="quote" id={q.id} phone={q.phone} name={name} text={text} label={`Escribirle a ${name}`} className="inline-flex items-center gap-1.5 rounded-full bg-palm px-3 py-1.5 text-sm font-extrabold text-navy shadow-sm hover:-translate-y-px">
          <MessageCircle className="size-4" aria-hidden /> WhatsApp
        </SendChat>
        <Button small variant="secondary" onClick={() => go('cotizaciones', q.id)}>Ver</Button>
        <AttendButton done={done} onToggle={onToggle} name={name} />
      </div>
    </li>
  )
}

function LeadRow({ l, done, onToggle }: { l: TodayLead; done: boolean; onToggle: () => void }) {
  const { go } = useAdmin()
  return (
    <li className={cx('flex flex-wrap items-start justify-between gap-3 rounded-2xl p-3 ring-2 ring-navy/10', done ? 'bg-slate-50 opacity-70' : 'bg-white')}>
      <div className="min-w-[13rem] flex-1">
        {done && <p className="mb-1"><Badge tone="success"><Check className="mr-1 size-3.5" aria-hidden /> Atendido</Badge></p>}
        <p className="font-extrabold text-navy"><CustomerName name={l.holder_name} phone={l.holder_phone} /><span className="ml-1.5 text-xs font-semibold text-slate-600">{l.holder_phone}</span></p>
        <p className="text-sm text-ink">{l.summary} · {money(l.total_cop)}</p>
        <p className="mt-0.5 text-xs font-semibold text-slate-600">Dejó sus datos {ago(l.created_at)}{l.activity_date ? ` · para el ${day(l.activity_date, false)}` : ''}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <ChatLink phone={l.holder_phone} name={l.holder_name} label={`Escribirle a ${l.holder_name}`} className="inline-flex items-center gap-1.5 rounded-full bg-palm px-3 py-1.5 text-sm font-extrabold text-navy shadow-sm hover:-translate-y-px">
          <MessageCircle className="size-4" aria-hidden /> WhatsApp
        </ChatLink>
        <Button small variant="secondary" onClick={() => go('seguimiento')}>Abrir</Button>
        <AttendButton done={done} onToggle={onToggle} name={l.holder_name} />
      </div>
    </li>
  )
}

/** Sin WhatsApp guardado no le llega el aviso «el cliente abrió tu cotización»: se lo pide aquí mismo. */
function AskWhatsapp({ onSaved }: { onSaved: () => void }) {
  const { me } = useAdmin()
  const [phone, setPhone] = useState('')
  const save = useAction(async () => {
    await api.rpc('set_staff_whatsapp', { p_user: me.id, p_phone: phone.trim() })
    onSaved()
  })
  return (
    <Notice tone="warning">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (phone.trim()) void save.run() }}>
        <label className="min-w-[14rem] flex-1">
          <span className="block font-bold">Recibe por WhatsApp el aviso cuando un cliente abra tu cotización</span>
          <span className="block text-xs">Escribe tu número y te llega en el momento, para escribirle mientras la está viendo.</span>
          <TextInput className="mt-1.5" type="tel" inputMode="tel" aria-label="Tu WhatsApp" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="300 123 4567" />
        </label>
        <Button type="submit" small variant="primary" busy={save.busy} disabled={!phone.trim()}>Guardar</Button>
        {save.error && <span role="alert" className="w-full text-sm font-semibold">{save.error}</span>}
      </form>
    </Notice>
  )
}

const SUMMARY: { key: 'hot' | 'expiring' | 'due' | 'fresh' | 'leads'; label: string; icon: LucideIcon }[] = [
  { key: 'hot', label: 'Abrieron su cotización', icon: Flame },
  { key: 'expiring', label: 'Vencen pronto', icon: Hourglass },
  { key: 'due', label: 'Seguimientos', icon: CalendarClock },
  { key: 'fresh', label: 'Por tomar', icon: Sparkles },
  { key: 'leads', label: 'Web sin pagar', icon: Globe },
]

export default function Today() {
  const { me, go } = useAdmin()
  const admin = me.role === 'admin'
  const [who, setWho] = useState('')
  const team = useQuery<{ rows: TeamMember[] }>(admin ? 'team' : null)
  const res = useQuery<TodayData>('today', { user: admin && who ? who : undefined }, { refreshMs: 60_000 })
  const d = res.data
  // La cifra del mes (arriba): lo vendido contra la meta (team_month, el mismo cálculo de Metas). El administrador además ve lo que solo él
  // aprueba: pagos por verificar (hasta 100, para sumarlos) y novedades por aprobar.
  const month = useQuery<TeamMonthData>('team-month', { month: monthStart(todayIso()) }, { refreshMs: 300_000 })
  const pay = useQuery<Page<{ amount_cop: number }>>(admin ? 'payments' : null, { status: 'pending_verification', size: 100 }, { refreshMs: 60_000 })
  const changes = useQuery<Page<unknown>>(admin ? 'changes' : null, { status: 'pending', size: 1 }, { refreshMs: 60_000 })
  const monthData = month.data && typeof month.data === 'object' && 'month' in month.data ? month.data : null
  const payRows = pay.data?.rows ?? []
  const pending = admin
    ? {
        payN: pay.data ? pay.data.total ?? payRows.length : null,
        payCop: pay.data && (pay.data.total ?? 0) <= payRows.length ? payRows.reduce((n, r) => n + (r.amount_cop ?? 0), 0) : null,
        changesN: changes.data ? changes.data.total ?? 0 : null,
      }
    : undefined
  const reloadAll = () => { res.reload(); month.reload(); if (admin) { pay.reload(); changes.reload() } }
  const teamView = admin && !who
  // «Ya lo atendí»: lo marcado baja al final de su sección y no cuenta (ni aquí ni en la bandeja del encabezado).
  const att = useAttended(me.id)
  const split = <T extends { id: string; last_viewed_at?: string | null; valid_until?: string | null }>(kind: AttendedKind, items: T[]) => {
    const isDone = (i: T) => att.isDone(kind, i.id, signature(kind, i))
    return { list: [...items.filter((i) => !isDone(i)), ...items.filter(isDone)], pending: items.filter((i) => !isDone(i)).length, isDone }
  }
  const toggle = (kind: AttendedKind, item: { id: string; last_viewed_at?: string | null; valid_until?: string | null }, done: boolean) =>
    done ? att.unmark(kind, item.id) : att.mark(kind, item.id, signature(kind, item))
  const hot = split('hot', d?.hot ?? [])
  const expiring = split('expiring', d?.expiring ?? [])
  const leads = split('leads', d?.leads ?? [])
  const shown = d ? { ...d.counts, hot: hot.pending, expiring: expiring.pending, leads: leads.pending } : null
  const shownTotal = d ? Math.max(0, d.counts.total - (d.counts.hot - hot.pending) - (d.counts.expiring - expiring.pending) - (d.counts.leads - leads.pending)) : 0
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  return (
    <>
      <PageTitle
        title="Pendientes"
        sub="Lo que no puede esperar: clientes que abrieron su cotización, cotizaciones por vencer, seguimientos y clientes nuevos."
        actions={
          <span className="flex items-center gap-2">
            {admin && (
              <Select aria-label="De quién" value={who} onChange={(e) => setWho(e.target.value)} className="w-auto">
                <option value="">Todo el equipo</option>
                <option value={me.id}>Lo mío</option>
                {(team.data?.rows ?? []).filter((m) => m.id !== me.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            )}
            <RefreshButton onClick={reloadAll} busy={res.refreshing || month.refreshing} />
          </span>
        }
      />
      <div className="mb-4"><MonthHero admin={admin} data={monthData} loading={month.loading} pending={pending} go={go} /></div>
      {res.loading && !d && <Loading rows={6} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {d && (
        <div className="space-y-4">
          {!d.whatsapp && <AskWhatsapp onSaved={res.reload} />}
          {att.error && <Notice tone="danger">{att.error}</Notice>}
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Resumen de hoy">
            {SUMMARY.map(({ key, label, icon: Icon }) => {
              const n = shown![key]
              return (
                <li key={key}>
                  <button
                    type="button"
                    disabled={!n}
                    onClick={() => jump(`hoy-${key}`)}
                    className={cx('flex w-full items-center gap-2 rounded-2xl p-3 text-left ring-2 transition hover:-translate-y-px disabled:opacity-50 disabled:hover:translate-y-0', key === 'hot' && n ? 'bg-crab/10 ring-crab/30' : 'bg-white ring-navy/10')}
                  >
                    <Icon className={cx('size-5 shrink-0', key === 'hot' && n ? 'text-crab-strong' : 'text-navy/60')} aria-hidden />
                    <span className="min-w-0">
                      <span className="block font-brand text-2xl leading-6 text-navy">{num(n)}</span>
                      <span className="block text-xs font-bold text-navy/75">{label}{key === 'due' && d.counts.late ? ` · ${num(d.counts.late)} ${d.counts.late === 1 ? 'atrasado' : 'atrasados'}` : ''}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>

          {admin && <ReceiptsPending />}
          <TodayTasks who={who} team={admin ? team.data?.rows ?? null : null} />
          {shownTotal === 0 && <Empty title="Todo al día 🎉" hint="Nadie espera respuesta. Cuando un cliente abra su cotización, aparece aquí primero." />}

          {d.hot.length > 0 && (
            <Section id="hoy-hot" title="Abrieron su cotización" icon={Flame} count={hot.pending} hint="En las últimas 24 horas y aún no pagan: es el mejor momento para escribirles.">
              <ul className="grid gap-2 xl:grid-cols-2">{hot.list.map((q) => <QuoteRow key={q.id} q={q} hot team={teamView} onChanged={res.reload} done={hot.isDone(q)} onToggle={() => toggle('hot', q, hot.isDone(q))} />)}</ul>
            </Section>
          )}
          {d.expiring.length > 0 && (
            <Section id="hoy-expiring" title="Cotizaciones que vencen hoy o mañana" icon={Hourglass} count={expiring.pending} hint="Con «Recordarle», el sistema le escribe al cliente por WhatsApp un día antes de que venza.">
              <ul className="grid gap-2 xl:grid-cols-2">{expiring.list.map((q) => <QuoteRow key={q.id} q={q} hot={false} team={teamView} onChanged={res.reload} done={expiring.isDone(q)} onToggle={() => toggle('expiring', q, expiring.isDone(q))} />)}</ul>
            </Section>
          )}
          {d.due.length > 0 && (
            <Section id="hoy-due" title={teamView ? 'Seguimientos para hoy del equipo' : 'Tus seguimientos para hoy'} icon={CalendarClock} count={d.counts.due} hint={d.counts.late ? (d.counts.late === 1 ? '1 atrasado: va primero.' : `${num(d.counts.late)} atrasados: van primero.`) : 'Los que tocan hoy.'}>
              <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">{d.due.map((p) => <ProspectCard key={p.id} p={p} onChanged={res.reload} />)}</ul>
            </Section>
          )}
          {d.fresh.length > 0 && (
            <Section id="hoy-fresh" title="Potenciales nuevos por tomar" icon={Sparkles} count={d.counts.fresh} hint="Nadie los tiene asignados: tómalo o asígnaselo a un asesor (los asesores solo ven los suyos).">
              <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">{d.fresh.map((p) => <ProspectCard key={p.id} p={p} onChanged={res.reload} />)}</ul>
            </Section>
          )}
          {d.leads.length > 0 && (
            <Section id="hoy-leads" title="«Sin pagar» de la web" icon={Globe} count={leads.pending} hint="Dejaron sus datos en la web en los últimos 3 días y nadie los ha contactado.">
              <ul className="grid gap-2 xl:grid-cols-2">{leads.list.map((l) => <LeadRow key={l.id} l={l} done={leads.isDone(l)} onToggle={() => toggle('leads', l, leads.isDone(l))} />)}</ul>
            </Section>
          )}
          {d.counts.total > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-slate-500"><Check className="size-3.5" aria-hidden /> Se actualiza sola cada minuto.</p>
          )}
        </div>
      )}
    </>
  )
}
