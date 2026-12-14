import { ArrowRight, Sparkles } from 'lucide-react'
import { Mascot } from '../../components/brand/Mascot'
import { categoryGroup, CATEGORY_LABEL, paceLabel } from '../../lib/campaigns'
import { num, stamp } from '../format'
import { Badge, LINK_BTN_MD, StatusBadge, cx } from '../ui'
import { CAMPAIGN_STATUS_INFO, paceOf, pct, type CampaignRow, type CampaignStats, type Overview } from './types'

/** Barra apilada del avance: leídos, entregados, enviados sin confirmar entrega, fallidos y pendientes. */
export function ProgressBar({ s, total, className }: { s: CampaignStats | null; total: number; className?: string }) {
  const t = Math.max(total, 1)
  const parts = s
    ? [
        { n: s.read, cls: 'bg-palm', label: 'leídos' },
        { n: Math.max(s.delivered - s.read, 0), cls: 'bg-lagoon', label: 'entregados' },
        { n: Math.max(s.sent - s.delivered, 0), cls: 'bg-sky-300', label: 'enviados' },
        { n: s.failed + s.unknown, cls: 'bg-coral', label: 'con problema' },
        { n: s.cancelled, cls: 'bg-slate-300', label: 'cancelados' },
      ]
    : []
  return (
    <div className={cx('flex h-3 overflow-hidden rounded-full bg-navy/10', className)} role="img" aria-label={parts.length ? parts.map((p) => `${num(p.n)} ${p.label}`).join(', ') + `, de ${num(total)}` : 'Sin datos'}>
      {parts.map((p) => (p.n > 0 ? <span key={p.label} className={p.cls} style={{ width: `${(p.n / t) * 100}%` }} /> : null))}
    </div>
  )
}

function Mini({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-navy/55">{label}</p>
      <p className="font-brand text-xl tabular-nums text-navy">{num(value)}{sub && <span className="ml-1 font-sans text-xs font-bold text-navy/55">{sub}</span>}</p>
    </div>
  )
}

function CampaignCard({ c }: { c: CampaignRow }) {
  const s = c.stats
  const group = categoryGroup(c.template_category)
  return (
    <li>
      <a href={`#/admin/campanas/${c.id}`} className="group block rounded-[1.5rem] bg-white p-4 shadow-card ring-2 ring-navy/10 transition hover:-translate-y-0.5 hover:ring-navy/30 hover:shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-brand text-lg leading-tight text-navy">{c.name}</p>
            <p className="mt-0.5 text-xs font-bold text-navy/60">
              {stamp(c.started_at)} · {c.template_name} · <span className={group === 'marketing' ? 'text-crab-strong' : ''}>{CATEGORY_LABEL[group]}</span> · {paceLabel(paceOf(c))}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge dict={CAMPAIGN_STATUS_INFO} value={c.status} />
            <ArrowRight aria-hidden className="size-4 text-navy/40 transition group-hover:translate-x-0.5 group-hover:text-navy" />
          </div>
        </div>
        {c.paused_reason && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">{c.paused_reason}</p>}
        <ProgressBar s={s} total={c.total} className="mt-3" />
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
          <Mini label="Contactos" value={c.total} />
          <Mini label="Enviados" value={s?.sent ?? 0} sub={`${pct(s?.sent ?? 0, c.total)}%`} />
          <Mini label="Entregados" value={s?.delivered ?? 0} sub={`${pct(s?.delivered ?? 0, s?.sent ?? 0)}%`} />
          <Mini label="Leídos" value={s?.read ?? 0} sub={`${pct(s?.read ?? 0, s?.delivered ?? 0)}%`} />
          <Mini label="Fallidos" value={(s?.failed ?? 0) + (s?.unknown ?? 0)} />
          <Mini label="Pendientes" value={s?.pending ?? 0} />
        </div>
      </a>
    </li>
  )
}

/** Historial de campañas: la más reciente primero. */
export default function CampaignHistory({ overview }: { overview: Overview }) {
  const list = overview.campaigns
  if (!list.length) {
    return (
      <section className="relative overflow-hidden rounded-[1.75rem] bg-cream p-5 shadow-card ring-2 ring-navy/10 sm:p-8">
        <Mascot name="sol" motion="sway" className="absolute -bottom-2 right-2 w-24 opacity-90 sm:right-8 sm:w-36" />
        <div className="max-w-[calc(100%-6rem)] sm:max-w-xl">
          <h2 className="font-brand text-2xl text-navy">Todavía no hay campañas</h2>
          <p className="mt-2 text-sm text-slate-700">
            Primero <a className="font-extrabold text-crab-strong underline" href="#/admin/campanas/contactos">carga tus contactos</a> (Excel o CSV) y luego arma la primera.
          </p>
          {/* El enlace con la forma del botón principal del panel (azul), no la del sitio web. */}
          <a href="#/admin/campanas/nueva" className={cx(LINK_BTN_MD, 'mt-4 bg-deep text-white shadow-sm shadow-deep/30 ring-0 hover:bg-blue-800 hover:ring-0')}>
            <Sparkles className="size-4" aria-hidden /> Nueva campaña
          </a>
        </div>
      </section>
    )
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold text-navy/70" aria-hidden>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-palm" /> Leídos</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-lagoon" /> Entregados</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-sky-300" /> Enviados</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-coral" /> Con problema</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-navy/10 ring-1 ring-navy/30" /> Pendientes</span>
        <Badge tone="neutral">{num(list.length)} campañas</Badge>
      </div>
      <ul className="space-y-3" aria-label="Campañas">
        {list.map((c) => <CampaignCard key={c.id} c={c} />)}
      </ul>
    </>
  )
}
