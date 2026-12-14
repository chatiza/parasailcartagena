import { useState } from 'react'
import { BarChart3, Building2, CheckCircle2, MessageCircle, MessageSquareQuote, Settings2, Star, Ticket, TriangleAlert } from 'lucide-react'
import { api } from '../api'
import { useAdmin } from '../context'
import { day, num, stamp } from '../format'
import { SendChat } from '../SendChat'
import { useAction, useQuery } from '../hooks'
import { Panel } from './ads/kit'
import { Button, DataTable, Empty, ErrorState, Field, Kpi, Loading, Modal, Notice, PageTitle, Select, TextArea, TextInput, cx, type Col } from '../ui'
import { pctOf } from './CrmFunnel'

/**
 * Resumen → Postventa (solo administrador): la encuesta que le llega al cliente cuando termina sus experiencias. Cuántas salieron y
 * respondieron, la calificación promedio y por estrellas, por experiencia y por proveedor, los comentarios, los clics a la reseña en Google y
 * los clientes con calificación baja por atender. Abajo, los ajustes (encenderla, el enlace de Google, la hora y qué es «baja»).
 */

interface Settings { enabled: boolean; google_url: string; send_hour: number; alert_below: number; last_run_on: string | null }
interface Pending { id: string; name: string; phone: string; plans: string; rating: number; comment: string | null; answered_at: string; visit_date: string; advisor: string | null }
interface Comment { id: string; name: string; plans: string; rating: number; comment: string; answered_at: string; visit_date: string }
interface Row { plan?: string; provider?: string; answers: number; avg: number }
export interface PostSaleData {
  from: string; to: string; template: boolean
  settings: Settings | null
  kpis: { created: number; sent: number; failed: number; opened: number; answered: number; avg: number | null; google: number; low: number }
  distribution: Record<string, number>
  by_plan: Row[]
  by_provider: Row[]
  comments: Comment[]
  pending: Pending[]
}

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n)

