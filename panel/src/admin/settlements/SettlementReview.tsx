import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, CheckCheck, ChevronDown, CircleAlert, FileText, HandCoins, MessageCircle, Pencil, Receipt, RotateCcw, Undo2 } from 'lucide-react'
import { api, ApiFail, type Page } from '../api'
import { useAction, useQuery } from '../hooks'
import { ATTENDANCE, EXPERIENCES, LEDGER_STATUS, PAY_METHODS, expLabel } from '../labels'
import { addDays, day, money, monthEnd, monthLabel, monthStart, stamp, todayIso } from '../format'
import { ChatLink } from '../ChatLink'
import { useApprovePayment } from '../PaymentApproval'
import { ReceivedByChangeModal } from '../ReceivedByChange'
import { PaymentCorrectionModal, canCorrectPayment } from '../PaymentCorrection'
import { CopyClosingButton } from './CopyClosing'
import { SettleOneModal, whoPays } from './SettleOne'
import BookingDetail from '../pages/BookingDetail'
import type { Provider } from '../Actions'
import { Badge, Button, Card, ErrorState, Field, Kpi, Loading, Modal, Notice, Segmented, Select, StatusBadge, TextArea, TextInput, cx } from '../ui'
import { DateField } from '../../components/DateField'

/**
 * Revisar y liquidar (Proveedores → Liquidaciones). Se elige el proveedor, la actividad y el mes (p. ej. Marine Parasail · Parasail · noviembre,
 * solo las que asistieron) y se revisan las reservas UNA POR UNA antes de liquidar: sus pagos (quién recibió, cuánto, si falta verificar),
 * lo pagado y el saldo, con el chat del cliente y su ficha a un toque. Cada reserva revisada queda marcada en la base (si se cierra el
 * panel, no se pierde; también se marca sin abrirla, «Ya la revisé»). Cada una se puede liquidar sola apenas se revisa («Liquidar esta
 * reserva», 20270303000000: p. ej. el cliente le pagó a Parasail Cartagena y se le transfiere a Marine Parasail su neto) o, al final, crear una sola
 * liquidación con todas (20270302000000). Las ya liquidadas salen aparte para volver a copiar su mensaje. Parasail Cartagena solo le debe al
 * proveedor lo que recibió menos su parte: el saldo que el cliente no le pagó a Parasail Cartagena lo cobra el proveedor (20270304000000).
 */

interface ReviewPayment { id: string; kind: string; status: string; amount_cop: number; method: string | null; received_by: string; occurred_at: string; reference: string | null; note: string | null; reported_by_name: string | null }
export interface ReviewRow {
  id: string; date: string; experience_id: string; plan_name: string | null; holder_name: string; holder_phone: string | null; pax: number; attendance_status: string
  payable_cop: number; commission_cop: number; net_paid_cop: number; balance_cop: number; provider_collected_cop: number; owner_cop: number; transfer_net_cop: number
  unverified_n: number; payments: ReviewPayment[]; reviewed_at: string | null; review_note: string | null; reviewed_by_name: string | null; advisor_name: string | null
  /** El saldo del cliente que se da por cobrado por el proveedor: se descuenta (desde 20270304000000; sin esa migración no viene). */
  client_unpaid_cop?: number
}
interface LeftRow { bucket: string; id: string; date: string; experience_id: string; plan_name: string | null; holder_name: string; holder_phone: string | null; pax: number; attendance_status: string }
/** Una reserva de esas fechas que ya está en una liquidación (sola o con otras), con su neto: + se le pagó al proveedor, − él nos pagó. */
export interface SettledRow {
  id: string; date: string; experience_id: string; plan_name: string | null; holder_name: string; pax: number; commission_cop: number | null; net_cop: number
  settlement_id: string; settlement_status: string; paid_at: string | null; payment_method: string | null; payment_reference: string | null; settlement_n: number
}
export interface Review {
  provider_id: string; provider_name: string; from: string; to: string; experience_id: string | null; only_attended: boolean
  rows: ReviewRow[]
  totals: { n: number; pax: number; commission_cop: number; collected_cop: number; net_cop: number; reviewed_n: number; unverified_n: number; balance_cop: number; with_balance_n: number; unpaid_cop?: number }
  left_out: Partial<Record<'attendance_pending' | 'no_show' | 'incident' | 'no_net' | 'future' | 'already_settled', number>>
  left_out_rows: LeftRow[]
  /** Desde 20270303000000 (sin esa migración no viene). */
  settled_rows?: SettledRow[]
  other_experiences_n: number
}
interface Filters { provider: string; experience: string; from: string; to: string; attended: boolean }

