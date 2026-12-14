import { useCallback, useEffect, useState } from 'react'
import { CalendarDays, Clock, EyeOff, Flame, MessageCircle, Plane, Radar, TreePalm, Users } from 'lucide-react'
import { api, ApiFail } from '../api'
import { useAdmin } from '../context'
import { useAction } from '../hooks'
import { day } from '../format'
import { superchatConversationLink } from '../../lib/superchatLinks'
import { Badge, Button, Card, Empty, ErrorState, Field, Kpi, Loading, Modal, Notice, PageTitle, RefreshButton, Segmented, Select, cx, type SegOption } from '../ui'
import { ModalFooter } from '../Actions'
import { RADAR_UI } from '../../lib/chatRadar'

/**
 * Vender → RADAR DE CHATS (#/admin/radar): de TODOS los chats de WhatsApp de la línea, los clientes que todavía pueden comprar, ordenados
 * por prioridad: los que escribieron y nadie les contestó, los que nos dejaron en visto, los que están en el destino y los que llegan.
 * Lo llena la tarea del radar cada 15 minutos (api/_lib/chatRadar.ts) y lo mismo le pregunta el equipo a Copiloto (panel, Telegram, WhatsApp).
 * El administrador ve todo; cada asesor, solo lo asignado a él en Superchat.
 */

export type RadarBucket = 'todos' | 'sin_responder' | 'me_dejaron' | 'en_la_isla' | 'llegan'
export interface RadarRow {
  id: string; conversation_id: string; name: string | null; phone10: string | null; owner: string | null
  last_dir: 'in' | 'out' | null; last_in_at: string | null; last_out_at: string | null; last_at: string | null
  intent: 'alta' | 'media' | 'baja' | null; arrival: string | null; departure: string | null; pax: number | null
  interest: string | null; objection: string | null; summary: string | null; next_step: string | null
  classified: boolean; window_open: boolean; unanswered: boolean; ghosted: boolean; island: boolean; arriving: boolean
  score: number; prospect_id: string | null; prospect_status: string | null
}
export interface RadarSettings { lost_label_id: string | null; lost_label_name: string | null }
export interface DismissResult { ok: true; closed: boolean; labels_cleared: boolean; label_name: string | null; error: string | null; result: string }
interface LabelFolder { folder_id: string; labels: { id: string; name: string; color?: string }[] }

/**
 * La etiqueta de «No compró» (solo el administrador): una etiqueta de Superchat que se le pone a la conversación al tocar «Ya no importa».
 * Superchat no da el nombre de cada carpeta: se reconocen por las etiquetas que tienen (la de la marca es la de sus productos).
 */
function LostLabelSettings({ current, onSaved }: { current: RadarSettings | null; onSaved: (s: RadarSettings) => void }) {
  const [open, setOpen] = useState(false)
  const [folders, setFolders] = useState<LabelFolder[] | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const loadLabels = useAction(async () => {
    const r = await api.get<{ folders: LabelFolder[] }>('chat-radar/labels')
    setFolders(r.folders)
  })
  const save = useAction(async () => {
    const r = await api.post<RadarSettings>('chat-radar/label', { label_id: pick ?? current?.lost_label_id ?? '' })
    onSaved(r)
    setSaved(true)
  })
  const value = pick ?? current?.lost_label_id ?? ''
  return (
    <Card className="mt-6" title="Etiqueta de «No compró»">
      <p className="text-sm text-navy/80">
        Al tocar «Ya no importa», la conversación se cierra en Superchat, pierde todas sus etiquetas y queda solo con esta.
        {current?.lost_label_id ? <> Ahora: <b>«{current.lost_label_name}»</b>.</> : ' Todavía no hay ninguna elegida.'}
      </p>
      {!open ? (
        <Button small className="mt-3" onClick={() => { setOpen(true); void loadLabels.run() }}>Elegir etiqueta</Button>
      ) : loadLabels.busy || !folders ? (
        loadLabels.error ? <Notice tone="danger">{loadLabels.error}</Notice> : <Loading rows={1} />
      ) : (
        <div className="mt-3 space-y-3">
          <Field label="Etiqueta de Superchat" hint="Créala primero en Superchat, dentro de la carpeta de etiquetas de la marca, y luego elígela aquí.">
            {(id) => (
              <Select id={id} value={value} onChange={(e) => { setPick(e.target.value); setSaved(false) }}>
                <option value="">Ninguna (solo quitar las etiquetas)</option>
                {folders.map((f) => (
                  <optgroup key={f.folder_id} label={`Carpeta: ${f.labels.slice(0, 4).map((l) => l.name).join(', ')}${f.labels.length > 4 ? '…' : ''}`}>
                    {f.labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </optgroup>
                ))}
              </Select>
            )}
          </Field>
          {save.error && <Notice tone="danger">{save.error}</Notice>}
          {saved && <Notice tone="success">Guardado.</Notice>}
          <Button variant="cta" small busy={save.busy} onClick={() => void save.run()}>Guardar</Button>
        </div>
      )}
    </Card>
  )
}

export interface RadarList { counts: Partial<Record<RadarBucket | 'alta', number>>; meta: { tracked?: number; last_scan?: string | null; pending_ai?: number }; today: string; rows: RadarRow[] }

/** «hace 3 h», «hace 2 días». */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '—'
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `hace ${h} h`
  return `hace ${Math.round(h / 24)} días`
}
const phone = (p: string | null) => (p && /^\d{10}$/.test(p) ? `${p.slice(0, 3)} ${p.slice(3, 6)} ${p.slice(6)}` : '')
const INTENT: Record<string, { label: string; tone: 'danger' | 'warning' | 'neutral' }> = {
  alta: { label: 'Intención alta', tone: 'danger' }, media: { label: 'Intención media', tone: 'warning' }, baja: { label: 'Intención baja', tone: 'neutral' },
}

