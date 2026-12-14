import { useState } from 'react'
import { ArrowLeft, CheckCheck, Eye, FileText, Gauge, MessageSquareReply, MousePointerClick, Pause, Play, RefreshCw, RotateCcw, Send, ShoppingBag, TriangleAlert, Users, XCircle } from 'lucide-react'
import { categoryGroup, CATEGORY_LABEL, errorLabel, paceLabel, renderTemplate, sanitizePace, type Pace } from '../../lib/campaigns'
import { api } from '../api'
import { useConfirmSend } from '../ConfirmSend'
import { useAction, usePage, useQuery } from '../hooks'
import { money, num, stamp } from '../format'
import { Badge, Button, ErrorState, Field, Loading, Modal, Notice, Pagination, Segmented, StatusBadge, TextInput, cx } from '../ui'
import { Panel, Stat, THEAD, TROW } from '../pages/ads/kit'
import { prettyPhone } from '../pages/AlertRecipients'
import { ProgressBar } from './History'
import { PacePicker } from './PacePicker'
import { CAMPAIGN_STATUS_INFO, EXCLUSION_LABEL, RECIPIENT_STATUS_INFO, paceOf, pct, type CampaignSettings, type DetailResponse, type RecipientRow } from './types'

const FILTERS = [
  { id: '', label: 'Todos' },
  { id: 'pending', label: 'Pendientes' },
  { id: 'sent', label: 'Enviados' },
  { id: 'delivered', label: 'Entregados' },
  { id: 'read', label: 'Leídos' },
  { id: 'replied', label: 'Respondieron' },
  { id: 'failed', label: 'Fallidos' },
  { id: 'unknown', label: 'Sin confirmar' },
  { id: 'cancelled', label: 'Cancelados' },
] as const

const time = (iso: string | null) => (iso ? stamp(iso) : '—')