/** Los últimos 12 meses (el actual primero), para elegir el mes de un toque. */
function months(today: string): string[] {
  const out: string[] = []
  let cur = monthStart(today)
  for (let i = 0; i < 12; i++) { out.push(cur); cur = monthStart(addDays(cur, -1)) }
  return out
}

/** La revisión de la base (solo lectura). Conserva lo anterior mientras recarga, para que la lista no parpadee al marcar. */
function useReview(f: Filters): { data: Review | null; error: ApiFail | null; loading: boolean; reload: () => void } {
  const key = f.provider && f.from && f.to ? JSON.stringify(f) : ''
  const [tick, setTick] = useState(0)
  const [st, setSt] = useState<{ key: string; data?: Review; error?: ApiFail } | null>(null)
  useEffect(() => {
    if (!key) return
    let alive = true
    const a = JSON.parse(key) as Filters
    const t = setTimeout(() => {
      api.rpc<Review>('settlement_review', { p_provider: a.provider, p_from: a.from, p_to: a.to, p_experience: a.experience || null, p_only_attended: a.attended })
        .then((r) => { if (alive) setSt({ key, data: r.result }) }, (e: unknown) => { if (alive) setSt({ key, error: e instanceof ApiFail ? e : new ApiFail(0, 'server_error') }) })
    }, 200)
    return () => { alive = false; clearTimeout(t) }
  }, [key, tick])
  const mine = st && st.key === key ? st : null
  return { data: mine?.data ?? null, error: mine?.error ?? null, loading: !!key && !mine, reload: () => setTick((n) => n + 1) }
}

const LEFT_TEXT: Record<string, (n: number) => string> = {
  attendance_pending: (n) => `${n} sin asistencia marcada: no entran hasta marcar «Asistió»`,
  no_show: (n) => `${n} no ${n === 1 ? 'asistió' : 'asistieron'}`,
  incident: (n) => `${n} con incidencia operativa`,
  no_net: (n) => `${n} sin valor neto del proveedor (fíjalo en la ficha o en Productos)`,
  future: (n) => `${n} todavía no ${n === 1 ? 'es' : 'son'} el día de la actividad`,
  already_settled: (n) => `${n} ya ${n === 1 ? 'está' : 'están'} en una liquidación`,
}

