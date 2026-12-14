import { useCallback, useState, type ReactNode } from 'react'
import { CalendarClock, Check, Copy, Eye, FileText, Link2, MessageCircle, Pencil, Plus, RefreshCw, Send, SlidersHorizontal, Sparkles, Trash2, Users, Wallet, X } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { money, num, shortDay, stamp } from '../format'
import { Badge, Button, Card, ErrorState, Field, LINK_BTN, Loading, Modal, Notice, Select, TextInput, cx } from '../ui'
import { Mascot } from '../../components/brand/Mascot'
import { BLOCKS, BLOCK_INFO, MONEY_INFO, PRODUCTS, PRODUCT_NAME, WEEKDAYS, customView, productsLabel, weekdaysLabel, type Block, type CustomData, type Money, type Product } from '../../lib/customReport'
import { Switch, prettyPhone } from './AlertRecipients'
import { hourLabel } from './DailyReport'
import { Panel } from './ads/kit'

/* «Comunicación → WhatsApp → Reportes a la medida» (solo el administrador): los reportes de ventas que se arman a gusto. Cada uno es una
 * receta — qué productos cubre, qué lleva, qué valores muestra, cuándo sale — con sus propios contactos. El caso de partida: mandarle al
 * operador del parasail solo lo que Parasail Cartagena le vendió, sin decir de dónde salieron las ventas (eso es del reporte diario de Anuncios). */

interface Contact {
  id: string
  name: string
  phone: string
  active: boolean
  created_at: string
  /** La página privada del contacto (solo si el reporte tiene el enlace en vivo encendido). */
  live_url: string | null
}
interface Outcome {
  day: string
  at: string
  sent?: { to: string; name: string; ok: boolean; reason?: string; detail?: string }[]
  error?: string
}
export interface ReportRow {
  id: string
  name: string
  products: Product[]
  blocks: Block[]
  money: Money
  enabled: boolean
  send_hour: number
  weekdays: number[]
  template_id: string
  live_link: boolean
  last_sent_on: string | null
  last_result: Outcome | null
  updated_at: string
  recipients: Contact[]
}
interface ListData {
  reports: ReportRow[]
  templates: Record<string, { name: string | null; status: string | null } | { error: string }>
  ready: { superchat: boolean; live: boolean }
  yesterday: string
}

const TEMPLATE_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  approved: { label: 'Plantilla aprobada', tone: 'success' },
  pending: { label: 'Plantilla pendiente de aprobación', tone: 'warning' },
  submitted: { label: 'Plantilla en revisión', tone: 'warning' },
  draft: { label: 'Plantilla en borrador', tone: 'warning' },
  rejected: { label: 'Plantilla rechazada', tone: 'danger' },
}

/** La plantilla de Superchat creada para estos reportes (`reporte_ventas_aliado`, VITE_SUPERCHAT_TEMPLATE_CUSTOM_REPORT): un reporte nuevo arranca con ella. */
export const DEFAULT_TEMPLATE_ID: string = import.meta.env.VITE_SUPERCHAT_TEMPLATE_CUSTOM_REPORT ?? ''

/**
 * El texto de la plantilla de WhatsApp que usan estos reportes (se crea una vez en Superchat y sirve para todos).
 * `{{2}}` es el NOMBRE del reporte tal como lo escribió el administrador («Ventas de Parasail · Marine Parasail»), no el producto: por eso va entre
 * comillas y no dentro de una frase como «lo que vendió Parasail Cartagena de …», que con un nombre libre se leería mal.
 * No invita a responder: es un reporte, no una conversación, y quien lo recibe no tiene por qué escribirle a ese número.
 * Es corto a propósito, pero no más: con tres variables, WhatsApp rechaza un cuerpo con muy poco texto fijo.
 */
export const TEMPLATE_BODY = `¡Hola {{1}}! 🪂 Ya salió tu reporte «{{2}}», con corte al {{3}}.

Va en el PDF adjunto. Mensaje automático.`

/* ------------------------------------------------------------------ Editor ------------------------------------------------------------------ */

