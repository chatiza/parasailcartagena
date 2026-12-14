import { useState } from 'react'
import { DateField } from '../../components/DateField'
import { Ban, BadgeDollarSign, Check, FileDown, FileText, HandCoins, Pencil, Plus, Receipt, Route, Trash2, Users } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { EXPERIENCES, PAY_METHODS, SETTLEMENT_STATUS } from '../labels'
import { day, money, stamp, todayIso } from '../format'
import { ReasonModal, useProviders, type Provider } from '../Actions'
import SettlementReview from '../settlements/SettlementReview'
import { CopyClosingButton } from '../settlements/CopyClosing'
import { Badge, Button, Card, Empty, ErrorState, Field, Kpi, LINK_BTN, Loading, Modal, Notice, PageTitle, Segmented, Select, StatusBadge, TextArea, TextInput } from '../ui'

interface Summary { id: string; name: string; active: boolean; bookings: number; passengers: number; sales_cop: number; commission_generated_cop: number; commission_paid_cop: number; commission_pending_cop: number; adjustments_cop: number; settled_cop: number; owed_now_cop: number; provider_collected_cop?: number; net_owed_now_cop?: number }
interface Rule { id: string; provider_id: string; provider: { name: string }; experience_id: string | null; kind: string; percent_bp: number | null; amount_cop: number | null; valid_from: string; valid_to: string | null; active: boolean; notes: string | null }
interface Settlement { id: string; provider_id: string; provider: { name: string }; period_from: string; period_to: string; status: string; commission_total_cop: number; adjustments_cop: number; total_cop: number; collected_cop?: number; net_cop?: number; paid_at: string | null; payment_method: string | null; payment_reference: string | null; notes: string | null; created_at: string; experience_id?: string | null; only_attended?: boolean }

/** «Parasail · solo las que asistieron»: los filtros con que se creó la liquidación (vacío si fue de todo, como antes). */
const scopeText = (s: Pick<Settlement, 'experience_id' | 'only_attended'>): string =>
  [s.experience_id ? EXPERIENCES[s.experience_id] ?? s.experience_id : null, s.only_attended ? 'solo las que asistieron' : null].filter(Boolean).join(' · ')

const ruleText = (r: Pick<Rule, 'kind' | 'percent_bp' | 'amount_cop'>): string =>
  r.kind === 'percent_of_sale' ? `${(r.percent_bp ?? 0) / 100} % del valor de la reserva (regla anterior)` : r.kind === 'fixed_per_pax' ? `${money(r.amount_cop)} netos por pasajero` : `${money(r.amount_cop)} netos por reserva`

function ProviderModal({ p, onClose, onDone }: { p: Provider | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: p?.name ?? '', contact_name: p?.contact_name ?? '', phone: p?.phone ?? '', email: p?.email ?? '', notes: p?.notes ?? '', active: p?.active ?? true })
  const act = useAction(async () => { await api.post('providers', { ...(p ? { id: p.id } : {}), ...f }); onDone(); onClose() })
  const set = (k: 'name' | 'contact_name' | 'phone' | 'email' | 'notes') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal title={p ? 'Editar proveedor' : 'Nuevo proveedor'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Nombre">{(id) => <TextInput id={id} value={f.name} onChange={set('name')} required minLength={2} maxLength={80} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Contacto">{(id) => <TextInput id={id} value={f.contact_name} onChange={set('contact_name')} />}</Field>
          <Field label="Teléfono">{(id) => <TextInput id={id} value={f.phone} onChange={set('phone')} />}</Field>
        </div>
        <Field label="Correo">{(id) => <TextInput id={id} type="email" value={f.email} onChange={set('email')} />}</Field>
        <Field label="Acuerdo y notas">{(id) => <TextArea id={id} value={f.notes} onChange={set('notes')} maxLength={500} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activo</label>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={act.busy}>Guardar</Button></div>
      </form>
    </Modal>
  )
}

function SettlementModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const q = useQuery<{ settlement: Settlement; bookings: { id: string; date: string; experience_id: string; holder_name: string; pax: number; payable_cop: number; commission_cop: number }[]; adjustments: { id: string; amount_cop: number; reason: string; created_at: string }[] }>(`settlements/${id}`)
  const [sub, setSub] = useState<'pay' | 'adjust' | 'void' | null>(null)
  const [method, setMethod] = useState('transferencia')
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const refresh = () => { q.reload(); onDone() }
  const pay = useAction(async () => { await api.rpc('pay_settlement', { p_id: id, p_method: method, p_reference: reference || null }); setSub(null); refresh() })
  const adjust = useAction(async () => { await api.rpc('add_settlement_adjustment', { p_settlement: id, p_amount: Number(amount.replace(/[^\d-]/g, '')), p_reason: reason.trim() }); setSub(null); setAmount(''); setReason(''); refresh() })
  const s = q.data?.settlement
  return (
    <Modal title={s ? `Liquidación · ${s.provider.name}` : 'Liquidación'} onClose={onClose} wide>
      {q.loading && <Loading />}
      {q.error && !q.data && <ErrorState message={q.error.message} onRetry={q.reload} />}
      {s && q.data && (
        <div className="space-y-4">
          {/* Estado y periodo arriba; luego las cifras de a dos (en cinco o cuatro columnas los montos no cabían). */}
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <StatusBadge dict={SETTLEMENT_STATUS} value={s.status} />
            <span className="font-semibold">Reservas del {day(s.period_from)} al {day(s.period_to)}{scopeText(s) ? ` · ${scopeText(s)}` : ''}</span>
            {s.paid_at && <span className="text-slate-600">· pagada {stamp(s.paid_at)} · {PAY_METHODS[s.payment_method ?? ''] ?? s.payment_method}{s.payment_reference ? ` · ${s.payment_reference}` : ''}</span>}
          </div>
          {/* El PDF para mandárselo al proveedor: la cuenta, una fila por reserva y cada pago con quién lo recibió (api settlement-pdf). */}
          <a href={`/api/admin/settlements/${id}/pdf`} target="_blank" rel="noopener" className={LINK_BTN}>
            <FileDown className="size-4" aria-hidden /> Descargar PDF para {s.provider.name}
          </a>
          <div className="grid grid-cols-2 gap-3">
            <Kpi label="Valor neto del proveedor" value={money(s.commission_total_cop)} />
            <Kpi label="Ajustes" value={money(s.adjustments_cop)} />
            <Kpi label="Ya cobrado por él" value={`− ${money(s.collected_cop ?? 0)}`} hint="se descuenta: lo cobró a los clientes" />
            <Kpi label={(s.net_cop ?? s.total_cop) < 0 ? 'El proveedor nos debe' : 'Neto a pagarle'} value={money(Math.abs(s.net_cop ?? s.total_cop))} tone={(s.net_cop ?? s.total_cop) < 0 ? 'danger' : 'info'} />
          </div>
          <ul className="divide-y divide-navy/5 rounded-2xl ring-2 ring-navy/10">
            {q.data.bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0"><b className="block font-bold text-navy">{b.holder_name}</b><span className="block text-xs font-semibold text-slate-600">{day(b.date, false)} · {EXPERIENCES[b.experience_id] ?? b.experience_id} · {b.pax} pax</span></span>
                <span className="flex items-center gap-2"><b className="shrink-0 tabular-nums text-navy">{money(b.commission_cop)}</b><CopyClosingButton bookingId={b.id} label="Copiar" /></span>
              </li>
            ))}
          </ul>
          {q.data.adjustments.length > 0 && <div><h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-navy/60">Ajustes autorizados</h3><ul className="space-y-0.5 text-sm text-slate-700">{q.data.adjustments.map((a) => <li key={a.id}><b className="tabular-nums">{money(a.amount_cop)}</b> — {a.reason} <span className="text-xs text-slate-600">({stamp(a.created_at)})</span></li>)}</ul></div>}
          {s.status === 'draft' && sub === null && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => setSub('pay')}><Check className="size-4" aria-hidden /> Marcar pagada</Button>
                <Button onClick={() => setSub('adjust')}><Plus className="size-4" aria-hidden /> Agregar ajuste</Button>
              </div>
              <div className="rounded-2xl bg-rose-50/60 p-4 ring-1 ring-rose-200">
                <h3 className="text-xs font-bold uppercase tracking-wide text-rose-800">Acciones delicadas</h3>
                <div className="mt-2 flex flex-wrap gap-2"><Button variant="danger" onClick={() => setSub('void')}><Ban className="size-4" aria-hidden /> Anular</Button></div>
              </div>
            </div>
          )}
          {sub === 'pay' && (
            <form className="space-y-3 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10" onSubmit={(e) => { e.preventDefault(); void pay.run() }}>
              <p className="text-sm font-bold text-navy">{(s.net_cop ?? s.total_cop) < 0 ? `El proveedor nos transfirió ${money(Math.abs(s.net_cop ?? s.total_cop))}` : `Pago al proveedor: ${money(s.net_cop ?? s.total_cop)}`}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={(s.net_cop ?? s.total_cop) < 0 ? 'Medio con que nos pagó' : 'Medio de pago'}>{(id2) => <Select id={id2} value={method} onChange={(e) => setMethod(e.target.value)}>{['transferencia', 'efectivo', 'nequi', 'otro'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}</Field>
                <Field label="Referencia">{(id2) => <TextInput id={id2} value={reference} onChange={(e) => setReference(e.target.value)} />}</Field>
              </div>
              {pay.error && <Notice tone="danger">{pay.error}</Notice>}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={() => setSub(null)}>Cancelar</Button><Button type="submit" variant="primary" busy={pay.busy}><Check className="size-4" aria-hidden /> Confirmar pago</Button></div>
            </form>
          )}
          {sub === 'adjust' && (
            <form className="space-y-3 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10" onSubmit={(e) => { e.preventDefault(); void adjust.run() }}>
              <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                <Field label="Valor (COP)" hint="Negativo descuenta.">{(id2) => <TextInput id={id2} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="-20000" />}</Field>
                <Field label="Motivo">{(id2) => <TextInput id={id2} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} />}</Field>
              </div>
              {adjust.error && <Notice tone="danger">{adjust.error}</Notice>}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={() => setSub(null)}>Cancelar</Button><Button type="submit" variant="primary" busy={adjust.busy}><Plus className="size-4" aria-hidden /> Agregar ajuste</Button></div>
            </form>
          )}
          {sub === 'void' && <ReasonModal title="Anular liquidación" confirm="Anular" danger min={5} onClose={() => setSub(null)} onSubmit={async (r) => { await api.rpc('void_settlement', { p_id: id, p_reason: r }); refresh() }} />}
        </div>
      )}
    </Modal>
  )
}

