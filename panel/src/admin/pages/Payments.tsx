import { useState } from 'react'
import { Check, CheckCircle2, CircleSlash, Clock, Download, FileSpreadsheet, ListChecks, Plus, Send, Timer, X, XCircle } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, usePage, useQuery } from '../hooks'
import { EXPERIENCES, LEDGER_KIND, LEDGER_STATUS, PAY_METHODS } from '../labels'
import { money, stamp } from '../format'
import { BookingPicker, ManualPaymentModal, ReasonModal } from '../Actions'
import { useApprovePayment } from '../PaymentApproval'
import { ReceivedByChangeModal } from '../ReceivedByChange'
import { MANUAL_METHODS, PaymentCorrectionModal, canCorrectPayment } from '../PaymentCorrection'
import { receiverLabel, receiverTone } from '../receivedBy'
import { Button, Card, Col, DataTable, Empty, ErrorState, FilterBar, Loading, Modal, Notice, PageTitle, Pagination, Segmented, Select, StatusBadge, cx } from '../ui'

interface PayRow {
  id: string; booking_id: string; kind: string; status: string; amount_cop: number; method: string | null; provider_txn_id: string | null; reference: string | null
  occurred_at: string; verification_result: string | null; error: string | null; note: string | null; source: string
  reported_by_name?: string | null; verified_by_name?: string | null; received_by?: string
  booking: { holder_name: string; experience_id: string; date: string; commission_status?: string; provider?: { name: string } | null } | null
}
interface ImportReport {
  dryRun: boolean; sheetRows: number; matched: number; orphans: string[]; notChecked: number; toCreate: { id: string; amountCop: number; method: string }[]
  skipped: { id: string; reason: string }[]; created: number; notesImported: number
}

const SKIP: Record<string, string> = { ya_importado: 'ya importado antes', sin_pago_en_linea: 'la reserva no tiene pago en línea', saldo_ya_registrado: 'el saldo ya está registrado' }

function SheetsImport({ onDone }: { onDone: () => void }) {
  const [report, setReport] = useState<ImportReport | null>(null)
  const run = useAction(async (dry: boolean) => {
    const r = await api.post<ImportReport>('sheets/import', { dryRun: dry })
    setReport(r)
    if (!dry) onDone()
  })
  const [pushed, setPushed] = useState<number | null>(null)
  const push = useAction(async () => setPushed((await api.post<{ sent: number }>('sheets/sync-manual', {})).sent))
  const n = report?.toCreate.length ?? 0
  return (
    <div className="space-y-4">
      {/* Dos cosas distintas, cada una con su explicación corta y su botón: traer cobros de la hoja y mandarle las ventas manuales. */}
      <section className="space-y-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
        <h3 className="text-xs font-bold uppercase tracking-wide text-navy/60">Traer cobros de la hoja</h3>
        <p className="text-sm text-slate-700">Los saldos marcados como cobrados entran <b>por verificar</b>. Nada se aprueba solo y repetirlo no duplica.</p>
        <div className="flex flex-wrap gap-2">
          <Button busy={run.busy} onClick={() => void run.run(true)}><ListChecks className="size-4" aria-hidden /> Revisar</Button>
          {report && report.dryRun && n > 0 && <Button variant="primary" busy={run.busy} onClick={() => void run.run(false)}><Download className="size-4" aria-hidden /> Importar {n} {n === 1 ? 'pago' : 'pagos'}</Button>}
        </div>
        <p className="text-xs font-medium text-slate-600">«Revisar» muestra qué entraría, sin guardar nada.</p>
      </section>
      <section className="space-y-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
        <h3 className="text-xs font-bold uppercase tracking-wide text-navy/60">Enviar ventas manuales a la hoja</h3>
        <p className="text-sm text-slate-700">Las ventas por WhatsApp o llamada. Las nuevas se envían solas al registrarlas.</p>
        <Button busy={push.busy} onClick={() => void push.run()}><Send className="size-4" aria-hidden /> Enviar a la hoja</Button>
      </section>
      {run.error && <Notice tone="danger">{run.error}</Notice>}
      {push.error && <Notice tone="danger">{push.error}</Notice>}
      {pushed !== null && <Notice tone="info">Se {pushed === 1 ? 'envió' : 'enviaron'} <b>{pushed}</b> {pushed === 1 ? 'venta' : 'ventas'} por WhatsApp o llamada a la hoja.</Notice>}
      {report && (
        <div className="space-y-2 text-sm">
          <Notice tone={report.orphans.length ? 'warning' : 'info'}>
            {report.dryRun ? 'Informe (no se guardó nada): ' : 'Importación terminada: '}
            {report.sheetRows} filas en la hoja · {report.matched} coinciden con Supabase · {report.notChecked} sin casilla marcada · <b>{report.dryRun ? report.toCreate.length : report.created}</b> pago(s) {report.dryRun ? 'por importar' : 'importados'}
            {!report.dryRun && ` · ${report.notesImported} nota(s)`}
          </Notice>
          {report.orphans.length > 0 && <Notice tone="warning">{report.orphans.length} fila(s) de la hoja no existen en Supabase (no se crearon): {report.orphans.slice(0, 5).join(', ')}{report.orphans.length > 5 ? '…' : ''}</Notice>}
          {report.skipped.length > 0 && <details><summary className="cursor-pointer text-slate-600">{report.skipped.length} omitida(s)</summary><ul className="mt-1 list-disc pl-5 text-xs text-slate-600">{report.skipped.slice(0, 30).map((s) => <li key={s.id}>{s.id.slice(0, 8)}… — {SKIP[s.reason] ?? s.reason}</li>)}</ul></details>}
        </div>
      )}
    </div>
  )
}

