import { useState } from 'react'
import { CalendarClock, FileText, Flag, Megaphone, Pencil, Scale, Send, Sparkles, Users, X } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { money, shortDay, stamp } from '../format'
import { Badge, Button, Card, ErrorState, Field, LINK_BTN, Loading, Notice, Select, TextInput } from '../ui'
import { Mascot } from '../../components/brand/Mascot'
import { AlertRecipients, REPORT_UI, Switch } from './AlertRecipients'
import { Panel } from './ads/kit'

/* «Comunicación → WhatsApp → Reporte diario»: el PDF que sale cada mañana por WhatsApp (plantilla de Superchat con documento), a qué hora
 * y a quién. Es un aviso, por eso vive con los demás avisos y no en «Anuncios». La regla de decisión que usa el reporte se cambia en
 * «Anuncios → Atribución» (aquí solo se muestra). Solo el administrador. */

interface Settings {
  enabled: boolean
  send_hour: number
  template_id: string
  rule_scale: number | string
  rule_optimize: number | string
  rule_min_spend: number
  rule_min_days: number
  last_sent_on: string | null
  last_result: Outcome | null
  updated_at: string
}
interface Outcome {
  day: string
  at: string
  file: { ok: boolean; reason?: string }
  sent: { to: string; ok: boolean; reason?: string; status?: number; detail?: string }[]
  meta_error: string | null
}
interface ReportInfo {
  settings: Settings
  template: { name: string | null; status: string | null } | { error: string }
  ready: { superchat: boolean; meta: boolean; recipients: number }
  yesterday: string
}

export const hourLabel = (h: number): string => `${h === 0 || h === 12 ? 12 : h % 12}:00 ${h < 12 ? 'a. m.' : 'p. m.'}`
const x = (n: number | string): string => `${Number(n).toLocaleString('es-CO', { maximumFractionDigits: 2 })}x`

const TEMPLATE_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  approved: { label: 'Aprobada', tone: 'success' },
  pending: { label: 'Pendiente de aprobación', tone: 'warning' },
  submitted: { label: 'Enviada a revisión', tone: 'warning' },
  draft: { label: 'Borrador', tone: 'warning' },
  rejected: { label: 'Rechazada', tone: 'danger' },
}

export default function DailyReport() {
  const q = useQuery<ReportInfo>('ads-report')
  // Vive aquí y no en «Envio»: ese formulario se reinicia al recargar los ajustes y el resultado recién enviado se perdería.
  const [sent, setSent] = useState<Outcome | null>(null)
  const d = q.data
  if (q.loading) return <Card pad={false}><Loading rows={4} /></Card>
  if (q.error && !d) {
    return q.error.code === 'migration_pending'
      ? <Notice tone="warning">Falta aplicar la actualización de la base de datos del reporte diario.</Notice>
      : <Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card>
  }
  if (!d) return null
  return (
    <div className="space-y-4">
      <Portada info={d} />
      {/* La key reinicia el formulario cuando cambian los ajustes guardados. */}
      <Envio key={`e-${d.settings.updated_at}`} info={d} onSaved={q.reload} sent={sent} setSent={setSent} />
      <AlertRecipients ui={REPORT_UI} />
      <ReglaResumen s={d.settings} />
    </div>
  )
}