/** El botón del chat dice qué hacer con ESE cliente (por qué está en el radar); el que no tiene un motivo claro, «Ir al chat». */
export function chatAction(r: Pick<RadarRow, 'unanswered' | 'ghosted' | 'island' | 'arriving'>): string {
  if (r.unanswered) return 'Responder ahora'
  if (r.ghosted) return 'Retomar conversación'
  if (r.island) return 'Escribirle hoy'
  if (r.arriving) return 'Escribirle antes de que llegue'
  return 'Ir al chat'
}

function RadarCard({ r, onDismiss, busy, highlight }: { r: RadarRow; onDismiss: () => void; busy: boolean; highlight: boolean }) {
  const link = superchatConversationLink(r.conversation_id)
  const who = r.name || (r.phone10 ? phone(r.phone10) : 'Sin nombre')
  return (
    <li id={`radar-${r.id}`} className={cx('rounded-3xl bg-white p-4 ring-2', highlight ? 'ring-navy' : r.unanswered ? 'ring-rose-200' : 'ring-navy/10')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-brand text-lg leading-tight text-navy">{who}</p>
          <p className="text-xs font-bold text-navy/60">{[r.name && phone(r.phone10), r.owner ? `Asesor: ${r.owner}` : 'Sin asesor en Superchat'].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {r.intent && INTENT[r.intent] && <Badge tone={INTENT[r.intent]!.tone}>{INTENT[r.intent]!.label}</Badge>}
          {!r.classified && <Badge tone="neutral">Sin leer con IA</Badge>}
          {r.prospect_id && <Badge tone="info">Potencial</Badge>}
        </div>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold">
        {r.unanswered && <li className="flex items-center gap-1.5 text-rose-700"><Clock className="size-4" aria-hidden />Escribió {ago(r.last_in_at)} · nadie le ha contestado</li>}
        {r.ghosted && <li className="flex items-center gap-1.5 text-amber-700"><EyeOff className="size-4" aria-hidden />Le escribimos {ago(r.last_out_at)} · no ha respondido</li>}
        {r.island && <li className="flex items-center gap-1.5 text-emerald-700"><TreePalm className="size-4" aria-hidden />{RADAR_UI.here}</li>}
        {r.arriving && r.arrival && <li className="flex items-center gap-1.5 text-sky-700"><Plane className="size-4" aria-hidden />Llega {day(r.arrival)}</li>}
        {r.arrival && !r.arriving && !r.island && <li className="flex items-center gap-1.5 text-navy/70"><CalendarDays className="size-4" aria-hidden />Llega {day(r.arrival)}</li>}
        {r.departure && <li className="flex items-center gap-1.5 text-navy/70"><CalendarDays className="size-4" aria-hidden />Se va {day(r.departure)}</li>}
        {r.pax && <li className="flex items-center gap-1.5 text-navy/70"><Users className="size-4" aria-hidden />{r.pax} {r.pax === 1 ? 'persona' : 'personas'}</li>}
      </ul>
      {(r.interest || r.summary || r.next_step) && (
        <div className="mt-2 space-y-0.5 text-sm text-navy/85">
          {r.interest && <p><b>Le interesa:</b> {r.interest}</p>}
          {r.summary && <p><b>En qué quedó:</b> {r.summary}{r.objection ? <> · <b>Lo frena:</b> {r.objection}</> : null}</p>}
          {r.next_step && <p><b>Siguiente paso:</b> {r.next_step}</p>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {link && (
          <a href={link} target="_blank" rel="noreferrer" title="Abre su conversación en Superchat" className="inline-flex min-h-9 items-center gap-2 rounded-full bg-emerald-50 px-4 text-sm font-bold text-emerald-800 ring-2 ring-emerald-200 hover:ring-emerald-500">
            <MessageCircle className="size-4" aria-hidden />{chatAction(r)}
          </a>
        )}
        {r.prospect_id && <a href="#/admin/potenciales" className="text-sm font-bold text-deep underline">Ver en Potenciales</a>}
        <span className="text-xs font-bold text-navy/55">{r.window_open ? 'Ventana de 24 h abierta: se le puede escribir normal' : 'Ventana de 24 h cerrada: solo con plantilla'}</span>
        <Button small onClick={onDismiss} busy={busy} className="ml-auto">Ya no importa</Button>
      </div>
    </li>
  )
}

export default function ChatRadar() {
  const { route } = useAdmin()
  const [bucket, setBucket] = useState<RadarBucket>('todos')
  const [tick, setTick] = useState(0)
  // Lo último que respondió el servidor y para qué filtro (cargando = todavía no hay respuesta para el filtro de ahora).
  const [res, setRes] = useState<{ key: string; data?: RadarList; error?: string } | null>(null)
  const key = `${bucket}|${tick}`
  const [gone, setGone] = useState<Set<string>>(new Set())
  const load = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let live = true
    api.rpc<RadarList>('chat_radar_list', { p_bucket: bucket, p_days: 7, p_hours: 2, p_limit: 80 })
      .then((r) => { if (live) setRes((prev) => ({ key, data: r.result ?? prev?.data })) })
      .catch((e: unknown) => { if (live) setRes((prev) => ({ key, data: prev?.data, error: e instanceof ApiFail ? e.message : 'No se pudo cargar el radar.' })) })
    return () => { live = false }
  }, [bucket, key])
  const data = res?.data ?? null
  const error = res?.key === key ? res.error ?? null : null
  const loading = res?.key !== key

  const { me } = useAdmin()
  // La etiqueta de «No compró» elegida (el aviso de «Ya no importa» dice cuál se pondrá).
  const [settings, setSettings] = useState<RadarSettings | null>(null)
  useEffect(() => {
    let live = true
    api.rpc<RadarSettings>('chat_radar_settings_get', {}).then((r) => { if (live) setSettings(r.result) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  // «Ya no importa»: primero se confirma (cierra la conversación en Superchat y le cambia las etiquetas).
  const [asking, setAsking] = useState<RadarRow | null>(null)
  const [outcome, setOutcome] = useState<{ name: string; r: DismissResult } | null>(null)
  const dismiss = useAction(async (row: RadarRow) => {
    const r = await api.post<DismissResult>('chat-radar/dismiss', { id: row.id })
    setGone((g) => new Set(g).add(row.id))
    setOutcome({ name: row.name || phone(row.phone10) || 'el cliente', r })
    setAsking(null)
  })

  // Desde Copiloto o el resumen (#/admin/radar/<id>): lleva a ese cliente.
  useEffect(() => {
    if (route.id && data) document.getElementById(`radar-${route.id}`)?.scrollIntoView({ block: 'center' })
  }, [route.id, data])

  const c = data?.counts ?? {}
  const rows = (data?.rows ?? []).filter((r) => !gone.has(r.id))
  const opts: SegOption<RadarBucket>[] = [
    { id: 'todos', label: 'Todos', count: c.todos },
    { id: 'sin_responder', label: 'Sin responder', count: c.sin_responder },
    { id: 'me_dejaron', label: 'Me dejaron en visto', count: c.me_dejaron },
    { id: 'en_la_isla', label: RADAR_UI.inPlace, count: c.en_la_isla },
    { id: 'llegan', label: 'Llegan en 7 días', count: c.llegan },
  ]
  return (
    <>
      <PageTitle
        title="Radar de chats"
        sub="Los clientes de WhatsApp que todavía pueden comprar: sin responder, en visto, en el destino y por llegar. Los que ya se fueron no salen."
        actions={<RefreshButton onClick={load} busy={loading && !!data} />}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Sin responder" value={c.sin_responder ?? '—'} hint="Escribieron y nadie contestó" tone="danger" icon={Clock} onClick={() => setBucket('sin_responder')} active={bucket === 'sin_responder'} />
        <Kpi label="Me dejaron en visto" value={c.me_dejaron ?? '—'} hint="Con interés, sin respuesta" tone="warning" icon={EyeOff} onClick={() => setBucket('me_dejaron')} active={bucket === 'me_dejaron'} />
        <Kpi label={RADAR_UI.inPlace} value={c.en_la_isla ?? '—'} hint="Según lo que dijo en el chat" tone="success" icon={TreePalm} onClick={() => setBucket('en_la_isla')} active={bucket === 'en_la_isla'} />
        <Kpi label="Llegan en 7 días" value={c.llegan ?? '—'} hint={c.alta ? `${c.alta} con intención alta` : undefined} tone="info" icon={Flame} onClick={() => setBucket('llegan')} active={bucket === 'llegan'} />
      </div>
      <Segmented label="Filtro del radar" options={opts} value={bucket} onChange={setBucket} className="mb-4" />
      {data?.meta && (
        <p className="mb-3 flex items-center gap-1.5 text-xs font-bold text-navy/60">
          <Radar className="size-4" aria-hidden />
          {data.meta.last_scan ? `Última lectura de Superchat ${ago(data.meta.last_scan)} · ${data.meta.tracked ?? 0} chats en el radar` : 'El radar todavía no ha leído Superchat: la primera lectura llega en máximo 15 minutos.'}
          {data.meta.pending_ai ? ` · ${data.meta.pending_ai} por leer con IA` : ''}
        </p>
      )}
      {outcome && (
        <Notice tone={outcome.r.closed && outcome.r.labels_cleared ? 'success' : 'warning'}>
          {outcome.r.closed && outcome.r.labels_cleared
            ? `Listo: la conversación de ${outcome.name} quedó cerrada en Superchat ${outcome.r.label_name ? `y solo con la etiqueta «${outcome.r.label_name}»` : 'y sin etiquetas'}.`
            : `${outcome.name} salió del radar, pero en Superchat no quedó completo: ${outcome.r.result}. Revísalo allá.`}
        </Notice>
      )}
      {loading && !data ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : !rows.length ? (
        <Card><Empty title="Nada por aquí" hint={`No hay clientes en este filtro. Pregúntale a ${RADAR_UI.bot} «¿a quién dejé en visto?» cuando quieras.`} /></Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <RadarCard key={r.id} r={r} highlight={route.id === r.id} busy={dismiss.busy && asking?.id === r.id} onDismiss={() => { dismiss.clear(); setAsking(r) }} />
          ))}
        </ul>
      )}
      {asking && (
        <Modal title="¿Ya no importa?" onClose={() => setAsking(null)}>
          <div className="space-y-3 text-sm text-navy">
            <p><b>{asking.name || phone(asking.phone10) || 'Este cliente'}</b> sale del radar y en Superchat:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>se <b>cierra la conversación</b> en la bandeja,</li>
              <li>se le <b>quitan todas las etiquetas</b>{settings?.lost_label_id ? <> y se le pone <b>«{settings.lost_label_name}»</b></> : null}.</li>
            </ul>
            {!settings?.lost_label_id && (
              <Notice tone="warning">Todavía no hay etiqueta de «No compró»: quedará sin etiquetas. {me.role === 'admin' ? 'Elígela abajo, en «Etiqueta de No compró».' : 'Pídele al administrador que la elija.'}</Notice>
            )}
            <p className="text-xs font-bold text-navy/60">Si el cliente vuelve a escribir, regresa al radar.</p>
            {dismiss.error && <Notice tone="danger">{dismiss.error}</Notice>}
            <ModalFooter>
              <Button onClick={() => setAsking(null)}>Cancelar</Button>
              <Button variant="cta" busy={dismiss.busy} onClick={() => void dismiss.run(asking)}>Cerrar en Superchat</Button>
            </ModalFooter>
          </div>
        </Modal>
      )}
      {me.role === 'admin' && <LostLabelSettings current={settings} onSaved={setSettings} />}
    </>
  )
}