export default function Payments() {
  const { period } = useAdmin()
  const [status, setStatus] = useState('pending_verification')
  const [kind, setKind] = useState('')
  // Medio: p. ej. ver solo los de efectivo para corregir los que fueron por transferencia («Cambiar medio»).
  const [method, setMethod] = useState('')
  const [page, setPage] = usePage(`${status}|${kind}|${method}|${period.from}|${period.to}`)
  const res = useQuery<Page<PayRow>>('payments', { status: status || undefined, kind: kind || undefined, method: method || undefined, ...(status === 'pending_verification' ? {} : { from: period.from, to: period.to }), page, size: 25 }, { refreshMs: 30_000 })
  const counts = useQuery<Page<PayRow>>('payments', { status: 'pending_verification', size: 1 }, { refreshMs: 30_000 })
  const verify = useAction(async (id: string, approve: boolean, comment?: string) => {
    await api.rpc('verify_payment', { p_id: id, p_approve: approve, ...(comment ? { p_comment: comment } : {}) })
    res.reload()
    counts.reload()
  })
  // Aprobar: si el pago deja la reserva pagada, antes pregunta si el cliente recibe el «pago recibido».
  const approval = useApprovePayment(() => { res.reload(); counts.reload() })
  const [reject, setReject] = useState<string | null>(null)
  // Corregir quién recibió un pago (p. ej. organizar las reservas anteriores del parasail: Parasail Cartagena · Marine Parasail · el dueño).
  const [recv, setRecv] = useState<PayRow | null>(null)
  const [methodPay, setMethodPay] = useState<PayRow | null>(null)
  const [picker, setPicker] = useState(false)
  const [target, setTarget] = useState<{ id: string; holder_name: string; experience_id?: string; provider_name?: string | null; balance_due_cop?: number | null } | null>(null)
  const pendingN = counts.data?.total ?? 0
  const [sheets, setSheets] = useState(false)
  type St = '' | 'pending_verification' | 'approved' | 'rejected' | 'initiated' | 'expired'
  const STATUS_TABS: { id: St; label: string; icon: typeof Clock; count?: number }[] = [
    { id: 'pending_verification', label: 'Por verificar', icon: Clock, count: pendingN },
    { id: 'approved', label: 'Aprobados', icon: CheckCircle2 },
    { id: 'rejected', label: 'Rechazados', icon: XCircle },
    { id: 'initiated', label: 'Iniciados', icon: Timer },
    { id: 'expired', label: 'Vencidos', icon: CircleSlash },
    { id: '', label: 'Todos', icon: ListChecks },
  ]

  const cols: Col<PayRow>[] = [
    // La fecha arriba y la hora debajo: la columna queda angosta y la tabla cabe sin moverla de lado.
    { key: 'when', header: 'Fecha', mobile: 'subtitle', render: (r) => {
      const [d, t] = stamp(r.occurred_at).split(', ')
      return <span className="md:block md:leading-tight">{d}<span className="md:hidden">, </span><span className="md:block md:text-xs md:font-semibold md:text-slate-600">{t}</span></span>
    } },
    // El nombre arriba y la experiencia debajo: juntos en una línea el nombre se apretaba letra por letra.
    { key: 'client', header: 'Cliente', mobile: 'title', wrap: true, render: (r) => (
      <span className="block min-w-[9rem] max-w-[14rem]">
        <span className="block break-words font-bold text-navy">{r.booking?.holder_name ?? '—'}</span>
        {r.booking && <span className="block text-xs font-semibold text-slate-500">{EXPERIENCES[r.booking.experience_id] ?? r.booking.experience_id}</span>}
      </span>
    ) },
    // El tipo y el medio arriba; quién recibió la plata debajo (una columna menos).
    { key: 'type', header: 'Tipo · recibió', wrap: true, render: (r) => (
      <span className="block min-w-[8rem] space-y-1">
        <span className="block font-semibold text-slate-800">{LEDGER_KIND[r.kind]}{r.method ? ` · ${PAY_METHODS[r.method] ?? r.method}` : ''}</span>
        {r.kind !== 'refund' && <span className={cx('inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset', receiverTone(r.received_by))}>{receiverLabel(r.received_by, r.booking?.experience_id, r.booking?.provider?.name)}</span>}
      </span>
    ) },
    // El valor con su estado debajo, alineados a la derecha.
    { key: 'amt', header: 'Valor', align: 'right', render: (r) => (
      <span className="inline-flex flex-col items-start gap-1 md:items-end">
        <b className={r.kind === 'refund' ? 'text-crab-strong' : 'text-navy'}>{r.kind === 'refund' ? '−' : ''}{money(r.amount_cop)}</b>
        <StatusBadge dict={LEDGER_STATUS} value={r.status} />
      </span>
    ) },
    // Quién lo reportó y verificó, con la referencia o el error debajo: una columna menos y la tabla cabe.
    { key: 'who', header: 'Reportó / verificó', wrap: true, render: (r) => {
      const ref = r.error ?? r.reference ?? r.provider_txn_id ?? r.verification_result
      return (
        <span className="block min-w-[9rem] max-w-[13rem] text-xs">
          <span className="block font-semibold text-slate-700">{r.reported_by_name ?? (r.source === 'system' ? 'Sistema' : r.source === 'webhook' ? 'Bold' : '—')}{r.verified_by_name ? ` → ${r.verified_by_name}` : ''}</span>
          {ref && <span className={cx('block break-words', r.error ? 'font-bold text-crab-strong' : 'text-slate-500')}>{ref}</span>}
        </span>
      )
    } },
    {
      // Aprobar / rechazar lo pendiente y corregir quién recibió un pago manual (p. ej. organizar reservas anteriores del parasail). En el
      // celular esta columna no sale (la tarjeta entera es un botón): ahí se corrige desde la ficha de la reserva.
      key: 'act', header: '', mobile: 'hide',
      render: (r) => {
        const pending = r.status === 'pending_verification'
        const canChange = r.kind === 'manual' && r.status !== 'rejected'
        const canMethod = canCorrectPayment(r)
        if (!pending && !canChange && !canMethod) return null
        return (
          <span className="flex flex-col items-end gap-1" onClick={(e) => e.stopPropagation()}>
            {pending && (
              <span className="flex justify-end gap-1.5">
                <Button small variant="primary" busy={approval.busy} onClick={() => void approval.approve(r.id)}><Check className="size-4" aria-hidden /> Aprobar</Button>
                <Button small onClick={() => setReject(r.id)}><X className="size-4" aria-hidden /> Rechazar</Button>
              </span>
            )}
            {canChange && <button type="button" onClick={() => setRecv(r)} className="whitespace-nowrap text-xs font-semibold text-deep underline-offset-2 hover:underline" aria-label={`Cambiar quién recibió el pago de ${r.booking?.holder_name ?? 'este cliente'}`}>Cambiar quién recibió</button>}
            {canMethod && <button type="button" onClick={() => setMethodPay(r)} className="whitespace-nowrap text-xs font-semibold text-deep underline-offset-2 hover:underline" aria-label={`Corregir el pago de ${r.booking?.holder_name ?? 'este cliente'} (valor o medio)`}>Corregir pago</button>}
          </span>
        )
      },
    },
  ]

  return (
    <>
      <PageTitle
        title="Pagos"
        sub="Solo los pagos aprobados cuentan como dinero recibido"
        actions={<>
          <Button small onClick={() => setSheets(true)}><FileSpreadsheet className="size-4" aria-hidden /> Google Sheets</Button>
          <Button small variant="primary" onClick={() => setPicker(true)}><Plus className="size-4" aria-hidden /> Registrar pago</Button>
        </>}
      />
      <FilterBar>
        <Segmented label="Estado del pago" value={status as St} onChange={setStatus} options={STATUS_TABS} />
        <Select aria-label="Tipo" className="min-w-[12rem] flex-1 sm:max-w-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Todos los tipos</option>
          {Object.entries(LEDGER_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Select aria-label="Medio" className="min-w-[10rem] flex-1 sm:max-w-[12rem]" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="">Todos los medios</option>
          {MANUAL_METHODS.map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}
        </Select>
        {status !== 'pending_verification' && <span className="px-1 text-xs font-bold text-navy/70">Del periodo elegido arriba</span>}
      </FilterBar>
      {pendingN > 0 && status !== 'pending_verification' && <div className="mb-3"><Notice tone="warning"><b>{pendingN}</b> {pendingN === 1 ? 'pago espera' : 'pagos esperan'} tu verificación. <button type="button" className="font-bold underline" onClick={() => setStatus('pending_verification')}>Verlos</button></Notice></div>}
      <div>
        <Card pad={false}>
          {(verify.error ?? approval.error) && <div className="p-3"><Notice tone="danger">{verify.error ?? approval.error}</Notice></div>}
          {res.loading && <Loading rows={5} />}
          {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
          {res.data && res.data.rows.length === 0 && <Empty title={status === 'pending_verification' ? 'Nada por verificar' : 'Sin pagos con estos filtros'} hint={status === 'pending_verification' ? 'Los pagos manuales y los de Bold con monto distinto aparecen aquí.' : undefined} />}
          {res.data && res.data.rows.length > 0 && (
            <>
              <DataTable cols={cols} rows={res.data.rows} />
              {/* En móvil las acciones van aparte porque la tarjeta no las muestra */}
              {res.data.rows.some((r) => r.status === 'pending_verification') && (
                <div className="border-t-2 border-navy/10 md:hidden">
                  <h3 className="bg-cream/70 px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-navy/70">Verificar</h3>
                  <ul className="divide-y divide-navy/5">
                    {res.data.rows.filter((r) => r.status === 'pending_verification').map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                        <span className="min-w-0">
                          <b className="block truncate font-bold text-navy">{r.booking?.holder_name ?? '—'}</b>
                          <span className="block font-semibold tabular-nums text-slate-700">{money(r.amount_cop)}</span>
                        </span>
                        <span className="flex shrink-0 gap-1.5"><Button small variant="primary" busy={approval.busy} onClick={() => void approval.approve(r.id)}>Aprobar</Button><Button small onClick={() => setReject(r.id)}>Rechazar</Button></span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} />
            </>
          )}
        </Card>
      </div>
      {sheets && <Modal title="Conciliar con Google Sheets" wide onClose={() => setSheets(false)}><SheetsImport onDone={() => { res.reload(); counts.reload() }} /></Modal>}
      {reject && <ReasonModal title="Rechazar pago" label="Comentario" confirm="Rechazar" danger onClose={() => setReject(null)} onSubmit={(c) => verify.run(reject, false, c)} />}
      {picker && !target && <Modal title="Registrar pago" onClose={() => setPicker(false)}><BookingPicker onPick={(b) => setTarget(b)} /></Modal>}
      {approval.modal}
      {methodPay && <PaymentCorrectionModal paymentId={methodPay.id} kind={methodPay.kind} amount={methodPay.amount_cop} current={methodPay.method} reference={methodPay.reference} settled={methodPay.booking?.commission_status === 'in_settlement' || methodPay.booking?.commission_status === 'paid'} onClose={() => setMethodPay(null)} onDone={res.reload} />}
      {recv && <ReceivedByChangeModal paymentId={recv.id} amount={recv.amount_cop} current={recv.received_by} experienceId={recv.booking?.experience_id} providerName={recv.booking?.provider?.name} onClose={() => setRecv(null)} onDone={res.reload} />}
      {target && <ManualPaymentModal bookingId={target.id} name={target.holder_name} balance={target.balance_due_cop ?? 0} isAdmin experienceId={target.experience_id} providerName={target.provider_name} onClose={() => { setTarget(null); setPicker(false) }} onDone={() => { res.reload(); counts.reload() }} />}
    </>
  )
}