type Draft = Pick<ReportRow, 'name' | 'products' | 'blocks' | 'money' | 'send_hour' | 'weekdays' | 'template_id' | 'live_link'>
/** Un contacto escrito en el formulario de un reporte nuevo (aún sin guardar). */
interface NewContact { name: string; phone: string }
const EMPTY_CONTACT: NewContact = { name: '', phone: '' }
const contactReady = (c: NewContact) => c.name.trim().length >= 2 && c.phone.replace(/\D/g, '').length >= 8
const contactBlank = (c: NewContact) => !c.name.trim() && !c.phone.trim()

const NEW: Draft = { name: '', products: ['parasail'], blocks: ['yesterday', 'month', 'by_day', 'upcoming'], money: 'none', send_hour: 7, weekdays: [1, 2, 3, 4, 5, 6, 7], template_id: '', live_link: false }

/** Una opción que se marca y desmarca (producto, bloque, día). */
function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={cx(
        'inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-extrabold transition duration-150 active:scale-[0.97]',
        on ? 'bg-navy text-white shadow-sm' : 'bg-white text-navy ring-2 ring-inset ring-navy/15 hover:ring-navy/40',
      )}
    >
      {on && <Check className="size-4" aria-hidden />}
      {children}
    </button>
  )
}

function Editor({ report, lastTemplate, liveReady, onClose, onDone }: { report: ReportRow | null; lastTemplate: string; liveReady: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Draft>(() => (report ? { name: report.name, products: report.products, blocks: report.blocks, money: report.money, send_hour: report.send_hour, weekdays: report.weekdays, template_id: report.template_id, live_link: report.live_link } : { ...NEW, template_id: lastTemplate }))
  const [contacts, setContacts] = useState<NewContact[]>([{ ...EMPTY_CONTACT }])
  const setContact = (i: number, c: Partial<NewContact>) => setContacts(contacts.map((x, j) => (j === i ? { ...x, ...c } : x)))
  const all = f.products.length === 0
  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const setBlocks = (b: Block) => {
    let next = toggle(f.blocks, b)
    // La ocupación va dentro de las próximas salidas: sin ellas no hay dónde mostrarla.
    if (!next.includes('upcoming')) next = next.filter((x) => x !== 'occupancy')
    setF({ ...f, blocks: BLOCKS.filter((x) => next.includes(x)) })
  }
  const save = useAction(async () => {
    const body = { ...f, name: f.name.trim(), template_id: f.template_id.trim() }
    if (report) await api.post(`custom-reports/${report.id}`, body)
    else await api.post('custom-reports', { ...body, recipients: contacts.filter((c) => !contactBlank(c)).map((c) => ({ name: c.name.trim(), phone: c.phone.trim() })) })
    onDone()
    onClose()
  })
  const filled = contacts.filter((c) => !contactBlank(c))
  const contactsProblem = report ? null : !filled.length ? 'Agrega al menos un contacto que reciba el reporte.' : filled.some((c) => !contactReady(c)) ? 'Completa el nombre y el número de WhatsApp de cada contacto.' : null
  const problem = f.name.trim().length < 2 ? 'Ponle un nombre al reporte.' : !f.blocks.length ? 'Elige al menos una cosa que lleve el reporte.' : !f.weekdays.length ? 'Elige al menos un día de envío.' : contactsProblem

  return (
    <Modal title={report ? `Editar · ${report.name}` : 'Nuevo reporte'} onClose={onClose} wide>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!problem) void save.run() }}>
        <Field label="Nombre del reporte" hint="Es el título del PDF y sale en el mensaje de WhatsApp.">
          {(id) => <TextInput id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} required autoFocus={!report} autoComplete="off" placeholder="Ventas de Parasail · Marine Parasail" />}
        </Field>

        <fieldset>
          <legend className="mb-1.5 text-xs font-bold text-ink">Productos</legend>
          <div className="flex flex-wrap gap-2">
            <Chip on={all} onClick={() => setF({ ...f, products: [] })}>Todos</Chip>
            {PRODUCTS.map((p) => (
              <Chip key={p} on={f.products.includes(p)} onClick={() => setF({ ...f, products: PRODUCTS.filter((x) => toggle(f.products, p).includes(x)) })}>{PRODUCT_NAME[p]}</Chip>
            ))}
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-600">Solo ventas de Parasail Cartagena (web y asesores) de: <b className="text-navy">{productsLabel(f.products)}</b>.</p>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-xs font-bold text-ink">Qué lleva</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {BLOCKS.map((b) => {
              const on = f.blocks.includes(b)
              const locked = b === 'occupancy' && !f.blocks.includes('upcoming')
              return (
                <label key={b} className={cx('flex items-start gap-3 rounded-2xl border-2 p-3 text-sm transition', on ? 'border-navy/40 bg-sea-50' : 'border-slate-200 bg-white', locked && 'opacity-50')}>
                  <input type="checkbox" className="mt-0.5 size-4" checked={on} disabled={locked} onChange={() => setBlocks(b)} />
                  <span><b className="text-ink">{BLOCK_INFO[b].label}</b><span className="mt-0.5 block text-xs text-slate-600">{BLOCK_INFO[b].help}</span></span>
                </label>
              )
            })}
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-600">Nunca lleva de dónde salieron las ventas ni datos de los clientes.</p>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-xs font-bold text-ink">Valores</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(MONEY_INFO) as Money[]).map((m) => (
              <label key={m} className={cx('flex items-start gap-3 rounded-2xl border-2 p-3 text-sm transition', f.money === m ? 'border-navy/40 bg-sea-50' : 'border-slate-200 bg-white')}>
                <input type="radio" name="money" className="mt-0.5 size-4" checked={f.money === m} onChange={() => setF({ ...f, money: m })} />
                <span><b className="text-ink">{MONEY_INFO[m].label}</b><span className="mt-0.5 block text-xs text-slate-600">{MONEY_INFO[m].help}</span></span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-xs font-bold text-ink">Cuándo sale</legend>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Días de envío">
              {WEEKDAYS.map((d) => (
                <Chip key={d.n} on={f.weekdays.includes(d.n)} label={d.long} onClick={() => setF({ ...f, weekdays: toggle(f.weekdays, d.n).sort((a, b) => a - b) })}>{d.short}</Chip>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-ink">
              <span>Hora</span>
              <Select value={f.send_hour} onChange={(e) => setF({ ...f, send_hour: Number(e.target.value) })} className="!w-36" aria-label="Hora de envío">
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </Select>
            </label>
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-600">{f.weekdays.length ? `${weekdaysLabel(f.weekdays)}, a las ${hourLabel(f.send_hour)} (hora de Colombia). Informa el día anterior.` : 'Elige al menos un día.'}</p>
        </fieldset>

        {!report && (
          <fieldset className="rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
            {/* La leyenda va dentro del recuadro (no montada sobre el borde, que es como la pinta el navegador por defecto). */}
            <legend className="float-left mb-1.5 flex w-full items-center gap-1.5 text-xs font-bold text-ink"><Users className="size-3.5 shrink-0" aria-hidden /> A quién se lo envías <span className="text-rose-700">(obligatorio)</span></legend>
            <p className="clear-left mb-2 text-xs font-medium text-slate-600">Recibe el PDF por WhatsApp con un saludo por su nombre. Colombia: el número tal cual (300 123 4567); otro país: con + e indicativo.</p>
            <ul className="space-y-2" aria-label="Contactos del reporte nuevo">
              {contacts.map((c, i) => (
                <li key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <Field label={`Nombre del contacto ${i + 1}`}>
                    {(id) => <TextInput id={id} value={c.name} onChange={(e) => setContact(i, { name: e.target.value })} maxLength={80} autoComplete="off" placeholder="Ana" />}
                  </Field>
                  <Field label={`WhatsApp del contacto ${i + 1}`}>
                    {(id) => <TextInput id={id} type="tel" inputMode="tel" value={c.phone} onChange={(e) => setContact(i, { phone: e.target.value })} autoComplete="off" placeholder="300 123 4567" />}
                  </Field>
                  {contacts.length > 1 ? (
                    <button type="button" onClick={() => setContacts(contacts.filter((_, j) => j !== i))} aria-label={`Quitar el contacto ${i + 1}`} className="grid size-10 place-items-center rounded-full text-rose-700 transition hover:bg-rose-50">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  ) : <span className="hidden sm:block sm:w-10" aria-hidden />}
                </li>
              ))}
            </ul>
            {contacts.length < 30 && <div className="mt-2"><Button small onClick={() => setContacts([...contacts, { ...EMPTY_CONTACT }])}><Plus className="size-4" aria-hidden /> Agregar contacto</Button></div>}
          </fieldset>
        )}

        <Field label="Plantilla de Superchat" hint="El ID que empieza por tn_ (ya viene puesto). Hasta que Meta la apruebe, el reporte se arma y se ve, pero no se envía.">
          {(id) => <TextInput id={id} value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })} className="font-mono text-xs" autoComplete="off" placeholder="tn_…" />}
        </Field>

        <div className={cx('flex items-start justify-between gap-3 rounded-2xl p-3 ring-2', f.live_link ? 'bg-palm/20 ring-palm/60' : 'bg-cream/60 ring-navy/10')}>
          <span className="text-sm text-slate-700">
            <b className="flex items-center gap-1.5 text-navy"><Link2 className="size-4" aria-hidden /> Enlace en vivo</b>
            <span className="mt-0.5 block text-xs">El PDF trae un botón «Ver en vivo» con la página privada de cada contacto: estos datos al día, sin usuario ni contraseña.</span>
            {!liveReady && <span className="mt-1 block text-xs font-bold text-amber-700">Falta el dominio del sitio (SITE_URL en Vercel): sin él el botón no aparece.</span>}
          </span>
          <Switch checked={f.live_link} onChange={(v) => setF({ ...f, live_link: v })} label={f.live_link ? 'Apagar el enlace en vivo' : 'Encender el enlace en vivo'} />
        </div>

        {problem && <p className="text-xs font-semibold text-amber-700">{problem}</p>}
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.busy} disabled={!!problem}>{report ? 'Guardar' : 'Crear reporte'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ Contactos ------------------------------------------------------------------ */

function ContactRow({ c, canSend, onChanged }: { c: Contact; canSend: boolean; onChanged: () => void }) {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const toggle = useAction(async (active: boolean) => {
    await api.post(`custom-report-recipients/${c.id}`, { active })
    onChanged()
  })
  const remove = useAction(async () => {
    if (!window.confirm(`¿Quitar a ${c.name} (${prettyPhone(c.phone)}) de este reporte?`)) return
    await api.post(`custom-report-recipients/${c.id}/delete`)
    onChanged()
  })
  const test = useAction(async () => {
    setNote(null)
    const res = await api.post<Outcome>(`custom-report-recipients/${c.id}/test`)
    const s = res.sent?.[0]
    setNote(s?.ok ? { ok: true, text: `Listo: Superchat aceptó el reporte de prueba para ${c.name}.` } : { ok: false, text: `Superchat rechazó el envío (${s?.reason ?? 'error'}). ${s?.detail ?? ''}` })
    onChanged()
  })
  const relink = useAction(async () => {
    if (!window.confirm(`¿Renovar el enlace en vivo de ${c.name}? El enlace que ya tiene deja de abrir; el nuevo le llega en el próximo PDF.`)) return
    await api.post(`custom-report-recipients/${c.id}/relink`)
    onChanged()
  })
  const copy = () => {
    if (!c.live_url) return
    void navigator.clipboard?.writeText(c.live_url).then(() => setNote({ ok: true, text: `Enlace en vivo de ${c.name} copiado.` }), () => setNote({ ok: false, text: 'No se pudo copiar el enlace.' }))
  }
  return (
    <li className={cx('space-y-2 py-2.5', !c.active && 'opacity-70')}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="font-extrabold text-navy">{c.name}</p>
          <p className="text-sm tabular-nums text-slate-600">{prettyPhone(c.phone)}{!c.active && <> · <span className="font-bold">pausado</span></>}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Switch checked={c.active} busy={toggle.busy} onChange={(v) => void toggle.run(v)} label={`${c.active ? 'Pausar' : 'Reactivar'} a ${c.name}`} />
          <Button small busy={test.busy} disabled={!canSend} onClick={() => void test.run()} aria-label={`Enviar el reporte de prueba a ${c.name}`}><Send className="size-4" aria-hidden /> Probar</Button>
          {c.live_url && <Button small className="max-sm:px-2.5" onClick={copy} aria-label={`Copiar el enlace en vivo de ${c.name}`}><Copy className="size-4" aria-hidden /><span className="hidden sm:inline">Copiar enlace</span></Button>}
          {c.live_url && <Button small variant="ghost" busy={relink.busy} onClick={() => void relink.run()} aria-label={`Renovar el enlace en vivo de ${c.name}`}><RefreshCw className="size-4" aria-hidden /></Button>}
          <button type="button" disabled={remove.busy} onClick={() => void remove.run()} aria-label={`Quitar a ${c.name}`} className="grid size-9 place-items-center rounded-full text-rose-700 transition hover:bg-rose-50 disabled:opacity-50">
            <Trash2 className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      {(toggle.error || remove.error || test.error || relink.error) && <Notice tone="danger">{toggle.error ?? remove.error ?? test.error ?? relink.error}</Notice>}
      {note && <Notice tone={note.ok ? 'success' : 'danger'}>{note.text}</Notice>}
    </li>
  )
}

function AddContact({ reportId, onDone }: { reportId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const add = useAction(async () => {
    await api.post(`custom-reports/${reportId}/recipients`, { name, phone })
    setName('')
    setPhone('')
    setOpen(false)
    onDone()
  })
  if (!open) return <Button small onClick={() => setOpen(true)}><Plus className="size-4" aria-hidden /> Agregar contacto</Button>
  return (
    <form className="space-y-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10" onSubmit={(e) => { e.preventDefault(); void add.run() }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Nombre" hint="Así lo saluda el mensaje.">{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoFocus autoComplete="off" />}</Field>
        <Field label="Número de WhatsApp" hint="Otro país: con + e indicativo.">{(id) => <TextInput id={id} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="300 123 4567" autoComplete="off" />}</Field>
      </div>
      {add.error && <Notice tone="danger">{add.error}</Notice>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button small onClick={() => setOpen(false)}>Cancelar</Button>
        <Button small type="submit" variant="primary" busy={add.busy}><Plus className="size-4" aria-hidden /> Agregar</Button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ Una tarjeta por reporte ------------------------------------------------------------------ */

/** «Qué diría hoy»: los mismos números del PDF, sin abrirlo. */
function Preview({ id }: { id: string }) {
  const q = useQuery<CustomData>(`custom-reports/${id}/preview`)
  if (q.loading) return <Loading rows={2} />
  if (q.error && !q.data) return <ErrorState message={q.error.message} onRetry={q.reload} />
  if (!q.data) return null
  const v = customView(q.data)
  const cell = (k: string, val: string) => (
    <div className="min-w-0 rounded-2xl bg-white p-2.5 ring-2 ring-navy/10">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-navy/60">{k}</p>
      <p className="truncate font-brand text-xl tabular-nums text-navy">{val}</p>
    </div>
  )
  return (
    <div className="space-y-2">
      <p className="text-sm font-extrabold text-navy">{v.headline.title}</p>
      <p className="text-xs font-medium text-slate-600">{v.headline.lines.join(' ')}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cell('Ventas de ayer', num(v.yesterday.sales))}
        {cell('Pasajeros de ayer', num(v.yesterday.people))}
        {cell('Pasajeros del mes', num(v.month.people))}
        {v.moneyLabel && v.month.value !== null ? cell(`${v.moneyLabel} del mes`, money(v.month.value)) : cell('Próximas salidas', num(v.upcomingTotals.departures))}
      </div>
      {v.valueMissing > 0 && (
        <Notice tone="warning"><b>{num(v.valueMissing)} {v.valueMissing === 1 ? 'venta del mes no tiene' : 'ventas del mes no tienen'} valor a pagar</b>: falta el valor neto del proveedor en Productos. En el reporte cuentan como $ 0.</Notice>
      )}
    </div>
  )
}

function ReportCard({ r, data, onEdit, onChanged }: { r: ReportRow; data: ListData; onEdit: () => void; onChanged: () => void }) {
  const [peek, setPeek] = useState(false)
  const [sent, setSent] = useState<Outcome | null>(null)
  const active = r.recipients.filter((c) => c.active)
  const t = r.template_id ? data.templates[r.template_id] : undefined
  const status = !r.template_id ? null : !t ? null : 'error' in t ? { label: 'No se pudo leer la plantilla', tone: 'warning' as const } : TEMPLATE_STATUS[t.status ?? ''] ?? { label: t.status ?? 'Plantilla sin estado', tone: 'neutral' as const }
  const canSend = data.ready.superchat && !!r.template_id
  const toggle = useAction(async (enabled: boolean) => {
    await api.post(`custom-reports/${r.id}`, { enabled })
    onChanged()
  })
  const send = useAction(async () => {
    if (!window.confirm(`¿Enviar ahora «${r.name}» (lo de ayer, ${shortDay(data.yesterday)}) a ${active.length === 1 ? active[0]!.name : `los ${active.length} contactos activos`}?`)) return
    setSent(await api.post<Outcome>(`custom-reports/${r.id}/send`))
    onChanged()
  })
  const remove = useAction(async () => {
    if (!window.confirm(`¿Borrar el reporte «${r.name}» con sus ${r.recipients.length} contactos? No se puede deshacer.`)) return
    await api.post(`custom-reports/${r.id}/delete`)
    onChanged()
  })
  // El resultado de un envío se ve al momento y se puede cerrar. Lo guardado de envíos anteriores solo vuelve a salir si algo falló.
  const saved = r.last_result && (r.last_result.error || r.last_result.sent?.some((x) => !x.ok)) ? r.last_result : null
  const last = sent ?? saved
  const chip = (icon: ReactNode, text: string) => <span className="inline-flex items-center gap-1.5 rounded-full bg-cream px-2.5 py-1 text-xs font-extrabold text-navy ring-1 ring-navy/15">{icon}{text}</span>

  return (
    <Panel
      title={r.name}
      icon={FileText}
      action={
        <span className="flex items-center gap-2 text-xs font-extrabold text-navy">
          {r.enabled ? 'Encendido' : 'Apagado'}
          <Switch checked={r.enabled} busy={toggle.busy} onChange={(v) => void toggle.run(v)} label={`${r.enabled ? 'Apagar' : 'Encender'} el envío de ${r.name}`} />
        </span>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {chip(<Sparkles className="size-3.5" aria-hidden />, productsLabel(r.products))}
          {chip(<CalendarClock className="size-3.5" aria-hidden />, `${weekdaysLabel(r.weekdays)} · ${hourLabel(r.send_hour)}`)}
          {chip(<Wallet className="size-3.5" aria-hidden />, MONEY_INFO[r.money].label)}
          {chip(<SlidersHorizontal className="size-3.5" aria-hidden />, r.blocks.map((b) => BLOCK_INFO[b].label).join(' · '))}
          {r.live_link && chip(<Link2 className="size-3.5" aria-hidden />, 'Enlace en vivo')}
          {status?.tone === 'success' && <Badge tone="success">{status.label}</Badge>}
        </div>

        <div className="space-y-2">
          {!r.template_id && <Notice tone="info"><b>Falta la plantilla de WhatsApp.</b> Ya se puede ver y afinar; para que salga, pega su ID en «Editar» (está al final de la página).</Notice>}
          {status && status.tone !== 'success' && <Notice tone={status.tone === 'danger' ? 'danger' : 'warning'}><b>{status.label}.</b> Mientras no esté aprobada, WhatsApp no deja enviarla.</Notice>}
          {r.enabled && active.length === 0 && <Notice tone="warning">Está encendido pero no tiene contactos activos: no le llega a nadie.</Notice>}
          {toggle.error && <Notice tone="danger">{toggle.error}</Notice>}
        </div>

        <div>
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-navy/70"><Users className="size-3.5" aria-hidden /> Quién lo recibe ({num(active.length)} de {num(r.recipients.length)})</p>
          {r.recipients.length > 0 && <ul className="divide-y-2 divide-navy/5" aria-label={`Contactos de ${r.name}`}>{r.recipients.map((c) => <ContactRow key={c.id} c={c} canSend={canSend} onChanged={onChanged} />)}</ul>}
          <div className="mt-2"><AddContact reportId={r.id} onDone={onChanged} /></div>
        </div>

        {/* La acción principal primero; en el celular, en dos columnas iguales. «Eliminar» queda aparte, al final. */}
        <div className="grid grid-cols-2 gap-2 border-t-2 border-navy/5 pt-3 sm:flex sm:flex-wrap sm:items-center">
          <Button small variant="primary" className="col-span-2" busy={send.busy} disabled={!canSend || active.length === 0} onClick={() => void send.run()}><Send className="size-4" aria-hidden /> Enviar ahora</Button>
          <Button small onClick={onEdit} aria-label={`Editar ${r.name}`}><Pencil className="size-4" aria-hidden /> Editar</Button>
          <a href={`/api/admin/custom-reports/${r.id}/pdf?day=${data.yesterday}`} target="_blank" rel="noopener" className={LINK_BTN}>
            <FileText className="size-4" aria-hidden /> PDF de ayer
          </a>
          <Button small onClick={() => setPeek((v) => !v)} aria-expanded={peek}><Eye className="size-4" aria-hidden /> {peek ? 'Ocultar' : 'Vista previa'}</Button>
          <button type="button" disabled={remove.busy} onClick={() => void remove.run()} className="inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50 sm:ml-auto" aria-label={`Eliminar ${r.name}`}>
            <Trash2 className="size-4" aria-hidden /> Eliminar
          </button>
        </div>
        {(send.error || remove.error) && <Notice tone="danger">{send.error ?? remove.error}</Notice>}
        {peek && <div className="rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10"><Preview id={r.id} /></div>}

        {last && (
          <div className="relative space-y-1 rounded-2xl bg-cream/50 p-3 text-xs text-slate-600 ring-2 ring-navy/10">
            {sent && <button type="button" onClick={() => setSent(null)} aria-label="Cerrar el resultado del envío" className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-full text-slate-500 transition hover:bg-navy/10 hover:text-navy"><X className="size-4" aria-hidden /></button>}
            <p className={`font-extrabold text-navy ${sent ? 'pr-8' : ''}`}>Último envío: {stamp(last.at)} · reporte del {shortDay(last.day)}{last.sent ? <> · {last.sent.filter((x) => x.ok).length} de {last.sent.length} aceptados por Superchat</> : null}</p>
            {last.error && <p className="text-rose-700">No se pudo enviar ({last.error}).</p>}
            {last.sent && (
              <ul className="space-y-0.5">
                {last.sent.map((x, i) => <li key={i} className={x.ok ? 'text-emerald-700' : 'text-rose-700'}>{x.name} ({x.to}): {x.ok ? 'aceptado' : `rechazado (${x.reason ?? 'error'}${x.detail ? ` · ${x.detail}` : ''})`}</li>)}
              </ul>
            )}
          </div>
        )}
      </div>
    </Panel>
  )
}

/* ------------------------------------------------------------------ La plantilla ------------------------------------------------------------------ */

function TemplateHelp() {
  const [copied, setCopied] = useState(false)
  const copy = () => void navigator.clipboard?.writeText(TEMPLATE_BODY).then(() => setCopied(true), () => setCopied(false))
  const row = (k: string, v: ReactNode) => <p className="text-sm text-slate-700"><b className="text-navy">{k}:</b> {v}</p>
  return (
    <Panel title="La plantilla de WhatsApp" icon={MessageCircle}>
      <div className="space-y-3">
        <p className="text-sm text-slate-700">Se crea <b>una sola vez</b> en Superchat y sirve para todos estos reportes: el mensaje no dice qué trae el PDF, así que cambiarlos no pide otra aprobación.</p>
        <div className="grid gap-1 sm:grid-cols-2">
          {row('Nombre', <code className="font-mono text-xs">reporte_ventas_aliado</code>)}
          {row('Categoría', 'Utilidad')}
          {row('Idioma', 'Español')}
          {row('Encabezado', 'Documento (PDF)')}
          {row('Pie', 'Parasail Cartagena · Reporte automático')}
          {row('Botones', 'Ninguno')}
        </div>
        <div className="rounded-2xl bg-cream/60 p-3 ring-2 ring-navy/10">
          <p className="mb-1 text-xs font-extrabold uppercase tracking-wide text-navy/70">Cuerpo</p>
          <pre className="whitespace-pre-wrap font-sans text-sm text-navy">{TEMPLATE_BODY}</pre>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button small onClick={copy}><Copy className="size-4" aria-hidden /> Copiar texto</Button>
            {copied && <span role="status" className="text-xs font-bold text-emerald-700">Copiado.</span>}
          </div>
        </div>
        <p className="text-xs font-medium text-slate-600">Las tres variables las llena el sistema: <b>{'{{1}}'}</b> el nombre del contacto, <b>{'{{2}}'}</b> el nombre del reporte y <b>{'{{3}}'}</b> la fecha. Ejemplos para la revisión: «el contacto del proveedor», «Ventas de Parasail · el dueño», «dom 8 nov». Ya está creada en Superchat: su ID es <code className="font-mono">{DEFAULT_TEMPLATE_ID}</code> y un reporte nuevo lo trae puesto.</p>
      </div>
    </Panel>
  )
}

/* ------------------------------------------------------------------ La pantalla ------------------------------------------------------------------ */

export default function CustomReports() {
  const q = useQuery<ListData>('custom-reports')
  const [edit, setEdit] = useState<ReportRow | 'new' | null>(null)
  const close = useCallback(() => setEdit(null), [])
  const d = q.data
  if (q.loading) return <Card pad={false}><Loading rows={4} /></Card>
  if (q.error && !d) {
    return q.error.code === 'migration_pending'
      ? <Notice tone="warning">Esta sección necesita una actualización de la base de datos que aún no se aplicó. En Supabase → <b>SQL Editor</b>, pega y ejecuta el archivo <code className="font-mono">docs/dashboard/aplicar-reportes-a-la-medida.sql</code> y recarga esta página.</Notice>
      : <Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card>
  }
  if (!d) return null
  // Un reporte nuevo arranca con la plantilla del más reciente (casi siempre es la misma para todos) o, si no hay, con la de estos reportes.
  const lastTemplate = [...d.reports].reverse().find((r) => r.template_id)?.template_id ?? DEFAULT_TEMPLATE_ID
  return (
    <div className="space-y-4">
      <section aria-label="Reportes a la medida" className="waves waves-navy relative overflow-hidden rounded-[1.75rem] bg-navy p-4 text-cream shadow-card sm:p-6">
        <Mascot name="paracaidas" motion="bob" className="absolute -bottom-1 right-3 w-20 sm:right-6 sm:w-32" rotate={3} />
        <span className="ribbon ribbon-sun inline-flex items-center gap-1.5 !px-6 !py-1 text-sm"><SlidersHorizontal className="size-4" aria-hidden /> A tu medida</span>
        <p className="mt-3 max-w-[calc(100%-5rem)] font-brand text-2xl leading-tight text-white sm:max-w-xl sm:text-3xl">Un reporte de ventas para cada aliado</p>
        <p className="mt-1 max-w-[calc(100%-5rem)] text-sm font-bold text-cream/80 sm:max-w-xl">Tú eliges productos, contenido, valores, horario y contactos. Solo ventas de Parasail Cartagena, sin decir de dónde salieron ni quién compró.</p>
        <button type="button" onClick={() => setEdit('new')} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-navy bg-sand px-5 text-sm font-extrabold text-navy shadow-sm transition hover:-translate-y-px active:translate-y-0.5 active:shadow-none">
          <Plus className="size-4" aria-hidden /> Nuevo reporte
        </button>
      </section>

      {!d.ready.superchat && <Notice tone="danger"><b>Los reportes no pueden salir:</b> falta configurar Superchat (SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel).</Notice>}

      {d.reports.length === 0 ? (
        <Panel>
          <div className="px-2 py-6 text-center">
            <p className="font-brand text-xl text-navy">Todavía no hay reportes</p>
            <p className="mx-auto mt-1 max-w-md text-sm font-medium text-slate-600">Por ejemplo: «Ventas de Parasail · Marine Parasail», solo parasail, sin valores, todos los días a las 7:00 a. m.</p>
            <div className="mt-3"><Button variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> Crear el primero</Button></div>
          </div>
        </Panel>
      ) : (
        d.reports.map((r) => <ReportCard key={r.id} r={r} data={d} onEdit={() => setEdit(r)} onChanged={q.reload} />)
      )}

      <TemplateHelp />
      {edit && <Editor report={edit === 'new' ? null : edit} lastTemplate={lastTemplate} liveReady={d.ready.live} onClose={close} onDone={q.reload} />}
    </div>
  )
}