function Resolve({ p, onClose, onDone }: { p: Pending; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('')
  const save = useAction(async () => {
    await api.rpc('resolve_review', { p_id: p.id, p_note: note.trim() || null })
    onDone()
  })
  return (
    <Modal title={`Ya atendimos a ${p.name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <Field label="¿Qué se hizo? (opcional)" hint="Queda en el registro de esta encuesta.">
          {(id) => <TextArea id={id} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej. La llamé, le dimos otra salida sin costo" />}
        </Field>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={save.busy}>Guardar</Button></div>
      </form>
    </Modal>
  )
}

function PendingList({ rows, onChanged }: { rows: Pending[]; onChanged: () => void }) {
  const [open, setOpen] = useState<Pending | null>(null)
  return (
    <ul className="space-y-2" aria-label="Calificaciones bajas por atender">
      {rows.map((p) => {
        const text = `Hola ${p.name.split(' ')[0] ?? ''} 🪂 Vimos tu calificación de ${p.plans} y queremos solucionarlo. ¿Qué pasó?`
        return (
          <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-crab/5 p-3 ring-2 ring-crab/25">
            <div className="min-w-[13rem] flex-1">
              <p className="font-extrabold text-navy">{p.name}<span className="ml-1.5 text-xs font-semibold text-slate-600">{p.phone}</span></p>
              <p className="text-sm text-ink"><span className="font-bold text-crab-strong" aria-label={`${p.rating} de 5 estrellas`}>{stars(p.rating)}</span> · {p.plans}</p>
              {p.comment && <p className="mt-0.5 text-sm italic text-slate-700">«{p.comment}»</p>}
              <p className="mt-0.5 text-xs font-semibold text-slate-600">Calificó {stamp(p.answered_at)} · experiencia del {day(p.visit_date, false)}{p.advisor ? ` · vendió ${p.advisor}` : ''}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <SendChat kind="review" id={p.id} phone={p.phone} name={p.name} text={text} label={`Escribirle a ${p.name}`} className="inline-flex items-center gap-1.5 rounded-full bg-palm px-3 py-1.5 text-sm font-extrabold text-navy shadow-sm hover:-translate-y-px">
                <MessageCircle className="size-4" aria-hidden /> WhatsApp
              </SendChat>
              <Button small variant="secondary" onClick={() => setOpen(p)}><CheckCircle2 className="size-4" aria-hidden /> Ya lo atendimos</Button>
            </div>
          </li>
        )
      })}
      {open && <Resolve p={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onChanged() }} />}
    </ul>
  )
}

function Distribution({ d, total }: { d: Record<string, number>; total: number }) {
  const max = Math.max(1, ...Object.values(d))
  return (
    <ul className="space-y-1.5" aria-label="Calificaciones por estrellas">
      {[5, 4, 3, 2, 1].map((n) => {
        const v = d[String(n)] ?? 0
        return (
          <li key={n} className="flex items-center gap-2 text-sm">
            <span className="w-14 shrink-0 font-bold text-navy">{n} ★</span>
            <span aria-hidden className="h-2.5 flex-1 overflow-hidden rounded-full bg-navy/10"><span className={cx('block h-full rounded-full', n >= 4 ? 'bg-palm' : n === 3 ? 'bg-sun' : 'bg-crab')} style={{ width: `${Math.round((v / max) * 100)}%` }} /></span>
            <span className="w-20 shrink-0 text-right tabular-nums text-slate-600">{num(v)} · {pctOf(v, total)}</span>
          </li>
        )
      })}
    </ul>
  )
}

function SettingsForm({ s, template, onSaved }: { s: Settings; template: boolean; onSaved: () => void }) {
  const [f, setF] = useState(s)
  const save = useAction(async () => {
    await api.post('review-settings', { enabled: f.enabled, google_url: f.google_url.trim(), send_hour: f.send_hour, alert_below: f.alert_below })
    onSaved()
  })
  const dirty = JSON.stringify(f) !== JSON.stringify(s)
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      {!template && (
        <Notice tone="warning">
          Falta la plantilla de la encuesta: créala en Superchat y pon su ID en{' '}
          <a href="#/admin/avisos/plantillas" className="font-extrabold underline">Comunicación → WhatsApp → Plantillas</a> («Encuesta después de la experiencia»). Sin ella no se puede encender.
        </Notice>
      )}
      <label className="flex items-start gap-2.5 text-sm font-bold text-navy">
        <input type="checkbox" className="mt-0.5 size-4" checked={f.enabled} disabled={!template && !f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />
        <span>Enviar la encuesta automáticamente<span className="block text-xs font-medium text-slate-600">Una por cliente, el día después de su última experiencia. Nunca a quien pidió no recibir mensajes, a quien no llegó ni a quien le escribimos en las últimas 36 horas.</span></span>
      </label>
      <Field label="Enlace para dejar la reseña en Google" hint="En tu Perfil de Empresa de Google: «Pedir reseñas» → copiar el enlace. Se le ofrece a todos los clientes al calificar.">
        {(id) => <TextInput id={id} type="url" inputMode="url" value={f.google_url} onChange={(e) => setF({ ...f, google_url: e.target.value })} placeholder="https://g.page/r/…/review" maxLength={300} />}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Desde qué hora sale">
          {(id) => <Select id={id} value={f.send_hour} onChange={(e) => setF({ ...f, send_hour: Number(e.target.value) })}>{Array.from({ length: 12 }, (_, i) => i + 8).map((h) => <option key={h} value={h}>{h <= 11 ? `${h}:00 a. m.` : h === 12 ? '12:00 m.' : `${h - 12}:00 p. m.`}</option>)}</Select>}
        </Field>
        <Field label="Avisar al equipo si califica">
          {(id) => <Select id={id} value={f.alert_below} onChange={(e) => setF({ ...f, alert_below: Number(e.target.value) })}>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 2 ? '1 estrella' : `${n - 1} estrellas o menos`}</option>)}</Select>}
        </Field>
      </div>
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-600">{s.last_run_on ? `Última vez que se armaron: ${day(s.last_run_on, false)}` : 'Aún no ha salido ninguna'}</span>
        <Button type="submit" variant="primary" busy={save.busy} disabled={!dirty}>Guardar</Button>
      </div>
    </form>
  )
}

export default function PostSale() {
  const { period } = useAdmin()
  const res = useQuery<PostSaleData>('reviews', { from: period.from, to: period.to }, { refreshMs: 300_000 })
  const d = res.data
  const planCols: Col<Row & { id: string }>[] = [
    { key: 'plan', header: 'Experiencia', mobile: 'title', render: (r) => <b className="font-extrabold text-navy">{r.plan ?? r.provider}</b> },
    { key: 'answers', header: 'Respuestas', align: 'right', render: (r) => <span className="tabular-nums">{num(r.answers)}</span> },
    { key: 'avg', header: 'Promedio', align: 'right', mobile: 'subtitle', render: (r) => <b className={cx('tabular-nums', r.avg < 4 && 'text-crab-strong')}>{r.avg.toFixed(1)} ★</b> },
  ]
  const providerCols = planCols.map((c) => (c.key === 'plan' ? { ...c, key: 'provider', header: 'Proveedor' } : c))
  return (
    <>
      <PageTitle title="Postventa" sub="La encuesta que le llega al cliente cuando termina sus experiencias: cómo nos califica y a quién hay que rescatar." />
      {res.loading && !d && <Loading rows={6} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {d && (
        <div className="space-y-4">
          {d.settings && !d.settings.enabled && <Notice tone="warning">La encuesta está <b>apagada</b>: enciéndela abajo, en <b>Ajustes</b>.</Notice>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <Kpi label="Encuestas enviadas" value={num(d.kpis.sent)} hint={d.kpis.failed ? `${num(d.kpis.failed)} no salieron` : `${num(d.kpis.opened)} la abrieron`} icon={Ticket} />
            <Kpi label="Respondieron" value={num(d.kpis.answered)} hint={pctOf(d.kpis.answered, d.kpis.sent)} icon={MessageSquareQuote} />
            <Kpi label="Calificación promedio" value={d.kpis.avg === null ? '—' : `${Number(d.kpis.avg).toFixed(1)} ★`} hint="de 5 estrellas" icon={Star} tone={d.kpis.avg !== null && d.kpis.avg < 4 ? 'warning' : 'success'} />
            <Kpi label="Fueron a Google" value={num(d.kpis.google)} hint={pctOf(d.kpis.google, d.kpis.answered)} icon={BarChart3} />
            <Kpi label="Por atender" value={num(d.pending.length)} hint="Calificaciones bajas" icon={TriangleAlert} tone={d.pending.length ? 'danger' : undefined} />
          </div>

          {d.pending.length > 0 && (
            <Panel title="Por atender" icon={TriangleAlert}>
              <p className="-mt-1 mb-3 text-sm text-slate-600">Calificaron bajo. Escríbeles hoy y, cuando lo resuelvas, márcalo. El equipo recibió el aviso por WhatsApp.</p>
              <PendingList rows={d.pending} onChanged={res.reload} />
            </Panel>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Calificaciones" icon={Star}>
              {d.kpis.answered ? <Distribution d={d.distribution} total={d.kpis.answered} /> : <p className="text-sm text-slate-600">Nadie ha calificado en este periodo.</p>}
            </Panel>
            <Panel title="Comentarios" icon={MessageSquareQuote}>
              {d.comments.length ? (
                <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
                  {d.comments.map((c) => (
                    <li key={c.id} className="rounded-2xl bg-white p-2.5 ring-1 ring-navy/10">
                      <p className="text-sm"><span className={cx('font-bold', c.rating >= 4 ? 'text-navy' : 'text-crab-strong')} aria-label={`${c.rating} de 5 estrellas`}>{stars(c.rating)}</span> <span className="text-slate-600">· {c.plans}</span></p>
                      <p className="text-sm italic text-ink">«{c.comment}»</p>
                      <p className="text-xs text-slate-500">{c.name} · {stamp(c.answered_at)}</p>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-600">Sin comentarios en este periodo.</p>}
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Por experiencia" icon={Ticket} pad={false}>
              {d.by_plan.length ? <DataTable cols={planCols} rows={d.by_plan.map((r) => ({ ...r, id: r.plan ?? '' }))} /> : <div className="p-4"><Empty title="Sin calificaciones" /></div>}
            </Panel>
            <Panel title="Por proveedor" icon={Building2} pad={false}>
              {d.by_provider.length ? <DataTable cols={providerCols} rows={d.by_provider.map((r) => ({ ...r, id: r.provider ?? '' }))} /> : <div className="p-4"><Empty title="Sin calificaciones" /></div>}
            </Panel>
          </div>

          {d.settings && (
            <Panel title="Ajustes" icon={Settings2}>
              {/* La «key» rearma el formulario cuando cambian los ajustes guardados. */}
              <SettingsForm key={JSON.stringify(d.settings)} s={d.settings} template={d.template} onSaved={res.reload} />
            </Panel>
          )}
        </div>
      )}
    </>
  )
}
