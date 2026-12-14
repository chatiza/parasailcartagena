import { useEffect, useState } from 'react'
import { ArrowLeftRight, MessageCircle, CheckCircle2, CircleSlash, Clock, Copy, ListChecks, Percent, Save, TriangleAlert, XCircle } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, usePage, useQuery } from '../hooks'
import { EXPERIENCES, LEDGER_KIND, LEDGER_STATUS } from '../labels'
import { money, stamp } from '../format'
import { ReasonModal } from '../Actions'
import { Badge, Button, Card, Col, DataTable, Empty, ErrorState, Field, FilterBar, Kpi, Loading, Notice, PageTitle, Pagination, Segmented, StatusBadge, TextInput, cx } from '../ui'

/**
 * Pagos → Transacciones en línea (solo administrador). Todo lo cobrado por pasarela (Bold y Wompi), aparte de los pagos manuales:
 *  - qué pasarela cobra HOY los pagos nuevos (web y cotizaciones) y el cambio con un clic (con motivo; queda en Auditoría);
 *  - el comparativo del periodo: intentos, aprobados, tasa de aprobación, recaudo, comisión estimada y neto de cada una;
 *  - la lista de transacciones, filtrable por pasarela y estado (cada una abre su reserva).
 * La comisión es una ESTIMACIÓN con las tarifas guardadas aquí (porcentaje + fijo, con o sin IVA); la retención en la fuente / ICA no se incluye.
 */

type Gw = 'bold' | 'wompi'
const NAME: Record<Gw, string> = { bold: 'Bold', wompi: 'Wompi' }

interface Settings { active_provider: Gw; bold_fee_pct: number; bold_fee_fixed_cop: number; wompi_fee_pct: number; wompi_fee_fixed_cop: number; fee_vat: boolean; updated_at: string }
interface GatewayInfo { configured: boolean; mode: 'test' | 'live'; webhook: string; reconcile: boolean; missing?: string[] }
interface TemplateState { id: string | null; source: 'env' | 'panel' | null; status: string | null; name: string | null }
interface GatewayResp { settings: Settings | null; migration_pending?: boolean; gateways: Record<Gw, GatewayInfo>; template?: TemplateState }
interface ProviderSummary { provider: Gw; attempts: number; approved_n: number; rejected_n: number; expired_n: number; review_n: number; approved_cop: number; refunded_cop: number; fee_cop: number }
interface Summary { settings: Settings | null; providers: ProviderSummary[] }
interface TxRow {
  id: string; booking_id: string; kind: string; status: string; amount_cop: number; method: string | null; provider_txn_id: string | null
  occurred_at: string; verification_result: string | null; error: string | null
  booking: { holder_name: string; experience_id: string; date: string } | null
}

const dec = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 2 })
const pct = (n: number, d: number) => (d > 0 ? `${dec(Math.round((n / d) * 1000) / 10)} %` : '—')

/** Lo que cuesta cada $100 recaudados con esa pasarela en el periodo (comisión ÷ recaudo). */
const effectiveRate = (p: ProviderSummary) => (p.approved_cop > 0 ? (p.fee_cop / p.approved_cop) * 100 : null)

function copyText(text: string) {
  void navigator.clipboard?.writeText(text).catch(() => null)
}

