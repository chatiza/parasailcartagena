import { useState } from 'react'
import { DateField } from '../../components/DateField'
import { api, type Page } from '../api'
import { useAction, usePage, useQuery } from '../hooks'
import { auditSummary, TABLE_OPTIONS, type AuditRow } from '../audit'
import { stamp } from '../format'
import { Badge, Button, Card, Empty, ErrorState, Loading, Notice, PageTitle, Pagination, RefreshButton, Segmented, Select, TextInput } from '../ui'
import { AlertTriangle, Check, CheckCheck, History, MessageCircle, Send } from 'lucide-react'

interface LogRow { id: number; at: string; source: string; level: 'info' | 'warning' | 'error'; message: string; booking_id: string | null; detail: unknown; resolved_at: string | null }

function AuditTab() {
  const [table, setTable] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [record, setRecord] = useState('')
  const [page, setPage] = usePage(`${table}|${from}|${to}|${record}`)
  const res = useQuery<Page<AuditRow>>('audit', { table: table || undefined, from: from || undefined, to: to || undefined, record: record.trim() || undefined, page, size: 5 })
  return (
    <Card pad={false}>
      <div className="grid gap-2 rounded-t-[1.5rem] border-b-2 border-navy/5 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select aria-label="Qué se modificó" value={table} onChange={(e) => setTable(e.target.value)}><option value="">Todo lo que cambió</option>{Object.entries(TABLE_OPTIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        <DateField id="audit-from" ariaLabel="Desde" value={from} max={to || undefined} onChange={setFrom} clearable placeholder="Desde" />
        <DateField id="audit-to" ariaLabel="Hasta" value={to} min={from || undefined} onChange={setTo} clearable placeholder="Hasta" />
        <TextInput aria-label="ID de registro" placeholder="ID de reserva o registro" value={record} onChange={(e) => setRecord(e.target.value)} />
      </div>
      {res.loading && <Loading rows={6} />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && res.data.rows.length === 0 && <Empty title="Sin movimientos con estos filtros" />}
      <ul className="divide-y divide-navy/5">
        {res.data?.rows.map((a) => {
          const s = auditSummary(a)
          return (
            <li key={a.id} className="space-y-0.5 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"><b className="font-extrabold text-navy">{s.title}</b><span className="text-xs font-medium text-slate-600">{stamp(a.at)} · {a.actor_id_name ?? (a.actor_role === 'system' ? 'Sistema (webhook / automático)' : a.actor_role)}</span></div>
              {s.changes.map((c) => <p key={c} className="text-xs text-slate-700">{c}</p>)}
              {a.reason && <p className="text-xs italic text-slate-600">Motivo: {a.reason}</p>}
              {a.record_id && <p className="break-all font-mono text-[11px] text-slate-500">{a.record_id}</p>}
            </li>
          )
        })}
      </ul>
      {res.data && <Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} />}
    </Card>
  )
}

function IntegrationsTab() {
  const [open, setOpen] = useState(true)
  const [page, setPage] = useState(1)
  const res = useQuery<Page<LogRow>>('integrations', { open: open ? 1 : undefined, page, size: 25 })
  const resolve = useAction(async (id: number) => { await api.post(`integrations/${id}/resolve`); res.reload() })
  const resolveAll = useAction(async () => {
    if (!window.confirm('¿Marcar todos los errores de integración como revisados?')) return
    await api.post('integrations/resolve-all')
    res.reload()
  })
  return (
    <Card pad={false}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-[1.5rem] border-b-2 border-navy/5 p-3">
        <Segmented label="Estado" value={open ? 'open' : 'all'} onChange={(v) => { setOpen(v === 'open'); setPage(1) }} options={[{ id: 'open', label: 'Sin revisar', count: open ? res.data?.total : undefined }, { id: 'all', label: 'Todos' }]} />
        {open && !!res.data?.total && <Button small busy={resolveAll.busy} onClick={() => void resolveAll.run()}><CheckCheck className="size-4" aria-hidden /> Marcar todos</Button>}
      </div>
      {(resolve.error || resolveAll.error) && <div className="p-3"><Notice tone="danger">{resolve.error ?? resolveAll.error}</Notice></div>}
      {res.loading && <Loading />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && res.data.rows.length === 0 && <Empty title={open ? 'No hay errores pendientes' : 'Sin registros'} hint="Aquí salen los fallos del respaldo en Google Sheets, pagos de Bold con monto distinto e importaciones." />}
      <ul className="divide-y divide-navy/5">
        {res.data?.rows.map((l) => (
          <li key={l.id} className="space-y-1.5 px-4 py-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 flex-wrap items-center gap-2"><Badge tone={l.level === 'error' ? 'danger' : l.level === 'warning' ? 'warning' : 'neutral'}>{SOURCE[l.source] ?? l.source}</Badge><b className="text-navy">{l.message}</b></span>
              <span className="shrink-0 text-xs font-medium text-slate-600">{stamp(l.at)}</span>
            </div>
            {l.booking_id && <p className="break-all font-mono text-[11px] text-slate-600">reserva {l.booking_id}</p>}
            {l.detail != null && l.source !== 'import' && <pre className="max-h-28 overflow-auto rounded-xl bg-slate-50 p-2 text-[11px] text-slate-700 ring-1 ring-navy/5">{JSON.stringify(l.detail, null, 1)}</pre>}
            {!l.resolved_at && l.level !== 'info' && <Button small busy={resolve.busy} onClick={() => void resolve.run(l.id)}><Check className="size-4" aria-hidden /> Marcar revisado</Button>}
          </li>
        ))}
      </ul>
      {res.data && <Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} />}
    </Card>
  )
}

