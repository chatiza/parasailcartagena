import { useState, type ReactNode } from 'react'
import { BarChart3, CheckCircle2, Hourglass, MessageCircle, Pencil, Plus, Send, Trash2, type LucideIcon } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { Badge, Button, Card, Empty, ErrorState, Field, Loading, Modal, Notice, TextInput, cx } from '../ui'

/**
 * «Avisos WhatsApp»: quién recibe por WhatsApp cada aviso. Solo administrador. Una sola pantalla para DOS módulos independientes,
 * cada uno con su propia lista (ver `SALES_UI` y `REPORT_UI`): un número puede estar en uno, en otro o en ambos, y pausarlo en uno
 * no lo pausa en el otro.
 */

type FlagKey = 'notify_paid' | 'notify_pending'

interface Recipient {
  id: string
  name: string
  phone: string
  notify_paid?: boolean
  notify_pending?: boolean
  active: boolean
  created_at: string
}
interface Data {
  managed: boolean
  rows: Recipient[]
  /** Números de la variable de Vercel; solo mientras la lista no se haya pasado al panel. */
  legacy: { phone: string }[]
  ready: Record<string, boolean>
}
interface TestResult {
  sent: { kind?: string; to: string; ok: boolean; status?: number; response?: string; detail?: string; reason?: string }[]
}

export interface AlertsUi {
  /** Ruta de la API: `/api/admin/<api>`. */
  api: 'sales-recipients' | 'report-recipients'
  cardTitle: string
  intro: ReactNode
  /** Avisos entre los que cada número elige. Vacío = el módulo tiene un solo aviso (no hay casillas). */
  alerts: readonly { key: FlagKey; label: string; icon: LucideIcon; help: string }[]
  /** Etiqueta de la insignia de un número que recibe el único aviso del módulo (cuando `alerts` está vacío), con su ícono. */
  singleBadge: string
  singleIcon?: LucideIcon
  legacyVar: string
  legacyReceives: string
  nameHint: string
  activeLabel: string
  removeConsequence: string
  empty: { title: string; hint: string }
  /** Texto en negrita cuando nadie recibe el aviso, y lo que sigue pasando aunque nadie lo reciba. */
  nobody: { bold: string; note?: string }
  /** Archivo SQL que hay que ejecutar en Supabase si la sección aún no tiene sus tablas. */
  applyFile: string
  warnings: (ready: Record<string, boolean>) => { tone: 'danger' | 'warning'; text: ReactNode }[]
}

export const SALES_UI: AlertsUi = {
  api: 'sales-recipients',
  cardTitle: 'Quién recibe los avisos',
  intro: (
    <>
      Cada número recibe por WhatsApp el cliente, la experiencia, la fecha, el valor y un botón para abrirle el chat.{' '}
      <b className="inline-flex items-center gap-1 align-middle"><CheckCircle2 className="size-4 text-emerald-600" aria-hidden />Venta pagada</b> sale apenas Bold confirma el pago; <b className="inline-flex items-center gap-1 align-middle"><Hourglass className="size-4 text-amber-600" aria-hidden />Pago pendiente</b>, si el cliente deja el pago sin terminar.
    </>
  ),
  alerts: [
    { key: 'notify_paid', label: 'Venta pagada', icon: CheckCircle2, help: 'Cuando un cliente paga: quién es, qué compró, para cuándo, lo que pagó y lo que resta. Llega en segundos.' },
    { key: 'notify_pending', label: 'Pago pendiente', icon: Hourglass, help: 'Cuando alguien deja el pago sin terminar: para que el equipo le escriba a tiempo.' },
  ],
  singleBadge: '',
  legacyVar: 'ADVISOR_WHATSAPP',
  legacyReceives: 'Recibe los dos avisos',
  nameHint: 'De quién es el número. Ej.: «Jaider», «Gerencia hotel».',
  activeLabel: 'Recibe avisos (desmárcalo para pausarlo sin borrarlo)',
  removeConsequence: 'Dejará de recibir los avisos de ventas.',
  empty: { title: 'No hay números en la lista', hint: 'Agrega el WhatsApp de quien debe enterarse de cada venta.' },
  nobody: { bold: 'Nadie está recibiendo avisos de ventas ahora.' },
  applyFile: 'aplicar-avisos-de-venta.sql',
  warnings: (r) => [
    ...(!r.superchat ? [{ tone: 'danger' as const, text: <><b>Los avisos no pueden salir:</b> falta configurar Superchat (SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel).</> }] : []),
    ...(r.superchat && !r.paidTemplate ? [{ tone: 'warning' as const, text: <>Falta el ID de la plantilla del aviso de <b>venta pagada</b>: ese aviso no saldrá. Ponlo en <a href="#/admin/avisos/plantillas" className="font-extrabold underline">Plantillas</a>.</> }] : []),
    ...(r.superchat && !r.pendingTemplate ? [{ tone: 'warning' as const, text: <>Falta el ID de la plantilla del aviso de <b>pago pendiente</b>: ese aviso no saldrá. Ponlo en <a href="#/admin/avisos/plantillas" className="font-extrabold underline">Plantillas</a>.</> }] : []),
  ],
}