/** La pasarela activa, el estado de las llaves en Vercel, la dirección del aviso de cada una y sus comisiones. */
function GatewayPanel({ data, onChanged }: { data: GatewayResp; onChanged: () => void }) {
  const s = data.settings
  const [fees, setFees] = useState(() => ({
    bold_fee_pct: String(s?.bold_fee_pct ?? ''), bold_fee_fixed_cop: String(s?.bold_fee_fixed_cop ?? ''),
    wompi_fee_pct: String(s?.wompi_fee_pct ?? ''), wompi_fee_fixed_cop: String(s?.wompi_fee_fixed_cop ?? ''),
    fee_vat: s?.fee_vat ?? true,
  }))
  const [switchTo, setSwitchTo] = useState<Gw | null>(null)
  const [saveFees, setSaveFees] = useState(false)
  const feePayload = () => ({
    bold_fee_pct: Number(fees.bold_fee_pct.replace(',', '.')) || 0, bold_fee_fixed_cop: Math.round(Number(fees.bold_fee_fixed_cop) || 0),
    wompi_fee_pct: Number(fees.wompi_fee_pct.replace(',', '.')) || 0, wompi_fee_fixed_cop: Math.round(Number(fees.wompi_fee_fixed_cop) || 0),
    fee_vat: fees.fee_vat,
  })
  const save = useAction(async (provider: Gw, reason: string) => {
    await api.rpc('admin_set_payment_gateway', { p_provider: provider, p_fees: feePayload(), p_reason: reason })
    onChanged()
  })

  if (data.migration_pending || !s) {
    return <Notice tone="warning">Falta aplicar la migración de pasarelas (<b>docs/dashboard/aplicar-pasarelas-de-pago.sql</b>). Mientras tanto todo sigue cobrando con <b>Bold</b>, como siempre.</Notice>
  }
  const active = s.active_provider
  return (
    <Card title="Pasarela de pago">
      <div className="grid gap-3 md:grid-cols-2">
        {(['bold', 'wompi'] as Gw[]).map((g) => {
          const info = data.gateways[g]
          const on = active === g
          return (
            <section key={g} className={cx('space-y-2 rounded-2xl p-3 ring-2', on ? 'bg-palm/15 ring-palm' : 'bg-cream/50 ring-navy/10')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-brand text-lg text-navy">{NAME[g]}</h3>
                <span className="flex flex-wrap gap-1.5">
                  {on ? <Badge tone="success">Cobrando ahora</Badge> : <Badge tone="neutral">En espera</Badge>}
                  {info.configured ? <Badge tone={info.mode === 'test' ? 'warning' : 'info'}>{info.mode === 'test' ? 'Llaves de PRUEBAS' : 'Producción'}</Badge> : <Badge tone="danger">Sin llaves</Badge>}
                </span>
              </div>
              {!info.configured && <p className="text-xs font-semibold text-crab-strong">Faltan en Vercel: {(info.missing?.length ? info.missing : ['BOLD_API_KEY']).join(', ')}</p>}
              {info.configured && !info.reconcile && <p className="text-xs font-semibold text-amber-800">Sin {g === 'wompi' ? 'WOMPI_PRIVATE_KEY' : 'BOLD_API_KEY'}: si un aviso no llega, el pago no se confirmará solo.</p>}
              <div className="text-xs text-slate-700">
                <span className="font-bold">URL del aviso{g === 'wompi' ? ' («URL de Eventos» en Wompi)' : ' (webhook en Bold)'}:</span>
                <button type="button" onClick={() => copyText(info.webhook)} className="mt-0.5 flex w-full items-center gap-1.5 break-all rounded-lg bg-white px-2 py-1 text-left font-mono text-[11px] ring-1 ring-navy/10 hover:ring-navy/30" aria-label={`Copiar la URL del aviso de ${NAME[g]}`}>
                  <Copy className="size-3.5 shrink-0" aria-hidden /> {info.webhook}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Comisión %">{(id) => <TextInput id={id} inputMode="decimal" value={fees[`${g}_fee_pct`]} onChange={(e) => setFees({ ...fees, [`${g}_fee_pct`]: e.target.value })} placeholder={g === 'wompi' ? '2.65' : '2.99'} />}</Field>
                <Field label="Fijo por transacción">{(id) => <TextInput id={id} inputMode="numeric" value={fees[`${g}_fee_fixed_cop`]} onChange={(e) => setFees({ ...fees, [`${g}_fee_fixed_cop`]: e.target.value.replace(/\D/g, '') })} placeholder={g === 'wompi' ? '700' : '900'} />}</Field>
              </div>
              {!on && (
                <Button small variant="primary" disabled={!info.configured} onClick={() => setSwitchTo(g)}>
                  <ArrowLeftRight className="size-4" aria-hidden /> Cobrar con {NAME[g]}
                </Button>
              )}
            </section>
          )
        })}
      </div>
      <PendingTemplate t={data.template} onChanged={onChanged} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <input type="checkbox" checked={fees.fee_vat} onChange={(e) => setFees({ ...fees, fee_vat: e.target.checked })} className="size-4" /> Sumar IVA (19 %) a la comisión
        </label>
        <Button small onClick={() => setSaveFees(true)}><Save className="size-4" aria-hidden /> Guardar comisiones</Button>
      </div>
      <p className="mt-2 text-xs font-medium text-slate-600">
        Cambiar de pasarela solo afecta los cobros <b>nuevos</b> (web y cotizaciones); los links ya enviados se siguen confirmando con la pasarela con que se crearon.
        Las tarifas son las de tu contrato: tarifa pública de referencia Wompi 2,65 % + $700 + IVA; Bold 2,99 % + $900 (tarjetas Visa/Mastercard) + IVA. Retenciones no incluidas.
      </p>
      {save.error && <div className="mt-2"><Notice tone="danger">{save.error}</Notice></div>}
      {switchTo && <ReasonModal title={`Cobrar con ${NAME[switchTo]}`} label="Motivo del cambio" confirm={`Cambiar a ${NAME[switchTo]}`} onClose={() => setSwitchTo(null)} onSubmit={(r) => save.run(switchTo, r)} />}
      {saveFees && <ReasonModal title="Guardar comisiones" label="Motivo (p. ej. nuevas tarifas del contrato)" confirm="Guardar" onClose={() => setSaveFees(false)} onSubmit={(r) => save.run(active, r)} />}
    </Card>
  )
}

const TPL_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  approved: { label: 'Aprobada por Meta', tone: 'success' },
  submitted: { label: 'En revisión de Meta', tone: 'warning' },
  pending: { label: 'En revisión de Meta', tone: 'warning' },
  draft: { label: 'Borrador', tone: 'warning' },
  rejected: { label: 'Rechazada por Meta', tone: 'danger' },
}