/** Qué trae el PDF, de un vistazo, con el estado del envío y el acceso a verlo. */
function Portada({ info }: { info: ReportInfo }) {
  const s = info.settings
  const pages: { icon: typeof Flag; title: string; text: string }[] = [
    { icon: Flag, title: 'Portada', text: 'El titular, el avance hacia la meta, el resultado de ayer y las jugadas de hoy: qué escalar, qué optimizar y qué pausar.' },
    { icon: Megaphone, title: '¿Cómo va el mes?', text: 'El mes frente al anterior y a la meta, de dónde salen las ventas (con la decisión por anuncio) y las experiencias.' },
    { icon: Users, title: 'Leads', text: 'Leads por día, el embudo de fríos a cierre, lo que quedó por fuera, las ventas perdidas por el operador (cierres del equipo) y la frase del día.' },
  ]
  return (
    <section aria-label="Qué trae el reporte" className="waves waves-navy relative overflow-hidden rounded-[1.75rem] bg-navy p-4 text-cream shadow-card sm:p-6">
      <Mascot name="paracaidas" motion="bob" className="absolute -bottom-1 right-3 w-20 sm:right-6 sm:w-32" rotate={-4} />
      <span className="ribbon ribbon-sun inline-flex items-center gap-1.5 !px-6 !py-1 text-sm"><Sparkles className="size-4" aria-hidden /> Cada mañana por WhatsApp</span>
      <p className="mt-3 max-w-[calc(100%-5rem)] font-brand text-2xl leading-tight text-white sm:max-w-none sm:text-3xl">
        {s.enabled ? <>Sale solo a las <span className="whitespace-nowrap">{hourLabel(s.send_hour)}</span></> : <>El envío automático está apagado</>}
      </p>
      <p className="mt-1 max-w-[calc(100%-5rem)] text-sm font-bold text-cream/80 sm:max-w-xl">Un PDF de 3 páginas con lo de ayer y el mes corrido. «Caja» = lo vendido por fecha de venta.</p>
      <ol className="mt-4 grid gap-2.5 sm:grid-cols-3 sm:pr-36">
        {pages.map((p, i) => (
          <li key={p.title} className="rounded-2xl bg-white/10 p-3 ring-1 ring-white/15">
            <p className="flex items-center gap-2 text-sm font-extrabold text-white">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sand font-brand text-navy">{i + 1}</span>
              <p.icon className="size-4 text-lagoon" aria-hidden /> {p.title}
            </p>
            <p className="mt-1.5 text-xs font-semibold leading-snug text-cream/80">{p.text}</p>
          </li>
        ))}
      </ol>
      <a href={`/api/admin/ads-report/pdf?day=${info.yesterday}`} target="_blank" rel="noopener" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-navy bg-sand px-5 text-sm font-extrabold text-navy shadow-sm transition hover:-translate-y-px active:translate-y-0.5 active:shadow-none">
        <FileText className="size-4" aria-hidden /> Ver el PDF de ayer
      </a>
    </section>
  )
}