function NewSettlement({ providers, onClose, onDone }: { providers: Provider[]; onClose: () => void; onDone: () => void }) {
  const t = todayIso()
  const [f, setF] = useState({ provider: providers[0]?.id ?? '', from: `${t.slice(0, 8)}01`, to: t })
  const act = useAction(async () => { await api.rpc('create_settlement', { p_provider: f.provider, p_from: f.from, p_to: f.to }); onDone(); onClose() })
  return (
    <Modal title="Nueva liquidación" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Notice>Junta lo <b>por liquidar</b> de las actividades ya realizadas en el rango. Queda «en liquidación» y no se duplica.</Notice>
        <Field label="Proveedor">{(id) => <Select id={id} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} required>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Desde">{(id) => <DateField id={id} value={f.from} max={f.to || undefined} onChange={(v) => setF({ ...f, from: v })} required placeholder="Elige la fecha" />}</Field>
          <Field label="Hasta">{(id) => <DateField id={id} value={f.to} min={f.from || undefined} max={t} onChange={(v) => setF({ ...f, to: v })} required placeholder="Elige la fecha" />}</Field>
        </div>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={act.busy}>Crear liquidación</Button></div>
      </form>
    </Modal>
  )
}

function ExperienceProviders({ providers, onDone }: { providers: Provider[]; onDone: () => void }) {
  const q = useQuery<Page<{ experience_id: string; provider_id: string }>>('experience-providers', { size: 10 })
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [apply, setApply] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const current = (exp: string) => draft[exp] ?? q.data?.rows.find((r) => r.experience_id === exp)?.provider_id ?? ''
  const save = useAction(async (exp: string) => {
    const r = await api.rpc<{ assigned: number }>('set_experience_provider', { p_experience: exp, p_provider: current(exp) || null, p_apply_existing: apply })
    setMsg(`${EXPERIENCES[exp]}: guardado${apply && current(exp) ? ` · ${r.result.assigned} reserva(s) existente(s) sin proveedor asignadas` : ''}.`)
    q.reload()
    onDone()
  })
  return (
    <Card title={<><Route className="size-[18px] text-crab-strong" aria-hidden /> Quién atiende cada experiencia</>}>
      <p className="mb-3 text-sm text-slate-600">Las ventas de la web se asignan <b>solas</b> a este proveedor. Al confirmarse el pago, se le calcula el valor neto con el producto de esa experiencia (en <b>Productos</b>).</p>
      <div className="divide-y divide-navy/5 rounded-2xl ring-2 ring-navy/10">
        {Object.entries(EXPERIENCES).map(([exp, label]) => (
          <div key={exp} className="grid items-center gap-2 px-3 py-2.5 sm:grid-cols-[11rem_1fr_auto]">
            <p className="text-sm font-extrabold text-navy">{label}</p>
            <Select aria-label={`Proveedor de ${label}`} value={current(exp)} onChange={(e) => setDraft({ ...draft, [exp]: e.target.value })}><option value="">Sin proveedor (se asigna a mano)</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            <Button small variant={draft[exp] === undefined ? 'secondary' : 'primary'} busy={save.busy} disabled={draft[exp] === undefined} onClick={() => void save.run(exp)}>Guardar</Button>
          </div>
        ))}
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={apply} onChange={(e) => setApply(e.target.checked)} /> Asignar también a las reservas que ya existen sin proveedor</label>
      {msg && <div className="mt-2"><Notice tone="info">{msg}</Notice></div>}
      {save.error && <div className="mt-2"><Notice tone="danger">{save.error}</Notice></div>}
    </Card>
  )
}

