import { useState } from 'react'
import { BadgeDollarSign, CheckCircle2, Lock, Medal, Pencil, Percent, Plus, Target, Trash2, TrendingUp, Trophy, Unlock } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { day, money, monthLabel, monthStart, num, stamp, todayIso } from '../format'
import { useAction, useQuery } from '../hooks'
import { Panel } from './ads/kit'
import type { TeamMember } from './Prospects'
import type { Product } from './NewSale'
import { paceTone, progress, type Rate, type Sale, type TeamMonthData, type TeamRow } from '../goals'
import { Badge, Button, DataTable, Empty, ErrorState, Field, Kpi, Loading, Modal, Notice, PageTitle, Select, TextInput, cx, type Col } from '../ui'

/**
 * Resumen → Metas (administrador y asesores): la meta de venta de cada asesor en el mes, cuánto lleva, la proyección al ritmo actual, su puesto
 * y su comisión. Todo sale de team_month (la base), con la misma regla de venta del Resumen. El administrador pone las metas y los porcentajes
 * de comisión, cierra el mes (queda la foto) y marca los pagos. El asesor ve lo suyo y su puesto, nunca las cifras de los demás.
 */

export type { Rate, Sale, TeamMonthData, TeamRow } from '../goals'
export { paceTone, progress } from '../goals'

const pct = (v: number | string) => `${Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`
const digits = (s: string) => Number(s.replace(/\D/g, '') || 0)

/** Los últimos 12 meses y el siguiente (para dejar la meta lista), del más nuevo al más viejo. */
export function monthOptions(today: string = todayIso()): string[] {
  const first = monthStart(today)
  const out: string[] = []
  const [y, m] = first.split('-').map(Number) as [number, number]
  for (let i = -1; i < 12; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1))
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}

function Bar({ value, tone, className }: { value: number | null; tone: ReturnType<typeof paceTone>; className?: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0))
  return (
    <span aria-hidden className={cx('block h-2.5 overflow-hidden rounded-full bg-navy/10', className)}>
      <span className={cx('block h-full rounded-full', tone === 'good' ? 'bg-palm' : tone === 'close' ? 'bg-sun' : 'bg-crab')} style={{ width: `${v}%` }} />
    </span>
  )
}

const MEDAL = ['', '🥇', '🥈', '🥉']