function Envio({ info, onSaved, sent, setSent }: { info: ReportInfo; onSaved: () => void; sent: Outcome | null; setSent: (o: Outcome | null) => void }) {
  const s = info.settings
  const [template, setTemplate] = useState(s.template_id)
  const save = useAction(async (patch: Partial<Settings>) => {
    await api.post('ads-report/settings', patch)
    onSaved()
  })
  const send = useAction(async () => {
    if (!window.confirm(`¿Enviar ahora el reporte de ayer (${shortDay(info.yesterday)}) a los ${info.ready.recipients} números activos?`)) return
    setSent(await api.post<Outcome>('ads-report/send', {}))
    onSaved()
  })
  const t = info.template
  const status = 'error' in t ? null : TEMPLATE_STATUS[t.status ?? ''] ?? { label: t.status ?? 'Desconocido', tone: 'neutral' as const }
  const approved = !('error' in t) && t.status === 'approved'
  // El resultado de un envío se ve al momento y se puede cerrar. Lo guardado de envíos anteriores solo vuelve a salir si algo falló.
  const saved = s.last_result && hasProblem(s.last_result) ? s.last_result : null
  const last = sent ?? saved

  return (
    <Panel title="Envío automático" icon={CalendarClock}>
      <div className="space-y-4">
        <div className="space-y-2">
          {!info.ready.superchat && <Notice tone="danger"><b>El reporte no puede salir:</b> falta configurar Superchat (SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel).</Notice>}
          {info.ready.superchat && 'error' in t && <Notice tone="warning">No se pudo leer la plantilla en Superchat ({t.error}). Revisa el ID.</Notice>}
          {info.ready.superchat && status && !approved && <Notice tone="warning"><b>La plantilla aún no está aprobada</b> ({status.label.toLowerCase()}): WhatsApp no deja enviarla. Saldrá sola cuando la aprueben.</Notice>}
          {!info.ready.meta && <Notice tone="info">Meta no está conectada: el reporte sale sin gasto, ROAS ni decisión por anuncio.</Notice>}
          {info.ready.recipients === 0 && <Notice tone="warning">No hay números activos: agrega uno en la lista de abajo.</Notice>}
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className={`flex items-center justify-between gap-3 rounded-2xl p-3 ring-2 transition-colors sm:col-span-1 ${s.enabled ? 'bg-palm/20 ring-palm/60' : 'bg-cream/60 ring-navy/10'}`}>
            <span className="text-sm font-extrabold text-navy">{s.enabled ? 'Encendido' : 'Apagado'}<span className="block text-xs font-semibold text-slate-700">{s.enabled ? 'Sale solo cada día' : 'No sale hasta encenderlo'}</span></span>
            <Switch checked={s.enabled} busy={save.busy} onChange={(v) => void save.run({ enabled: v })} label={s.enabled ? 'Apagar el reporte diario' : 'Encender el reporte diario'} />
          </div>
          <Field label="Hora de envío" hint="Hora de Colombia. Reporta el día anterior.">
            {(id) => (
              <Select id={id} value={s.send_hour} disabled={save.busy} onChange={(e) => void save.run({ send_hour: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Plantilla de Superchat" hint="El ID que empieza por tn_.">
            {(id) => (
              <div className="flex gap-2">
                <TextInput id={id} value={template} onChange={(e) => setTemplate(e.target.value)} className="font-mono text-xs" autoComplete="off" />
                {template.trim() !== s.template_id && <Button small busy={save.busy} onClick={() => void save.run({ template_id: template.trim() })}>Guardar</Button>}
              </div>
            )}
          </Field>
        </div>
        {status && <p className="text-xs font-medium text-slate-600">Plantilla «📊 Reporte Parasail Cartagena | fecha» · estado en Superchat: <Badge tone={status.tone}>{status.label}</Badge>{!('error' in t) && t.name ? <> · {t.name}</> : null}</p>}
        {save.error && <Notice tone="danger">{save.error}</Notice>}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t-2 border-navy/5 pt-4">
          <Button variant="primary" className="w-full sm:w-auto" busy={send.busy} disabled={!info.ready.superchat || info.ready.recipients === 0} onClick={() => void send.run()}>
            <Send className="size-4" aria-hidden /> Enviar ahora a todos
          </Button>
          <span className="text-xs font-medium text-slate-600">El reporte de ayer, a los números activos. No cambia el envío automático.</span>
        </div>
        {send.error && <Notice tone="danger">{send.error}</Notice>}

        {last && <LastResult o={last} lastSentOn={s.last_sent_on} onClose={sent ? () => setSent(null) : undefined} />}
      </div>
    </Panel>
  )
}

const hasProblem = (o: Outcome): boolean => !o.file.ok || !!o.meta_error || o.sent.some((n) => !n.ok)

function LastResult({ o, lastSentOn, onClose }: { o: Outcome; lastSentOn: string | null; onClose?: () => void }) {
  const ok = o.sent.filter((n) => n.ok).length
  return (
    <div className="relative space-y-1 rounded-2xl bg-cream/50 p-3 text-xs text-slate-600 ring-2 ring-navy/10">
      {onClose && <button type="button" onClick={onClose} aria-label="Cerrar el resultado del envío" className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-full text-slate-500 transition hover:bg-navy/10 hover:text-navy"><X className="size-4" aria-hidden /></button>}
      <p className={`font-extrabold text-navy ${onClose ? 'pr-8' : ''}`}>
        Último envío: {stamp(o.at)} · reporte del {shortDay(o.day)} · {ok} de {o.sent.length} {o.sent.length === 1 ? 'número' : 'números'} aceptados por Superchat
        {lastSentOn ? <span className="font-normal text-slate-600"> (envío automático marcado el {shortDay(lastSentOn)})</span> : null}
      </p>
      {!o.file.ok && <p className="text-rose-700">No se pudo subir el PDF a Superchat ({o.file.reason}).</p>}
      {o.meta_error && <p className="text-amber-700">Meta no respondió ({o.meta_error}): salió sin gasto ni decisión por anuncio.</p>}
      <ul className="space-y-0.5">
        {o.sent.map((n, i) => (
          <li key={i} className={n.ok ? 'text-emerald-700' : 'text-rose-700'}>
            {n.to}: {n.ok ? 'aceptado' : `rechazado (${n.reason ?? 'error'}${n.detail ? ` · ${n.detail}` : ''})`}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** La regla con la que el reporte decide qué escalar, optimizar o pausar. Se cambia donde se usa: en «Anuncios → Atribución». */
function ReglaResumen({ s }: { s: Settings }) {
  return (
    <Panel title="Regla de decisión del reporte" icon={Scale} action={<a href="#/admin/anuncios/atribucion" className={LINK_BTN}><Pencil className="size-4" aria-hidden /> Editar en Atribución</a>}>
      <p className="text-sm text-slate-700">
        <b className="text-emerald-700">Escalar</b> con ROAS desde {x(s.rule_scale)} · <b className="text-amber-700">Optimizar</b> desde {x(s.rule_optimize)} · <b className="text-rose-700">Pausar</b> por debajo.
        Con menos de {money(s.rule_min_spend)} de gasto o {s.rule_min_days} días con gasto: <b>Esperar</b>.
      </p>
      <p className="mt-1 text-xs font-medium text-slate-600">Es la misma de «Anuncios → Atribución» y de las «Jugadas de hoy» del PDF.</p>
    </Panel>
  )
}