export const REPORT_UI: AlertsUi = {
  api: 'report-recipients',
  cardTitle: 'Quién recibe el reporte diario',
  intro: (
    <>
      Cada número recibe una vez al día el PDF con lo de ayer y el mes corrido: caja frente a la meta, ventas por origen con la decisión de cada anuncio, experiencias y leads.
      Es una lista <b>aparte</b> de la de ventas. «Probar» le manda el reporte de ayer solo a ese número.
    </>
  ),
  alerts: [],
  singleBadge: 'Reporte diario',
  singleIcon: BarChart3,
  legacyVar: '',
  legacyReceives: '',
  nameHint: 'De quién es el número. Ej.: «Jaider», «Gerencia».',
  activeLabel: 'Recibe el reporte (desmárcalo para pausarlo sin borrarlo)',
  removeConsequence: 'Dejará de recibir el reporte diario.',
  empty: { title: 'No hay números en la lista', hint: 'Agrega el WhatsApp de cada administrador que debe recibir el reporte.' },
  nobody: { bold: 'Nadie está recibiendo el reporte diario.' },
  applyFile: '../../supabase/migrations/20261216000000_ads_daily_report.sql',
  warnings: (r) => [
    ...(!r.superchat ? [{ tone: 'danger' as const, text: <><b>El reporte no puede salir:</b> falta configurar Superchat (SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel).</> }] : []),
  ],
}

/** "+573001112233" → "+57 300 111 2233" (otros países: "+14155550123"). */
export function prettyPhone(e164: string): string {
  const m = /^\+57(3\d{2})(\d{3})(\d{4})$/.exec(e164)
  return m ? `+57 ${m[1]} ${m[2]} ${m[3]}` : e164
}

export function Switch({ checked, onChange, label, busy }: { checked: boolean; onChange: (v: boolean) => void; label: string; busy?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={busy}
      onClick={() => onChange(!checked)}
      className={cx('relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition disabled:opacity-50', checked ? 'bg-emerald-500' : 'bg-slate-300')}
    >
      <span className={cx('inline-block size-5 rounded-full bg-white shadow transition', checked ? 'translate-x-6' : 'translate-x-1')} />
    </button>
  )
}