export default function SettlementReview({ providers, onBack, onCreated, onLegacy }: { providers: Provider[]; onBack: () => void; onCreated: (id: string) => void; onLegacy: () => void }) {
  const today = todayIso()
  const opts = useMemo(() => months(today), [today])
  const prev = opts[1]!
  const [picked, setF] = useState<Filters>({ provider: '', experience: '', from: prev, to: monthEnd(prev), attended: true })
  // La lista de proveedores puede llegar después de abrir la pantalla: mientras no se elija uno, el primero.
  const f: Filters = { ...picked, provider: picked.provider || providers[0]?.id || '' }
  const [customRange, setCustomRange] = useState(false)
  // Quién atiende cada experiencia: al elegir la actividad se pone su proveedor (Parasail → Marine Parasail).
  const expProv = useQuery<Page<{ experience_id: string; provider_id: string }>>('experience-providers', { size: 10 })
  const review = useReview(f)
  const r = review.data
  const [view, setView] = useState<'pending' | 'all'>('pending')
  const [open, setOpen] = useState<string | null>(null)
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  const [detail, setDetail] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)

  const setExperience = (exp: string) => {
    const p = expProv.data?.rows.find((x) => x.experience_id === exp)?.provider_id
    setF({ ...f, experience: exp, provider: p && providers.some((x) => x.id === p) ? p : f.provider })
  }
  const monthValue = !customRange && f.from === monthStart(f.from) && f.to === monthEnd(f.from) && opts.includes(f.from) ? f.from : 'custom'

  const rows = r?.rows ?? []
  const isReviewed = (x: ReviewRow) => marks[x.id] ?? !!x.reviewed_at
  const reviewedN = rows.filter(isReviewed).length
  const visible = view === 'pending' ? rows.filter((x) => !isReviewed(x)) : rows
  // null = la primera por revisar abierta (también si la abierta ya no está: se liquidó); '' = todas cerradas (la persona la cerró).
  const current = open === '' ? undefined : visible.find((x) => x.id === open) ?? visible.find((x) => !isReviewed(x))

  const mark = useAction(async (row: ReviewRow, on: boolean, note: string) => {
    const wasOpen = current?.id === row.id
    setMarks((m) => ({ ...m, [row.id]: on }))
    try {
      await api.rpc('set_payment_review', { p_booking: row.id, p_on: on, ...(on && note.trim() ? { p_note: note.trim() } : {}) })
    } catch (e) {
      setMarks((m) => { const next = { ...m }; delete next[row.id]; return next })
      throw e
    }
    // «Ya la revisé» desde la lista (sin abrirla) no cambia la que está abierta.
    if (on && wasOpen) {
      // La siguiente por revisar después de esta (o la primera que quede).
      const idx = visible.findIndex((x) => x.id === row.id)
      const next = visible.slice(idx + 1).find((x) => !isReviewed(x) && x.id !== row.id) ?? visible.find((x) => !isReviewed(x) && x.id !== row.id)
      setOpen(next?.id ?? null)
    }
    review.reload()
  })

  const provName = r?.provider_name ?? providers.find((p) => p.id === f.provider)?.name ?? 'el proveedor'
  const owed = r ? r.totals.net_cop : 0
  const migrationPending = review.error?.code === 'migration_pending'

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Button small variant="ghost" onClick={onBack}><ArrowLeft className="size-4" aria-hidden /> Volver a liquidaciones</Button>
      </div>

      <Card title={<><Receipt className="size-[18px] text-crab-strong" aria-hidden /> Revisar y liquidar</>} className="mb-4">
        <p className="mb-3 text-sm text-slate-600">
          Elige la actividad y el mes. Revisa los pagos de cada reserva, una por una. Cada una la puedes <b>liquidar sola</b> apenas la revises
          (si el cliente le pagó a Parasail Cartagena, le transfieres al proveedor su neto) o, al final, crear una liquidación con todas.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Actividad">{(id) => (
            <Select id={id} value={f.experience} onChange={(e) => setExperience(e.target.value)}>
              <option value="">Todas las actividades</option>
              {Object.entries(EXPERIENCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}</Field>
          <Field label="Proveedor">{(id) => <Select id={id} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
          <Field label="Mes">{(id) => (
            <Select id={id} value={monthValue} onChange={(e) => { const v = e.target.value; if (v === 'custom') { setCustomRange(true); return } setCustomRange(false); setF({ ...f, from: v, to: monthEnd(v) }) }}>
              {opts.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
              <option value="custom">Otro rango de fechas…</option>
            </Select>
          )}</Field>
          <label className="flex min-h-11 items-center gap-2 self-end rounded-2xl bg-cream/60 px-3 text-sm font-bold text-navy ring-2 ring-navy/10">
            <input type="checkbox" className="size-4" checked={f.attended} onChange={(e) => setF({ ...f, attended: e.target.checked })} /> Solo las que asistieron
          </label>
        </div>
        {monthValue === 'custom' && (
          <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
            <Field label="Desde">{(id) => <DateField id={id} value={f.from} max={f.to || undefined} onChange={(v) => setF({ ...f, from: v })} required placeholder="Elige la fecha" />}</Field>
            <Field label="Hasta">{(id) => <DateField id={id} value={f.to} min={f.from || undefined} onChange={(v) => setF({ ...f, to: v })} required placeholder="Elige la fecha" />}</Field>
          </div>
        )}
      </Card>

      {migrationPending && (
        <Notice tone="warning">
          Falta aplicar la actualización de la base de datos (<b>docs/dashboard/aplicar-revisar-y-liquidar.sql</b>) para revisar por actividad.
          Mientras tanto puedes <button type="button" className="font-extrabold underline" onClick={onLegacy}>crear la liquidación como antes</button> (todo lo del proveedor en el rango).
        </Notice>
      )}
      {review.error && !migrationPending && <Card><ErrorState message={review.error.message} onRetry={review.reload} /></Card>}
      {review.loading && <Card pad={false}><Loading rows={5} /></Card>}

      {r && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi color="sea" label="Reservas que entran" value={r.totals.n} hint={`${r.totals.pax} personas · ${r.experience_id ? EXPERIENCES[r.experience_id] : 'todas las actividades'}`} />
            <Kpi label={`Valor neto de ${provName}`} value={money(r.totals.commission_cop)} hint="lo que se le paga por estas reservas" />
            <Kpi label={`Ya cobrado por ${provName}`} value={`− ${money(r.totals.collected_cop + (r.totals.unpaid_cop ?? 0))}`}
              hint={r.totals.unpaid_cop ? `incluye ${money(r.totals.unpaid_cop)} de saldos de clientes` : 'lo cobraron a los clientes: se descuenta'} />
            <Kpi color={owed < 0 ? 'rose' : 'palm'} label={owed < 0 ? `${provName} nos debe` : `Neto a pagarle a ${provName}`} value={money(Math.abs(owed))} />
          </div>

          {r.totals.n > 0 && (
            <div className="rounded-[1.5rem] bg-white p-3 shadow-card ring-2 ring-navy/10">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <p className="font-extrabold text-navy">Revisadas {reviewedN} de {r.totals.n}</p>
                <p className="flex flex-wrap gap-1.5">
                  {r.totals.unverified_n > 0 && <Badge tone="warning">{r.totals.unverified_n} {r.totals.unverified_n === 1 ? 'pago por verificar' : 'pagos por verificar'}</Badge>}
                  {r.totals.with_balance_n > 0 && <Badge tone="warning">{r.totals.with_balance_n} con saldo del cliente · {money(r.totals.balance_cop)}</Badge>}
                </p>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-navy/10" role="progressbar" aria-label="Reservas revisadas" aria-valuemin={0} aria-valuemax={r.totals.n} aria-valuenow={reviewedN}>
                <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${r.totals.n ? Math.round((reviewedN / r.totals.n) * 100) : 0}%` }} />
              </div>
            </div>
          )}

          <LeftOut r={r} provName={provName} onOpen={setDetail} />

          {r.totals.n === 0 ? (
            <Notice tone="info">No hay reservas por liquidar con {provName}{r.experience_id ? ` en ${EXPERIENCES[r.experience_id]}` : ''} en esas fechas{r.only_attended ? ' que estén marcadas «Asistió»' : ''}.</Notice>
          ) : (
            <Card
              title="Reservas, una por una"
              action={<Segmented label="Qué reservas ver" value={view} onChange={(v) => { setView(v); setOpen(null) }} options={[{ id: 'pending', label: `Por revisar (${r.totals.n - reviewedN})` }, { id: 'all', label: `Todas (${r.totals.n})` }]} />}
              pad={false}
            >
              {visible.length === 0 ? (
                <div className="p-4"><Notice tone="success">Todas las reservas están revisadas. Ya puedes crear la liquidación.</Notice></div>
              ) : (
                <ul className="divide-y divide-navy/5">
                  {visible.map((x) => (
                    <ReviewItem
                      key={x.id}
                      row={x}
                      provName={provName}
                      reviewed={isReviewed(x)}
                      expanded={current?.id === x.id}
                      onToggle={() => setOpen(current?.id === x.id ? '' : x.id)}
                      onMark={(on, note) => void mark.run(x, on, note)}
                      busy={mark.busy}
                      onOpenDetail={() => setDetail(x.id)}
                      onChanged={review.reload}
                    />
                  ))}
                </ul>
              )}
              {mark.error && <div className="p-3"><Notice tone="danger">{mark.error}</Notice></div>}
            </Card>
          )}

          <SettledList rows={r.settled_rows ?? []} provName={provName} />

          {r.totals.n > 0 && (
            <div className="flex flex-col gap-2 rounded-[1.5rem] bg-navy p-4 text-cream sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm">
                <b className="font-brand text-base">{r.totals.n} {r.totals.n === 1 ? 'reserva' : 'reservas'}</b> por liquidar · {owed < 0 ? `${provName} nos debe` : 'neto a pagarle'} <b className="tabular-nums">{money(Math.abs(owed))}</b>
                {reviewedN < r.totals.n && <span className="block text-xs text-cream/80">Te faltan {r.totals.n - reviewedN} por revisar.</span>}
              </p>
              <Button variant="cta" onClick={() => setConfirm(true)}><FileText className="size-4" aria-hidden /> Crear liquidación con todas</Button>
            </div>
          )}
        </div>
      )}

      {detail && <BookingDetail id={detail} onClose={() => { setDetail(null); review.reload() }} onChanged={review.reload} />}
      {confirm && r && <ConfirmCreate r={r} provName={provName} reviewedN={reviewedN} f={f} onClose={() => setConfirm(false)} onCreated={onCreated} />}
    </>
  )
}

/** Lo que queda por fuera de la liquidación y por qué (con nombre las que se arreglan marcando la asistencia o el valor neto). */
function LeftOut({ r, provName, onOpen }: { r: Review; provName: string; onOpen: (id: string) => void }) {
  const [show, setShow] = useState(false)
  const lines = Object.entries(r.left_out).filter(([, n]) => (n ?? 0) > 0).map(([k, n]) => LEFT_TEXT[k]?.(n!) ?? `${n} ${k}`)
  if (r.other_experiences_n > 0) lines.push(`${r.other_experiences_n} de otras actividades de ${provName} en esas fechas (se liquidan aparte)`)
  if (!lines.length) return null
  const fixable = r.left_out_rows
  return (
    <div className="rounded-[1.5rem] bg-sand/40 p-3 ring-2 ring-amber-200">
      <p className="flex items-center gap-1.5 text-sm font-extrabold text-amber-900"><CircleAlert className="size-4" aria-hidden /> Quedan por fuera de esta liquidación</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-6 text-sm text-slate-800">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {fixable.length > 0 && (
        <>
          <button type="button" className="mt-2 inline-flex items-center gap-1 text-sm font-extrabold text-deep underline" aria-expanded={show} onClick={() => setShow(!show)}>
            <ChevronDown className={cx('size-4 transition', show && 'rotate-180')} aria-hidden /> {show ? 'Ocultar' : 'Ver'} cuáles ({fixable.length})
          </button>
          {show && (
            <ul className="mt-2 divide-y divide-navy/5 rounded-2xl bg-white ring-2 ring-navy/10">
              {fixable.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <b className="block text-navy">{x.holder_name}</b>
                    <span className="text-xs font-semibold text-slate-600">{day(x.date, false)} · {expLabel(x.experience_id, x.plan_name)} · {x.pax} pers. · {x.bucket === 'no_net' ? 'sin valor neto' : ATTENDANCE[x.attendance_status]?.label ?? x.attendance_status}</span>
                  </span>
                  <Button small onClick={() => onOpen(x.id)}>Abrir ficha</Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

const receiverLabel = (rb: string, provName: string): string => (rb === 'us' ? 'Parasail Cartagena' : rb === 'owner' ? 'Dueño de la embarcación' : provName)

function ReviewItem({ row, provName, reviewed, expanded, onToggle, onMark, busy, onOpenDetail, onChanged }: {
  row: ReviewRow; provName: string; reviewed: boolean; expanded: boolean; onToggle: () => void; onMark: (on: boolean, note: string) => void; busy: boolean; onOpenDetail: () => void; onChanged: () => void
}) {
  const [note, setNote] = useState(row.review_note ?? '')
  const approve = useApprovePayment(onChanged)
  const [changeRb, setChangeRb] = useState<ReviewPayment | null>(null)
  const [changeMethod, setChangeMethod] = useState<ReviewPayment | null>(null)
  // Si cambia algo de la reserva (un pago aprobado, quién lo recibió), el texto para el grupo se vuelve a armar.
  const version = `${row.net_paid_cop}|${row.provider_collected_cop}|${row.attendance_status}|${row.payments.map((p) => `${p.id}:${p.status}:${p.received_by}:${p.method ?? ''}:${p.reference ?? ''}`).join(',')}`
  const unpaid = row.client_unpaid_cop ?? 0
  const toProvider = row.commission_cop - row.provider_collected_cop - unpaid
  const [settling, setSettling] = useState(false)
  return (
    <li className={cx(expanded && 'bg-sea-50/50')}>
      <div className="flex items-center">
      <button type="button" aria-expanded={expanded} onClick={onToggle} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-sea-50/70">
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className={cx('grid size-8 shrink-0 place-items-center rounded-full', reviewed ? 'bg-emerald-100 text-emerald-700' : 'bg-cream text-navy')}>{reviewed ? <Check className="size-4" /> : <span className="text-xs font-extrabold">{row.date.slice(8, 10)}</span>}</span>
          <span className="min-w-0">
            <b className="block truncate font-extrabold text-navy">{row.holder_name}</b>
            <span className="block text-xs font-semibold text-slate-600">{day(row.date, false)} · {expLabel(row.experience_id, row.plan_name)} · {row.pax} pers.{row.advisor_name ? ` · ${row.advisor_name}` : ''}</span>
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          {reviewed && <Badge tone="success">Revisada</Badge>}
          {row.unverified_n > 0 && <Badge tone="warning">Pago por verificar</Badge>}
          {row.balance_cop > 0 ? <Badge tone="warning">Saldo {money(row.balance_cop)}</Badge> : <Badge tone="success">Pagada</Badge>}
          <b className="tabular-nums text-navy">{money(row.commission_cop)}</b>
          <ChevronDown className={cx('size-4 text-navy/60 transition', expanded && 'rotate-180')} aria-hidden />
        </span>
      </button>
      {/* Marcarla sin abrirla (p. ej. ya se revisó en el chat): así no hay que volver a entrar. */}
      {!reviewed && !expanded && (
        <span className="shrink-0 pr-3">
          <Button small variant="ghost" busy={busy} onClick={() => onMark(true, '')} aria-label={`Ya revisé la reserva de ${row.holder_name}`} title="Marcarla revisada sin abrirla">
            <CheckCheck className="size-4" aria-hidden /> Ya la revisé
          </Button>
        </span>
      )}
      </div>

      {expanded && (
        <div className="space-y-3 px-4 pb-4">
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {([
              ['Valor de la reserva', money(row.payable_cop)],
              ['Pagado por el cliente', money(row.net_paid_cop)],
              [unpaid > 0 ? `Saldo del cliente · lo cobra ${provName}` : 'Saldo del cliente', money(row.balance_cop)],
              [`Valor neto de ${provName}`, money(row.commission_cop)],
              [`Ya cobró ${provName}${row.owner_cop > 0 ? ' / dueño' : ''}`, money(row.provider_collected_cop)],
              [toProvider < 0 ? `${provName} nos debe` : 'A pagarle por esta', money(Math.abs(toProvider))],
            ] as const).map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-white px-3 py-2 ring-2 ring-navy/10"><dt className="text-xs font-bold text-slate-600">{k}</dt><dd className="font-extrabold tabular-nums text-navy">{v}</dd></div>
            ))}
          </dl>

          <div>
            <h4 className="mb-1 text-xs font-extrabold uppercase tracking-wide text-navy/60">Pagos</h4>
            {row.payments.length === 0 ? (
              <p className="rounded-2xl bg-white px-3 py-2 text-sm text-slate-600 ring-2 ring-navy/10">Sin pagos registrados.</p>
            ) : (
              <ul className="divide-y divide-navy/5 rounded-2xl bg-white ring-2 ring-navy/10">
                {row.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <b className="tabular-nums text-navy">{p.kind === 'refund' ? '− ' : ''}{money(p.amount_cop)}</b>
                      <span className="text-slate-700"> · {p.kind === 'refund' ? 'Reembolso' : `recibió ${receiverLabel(p.received_by, provName)}`} · {PAY_METHODS[p.method ?? ''] ?? p.method ?? 'sin medio'}</span>
                      <span className="block text-xs text-slate-600">{stamp(p.occurred_at)}{p.reference ? ` · ref. ${p.reference}` : ''}{p.reported_by_name ? ` · lo registró ${p.reported_by_name}` : ''}{p.note ? ` · ${p.note}` : ''}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <StatusBadge dict={LEDGER_STATUS} value={p.status} />
                      {/* Quién recibió el pago (Parasail Cartagena · el proveedor · el dueño en el parasail). Un pago en línea siempre es de Parasail Cartagena. */}
                      {p.kind === 'manual' && <Button small variant="ghost" onClick={() => setChangeRb(p)} aria-label={`Cambiar quién recibió ${money(p.amount_cop)}`}><Pencil className="size-4" aria-hidden /> Quién recibió</Button>}
                      {canCorrectPayment(p) && <Button small variant="ghost" onClick={() => setChangeMethod(p)} aria-label={`Corregir el pago de ${money(p.amount_cop)} (valor o medio)`}><Pencil className="size-4" aria-hidden /> Corregir</Button>}
                      {p.status === 'pending_verification' && <Button small variant="primary" busy={approve.busy} onClick={() => void approve.approve(p.id)}><Check className="size-4" aria-hidden /> Aprobar</Button>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {row.transfer_net_cop !== 0 && <p className="mt-1 text-xs font-semibold text-slate-600">Saldo trasladado {row.transfer_net_cop > 0 ? 'desde otra actividad' : 'a otra actividad'}: {money(Math.abs(row.transfer_net_cop))}</p>}
            {approve.error && <div className="mt-2"><Notice tone="danger">{approve.error}</Notice></div>}
            {approve.modal}
            {changeMethod && <PaymentCorrectionModal paymentId={changeMethod.id} kind={changeMethod.kind} amount={changeMethod.amount_cop} current={changeMethod.method} reference={changeMethod.reference} onClose={() => setChangeMethod(null)} onDone={onChanged} />}
            {changeRb && <ReceivedByChangeModal paymentId={changeRb.id} amount={changeRb.amount_cop} current={changeRb.received_by} experienceId={row.experience_id} providerName={provName} onClose={() => setChangeRb(null)} onDone={onChanged} />}
          </div>

          <div className="flex flex-wrap gap-2">
            <ChatLink phone={row.holder_phone} name={row.holder_name} label={`Abrir la conversación con ${row.holder_name}`} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full bg-white px-4 text-sm font-bold text-emerald-800 ring-2 ring-inset ring-emerald-200 hover:bg-emerald-50">
              <MessageCircle className="size-4" aria-hidden /> Abrir conversación
            </ChatLink>
            <Button small onClick={onOpenDetail}><FileText className="size-4" aria-hidden /> Abrir ficha (registrar o corregir pagos)</Button>
            <CopyClosingButton bookingId={row.id} eager version={version} />
          </div>

          {/* Liquidarla sola, ya: si el cliente le pagó a Parasail Cartagena, se le transfiere al proveedor su neto (o él nos devuelve). */}
          <div className="flex flex-col gap-2 rounded-2xl bg-white p-3 ring-2 ring-navy/10 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-800">
              <b className="text-navy">{whoPays(toProvider, provName)}</b> por esta reserva.
              {unpaid > 0 && <span className="block text-xs text-slate-600">Ya descontado el saldo del cliente ({money(unpaid)}): no le pagó a Parasail Cartagena, así que lo cobra {provName}.</span>}
            </p>
            <Button variant="cta" small onClick={() => setSettling(true)}><HandCoins className="size-4" aria-hidden /> Liquidar esta reserva</Button>
          </div>
          {settling && <SettleOneModal row={row} provName={provName} onClose={() => setSettling(false)} onDone={onChanged} />}

          {reviewed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emerald-50 px-3 py-2 text-sm ring-1 ring-emerald-200">
              <span className="text-emerald-900"><Check className="mr-1 inline size-4" aria-hidden />Revisada{row.reviewed_by_name ? ` por ${row.reviewed_by_name}` : ''}{row.reviewed_at ? ` · ${stamp(row.reviewed_at)}` : ''}{row.review_note ? ` · «${row.review_note}»` : ''}</span>
              <Button small variant="ghost" busy={busy} onClick={() => onMark(false, '')}><Undo2 className="size-4" aria-hidden /> Quitar revisada</Button>
            </div>
          ) : (
            <form className="flex flex-col gap-2 sm:flex-row sm:items-center" onSubmit={(e) => { e.preventDefault(); onMark(true, note) }}>
              <TextInput aria-label={`Nota de la revisión de ${row.holder_name} (opcional)`} placeholder="Nota (opcional): p. ej. Marine Parasail confirmó el abono" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="sm:flex-1" />
              <Button type="submit" variant="primary" busy={busy}><Check className="size-4" aria-hidden /> Revisada · siguiente</Button>
            </form>
          )}
        </div>
      )}
    </li>
  )
}

function ConfirmCreate({ r, provName, reviewedN, f, onClose, onCreated }: { r: Review; provName: string; reviewedN: number; f: Filters; onClose: () => void; onCreated: (id: string) => void }) {
  const [notes, setNotes] = useState('')
  const act = useAction(async () => {
    const res = await api.rpc<string>('create_settlement', {
      p_provider: f.provider, p_from: f.from, p_to: f.to,
      ...(f.experience ? { p_experience: f.experience } : {}), ...(f.attended ? { p_only_attended: true } : {}), ...(notes.trim() ? { p_notes: notes.trim() } : {}),
    })
    onCreated(res.result)
  })
  const owed = r.totals.net_cop
  const missing = r.totals.n - reviewedN
  return (
    <Modal title={`Liquidación · ${provName}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <p className="text-sm text-slate-800">
          {r.experience_id ? <b>{EXPERIENCES[r.experience_id]}</b> : <b>Todas las actividades</b>} · del {day(r.from)} al {day(r.to)}{r.only_attended ? ' · solo las que asistieron' : ''}.
          Entran <b>{r.totals.n}</b> {r.totals.n === 1 ? 'reserva' : 'reservas'}: valor neto {money(r.totals.commission_cop)}, ya cobrado {money(r.totals.collected_cop)}
          {r.totals.unpaid_cop ? <>, saldos de clientes que cobra {provName} {money(r.totals.unpaid_cop)}</> : null} → {owed < 0 ? `${provName} nos debe` : 'neto a pagarle'} <b>{money(Math.abs(owed))}</b>.
        </p>
        {missing > 0 && <Notice tone="warning">Te faltan {missing} {missing === 1 ? 'reserva' : 'reservas'} por revisar.</Notice>}
        {r.totals.unverified_n > 0 && <Notice tone="warning">Hay {r.totals.unverified_n} {r.totals.unverified_n === 1 ? 'pago' : 'pagos'} por verificar. Si se aprueban después, la liquidación los cruza al marcarla pagada.</Notice>}
        <Field label="Nota (opcional)">{(id) => <TextArea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="p. ej. Parasail noviembre, revisado con Marine Parasail" />}</Field>
        <p className="text-xs text-slate-600">Queda en borrador: después la abres para marcarla pagada (o agregar un ajuste).</p>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}><RotateCcw className="size-4" aria-hidden /> Seguir revisando</Button>
          <Button type="submit" variant="primary" busy={act.busy}><FileText className="size-4" aria-hidden /> Crear liquidación</Button>
        </div>
      </form>
    </Modal>
  )
}

/** Quién le pagó (o le debe) a quién por una reserva ya liquidada, según si la liquidación ya se pagó. */
function settledText(x: SettledRow, provName: string): string {
  const paid = x.settlement_status === 'paid'
  if (x.net_cop > 0) return paid ? `le pagamos a ${provName} ${money(x.net_cop)}` : `le debemos a ${provName} ${money(x.net_cop)}`
  if (x.net_cop < 0) return paid ? `${provName} nos pagó ${money(-x.net_cop)}` : `${provName} nos debe ${money(-x.net_cop)}`
  return 'a paz y salvo'
}

/** Las reservas de esas fechas que ya están liquidadas (solas o con otras): su estado y el mensaje para el grupo, sin buscarlas. */
function SettledList({ rows, provName }: { rows: SettledRow[]; provName: string }) {
  const [show, setShow] = useState(false)
  if (!rows.length) return null
  return (
    <Card
      title={<><CheckCheck className="size-[18px] text-emerald-700" aria-hidden /> Ya liquidadas ({rows.length})</>}
      action={<Button small variant="ghost" aria-expanded={show} onClick={() => setShow(!show)}><ChevronDown className={cx('size-4 transition', show && 'rotate-180')} aria-hidden /> {show ? 'Ocultar' : 'Ver'}</Button>}
      pad={false}
    >
      {show && (
        <ul className="divide-y divide-navy/5">
          {rows.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
              <span className="min-w-0">
                <b className="block truncate text-navy">{x.holder_name}</b>
                <span className="block text-xs font-semibold text-slate-600">
                  {day(x.date, false)} · {expLabel(x.experience_id, x.plan_name)} · {x.pax} pers. · {settledText(x, provName)}
                  {x.settlement_n > 1 ? ` · con otras ${x.settlement_n - 1}` : ''}
                  {x.paid_at ? ` · ${stamp(x.paid_at)}` : ''}{x.payment_reference ? ` · ref. ${x.payment_reference}` : ''}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                {x.settlement_status === 'paid' ? <Badge tone="success">Pagada</Badge> : <Badge tone="warning">En borrador</Badge>}
                <CopyClosingButton bookingId={x.id} label="Copiar para el grupo" version={`${x.settlement_status}|${x.paid_at ?? ''}`} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