/** «Completa tu pago» por WhatsApp para clientes de Wompi: la plantilla `parasail_pago_pendiente_web` (botón a nuestra web), creada desde aquí. */
function PendingTemplate({ t, onChanged }: { t: TemplateState | undefined; onChanged: () => void }) {
  const create = useAction(async () => {
    await api.post('payment-gateway/template', {})
    onChanged()
  })
  const st = t?.status ? TPL_STATUS[t.status] ?? { label: t.status, tone: 'neutral' as const } : null
  return (
    <section className="mt-3 space-y-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-navy"><MessageCircle className="size-4" aria-hidden /> Recordatorio «completa tu pago» para Wompi</h3>
        {t?.id ? st && <Badge tone={st.tone}>{st.label}</Badge> : <Badge tone="warning">Sin plantilla</Badge>}
      </div>
      <p className="text-xs font-medium text-slate-700">
        A los 10 minutos sin pagar, al cliente le llega por WhatsApp el botón «Completar pago». Con Wompi ese botón abre nuestra web (que lo lleva a su link vigente),
        así que usa su propia plantilla, <b>parasail_pago_pendiente_web</b>, con el mismo texto que la de Bold.
        {t?.id ? (t.source === 'env' ? ' Se usa la de SUPERCHAT_TPL_PENDING_CUSTOMER_SITE.' : ' Se usa sola apenas Meta la apruebe.') : ' Mientras no exista, solo se avisa al asesor.'}
      </p>
      {!t?.id && <Button small variant="primary" busy={create.busy} onClick={() => void create.run()}><MessageCircle className="size-4" aria-hidden /> Crear plantilla en Superchat</Button>}
      {t?.status === 'rejected' && <p className="text-xs font-bold text-crab-strong">Meta la rechazó: revísala en Superchat (Plantillas) y corrígela allá.</p>}
      {create.error && <Notice tone="danger">{create.error}</Notice>}
    </section>
  )
}