function RecipientModal({ ui, r, onClose, onDone }: { ui: AlertsUi; r: Recipient | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: r?.name ?? '', phone: r?.phone ?? '', notify_paid: r?.notify_paid ?? true, notify_pending: r?.notify_pending ?? true, active: r?.active ?? true })
  const save = useAction(async () => {
    // Solo se envían los avisos que existen en este módulo (el reporte no tiene «qué avisos recibe»).
    const body = { name: f.name, phone: f.phone, active: f.active, ...Object.fromEntries(ui.alerts.map((a) => [a.key, f[a.key]])) }
    if (r) await api.post(`${ui.api}/${r.id}`, body)
    else await api.post(ui.api, body)
    onDone()
    onClose()
  })
  const noAlert = ui.alerts.length > 0 && ui.alerts.every((a) => !f[a.key])
  return (
    <Modal title={r ? `Editar · ${r.name}` : 'Agregar número'} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!noAlert) void save.run() }}>
        <Field label="Nombre" hint={ui.nameHint}>
          {(id) => <TextInput id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={80} autoFocus autoComplete="off" />}
        </Field>
        <Field label="Número de WhatsApp" hint="Colombia: 300 123 4567. Otro país: con + e indicativo (+1 415 555 0123).">
          {(id) => <TextInput id={id} type="tel" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required placeholder="300 123 4567" autoComplete="off" />}
        </Field>
        {ui.alerts.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs font-bold text-ink">Qué avisos recibe</legend>
            {ui.alerts.map((a) => (
              <label key={a.key} className="flex items-start gap-3 rounded-2xl border-2 border-slate-200 p-3 text-sm has-[:checked]:border-deep/40 has-[:checked]:bg-sea-50">
                <input type="checkbox" className="mt-0.5 size-4" checked={f[a.key]} onChange={(e) => setF({ ...f, [a.key]: e.target.checked })} />
                <span><b className="inline-flex items-center gap-1.5 text-navy"><a.icon className="size-4" aria-hidden />{a.label}</b><span className="mt-0.5 block text-xs font-medium text-slate-600">{a.help}</span></span>
              </label>
            ))}
            {noAlert && <p role="alert" className="text-xs font-semibold text-rose-700">Elige al menos un aviso. Si no quieres escribirle, mejor páusalo o quítalo.</p>}
          </fieldset>
        )}
        {r && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {ui.activeLabel}
          </label>
        )}
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.busy} disabled={noAlert}>{r ? 'Guardar' : 'Agregar'}</Button>
        </div>
      </form>
    </Modal>
  )
}