/** Nombre legible del origen de cada registro de integración. */
const SOURCE: Record<string, string> = { sheets: 'Google Sheets', bold: 'Bold', wompi: 'Wompi', whatsapp: 'WhatsApp', email: 'Correo', import: 'Importación', quote: 'Cotizaciones' }

interface WaStatus {
  config: { apiKey: boolean; channelId: boolean; advisors: number; abandonedAfterMinutes: number; expireAfterMinutes: number }
  templates: { kind: string; configured: boolean; error?: string; name?: string; status?: string; category?: string; variablesInTemplate?: number; variablesSentByCode?: number; matches?: boolean }[]
}
interface WaTestResult { sent: { kind: string; to: string; ok: boolean; status?: number; response?: string; reason?: string }[] }
const WA_KIND: Record<string, string> = { paidCustomer: 'Cliente: reserva confirmada (pagó)', pendingCustomer: 'Cliente: pago pendiente', paidAdvisor: 'Asesor: venta pagada', closedAdvisor: 'Equipo: reserva cerrada (saldo pagado)', operatorChangeAdvisor: 'Operador: la reserva pasó a otro operador', cancelCustomer: 'Cliente: reserva cancelada (no pagó)', confirmCustomer: 'Cliente: recordatorio de confirmación (cupos)', quotePdf: 'Cliente: cotización con plantilla (PDF)', pendingAdvisor: 'Asesor: pago pendiente', leadCustomer: 'Cliente: recordatorio (dejó sus datos y no pagó)', prospectReminder: 'Cliente: recordatorio programado (potencial)', quoteExpiry: 'Cliente: cotización por vencer', reviewRequest: 'Cliente: encuesta después de la experiencia', visitAdvisor: 'Recepción: alerta de nueva visita', visitRegistered: 'Visitante: registro confirmado', visitNoShow: 'Visitante: no llegó' }