/** Comparativo del periodo: lo que cada pasarela cobró, aprobó y costó. */
function Comparison({ summary }: { summary: Summary }) {
  const rows = summary.providers
  const used = rows.filter((p) => p.attempts > 0 || p.approved_n > 0)
  const rates = used.map((p) => ({ p, rate: effectiveRate(p) })).filter((x): x is { p: ProviderSummary; rate: number } => x.rate !== null)
  const cheapest = rates.length === 2 ? rates.reduce((a, b) => (a.rate <= b.rate ? a : b)).p.provider : null
  const approval = used.filter((p) => p.attempts > 0).map((p) => ({ g: p.provider, r: p.approved_n / p.attempts }))
  const bestApproval = approval.length === 2 && approval[0]!.r !== approval[1]!.r ? approval.reduce((a, b) => (a.r >= b.r ? a : b)).g : null
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((p) => {
          const net = p.approved_cop - p.refunded_cop - p.fee_cop
          const rate = effectiveRate(p)
          return (
            <Card key={p.provider} title={<span className="flex flex-wrap items-center gap-2">{NAME[p.provider]}{cheapest === p.provider && <Badge tone="success">Más barata</Badge>}{bestApproval === p.provider && <Badge tone="info">Aprueba más</Badge>}</span>}>
              {p.attempts === 0 && p.approved_n === 0 ? <Empty title="Sin transacciones en el periodo" /> : (
                <div className="grid grid-cols-2 gap-2">
                  <Kpi label="Recaudado" value={money(p.approved_cop)} hint={`${p.approved_n} aprobada${p.approved_n === 1 ? '' : 's'}`} color="navy" />
                  <Kpi label="Comisión estimada" value={money(p.fee_cop)} hint={rate === null ? undefined : `${dec(Math.round(rate * 100) / 100)} % de lo recaudado`} color="sun" />
                  <Kpi label="Neto para Parasail Cartagena" value={money(net)} hint={p.refunded_cop ? `Con ${money(p.refunded_cop)} reembolsados` : 'Recaudo − comisión'} color="palm" />
                  <Kpi label="Tasa de aprobación" value={pct(p.approved_n, p.attempts)} hint={`${p.attempts} intento${p.attempts === 1 ? '' : 's'} de pago`} icon={Percent} />
                  <Kpi label="Rechazadas" value={String(p.rejected_n)} icon={XCircle} tone={p.rejected_n ? 'warning' : undefined} />
                  <Kpi label="Sin terminar" value={String(p.expired_n)} hint={p.review_n ? `${p.review_n} por verificar` : 'Abandonadas o vencidas'} icon={CircleSlash} />
                </div>
              )}
            </Card>
          )
        })}
      </div>
      {used.length < 2 && <p className="text-xs font-medium text-slate-600">Para comparar de verdad, usa cada pasarela un tiempo similar (p. ej. dos semanas cada una) y mira el mismo periodo de cada lado.</p>}
    </div>
  )
}