function Row({ ui, r, onEdit, onChanged }: { ui: AlertsUi; r: Recipient; onEdit: () => void; onChanged: () => void }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const toggle = useAction(async (active: boolean) => {
    await api.post(`${ui.api}/${r.id}`, { active })
    onChanged()
  })
  const remove = useAction(async () => {
    if (!window.confirm(`¿Quitar a ${r.name} (${prettyPhone(r.phone)})? ${ui.removeConsequence}`)) return
    await api.post(`${ui.api}/${r.id}/delete`)
    onChanged()
  })
  const test = useAction(async () => {
    setResult(null)
    const res = await api.post<TestResult>(`${ui.api}/${r.id}/test`)
    const s = res.sent[0]
    setResult(s?.ok
      ? { ok: true, text: `Superchat aceptó el mensaje de prueba para ${r.name}: debe llegar en segundos. Si no llega, revisa Auditoría → Mensajes.` }
      : { ok: false, text: `Superchat rechazó el envío (${s?.reason ?? 'error'}). ${s?.response ?? s?.detail ?? ''}` })
  })
  return (
    <li className={cx('space-y-2 px-4 py-3', !r.active && 'bg-slate-50')}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className={cx('font-semibold', r.active ? 'text-slate-900' : 'text-slate-500')}>{r.name}</p>
          <p className="text-sm tabular-nums text-slate-600">{prettyPhone(r.phone)}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {!r.active && <Badge tone="neutral">Pausado: no recibe nada</Badge>}
            {ui.alerts.length === 0 && <Badge tone={r.active ? 'info' : 'neutral'}>{ui.singleIcon && <ui.singleIcon className="mr-1 size-3.5" aria-hidden />}{ui.singleBadge}</Badge>}
            {/* Las mismas etiquetas de cada aviso, con su ícono (en vez de emojis). */}
            {ui.alerts.filter((a) => r[a.key]).map((a) => <Badge key={a.key} tone={r.active ? (a.key === 'notify_paid' ? 'success' : 'warning') : 'neutral'}><a.icon className="mr-1 size-3.5" aria-hidden />{a.label}</Badge>)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Switch checked={r.active} onChange={(v) => void toggle.run(v)} busy={toggle.busy} label={`${r.active ? 'Pausar' : 'Reactivar'} los avisos de ${r.name}`} />
          <Button small busy={test.busy} onClick={() => void test.run()} aria-label={`Enviar mensaje de prueba a ${r.name}`}><Send className="size-4" aria-hidden /> Probar</Button>
          <Button small onClick={onEdit} aria-label={`Editar a ${r.name}`}><Pencil className="size-4" aria-hidden /> Editar</Button>
          {/* En celular solo el ícono (para que las acciones quepan en una línea); la etiqueta sigue disponible para lectores de pantalla. */}
          <button
            type="button"
            disabled={remove.busy}
            onClick={() => void remove.run()}
            aria-label={`Quitar a ${r.name}`}
            className="inline-flex size-9 items-center justify-center gap-2 rounded-full text-sm font-bold text-rose-700 transition hover:bg-rose-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:size-auto sm:min-h-9 sm:px-4"
          >
            <Trash2 className="size-4" aria-hidden /> <span className="hidden sm:inline">Quitar</span>
          </button>
        </div>
      </div>
      {(toggle.error || remove.error || test.error) && <Notice tone="danger">{toggle.error ?? remove.error ?? test.error}</Notice>}
      {result && <Notice tone={result.ok ? 'success' : 'danger'}>{result.text}</Notice>}
    </li>
  )
}

export function AlertRecipients({ ui }: { ui: AlertsUi }) {
  const q = useQuery<Data>(ui.api)
  const [edit, setEdit] = useState<Recipient | null | 'new'>(null)
  const d = q.data
  const adopt = useAction(async () => {
    await api.post(`${ui.api}/import`)
    q.reload()
  })
  const active = (r: Recipient) => r.active && (ui.alerts.length === 0 || ui.alerts.some((a) => r[a.key]))
  const receiving = d ? (d.managed ? d.rows.filter(active).length : d.legacy.length) : 0

  return (
    <>
      {q.loading && <Card pad={false}><Loading rows={3} /></Card>}
      {q.error && !d && (q.error.code === 'migration_pending' ? (
        <Notice tone="warning">
          Esta sección necesita una actualización de la base de datos que aún no se aplicó. En Supabase → <b>SQL Editor</b>, pega y ejecuta el archivo <code className="font-mono">docs/dashboard/{ui.applyFile}</code> y recarga esta página.
        </Notice>
      ) : (
        <Card pad={false}><ErrorState message={q.error.message} onRetry={q.reload} /></Card>
      ))}

      {d && (
        <div className="space-y-4">
          <div className="space-y-2">
            {ui.warnings(d.ready).map((w, i) => <Notice key={i} tone={w.tone}>{w.text}</Notice>)}
            {!d.managed && d.legacy.length > 0 && (
              <Notice>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <span className="min-w-0 flex-1 basis-64">
                    Hoy los avisos salen a {d.legacy.length === 1 ? 'este número' : `estos ${d.legacy.length} números`}, configurados en Vercel ({ui.legacyVar}). Pásalos a esta lista para pausarlos, cambiarlos o quitarlos: no se pierde ningún aviso (también se pasan solos al agregar un número).
                  </span>
                  <Button small variant="primary" busy={adopt.busy} onClick={() => void adopt.run()}>Administrarlos aquí</Button>
                </div>
              </Notice>
            )}
            {adopt.error && <Notice tone="danger">{adopt.error}</Notice>}
            {receiving === 0 && (
              <Notice tone="warning">
                <b>{ui.nobody.bold}</b> {d.managed && d.rows.length > 0 ? 'Todos los números están pausados.' : 'Agrega el primer número.'}
                {ui.nobody.note && <> {ui.nobody.note}</>}
              </Notice>
            )}
          </div>

          <Card
            title={<span className="flex items-center gap-2"><MessageCircle className="size-4 text-deep" aria-hidden /> {ui.cardTitle}</span>}
            action={<Button small variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> Agregar número</Button>}
            pad={false}
          >
            <p className="border-b-2 border-navy/5 px-4 py-3 text-sm text-slate-700">{ui.intro}</p>
            {d.managed && d.rows.length === 0 && <Empty title={ui.empty.title} hint={ui.empty.hint} />}
            <ul className="divide-y-2 divide-navy/5">
              {d.managed
                ? d.rows.map((r) => <Row key={r.id} ui={ui} r={r} onEdit={() => setEdit(r)} onChanged={q.reload} />)
                : d.legacy.map((l) => (
                    <li key={l.phone} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <span><b className="text-slate-900 tabular-nums">{prettyPhone(l.phone)}</b><span className="mt-0.5 block text-xs font-medium text-slate-600">{ui.legacyReceives}</span></span>
                      <Badge tone="info">Configurado en Vercel</Badge>
                    </li>
                  ))}
            </ul>
          </Card>
        </div>
      )}

      {edit && <RecipientModal ui={ui} r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={q.reload} />}
    </>
  )
}