/** «Tu mes» del asesor: cuánto lleva contra su meta, la proyección, su puesto y su comisión. */
function MyMonth({ d }: { d: TeamMonthData }) {
  const me = d.me
  if (!me) return <Empty title="Aún no tienes ventas ni meta este mes" hint="Cuando registres ventas o el administrador te ponga una meta, aquí verás tu avance." />
  const p = progress(me.sales_cop, me.goal_cop)
  const running = d.days_elapsed > 0 && d.days_elapsed < d.days_total
  return (
    <Panel title="Tu mes" icon={Target}>
      <div className="space-y-3">
        <p className="font-brand text-3xl leading-tight text-navy">{money(me.sales_cop)}{me.goal_cop ? <span className="font-sans text-base font-bold text-navy/60"> de {money(me.goal_cop)}</span> : null}</p>
        {me.goal_cop ? (
          <div className="space-y-1">
            <Bar value={p} tone={paceTone(me.projection_cop, me.goal_cop)} className="h-3.5" />
            <p className="text-sm font-bold text-navy">{p} % de tu meta{me.sales_cop < me.goal_cop ? ` · te faltan ${money(me.goal_cop - me.sales_cop)}` : ' · ¡meta cumplida! 🎉'}</p>
          </div>
        ) : <p className="text-sm text-slate-600">Este mes no tienes meta.</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Kpi label="Ventas" value={num(me.sales_count)} icon={TrendingUp} />
          <Kpi label="Tu puesto" value={`${MEDAL[me.rank] ?? ''} #${me.rank}`} hint={`de ${num(d.team_size)} en el equipo`} icon={Trophy} />
          {running && <Kpi label="Al ritmo que vas" value={money(me.projection_cop)} hint="cierras el mes" icon={Target} />}
          <Kpi label={d.closed ? (me.paid_at ? 'Comisión pagada' : 'Comisión del mes') : 'Comisión estimada'} value={money(me.commission_cop)} hint={me.paid_at ? stamp(me.paid_at) : d.closed ? 'Mes cerrado' : 'Con las ventas de hoy'} icon={BadgeDollarSign} tone="success" />
        </div>
      </div>
    </Panel>
  )
}

function SalesTable({ rows, title }: { rows: Sale[]; title: string }) {
  const cols: Col<Sale & { id: string }>[] = [
    { key: 'sold', header: 'Venta', render: (s) => stamp(s.sold_at) },
    { key: 'who', header: 'Cliente', mobile: 'title', wrap: true, render: (s) => <span className="block min-w-[8rem]"><b className="font-extrabold text-navy">{s.holder_name}</b><span className="block text-xs text-slate-600">{s.plan}{s.date ? ` · ${day(s.date, false)}` : ''}</span></span> },
    { key: 'net', header: 'Neto', align: 'right', render: (s) => <span className="tabular-nums">{money(s.net)}</span> },
    { key: 'pct', header: '%', align: 'right', render: (s) => <span className="tabular-nums">{pct(s.percent)}</span> },
    { key: 'com', header: 'Comisión', align: 'right', mobile: 'subtitle', render: (s) => <b className="tabular-nums">{money(s.commission)}</b> },
  ]
  return (
    <Panel title={title} icon={BadgeDollarSign} pad={false}>
      {rows.length ? <DataTable cols={cols} rows={rows.map((s) => ({ ...s, id: s.booking_id }))} /> : <div className="p-4"><Empty title="Sin ventas en este mes" /></div>}
    </Panel>
  )
}

/** El administrador pone la meta de cada asesor (vacía = sin meta) o copia las del mes anterior. */
function GoalsModal({ d, onClose, onDone }: { d: TeamMonthData; onClose: () => void; onDone: () => void }) {
  const team = d.team ?? []
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(team.map((t) => [t.advisor_id, t.goal_cop ? String(t.goal_cop) : ''])))
  const prevMonth = (() => { const [y, m] = d.month.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10) })()
  const copy = useAction(async () => {
    const prev = await api.get<TeamMonthData>('team-month', { month: prevMonth })
    setVals((v) => ({ ...v, ...Object.fromEntries((prev.team ?? []).filter((t) => t.goal_cop && t.advisor_id in v).map((t) => [t.advisor_id, String(t.goal_cop)])) }))
  })
  const save = useAction(async () => {
    await api.rpc('save_advisor_goals', { p_month: d.month, p_goals: team.map((t) => ({ advisor_id: t.advisor_id, goal_cop: String(digits(vals[t.advisor_id] ?? '')) })) })
    onDone()
  })
  return (
    <Modal title={`Metas de ${monthLabel(d.month)}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <p className="text-sm text-slate-600">Venta neta del mes que debe lograr cada asesor (la misma regla del Resumen). Vacía = sin meta.</p>
        {team.map((t) => (
          <Field key={t.advisor_id} label={t.name}>
            {(id) => <TextInput id={id} inputMode="numeric" value={vals[t.advisor_id] ? Number(digits(vals[t.advisor_id]!)).toLocaleString('es-CO') : ''} onChange={(e) => setVals({ ...vals, [t.advisor_id]: e.target.value })} placeholder="Ej. 8.000.000" />}
          </Field>
        ))}
        {(copy.error || save.error) && <Notice tone="danger">{copy.error ?? save.error}</Notice>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button small variant="ghost" busy={copy.busy} onClick={() => void copy.run()}>Copiar las del mes anterior</Button>
          <span className="flex gap-2"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={save.busy}>Guardar metas</Button></span>
        </div>
      </form>
    </Modal>
  )
}

/** El porcentaje general y las reglas por producto, por asesor o por asesor y producto (manda la más específica). */
function RatesForm({ s, onSaved }: { s: NonNullable<TeamMonthData['settings']>; onSaved: () => void }) {
  const team = useQuery<{ rows: TeamMember[] }>('team')
  const products = useQuery<Page<Product>>('sale-products', { size: 100 })
  const [def, setDef] = useState(String(Number(s.default_percent)))
  const [rates, setRates] = useState<Rate[]>(() => s.rates.map((r) => ({ advisor_id: r.advisor_id, product_id: r.product_id, percent: String(Number(r.percent)) })))
  const set = (i: number, patch: Partial<Rate>) => setRates((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const save = useAction(async () => {
    await api.rpc('save_commission_rates', {
      p_default: Number(def.replace(',', '.')) || 0,
      p_rates: rates.filter((r) => r.advisor_id || r.product_id).map((r) => ({ advisor_id: r.advisor_id || null, product_id: r.product_id || null, percent: String(r.percent).replace(',', '.') })),
    })
    onSaved()
  })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      <Field label="Porcentaje general" hint="Sobre el valor neto de cada venta del asesor. 0 = sin comisión. Lo de la web no lleva comisión.">
        {(id) => <TextInput id={id} inputMode="decimal" value={def} onChange={(e) => setDef(e.target.value)} className="max-w-[8rem]" />}
      </Field>
      <div>
        <p className="text-sm font-extrabold text-navy">Excepciones</p>
        <p className="mb-2 text-xs text-slate-600">Manda la más específica: asesor y producto › producto › asesor › el general.</p>
        <ul className="space-y-2">
          {rates.map((r, i) => (
            <li key={i} className="grid grid-cols-[1fr_1fr_5.5rem_auto] items-center gap-2">
              <Select aria-label="Asesor" value={r.advisor_id ?? ''} onChange={(e) => set(i, { advisor_id: e.target.value || null })}>
                <option value="">Todos los asesores</option>
                {(team.data?.rows ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
              <Select aria-label="Producto" value={r.product_id ?? ''} onChange={(e) => set(i, { product_id: e.target.value || null })}>
                <option value="">Todos los productos</option>
                {(products.data?.rows ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
              <TextInput aria-label="Porcentaje" inputMode="decimal" value={String(r.percent)} onChange={(e) => set(i, { percent: e.target.value })} />
              <button type="button" onClick={() => setRates((rs) => rs.filter((_, j) => j !== i))} className="grid size-9 place-items-center rounded-full text-crab-strong hover:bg-crab/10" aria-label="Quitar esta excepción"><Trash2 className="size-4" aria-hidden /></button>
            </li>
          ))}
        </ul>
        <Button small variant="ghost" className="mt-2" onClick={() => setRates((rs) => [...rs, { advisor_id: null, product_id: null, percent: '' }])}><Plus className="size-4" aria-hidden /> Agregar excepción</Button>
      </div>
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex justify-end"><Button type="submit" variant="primary" busy={save.busy}>Guardar porcentajes</Button></div>
    </form>
  )
}

function AdminView({ d, reload, month }: { d: TeamMonthData; reload: () => void; month: string }) {
  const team = d.team ?? []
  const [editing, setEditing] = useState(false)
  const [who, setWho] = useState<TeamRow | null>(null)
  const [closing, setClosing] = useState(false)
  const detail = useQuery<TeamMonthData>(who ? 'team-month' : null, { month, user: who?.advisor_id })
  const close = useAction(async () => {
    await api.rpc('close_commissions', { p_month: d.month })
    setClosing(false)
    reload()
  })
  const reopen = useAction(async () => {
    await api.rpc('reopen_commissions', { p_month: d.month })
    reload()
  })
  const paid = useAction(async (t: TeamRow) => {
    await api.rpc('mark_commission_paid', { p_month: d.month, p_advisor: t.advisor_id, p_paid: !t.paid_at })
    reload()
  })
  const goal = team.reduce((n, t) => n + (t.goal_cop ?? 0), 0)
  const sold = team.reduce((n, t) => n + t.sales_cop, 0)
  const proj = team.reduce((n, t) => n + t.projection_cop, 0)
  const com = team.reduce((n, t) => n + t.commission_cop, 0)
  const running = d.days_elapsed > 0 && d.days_elapsed < d.days_total
  const anyPaid = team.some((t) => t.paid_at)
  const cols: Col<TeamRow & { id: string }>[] = [
    { key: 'rank', header: '#', render: (t) => <b className="tabular-nums">{MEDAL[t.rank] ?? ''} {t.rank}</b> },
    { key: 'name', header: 'Asesor', mobile: 'title', render: (t) => <b className="font-extrabold text-navy">{t.name}</b> },
    { key: 'goal', header: 'Meta', align: 'right', render: (t) => <span className="tabular-nums">{t.goal_cop ? money(t.goal_cop) : '—'}</span> },
    { key: 'sold', header: 'Vendido', align: 'right', mobile: 'subtitle', render: (t) => <span className="tabular-nums">{money(t.sales_cop)} <span className="text-xs text-slate-500">({num(t.sales_count)})</span></span> },
    {
      key: 'progress', header: 'Avance', render: (t) => {
        const p = progress(t.sales_cop, t.goal_cop)
        return p === null ? '—' : <span className="flex min-w-[7rem] items-center gap-2"><Bar value={p} tone={paceTone(t.projection_cop, t.goal_cop)} className="flex-1" /><b className="w-11 text-right tabular-nums">{p} %</b></span>
      },
    },
    ...(running ? [{ key: 'proj', header: 'Al ritmo actual', align: 'right' as const, render: (t: TeamRow) => <span className="tabular-nums">{money(t.projection_cop)}</span> }] : []),
    { key: 'com', header: 'Comisión', align: 'right', render: (t) => <b className="tabular-nums">{money(t.commission_cop)}</b> },
    {
      key: 'act', header: '', render: (t) => (
        <span className="flex justify-end gap-2">
          <Button small variant="ghost" onClick={() => setWho(t)}>Ver ventas</Button>
          {d.closed && (t.paid_at
            ? <Button small variant="ghost" disabled={paid.busy} onClick={() => void paid.run(t)} title={`Pagada ${stamp(t.paid_at)}`}><CheckCircle2 className="size-4 text-palm" aria-hidden /> Pagada</Button>
            : <Button small variant="secondary" disabled={paid.busy || t.commission_cop === 0} onClick={() => void paid.run(t)}>Marcar pagada</Button>)}
        </span>
      ),
    },
  ]
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi label="Meta del equipo" value={goal ? money(goal) : '—'} icon={Target} />
        <Kpi label="Vendido" value={money(sold)} hint={goal ? `${progress(sold, goal)} % de la meta` : `${num(team.reduce((n, t) => n + t.sales_count, 0))} ventas`} icon={TrendingUp} />
        <Kpi label={running ? 'Al ritmo actual' : 'Días del mes'} value={running ? money(proj) : `${d.days_elapsed} de ${d.days_total}`} hint={running ? `día ${d.days_elapsed} de ${d.days_total}` : undefined} icon={Medal} />
        <Kpi label={d.closed ? 'Comisiones (cerrado)' : 'Comisiones estimadas'} value={money(com)} icon={BadgeDollarSign} tone="success" />
        <Kpi label="Pagadas" value={d.closed ? `${num(team.filter((t) => t.paid_at).length)} de ${num(team.filter((t) => t.commission_cop > 0).length)}` : '—'} hint={d.closed ? 'Mes cerrado' : 'Se pagan al cerrar el mes'} icon={CheckCircle2} />
      </div>

      {d.can_close && (
        <Notice tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>{monthLabel(d.month)} ya terminó: cierra sus comisiones para pagarlas. Queda la foto, aunque después se anule alguna venta.</span>
            <Button small variant="primary" onClick={() => setClosing(true)}><Lock className="size-4" aria-hidden /> Cerrar comisiones</Button>
          </span>
        </Notice>
      )}
      {d.closed && (
        <Notice tone="success">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span><b>Mes cerrado.</b> Las cifras no cambian. Marca cada pago cuando lo hagas.</span>
            {!anyPaid && <Button small variant="ghost" busy={reopen.busy} onClick={() => void reopen.run()}><Unlock className="size-4" aria-hidden /> Reabrir</Button>}
          </span>
        </Notice>
      )}
      {(reopen.error || paid.error) && <Notice tone="danger">{reopen.error ?? paid.error}</Notice>}

      <Panel title="Ranking del mes" icon={Trophy} pad={false} action={<Button small variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" aria-hidden /> Editar metas</Button>}>
        {team.length ? <DataTable cols={cols} rows={team.map((t) => ({ ...t, id: t.advisor_id }))} /> : <div className="p-4"><Empty title="Sin asesores este mes" /></div>}
        <p className="border-t-2 border-navy/10 px-4 py-2.5 text-xs text-slate-600">Ventas: la misma regla del Resumen (confirmadas, reprogramadas o realizadas, por fecha de venta), a valor neto. «Al ritmo actual»: lo que llevaría al terminar el mes si sigue igual.</p>
      </Panel>

      {who && (detail.data ? <SalesTable rows={detail.data.sales} title={`Ventas de ${who.name}`} /> : detail.loading ? <Loading rows={3} /> : null)}

      {d.settings && (
        <Panel title="Porcentajes de comisión" icon={Percent}>
          <RatesForm key={JSON.stringify(d.settings)} s={d.settings} onSaved={reload} />
        </Panel>
      )}

      {editing && <GoalsModal d={d} onClose={() => setEditing(false)} onDone={() => { setEditing(false); reload() }} />}
      {closing && (
        <Modal title={`Cerrar las comisiones de ${monthLabel(d.month)}`} onClose={() => setClosing(false)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-700">Se guarda la foto de las ventas y la comisión de cada asesor ({money(com)} en total). Después ya no cambian, aunque se anule una venta o se cambien los porcentajes.</p>
            {close.error && <Notice tone="danger">{close.error}</Notice>}
            <div className="flex justify-end gap-2"><Button onClick={() => setClosing(false)}>Cancelar</Button><Button variant="primary" busy={close.busy} onClick={() => void close.run()}>Cerrar el mes</Button></div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function Goals() {
  const { me } = useAdmin()
  const options = monthOptions()
  const [month, setMonth] = useState(options[1]!)
  const res = useQuery<TeamMonthData>('team-month', { month })
  const d = res.data
  return (
    <>
      <PageTitle
        title={me.role === 'admin' ? 'Metas y comisiones' : 'Mis metas y comisiones'}
        sub={me.role === 'admin' ? 'La meta de cada asesor, cuánto lleva, su puesto y su comisión. Cierra el mes para pagarlas.' : 'Tu meta del mes, cuánto llevas, tu puesto en el equipo y tu comisión.'}
        actions={
          <Select aria-label="Mes" value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto">
            {options.map((m) => <option key={m} value={m}>{monthLabel(m)}{m > monthStart(todayIso()) ? ' (próximo)' : ''}</option>)}
          </Select>
        }
      />
      {res.loading && !d && <Loading rows={5} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {d && (me.role === 'admin'
        ? <AdminView d={d} reload={res.reload} month={month} />
        : (
          <div className="space-y-4">
            {d.closed && <Badge tone="success">Mes cerrado</Badge>}
            <MyMonth d={d} />
            <SalesTable rows={d.sales} title="Tus ventas del mes" />
          </div>
        ))}
    </>
  )
}