function RecipientsTable({ rows }: { rows: RecipientRow[] }) {
  if (!rows.length) return <p className="px-4 py-8 text-center text-sm font-bold text-navy/60">Nadie en este estado.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className={cx(THEAD, 'text-left')}>
            <th scope="col" className="px-3 py-2">Contacto</th>
            <th scope="col" className="px-3 py-2">Estado</th>
            <th scope="col" className="hidden px-3 py-2 md:table-cell">Enviado</th>
            <th scope="col" className="hidden px-3 py-2 md:table-cell">Entregado</th>
            <th scope="col" className="hidden px-3 py-2 lg:table-cell">Leído</th>
            <th scope="col" className="px-3 py-2">Detalle</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={TROW}>
              <td className="px-3 py-2">
                <p className="font-extrabold text-navy">{r.name || 'Sin nombre'}</p>
                <p className="text-xs tabular-nums text-slate-500">{prettyPhone(r.phone)}</p>
              </td>
              <td className="px-3 py-2"><StatusBadge dict={RECIPIENT_STATUS_INFO} value={r.status} /></td>
              <td className="hidden whitespace-nowrap px-3 py-2 text-xs md:table-cell">{time(r.sent_at)}</td>
              <td className="hidden whitespace-nowrap px-3 py-2 text-xs md:table-cell">{time(r.delivered_at)}</td>
              <td className="hidden whitespace-nowrap px-3 py-2 text-xs lg:table-cell">{time(r.read_at)}</td>
              <td className="px-3 py-2 text-xs">
                {r.error_type && <p className="font-bold text-rose-700">{errorLabel(r.error_type)}</p>}
                {r.replied_at && <p className="font-bold text-emerald-700">Respondió</p>}
                {r.clicked_at && <p className="font-bold text-emerald-700">Tocó un botón</p>}
                {r.attempts > 1 && <p className="text-slate-500">{r.attempts} intentos</p>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Una campaña: avance, resultados, ventas después del envío, motivos de fallo, acciones y la lista de destinatarios. */
export default function CampaignDetail({ id, onChanged, settings }: { id: string; onChanged: () => void; settings: CampaignSettings | null }) {
  const [status, setStatus] = useState('')
  const [page, setPage] = usePage(status)
  const q = useQuery<DetailResponse>(`campaigns/${id}`, { status, page }, { refreshMs: 30_000 })
  const [confirm, setConfirm] = useState<'cancel' | 'retry-unknown' | null>(null)
  const [newTemplate, setNewTemplate] = useState<string | null>(null)
  const [newPace, setNewPace] = useState<Pace | null>(null)
  const savePace = useAction(async () => {
    await api.post(`campaigns/${id}/pace`, { pace: newPace })
    setNewPace(null)
    q.reload()
    onChanged()
  })
  const change = useAction(async () => {
    await api.post(`campaigns/${id}/template`, { template_id: (newTemplate ?? '').trim() })
    setNewTemplate(null)
    q.reload()
    onChanged()
  })
  const ask = useConfirmSend()
  const act = useAction(async (action: string) => {
    const r = await api.post<{ ok?: boolean; checked?: number }>(`campaigns/${id}/${action}`)
    setConfirm(null)
    q.reload()
    onChanged()
    return r
  })

  if (q.loading && !q.data) return <Loading rows={5} />
  if (q.error && !q.data) return <ErrorState message={q.error.message} onRetry={q.reload} />
  if (!q.data) return null
  const { campaign: c, sales, recipients } = q.data
  const pace = paceOf(c)
  const s = c.stats
  const sent = s?.sent ?? 0
  const excluded = Object.entries(c.summary?.excluded ?? {}).filter(([, n]) => n > 0)
  const errors = Object.entries(s?.errors ?? {}).sort((a, b) => b[1] - a[1])
  const sample = c.mapping?.length ? renderTemplate(c.template_body, c.mapping.map((m) => `[${m.source === 'text' ? m.text : `{{${m.position}}}`}]`)) : c.template_body

  return (
    <div className="space-y-4">
      {ask.dialog}
      {/* Volver a la lista y las acciones de uso diario (la principal primero). «Cancelar campaña», que no tiene vuelta atrás, va al final, aparte. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href="#/admin/campanas" className="inline-flex min-h-9 items-center gap-1.5 text-sm font-extrabold text-navy hover:text-crab-strong"><ArrowLeft className="size-4" aria-hidden /> Todas las campañas</a>
        <div className="flex flex-wrap gap-2">
          {c.status === 'paused' && <Button small variant="primary" busy={act.busy} onClick={() => ask.ask({ to: `${num(s?.pending ?? 0)} clientes`, what: 'Se reanuda la campaña y salen los mensajes pendientes.', ok: 'Sí, reanudar' }, () => void act.run('resume'))}><Play className="size-4" aria-hidden /> Reanudar</Button>}
          {c.status === 'sending' && <Button small busy={act.busy} onClick={() => void act.run('pause')}><Pause className="size-4" aria-hidden /> Pausar</Button>}
          <Button small busy={act.busy} onClick={() => void act.run('sync')}><RefreshCw className="size-4" aria-hidden /> Actualizar estados</Button>
          {(c.status === 'sending' || c.status === 'paused') && settings && <Button small onClick={() => { savePace.clear(); setNewPace(pace) }}><Gauge className="size-4" aria-hidden /> Cambiar ritmo</Button>}
          {(c.status === 'sending' || c.status === 'paused') && <Button small onClick={() => { change.clear(); setNewTemplate(c.template_id) }}><FileText className="size-4" aria-hidden /> Cambiar plantilla</Button>}
          {(s?.unknown ?? 0) > 0 && c.status !== 'cancelled' && <Button small onClick={() => setConfirm('retry-unknown')}><RotateCcw className="size-4" aria-hidden /> Reintentar sin confirmar</Button>}
        </div>
      </div>
      {act.error && <Notice tone="danger">{act.error}</Notice>}

      <Panel title={c.name} icon={Send} action={<StatusBadge dict={CAMPAIGN_STATUS_INFO} value={c.status} />}>
        <p className="text-xs font-bold text-navy/70">
          Lanzada {stamp(c.started_at)}{c.finished_at ? ` · terminó ${stamp(c.finished_at)}` : ''} · Plantilla <b className="text-navy">{c.template_name}</b> <span className="font-mono text-[11px]">({c.template_id})</span>{' '}
          <Badge tone={categoryGroup(c.template_category) === 'marketing' ? 'info' : 'warning'}>{CATEGORY_LABEL[categoryGroup(c.template_category)]}</Badge>
          {c.last_synced_at && <> · estados al {stamp(c.last_synced_at)}</>}
        </p>
        {c.paused_reason && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800">{c.paused_reason}</p>}
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm font-bold text-navy">
          <Gauge className="size-4 text-crab-strong" aria-hidden /> {paceLabel(pace)}
          {pace.startAt && <Badge tone="info">Programada: {stamp(pace.startAt)}</Badge>}
        </p>
        <ProgressBar s={s} total={c.total} className="mt-3 h-4" />
        <p className="mt-1 text-xs font-bold tabular-nums text-navy/70">{num(sent)} de {num(c.total)} enviados ({pct(sent, c.total)}%) · {num(s?.pending ?? 0)} pendientes</p>
      </Panel>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Contactos" value={num(c.total)} icon={Users} color="navy" index={0} />
        <Stat label="Enviados" value={num(sent)} hint={`${pct(sent, c.total)}% de la lista`} icon={Send} color="sea" index={1} />
        <Stat label="Entregados" value={num(s?.delivered ?? 0)} hint={`${pct(s?.delivered ?? 0, sent)}% de los enviados`} icon={CheckCheck} color="sea" index={2} />
        <Stat label="Leídos" value={num(s?.read ?? 0)} hint={`${pct(s?.read ?? 0, s?.delivered ?? 0)}% de los entregados`} icon={Eye} color="palm" index={3} />
        <Stat label="Respondieron" value={num(s?.replied ?? 0)} hint={`${num(s?.clicked ?? 0)} tocaron un botón`} icon={MessageSquareReply} color="bubble" index={4} />
        <Stat label="Fallidos" value={num((s?.failed ?? 0) + (s?.unknown ?? 0))} hint={(s?.unknown ?? 0) > 0 ? `${num(s!.unknown)} sin confirmar` : undefined} tone={(s?.failed ?? 0) + (s?.unknown ?? 0) > 0 ? 'danger' : undefined} icon={TriangleAlert} color="white" index={5} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Mensaje" icon={MessageSquareReply}>
          <p className="whitespace-pre-line rounded-2xl rounded-tl-sm bg-[#dcf8c6] px-3.5 py-2.5 text-sm text-slate-800 shadow-sm">{sample}</p>
        </Panel>
        <Panel title="Ventas después del envío" icon={ShoppingBag}>
          <p className="font-brand text-3xl tabular-nums text-navy">{num(sales.sales)}</p>
          <p className="text-sm font-bold text-navy/70">{money(sales.net)} vendidos</p>
          <p className="mt-2 text-xs font-medium text-slate-600">Reservas del mismo celular hasta 30 días después del mensaje. Es una señal: el cliente pudo comprar por otra vía.</p>
        </Panel>
        <Panel title="Motivos de fallo" icon={TriangleAlert}>
          {errors.length ? (
            <ul className="space-y-1.5 text-sm">
              {errors.map(([k, n]) => (
                <li key={k} className="flex items-start justify-between gap-2"><span className="text-slate-700">{errorLabel(k)}</span><b className="tabular-nums text-navy">{num(n)}</b></li>
              ))}
            </ul>
          ) : <p className="text-sm font-bold text-navy/60">Sin fallos.</p>}
        </Panel>
        <Panel title="Quedaron fuera al armarla" icon={MousePointerClick}>
          {excluded.length ? (
            <ul className="space-y-1.5 text-sm">
              {excluded.map(([k, n]) => (
                <li key={k} className="flex items-start justify-between gap-2"><span className="text-slate-700">{EXCLUSION_LABEL[k]?.label ?? k}</span><b className="tabular-nums text-navy">{num(n)}</b></li>
              ))}
            </ul>
          ) : <p className="text-sm font-bold text-navy/60">No se excluyó a nadie.</p>}
        </Panel>
      </div>

      <Panel title="Destinatarios" icon={Users} pad={false}>
        <div className="border-b-2 border-navy/5 p-3">
          <Segmented<string> label="Filtrar por estado" options={FILTERS.map((f) => ({ id: f.id, label: f.label }))} value={status} onChange={setStatus} />
        </div>
        <RecipientsTable rows={recipients.rows} />
        <Pagination page={page} size={recipients.size} total={recipients.total} onPage={setPage} />
      </Panel>

      {(c.status === 'sending' || c.status === 'paused') && (
        <div className="rounded-2xl bg-rose-50/60 p-4 ring-1 ring-rose-200">
          <h3 className="text-xs font-bold uppercase tracking-wide text-rose-800">Acciones delicadas</h3>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button variant="danger" onClick={() => setConfirm('cancel')}><XCircle className="size-4" aria-hidden /> Cancelar campaña</Button>
            <p className="text-xs font-medium text-rose-900/80">Los mensajes pendientes no saldrán. No se puede deshacer.</p>
          </div>
        </div>
      )}

      {newPace && settings && (
        <Modal title="Cambiar el ritmo" onClose={() => setNewPace(null)} wide>
          <div className="space-y-3 text-sm text-slate-700">
            <p>Vale para los <b>{num(s?.pending ?? 0)}</b> mensajes que faltan; lo ya enviado no cambia.</p>
            <PacePicker value={newPace} onChange={setNewPace} total={s?.pending ?? 0} settings={settings} />
            {savePace.error && <Notice tone="danger">{savePace.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={() => setNewPace(null)}>Cancelar</Button>
              <Button variant="primary" busy={savePace.busy} disabled={!sanitizePace(newPace)} onClick={() => void savePace.run()}>Guardar</Button>
            </div>
          </div>
        </Modal>
      )}

      {newTemplate !== null && (
        <Modal title="Cambiar la plantilla" onClose={() => setNewTemplate(null)}>
          <form className="space-y-3 text-sm text-slate-700" onSubmit={(e) => { e.preventDefault(); void change.run() }}>
            <p>
              Los <b>{num(s?.pending ?? 0)}</b> mensajes pendientes saldrán con la plantilla nueva; lo ya enviado no cambia. Debe ser de <b>Marketing</b>, estar aprobada y tener
              {' '}<b>{c.mapping?.length ?? 0}</b> {c.mapping?.length === 1 ? 'comodín' : 'comodines'}, como la actual: cada destinatario ya tiene sus valores armados.
            </p>
            <Field label="ID de la plantilla en Superchat">{(fid) => <TextInput id={fid} value={newTemplate} onChange={(e) => setNewTemplate(e.target.value)} className="font-mono text-xs" autoComplete="off" placeholder="tn_…" />}</Field>
            {change.error && <Notice tone="danger">{change.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={() => setNewTemplate(null)}>Cancelar</Button>
              <Button type="submit" variant="primary" busy={change.busy} disabled={!/^[A-Za-z0-9_-]{3,80}$/.test(newTemplate.trim()) || newTemplate.trim() === c.template_id}>Guardar</Button>
            </div>
          </form>
        </Modal>
      )}

      {confirm && (
        <Modal title={confirm === 'cancel' ? 'Cancelar la campaña' : 'Reintentar los sin confirmar'} onClose={() => setConfirm(null)}>
          <div className="space-y-3 text-sm text-slate-700">
            {confirm === 'cancel' ? (
              <p>Los <b>{num(s?.pending ?? 0)}</b> mensajes pendientes no saldrán. Lo que ya se envió no se puede retirar. Esto no se puede deshacer.</p>
            ) : (
              <p>
                Hay <b>{num(s?.unknown ?? 0)}</b> mensajes cuyo envío se cortó sin respuesta de Superchat: <b>pudieron haber salido</b>. Antes de reintentar, revisa en Superchat algunos de esos chats.
                Si los reintentas y ya habían salido, esas personas recibirán el mensaje dos veces.
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={() => setConfirm(null)}>Volver</Button>
              <Button variant={confirm === 'cancel' ? 'danger' : 'primary'} busy={act.busy} onClick={() => void act.run(confirm)}>
                {confirm === 'cancel' ? 'Sí, cancelar' : 'Sí, reintentar'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