/** Estado de WhatsApp: configuración, plantillas aprobadas, tiempos de envío, pruebas y los últimos envíos. */
function WhatsAppTab() {
  const st = useQuery<WaStatus>('whatsapp/status')
  // De 5 en 5 para que la página no se alargue; el resto, pasando de página.
  const [logPage, setLogPage] = useState(1)
  const logs = useQuery<Page<LogRow>>('integrations', { source: 'whatsapp,email,bold,wompi', page: logPage, size: 5 }, { refreshMs: 20_000 })
  const [result, setResult] = useState<WaTestResult | null>(null)
  const test = useAction(async (kind: 'paidAdvisor' | 'pendingAdvisor') => {
    setResult(await api.post<WaTestResult>('whatsapp/test', { kind }))
    setLogPage(1)
    logs.reload()
  })
  const c = st.data?.config
  const okStatus = (v?: string) => (v ?? '').toUpperCase() === 'APPROVED'
  return (
    <div className="space-y-4">
      {/* En pantallas anchas, la configuración a la izquierda y «Cuándo se envía» al lado: sin huecos. */}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card title="Configuración y plantillas en Superchat" action={<RefreshButton onClick={st.reload} busy={st.loading} />}>
          {st.loading && <Loading rows={3} />}
          {st.error && !st.data && <ErrorState message={st.error.message} onRetry={st.reload} />}
          {c && st.data && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-xs font-semibold">
                <Badge tone={c.apiKey ? 'success' : 'danger'}>Llave de Superchat: {c.apiKey ? 'sí' : 'falta'}</Badge>
                <Badge tone={c.channelId ? 'success' : 'danger'}>Canal de WhatsApp: {c.channelId ? 'sí' : 'falta'}</Badge>
                <Badge tone={c.advisors > 0 ? 'success' : 'danger'}>Números de asesor: {c.advisors}</Badge>
              </div>
              <ul className="divide-y divide-navy/5 rounded-2xl ring-1 ring-navy/10">
                {st.data.templates.map((t) => (
                  <li key={t.kind} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    <span><b className="text-navy">{WA_KIND[t.kind] ?? t.kind}</b><span className="block text-xs text-slate-600">{t.name ?? (t.configured ? 'sin leer' : 'sin ID configurado')}{t.category ? ` · ${t.category}` : ''}</span></span>
                    <span className="flex flex-wrap items-center gap-2">
                      {!t.configured && <Badge tone="danger">Falta el ID de la plantilla</Badge>}
                      {t.error && <Badge tone="danger">No se pudo leer ({t.error})</Badge>}
                      {t.status && <Badge tone={okStatus(t.status) ? 'success' : 'warning'}>{okStatus(t.status) ? 'Aprobada' : t.status}</Badge>}
                      {t.matches === false && <Badge tone="danger">Variables no coinciden ({t.variablesInTemplate} vs {t.variablesSentByCode})</Badge>}
                      {t.matches === true && <Badge tone="success">Variables OK</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" busy={test.busy} onClick={() => void test.run('paidAdvisor')}><Send className="size-4" aria-hidden /> Probar venta pagada</Button>
                <Button busy={test.busy} onClick={() => void test.run('pendingAdvisor')}><Send className="size-4" aria-hidden /> Probar pago pendiente</Button>
                <span className="text-xs text-slate-600">Llega solo a tu número de asesor, con datos de ejemplo.</span>
              </div>
              {test.error && <Notice tone="danger">{test.error}</Notice>}
              {result && result.sent.map((r, i) => (
                <Notice key={i} tone={r.ok ? 'info' : 'danger'}>
                  {r.ok ? <>Superchat <b>aceptó</b> el mensaje de prueba para {r.to}. Si no te llega, el problema está del lado de Superchat/Meta (estado de la plantilla, canal o ventana de WhatsApp).</> : <>Superchat <b>rechazó</b> el envío ({r.reason}). {r.response}</>}
                </Notice>
              ))}
            </div>
          )}
        </Card>
        <Card title={<span className="flex items-center gap-2"><MessageCircle className="size-4 text-deep" aria-hidden /> Cuándo se envía cada mensaje</span>}>
          <ul className="space-y-2 text-sm text-slate-700">
            <li><b>Cuando el cliente paga:</b> en segundos, apenas Bold confirma el pago (confirmación al cliente y aviso de venta al asesor).</li>
            <li><b>Cuando deja el pago sin terminar:</b> el recordatorio al cliente y el aviso al asesor salen a los <b>{c?.abandonedAfterMinutes ?? 10} minutos</b> sin pagar. Como la tarea revisa cada 5 minutos, llegan entre el minuto {c?.abandonedAfterMinutes ?? 10} y el {(c?.abandonedAfterMinutes ?? 10) + 5}. El link de pago dura {c?.expireAfterMinutes ?? 30} minutos.</li>
            <li><b>En pruebas de Bold</b> (llaves de pruebas) Bold no avisa solo del pago: no hay mensaje de «pagó» hasta que se use «Probar el webhook» en Bold.</li>
          </ul>
        </Card>
      </div>
      <Card title="Últimos avisos de Bold, Wompi, correos y WhatsApp" pad={false}>
        {logs.loading && <Loading rows={3} />}
        {logs.data && logs.data.rows.length === 0 && <Empty title="Todavía no hay envíos registrados" hint="Aquí queda cada aviso de Bold, correo (Resend) y WhatsApp (Superchat). Si pagas una reserva de prueba y no aparece ningún aviso de Bold, revisa la URL del webhook en Bold (https://parasailcartagena.com/api/bold-webhook)." />}
        <ul className="divide-y divide-navy/5">
          {logs.data?.rows.map((l) => (
            <li key={l.id} className="px-4 py-2.5 text-sm">
              <div className="flex items-start justify-between gap-3"><span className="flex min-w-0 flex-wrap items-center gap-2"><Badge tone={l.level === 'error' ? 'danger' : l.level === 'warning' ? 'warning' : 'success'}>{l.source === 'bold' ? 'Bold' : l.source === 'wompi' ? 'Wompi' : l.source === 'email' ? 'Correo' : 'WhatsApp'}</Badge><span className="text-slate-800">{l.message}</span></span><span className="shrink-0 text-xs font-medium text-slate-600">{stamp(l.at)}</span></div>
              {l.detail != null && <p className="mt-1 break-all font-mono text-[11px] text-slate-600">{JSON.stringify(l.detail)}</p>}
            </li>
          ))}
        </ul>
        {logs.data && logs.data.total > 0 && <Pagination page={logs.data.page} size={logs.data.size} total={logs.data.total} onPage={setLogPage} />}
      </Card>
    </div>
  )
}

export default function Audit() {
  const [tab, setTab] = useState<'audit' | 'integrations' | 'whatsapp'>('audit')
  return (
    <>
      <PageTitle title="Auditoría" sub="Registro de solo lectura: nadie puede editarlo ni borrarlo" />
      <Segmented
        className="mb-4 w-fit"
        label="Qué ver de la auditoría"
        value={tab}
        onChange={setTab}
        options={[{ id: 'audit', label: 'Movimientos', icon: History }, { id: 'integrations', label: 'Errores', icon: AlertTriangle }, { id: 'whatsapp', label: 'Mensajes', icon: MessageCircle }]}
      />
      {tab === 'audit' ? <AuditTab /> : tab === 'integrations' ? <IntegrationsTab /> : <WhatsAppTab />}
    </>
  )
}