export default function Providers() {
  const { period, route, go } = useAdmin()
  // Revisar y liquidar: #/admin/proveedores/liquidar (una recarga no la cierra).
  const reviewing = route.id === 'liquidar'
  const [tab, setTab] = useState<'resumen' | 'reglas' | 'liquidaciones'>('resumen')
  const providers = useProviders()
  const summary = useQuery<Summary[]>('provider-summary', { from: period.from, to: period.to })
  const rules = useQuery<Page<Rule>>(tab === 'reglas' ? 'rules' : null, { size: 100 })
  const settlements = useQuery<Page<Settlement>>(tab === 'liquidaciones' ? 'settlements' : null, { size: 50 })
  const [edit, setEdit] = useState<Provider | null | 'new'>(null)
  // Por defecto solo los valores vigentes; los cerrados y desactivados son historial (las reservas pasadas conservan su valor).
  const [history, setHistory] = useState(false)
  const allRules = rules.data?.rows ?? []
  const isCurrent = (r: Rule) => r.active && !r.valid_to
  const oldRules = allRules.filter((r) => !isCurrent(r)).length
  const shownRules = history ? allRules : allRules.filter(isCurrent)
  const [newSett, setNewSett] = useState(false)
  const [openSett, setOpenSett] = useState<string | null>(null)
  const [deact, setDeact] = useState<string | null>(null)
  const [del, setDel] = useState<Rule | null>(null)
  const active = providers.data?.rows.filter((p) => p.active) ?? []

  const rows = summary.data ?? []
  const sum = (f: (s: Summary) => number) => rows.reduce((n, s) => n + f(s), 0)
  const net = (s: Summary) => s.net_owed_now_cop ?? s.owed_now_cop
  const weOwe = sum((s) => Math.max(0, net(s)))
  const theyOwe = sum((s) => Math.max(0, -net(s)))

  return (
    <>
      <PageTitle title="Proveedores" sub="Lo que se les debe, comisiones y liquidaciones" actions={<Button small variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> Nuevo proveedor</Button>} />
      {reviewing && (
        <SettlementReview
          providers={active}
          onBack={() => { setTab('liquidaciones'); go('proveedores') }}
          onLegacy={() => setNewSett(true)}
          onCreated={(id) => { setTab('liquidaciones'); go('proveedores'); setOpenSett(id); summary.reload() }}
        />
      )}
      {!reviewing && <>
      <Segmented
        className="mb-4 w-fit"
        label="Qué ver de los proveedores"
        value={tab}
        onChange={setTab}
        options={[{ id: 'resumen', label: 'Resumen', icon: Users }, { id: 'reglas', label: 'Historial de valores', icon: BadgeDollarSign }, { id: 'liquidaciones', label: 'Liquidaciones', icon: Receipt }]}
      />

      {tab === 'resumen' && (
        <>
          {rows.length > 0 && (
            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi color="sea" icon={HandCoins} label="Les debemos hoy" value={money(weOwe)} hint={theyOwe > 0 ? `y nos deben ${money(theyOwe)}` : 'ya descontado lo que cobraron ellos'} />
              <Kpi color="sun" label="Por liquidar" value={money(sum((s) => s.commission_pending_cop))} hint="Ver liquidaciones" onClick={() => setTab('liquidaciones')} />
              <Kpi label="Ventas asociadas" value={money(sum((s) => s.sales_cop))} hint={`${sum((s) => s.bookings)} reservas en el periodo`} />
              <Kpi label="Pasajeros atendidos" value={sum((s) => s.passengers)} hint={`${day(period.from, false)} – ${day(period.to, false)}`} />
            </div>
          )}
          {summary.loading && <Card pad={false}><Loading /></Card>}
          {summary.error && !summary.data && <Card><ErrorState message={summary.error.message} onRetry={summary.reload} /></Card>}
          {summary.data?.length === 0 && <Card><Empty title="Aún no hay proveedores" hint="Crea el primero para asignarle reservas y comisiones." /></Card>}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {summary.data?.map((s, i, all) => {
              // Con un solo proveedor (o el último de una cantidad impar) la tarjeta ocupa todo el ancho y pone el desglose del periodo al
              // lado de los montos: así no queda media pantalla en blanco. En celular se ve igual que las demás (una debajo de otra).
              const wide = all.length % 2 === 1 && i === all.length - 1
              return (
                <Card
                  key={s.id}
                  className={wide ? 'lg:col-span-2' : undefined}
                  title={<>{s.name}{!s.active && <Badge>Inactivo</Badge>}</>}
                  action={<Button small variant="ghost" onClick={() => setEdit(providers.data?.rows.find((p) => p.id === s.id) ?? null)}><Pencil className="size-4" aria-hidden /> Editar</Button>}
                >
                  <div className={wide ?'lg:grid lg:grid-cols-2 lg:items-center lg:gap-6' : undefined}>
                    {/* Lo que importa primero: cuánto se le debe hoy (o cuánto nos debe), ya cruzado con lo que cobró él. */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <Kpi color={net(s) < 0 ? 'rose' : 'sea'} label={net(s) < 0 ? 'El proveedor nos debe' : 'Le debemos hoy'} value={money(Math.abs(net(s)))} hint={`Ya cobró él (con saldos de clientes): ${money(s.provider_collected_cop ?? 0)}`} />
                      <Kpi color="sun" label="Saldo por pagar (sin cruzar)" value={money(s.owed_now_cop)} hint="antes de descontar lo que cobró" />
                    </div>
                    <div>
                      <p className={`mb-1.5 mt-4 text-xs font-extrabold text-navy/60${wide ? ' lg:mt-0' : ''}`}>En el periodo · {day(period.from, false)} – {day(period.to, false)} · por fecha de actividad</p>
                      <dl className="grid grid-cols-1 gap-x-5 gap-y-1 text-sm sm:grid-cols-2">
                        {([['Reservas atendidas', s.bookings], ['Pasajeros', s.passengers]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-2 border-b border-dashed border-navy/10 py-0.5"><dt className="font-semibold text-slate-600">{k}</dt><dd className="font-extrabold tabular-nums text-navy">{v}</dd></div>)}
                        {([['Ventas asociadas', s.sales_cop], ['Pago generado', s.commission_generated_cop], ['Por liquidar', s.commission_pending_cop], ['Comisión pagada', s.commission_paid_cop], ['Ajustes autorizados', s.adjustments_cop], ['Liquidado (pagado)', s.settled_cop]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-2 border-b border-dashed border-navy/10 py-0.5"><dt className="font-semibold text-slate-600">{k}</dt><dd className="font-extrabold tabular-nums text-navy">{money(v)}</dd></div>)}
                      </dl>
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
          {/* Configuración que se toca poco: al final, después de lo que se debe. */}
          <div className="mt-4"><ExperienceProviders providers={active} onDone={summary.reload} /></div>
        </>
      )}

      {tab === 'reglas' && (
        <>
        <div className="mb-3"><Notice>El valor neto de cada proveedor ahora se pone en <b>Productos → Editar</b> (también Parasail). Aquí queda el historial de los valores que se usaban antes; las reservas calculadas con ellos los conservan.</Notice></div>
        <Card title="Valores por experiencia (anteriores a Productos)" pad={false}>
          {rules.loading && <Loading />}
          {rules.error && <ErrorState message={rules.error.message} onRetry={rules.reload} />}
          {rules.data && shownRules.length === 0 && <Empty title="Ningún valor por experiencia en uso" hint="Todo el valor neto se toma de Productos. Los valores anteriores están abajo." />}
          <ul className="divide-y divide-navy/5">
            {shownRules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm transition-colors hover:bg-sea-50/70">
                <div className="min-w-0">
                  <p className="font-extrabold text-navy">{r.provider.name} · {r.experience_id ? EXPERIENCES[r.experience_id] : 'Todas las experiencias'}</p>
                  <p className="text-slate-700">{ruleText(r)}</p>
                  <p className="text-xs font-medium text-slate-600">Desde {day(r.valid_from)}{r.valid_to ? ` hasta ${day(r.valid_to)}` : ' (vigente)'}{r.notes ? ` · ${r.notes}` : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  {r.active && !r.valid_to ? <Badge tone="success">Vigente</Badge> : <Badge>{r.active ? 'Cerrada' : 'Desactivada'}</Badge>}
                  {isCurrent(r) && <Button small variant="ghost" onClick={() => setDeact(r.id)}>Desactivar</Button>}
                  {!isCurrent(r) && <Button small variant="ghost" onClick={() => setDel(r)}><Trash2 className="size-4" aria-hidden /> Eliminar</Button>}
                </div>
              </li>
            ))}
          </ul>
          {oldRules > 0 && (
            <div className="border-t border-navy/5 px-4 py-2.5">
              <Button small variant="ghost" onClick={() => setHistory(!history)}>
                {history ? 'Ocultar valores anteriores' : `Ver valores anteriores (${oldRules})`}
              </Button>
            </div>
          )}
        </Card>
        </>
      )}

      {tab === 'liquidaciones' && (
        <Card title="Liquidaciones" action={<Button small variant="primary" onClick={() => go('proveedores', 'liquidar')} disabled={!active.length}><Receipt className="size-4" aria-hidden /> Revisar y liquidar</Button>} pad={false}>
          {settlements.loading && <Loading />}
          {settlements.error && <ErrorState message={settlements.error.message} onRetry={settlements.reload} />}
          {settlements.data?.rows.length === 0 && <Empty title="Aún no hay liquidaciones" />}
          <ul className="divide-y divide-navy/5">
            {settlements.data?.rows.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setOpenSett(s.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-sea-50/70">
                  <span className="flex items-center gap-2.5"><span aria-hidden className="grid size-9 place-items-center rounded-full bg-cream text-navy"><FileText className="size-4" /></span><span><b className="font-extrabold text-navy">{s.provider.name}</b><span className="block text-xs font-medium text-slate-600">{day(s.period_from, false)} – {day(s.period_to)}{scopeText(s) ? ` · ${scopeText(s)}` : ''}{s.paid_at ? ` · pagada ${stamp(s.paid_at)}` : ''}</span></span></span>
                  <span className="flex items-center gap-3"><b className="font-brand tabular-nums text-navy">{money(s.net_cop ?? s.total_cop)}</b><StatusBadge dict={SETTLEMENT_STATUS} value={s.status} /></span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      </>}

      {edit && <ProviderModal p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { providers.reload(); summary.reload() }} />}
      {newSett && <NewSettlement providers={active} onClose={() => setNewSett(false)} onDone={() => { settlements.reload(); summary.reload() }} />}
      {openSett && <SettlementModal id={openSett} onClose={() => setOpenSett(null)} onDone={() => { settlements.reload(); summary.reload() }} />}
      {del && (
        <ReasonModal
          title={`Eliminar ${ruleText(del)} · ${del.provider.name}`}
          label="Motivo (queda en la auditoría)"
          confirm="Eliminar"
          danger
          onClose={() => setDel(null)}
          onSubmit={async (reason) => { await api.rpc('admin_delete_commission_rule', { p_id: del.id, p_reason: reason }); rules.reload() }}
        />
      )}
      {deact && <ReasonModal title="Desactivar regla" confirm="Desactivar" onClose={() => setDeact(null)} onSubmit={async () => { await api.post(`rules/${deact}/deactivate`); rules.reload() }} />}
    </>
  )
}