export default function OnlineTransactions() {
  const { period, go } = useAdmin()
  const gw = useQuery<GatewayResp>('payment-gateway', {})
  const [summaryTick, setSummaryTick] = useState(0)
  const sum = useSummary(period.from, period.to, summaryTick)
  const [method, setMethod] = useState<'online' | Gw>('online')
  type St = '' | 'approved' | 'rejected' | 'initiated' | 'expired' | 'pending_verification'
  const [status, setStatus] = useState<St>('')
  const [page, setPage] = usePage(`${method}|${status}|${period.from}|${period.to}`)
  const list = useQuery<Page<TxRow>>('payments', { method, status: status || undefined, from: period.from, to: period.to, page, size: 25 }, { refreshMs: 60_000 })

  const cols: Col<TxRow>[] = [
    { key: 'when', header: 'Fecha', mobile: 'subtitle', render: (r) => stamp(r.occurred_at) },
    { key: 'client', header: 'Cliente', mobile: 'title', wrap: true, render: (r) => (
      <span className="block min-w-[9rem] max-w-[14rem]">
        <span className="block break-words font-bold text-navy">{r.booking?.holder_name ?? '—'}</span>
        {r.booking && <span className="block text-xs font-semibold text-slate-500">{EXPERIENCES[r.booking.experience_id] ?? r.booking.experience_id}</span>}
      </span>
    ) },
    { key: 'gw', header: 'Pasarela', render: (r) => <span className="font-semibold">{NAME[(r.method as Gw) ?? 'bold'] ?? r.method}<span className="block text-xs font-medium text-slate-500">{LEDGER_KIND[r.kind]}</span></span> },
    { key: 'amt', header: 'Valor', align: 'right', render: (r) => (
      <span className="inline-flex flex-col items-start gap-1 md:items-end">
        <b className={r.kind === 'refund' ? 'text-crab-strong' : 'text-navy'}>{r.kind === 'refund' ? '−' : ''}{money(r.amount_cop)}</b>
        <StatusBadge dict={LEDGER_STATUS} value={r.status} />
      </span>
    ) },
    { key: 'txn', header: 'Transacción', wrap: true, render: (r) => (
      <span className="block max-w-[13rem] break-words text-xs text-slate-600">
        {r.provider_txn_id?.replace(/^wompi:/, '') ?? '—'}
        {r.error && <span className="block font-bold text-crab-strong">{r.error}</span>}
      </span>
    ) },
  ]
  const STATUS_TABS: { id: St; label: string; icon: typeof Clock }[] = [
    { id: '', label: 'Todas', icon: ListChecks },
    { id: 'approved', label: 'Aprobadas', icon: CheckCircle2 },
    { id: 'rejected', label: 'Rechazadas', icon: XCircle },
    { id: 'initiated', label: 'Abiertas', icon: Clock },
    { id: 'expired', label: 'Vencidas', icon: CircleSlash },
    { id: 'pending_verification', label: 'Por verificar', icon: TriangleAlert },
  ]

  return (
    <>
      <PageTitle title="Transacciones en línea" sub="Solo lo cobrado por pasarela (Bold y Wompi) en el periodo elegido arriba" />
      <div className="space-y-4">
        {gw.loading && <Loading rows={3} />}
        {gw.error && !gw.data && <ErrorState message={gw.error.message} onRetry={gw.reload} />}
        {gw.data && <GatewayPanel key={gw.data.settings?.updated_at ?? 'none'} data={gw.data} onChanged={() => { gw.reload(); setSummaryTick((n) => n + 1) }} />}

        {sum.error && <Notice tone="warning">No se pudo calcular el comparativo: {sum.error}</Notice>}
        {sum.data && <Comparison summary={sum.data} />}

        <FilterBar>
          <Segmented label="Pasarela" value={method} onChange={setMethod} options={[{ id: 'online', label: 'Ambas' }, { id: 'bold', label: 'Bold' }, { id: 'wompi', label: 'Wompi' }]} />
          <Segmented label="Estado" value={status} onChange={setStatus} options={STATUS_TABS} />
        </FilterBar>
        <Card pad={false}>
          {list.loading && <Loading rows={5} />}
          {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
          {list.data && list.data.rows.length === 0 && <Empty title="Sin transacciones con estos filtros" />}
          {list.data && list.data.rows.length > 0 && (
            <>
              <DataTable cols={cols} rows={list.data.rows} onRow={(r) => go('reservas', r.booking_id)} />
              <Pagination page={list.data.page} size={list.data.size} total={list.data.total} onPage={setPage} />
            </>
          )}
        </Card>
      </div>
    </>
  )
}

/** El comparativo (función de la base `online_gateway_summary`) para el periodo; se vuelve a pedir al cambiar el periodo o la pasarela. */
function useSummary(from: string, to: string, tick: number): { data: Summary | null; error: string | null } {
  const [state, setState] = useState<{ data: Summary | null; error: string | null }>({ data: null, error: null })
  useEffect(() => {
    let alive = true
    api.rpc<Summary>('online_gateway_summary', { p_from: from, p_to: to }).then(
      (r) => alive && setState({ data: r.result, error: null }),
      (e: unknown) => alive && setState({ data: null, error: e instanceof Error ? e.message : 'error' }),
    )
    return () => {
      alive = false
    }
  }, [from, to, tick])
  return state
}
