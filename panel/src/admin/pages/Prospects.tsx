import { useMemo, useState } from 'react'
import { CustomerName } from '../customers/CustomerDrawer'
import { DateField } from '../../components/DateField'
import { BellRing, CalendarClock, CalendarDays, Check, CheckCircle2, FileText, Hand, MessageCircle, NotebookPen, Pencil, Send, ShoppingBag, Sparkles, ThumbsDown, Trophy, UserRound } from 'lucide-react'
import { renderTemplate } from '../../lib/campaigns'
import { fillProspectVariables, prospectSources, SOURCE_LABEL } from '../../lib/prospectTemplate'
import { adminState, quoteCode, type AdminState } from '../../lib/quotes'
import { suggestRecontact } from '../../lib/recontact'
import { api, type Page } from '../api'
import { ChatLink } from '../ChatLink'
import type { TemplateView } from '../campaigns/types'
import { useAdmin } from '../context'
import { useAction, useDebounced, usePage, useQuery } from '../hooks'
import { ModalFooter } from '../Actions'
import { LOST_REASON } from '../labels'
import { quotePrefillOf, refOf, salePrefillOf, setSalePrefill } from '../prospectSale'
import { AiSuggest, AiSuggestButton } from '../ai/AiSuggest'
import { setQuotePrefill } from '../quotes/model'
import type { Product } from './NewSale'
import { addDays, day, daysFromToday, relativeDay, stamp, todayIso } from '../format'
import { Badge, Button, Card, DataTable, DateInWords, Empty, ErrorState, Field, FilterBar, Loading, Modal, Notice, PageTitle, Pagination, RefreshButton, SearchInput, Segmented, Select, TextArea, TextInput, cx, type Col } from '../ui'

export interface Prospect {
  id: string; created_at: string; status: 'open' | 'won' | 'lost'
  holder_name: string; holder_phone: string; wa_username: string | null; first_name?: string | null; last_name?: string | null; document?: string | null; plan: string; plan_date: string | null; pax: number | null; notes: string | null
  followup_date: string; note: string | null; followups: number; last_contact_at: string | null; closed_at: string | null; booking_id: string | null
  /** El día del recordatorio el servidor envía la plantilla de WhatsApp al cliente. */
  auto_remind?: boolean; reminder_sent_at?: string | null
  /** Id del handle de WhatsApp en Superchat (`ch_…`): permite enviar plantillas aunque no se vea el número. */
  wa_handle_id?: string | null
  /** Última plantilla enviada desde el panel. */
  last_template_name?: string | null; last_template_at?: string | null
  /** Cotizaciones hechas desde este potencial (Vender → Cotizar). */
  quotes?: ProspectQuote[]
  /** Por qué se perdió (al marcarlo «Perdido»). */
  lost_reason?: string | null
  /** Quién lo atiende: el primero del equipo que lo atendió (o a quien el administrador se lo pasó). Null = «por tomar». */
  owner_id?: string | null; owner_at?: string | null
  /** Nombre del dueño (lo trae «Hoy»; en Potenciales se completa con la lista del equipo). */
  owner_name?: string | null
}

/** Una persona del equipo comercial (GET team). */
export interface TeamMember { id: string; name: string; role: 'admin' | 'advisor' }

/** Cotización enlazada al potencial, lo justo para la tarjeta. */
export interface ProspectQuote {
  id: string; number: number; status: 'open' | 'sold' | 'cancelled'; created_at: string
  sent_at: string | null; first_viewed_at: string | null; views: number; valid_until: string; online_paid_cop: number | null
}

const QUOTE_STATE: Record<AdminState, string> = { open: '', viewed: 'la abrió', expired: 'vencida', paid: 'pagó en línea', sold: 'vendida', cancelled: 'anulada' }

/** «COT-0007 · enviada, sin abrir» / «la abrió 3 veces» / «vendida»… */
export function quoteLine(q: ProspectQuote, today: string = todayIso()): string {
  const st = adminState(q, today)
  const text = st === 'open' ? (q.sent_at ? 'enviada, sin abrir' : 'sin enviar') : st === 'viewed' && q.views > 1 ? `la abrió ${q.views} veces` : QUOTE_STATE[st]
  return `${quoteCode(q.number)} · ${text}`
}

const TABS = [
  { id: 'open', label: 'Agenda', icon: CalendarDays },
  { id: 'won', label: 'Vendidos', icon: Trophy },
  { id: 'lost', label: 'Perdidos', icon: ThumbsDown },
] as const

/** Grupo de la agenda según el día del próximo seguimiento: atrasados, hoy, mañana, cada día de esta semana y «más adelante». */
export function agendaKey(followup: string, today: string = todayIso()): string {
  const n = daysFromToday(followup, today)
  if (n < 0) return 'late'
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n <= 6) return followup.slice(0, 10)
  return 'later'
}
const keyLabel = (k: string): string => ({ late: 'Atrasados', today: 'Hoy', tomorrow: 'Mañana', later: 'Más adelante' })[k] ?? day(k, false)

/** Los 7 próximos días como «calendario» de la semana (con atrasados al inicio y «más adelante» al final). */
const weekKeys = (today: string): string[] => ['late', 'today', 'tomorrow', ...[2, 3, 4, 5, 6].map((n) => addDays(today, n)), 'later']

/** Formulario «Ya le escribí»: registra el seguimiento y agenda el próximo (atajos: mañana, 3 días, 1 semana). */
function FollowupForm({ p, onDone, onCancel }: { p: Prospect; onDone: () => void; onCancel: () => void }) {
  const today = todayIso()
  const [next, setNext] = useState(addDays(today, 1))
  const [note, setNote] = useState(p.note ?? '')
  const save = useAction(async () => {
    await api.rpc('prospect_followup', { p_id: p.id, p_next: next, p_note: note.trim() })
    onDone()
  })
  const quick = [
    { label: 'Mañana', d: 1 },
    { label: 'En 3 días', d: 3 },
    { label: 'En 1 semana', d: 7 },
  ]
  return (
    <div className="mt-3 space-y-2 rounded-2xl bg-sea-50 p-3 ring-1 ring-sea/30">
      <p className="text-sm font-bold text-deep">¿Cuándo le vuelves a escribir?</p>
      <div className="flex flex-wrap gap-1.5">
        {quick.map((q) => {
          const v = addDays(today, q.d)
          return (
            <button key={q.d} type="button" onClick={() => setNext(v)} aria-pressed={next === v} className={cx('min-h-9 rounded-full px-3 text-sm font-bold ring-1 ring-inset', next === v ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25')}>
              {q.label}
            </button>
          )
        })}
        <div className="w-48">
          <DateField id="prospect-next" ariaLabel="Otra fecha de seguimiento" value={next} min={today} onChange={(v) => v && setNext(v)} placeholder="Otra fecha" />
        </div>
      </div>
      <DateInWords iso={next} />
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-ink">Nota (opcional)</span>
        <TextArea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Qué te dijo, qué le enviaste…" />
      </label>
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button small variant="primary" busy={save.busy} onClick={() => void save.run()}>
          <Check className="size-4" aria-hidden /> Guardar seguimiento
        </Button>
        <Button small variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  )
}

/**
 * «Recordar el día»: el asesor elige la fecha en que quiere escribirle al cliente (el cliente suele viajar semanas después) y si ese día el
 * sistema le envía solo la plantilla de WhatsApp. Si el cliente dio su fecha de viaje, el recordatorio no puede ser después.
 */
function ReminderForm({ p, onDone, onCancel, autoDefault, title = '¿Qué día quieres escribirle?' }: { p: Prospect; onDone: () => void; onCancel: () => void; autoDefault?: boolean; title?: string }) {
  const today = todayIso()
  const trip = p.plan_date
  const [date, setDate] = useState(p.followup_date >= today && (!trip || p.followup_date <= trip) ? p.followup_date : addDays(today, 1))
  const [auto, setAuto] = useState(autoDefault ?? p.auto_remind ?? true)
  const save = useAction(async () => {
    await api.rpc('set_prospect_reminder', { p_id: p.id, p_date: date, p_auto: auto })
    onDone()
  })
  // Atajos útiles: la víspera, una semana y un mes antes del viaje (solo los que quedan entre hoy y el viaje).
  const quick = trip
    ? [
        { label: 'El día antes', d: addDays(trip, -1) },
        { label: '1 semana antes', d: addDays(trip, -7) },
        { label: '1 mes antes', d: addDays(trip, -30) },
      ].filter((q) => q.d >= today)
    : [
        { label: 'Mañana', d: addDays(today, 1) },
        { label: 'En 1 semana', d: addDays(today, 7) },
        { label: 'En 1 mes', d: addDays(today, 30) },
      ]
  return (
    <div className="mt-3 space-y-2 rounded-2xl bg-sun/20 p-3 ring-1 ring-sun/50">
      <p className="text-sm font-bold text-ink">{title}</p>
      {trip && <p className="text-xs text-slate-600">Su experiencia es el <b>{day(trip, false)}</b>: el recordatorio tiene que ser antes.</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {quick.map((q) => (
          <button key={q.label} type="button" onClick={() => setDate(q.d)} aria-pressed={date === q.d} className={cx('min-h-9 rounded-full px-3 text-sm font-bold ring-1 ring-inset', date === q.d ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25')}>
            {q.label}
          </button>
        ))}
        <div className="w-48">
          <DateField id="prospect-reminder" ariaLabel="Día del recordatorio" value={date} min={today} max={trip ?? undefined} onChange={(v) => v && setDate(v)} placeholder="Otro día" />
        </div>
      </div>
      <DateInWords iso={date} />
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        <span>
          <b>Enviarle la plantilla por WhatsApp ese día</b>
          <span className="block text-xs text-slate-600">Sale a las 9:00 a. m. (hora de Colombia) y te llega el aviso «Hoy toca recordarle». Sin marcar, solo queda en la agenda.</span>
        </span>
      </label>
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button small variant="primary" busy={save.busy} onClick={() => void save.run()}>
          <BellRing className="size-4" aria-hidden /> Programar recordatorio
        </Button>
        <Button small variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  )
}

const TEMPLATE_KEY = 'parasail.prospectTemplate'
const readKey = (): string | null => {
  try {
    return localStorage.getItem(TEMPLATE_KEY)
  } catch {
    return null
  }
}
const saveKey = (id: string): void => {
  try {
    localStorage.setItem(TEMPLATE_KEY, id)
  } catch {
    /* sin almacenamiento: se vuelve a sugerir la de siempre */
  }
}

interface TemplatesRes {
  templates: TemplateView[]
  suggested: string | null
  error?: string
}

/**
 * «Enviar plantilla»: la plantilla elegida (la última que usó el asesor o la de recordatorio) con sus variables llenadas desde la ficha. Se ve
 * el mensaje tal como le llega al cliente; cualquier dato se puede corregir antes de enviar. Sale por Superchat, sin abrir WhatsApp.
 */
function SendTemplateForm({ p, onSent, onCancel }: { p: Prospect; onSent: (text: string) => void; onCancel: () => void }) {
  const res = useQuery<TemplatesRes>('prospect-templates')
  const list = useMemo(() => res.data?.templates ?? [], [res.data])
  const [picked, setId] = useState<string | null>(null)
  // Si el asesor no ha elegido: la última que usó, si no la de recordatorio de potenciales, si no la primera.
  const id = picked ?? [readKey(), res.data?.suggested].find((x) => x && list.some((t) => t.id === x)) ?? list[0]?.id ?? null
  const chosen = list.find((t) => t.id === id) ?? null
  // Lo que el asesor corrigió, por plantilla; lo demás sale de la ficha.
  const [edits, setEdits] = useState<Record<string, string[]>>({})
  const filled = useMemo(() => (chosen ? fillProspectVariables(chosen, p) : []), [chosen, p])
  const values = chosen ? (edits[chosen.id] ?? filled) : []
  const setValue = (i: number, v: string) => chosen && setEdits((all) => ({ ...all, [chosen.id]: values.map((x, j) => (j === i ? v : x)) }))
  const send = useAction(async () => {
    const r = await api.post<{ ok: boolean; reason: string | null; detail: string | null; text: string }>(`prospects/${p.id}/send`, { template_id: chosen!.id, variables: values })
    if (!r.ok) throw new Error(`Superchat no envió el mensaje (${r.reason ?? 'sin detalle'}). Revisa Auditoría → Errores de integración.`)
    saveKey(chosen!.id)
    onSent(r.text)
  })
  const sources = chosen ? prospectSources(chosen) : []
  const missing = values.some((v) => !v.trim())
  const to = p.holder_phone || (p.wa_handle_id ? `WhatsApp ${p.wa_username ?? ''}`.trim() : '')

  return (
    <div className="mt-3 space-y-2.5 rounded-2xl bg-sea-50 p-3 ring-1 ring-sea/30">
      <p className="text-sm font-bold text-deep">Enviar plantilla por WhatsApp {to && <span className="font-normal text-slate-600">· a {to}</span>}</p>
      {res.loading && <Loading rows={2} />}
      {res.error && <Notice tone="danger">{res.error.message}</Notice>}
      {res.data?.error && <Notice tone="warning">No se pudieron leer las plantillas de Superchat ({res.data.error}).</Notice>}
      {res.data && !list.length && !res.data.error && <Notice tone="warning">No hay plantillas aprobadas en Superchat.</Notice>}
      {list.length > 0 && (
        <Field label="Plantilla">
          {(fid) => (
            <Select id={fid} value={id ?? ''} onChange={(e) => setId(e.target.value)}>
              {list.map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.id === res.data?.suggested ? ' (recordatorio)' : ''} · {t.group === 'marketing' ? 'Marketing' : 'Utilidad'}</option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {chosen && (
        <>
          {values.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {values.map((v, i) => {
                const name = chosen.variables.find((x) => x.position === i + 1)?.display_name
                const src = sources[i]
                return (
                  <Field key={`${chosen.id}-${i}`} label={`{{${i + 1}}} ${name ?? (i >= chosen.positions.body ? 'Enlace del botón' : '')}`.trim()} hint={src ? `De la ficha: ${SOURCE_LABEL[src]}` : 'Escríbelo tú'}>
                    {(fid) => (
                      <TextInput id={fid} value={v} maxLength={200} onChange={(e) => setValue(i, e.target.value)} aria-invalid={!v.trim()} />
                    )}
                  </Field>
                )
              })}
            </div>
          )}
          <div className="rounded-2xl bg-white p-3 text-sm whitespace-pre-line text-slate-700 ring-1 ring-navy/10" aria-label="Vista previa del mensaje">
            {renderTemplate(chosen.body, values.map((v, i) => v.trim() || `{{${i + 1}}}`))}
          </div>
          {chosen.group === 'utility' && <Notice tone="warning">Es una plantilla de Utilidad: Meta puede rechazarla si el texto suena a promoción.</Notice>}
        </>
      )}
      {send.error && <Notice tone="danger">{send.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button small variant="primary" busy={send.busy} disabled={!chosen || missing} onClick={() => void send.run()}>
          <Send className="size-4" aria-hidden /> Enviar ahora
        </Button>
        <Button small variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  )
}

/** Campos de la ficha que se pueden editar (los mismos que acepta update_prospect). */
type EditForm = { holder_name: string; holder_phone: string; wa_username: string; plan_date: string; pax: string; notes: string; note: string; followup_date: string }
const formOf = (p: Prospect): EditForm => ({
  holder_name: p.holder_name, holder_phone: p.holder_phone, wa_username: p.wa_username ?? '', plan_date: p.plan_date ?? '', pax: p.pax ? String(p.pax) : '',
  notes: p.notes ?? '', note: p.note ?? '', followup_date: p.followup_date,
})

/**
 * Ficha del potencial, editable: nombre, contacto, fecha de la experiencia, pasajeros, notas y el día del recontacto. Al cambiar la fecha el
 * recontacto se vuelve a calcular (se puede cambiar a mano). Lo editado aquí se respeta aunque Superchat vuelva a avisar, salvo que en
 * Superchat cambien ese mismo dato.
 */
export function EditProspect({ p, onClose, onSaved }: { p: Prospect; onClose: () => void; onSaved: () => void }) {
  const today = todayIso()
  const start = formOf(p)
  const [f, setF] = useState<EditForm>(start)
  const set = (k: keyof EditForm) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const open = p.status === 'open'
  const suggestion = suggestRecontact(f.plan_date || null, today)
  const setArrival = (v: string) =>
    setF((x) => {
      const next = { ...x, plan_date: v }
      // Cambió la fecha: el recontacto se recalcula con el calendario de Colombia.
      if (open && v !== start.plan_date) next.followup_date = suggestRecontact(v || null, today).date
      return next
    })
  const save = useAction(async () => {
    const patch: Record<string, unknown> = {}
    for (const k of Object.keys(f) as (keyof EditForm)[]) {
      if (f[k].trim() === start[k].trim()) continue
      patch[k] = k === 'pax' ? (f.pax.trim() ? Number(f.pax) : null) : k === 'plan_date' ? f.plan_date || null : f[k].trim()
    }
    if (Object.keys(patch).length) await api.rpc('update_prospect', { p_id: p.id, p_patch: patch })
    onSaved()
  })
  const paxBad = !!f.pax.trim() && !(Number.isInteger(Number(f.pax)) && Number(f.pax) >= 1 && Number(f.pax) <= 999)
  return (
    <Modal title="Ficha del cliente potencial" onClose={onClose} wide>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre">{(id) => <TextInput id={id} value={f.holder_name} maxLength={120} onChange={(e) => set('holder_name')(e.target.value)} />}</Field>
          <Field label="Celular" hint="Con indicativo (+57…). Uno colombiano de 10 dígitos se completa solo.">
            {(id) => <TextInput id={id} inputMode="tel" value={f.holder_phone} maxLength={20} onChange={(e) => set('holder_phone')(e.target.value)} />}
          </Field>
          <Field label="Usuario de WhatsApp">{(id) => <TextInput id={id} value={f.wa_username} maxLength={100} onChange={(e) => set('wa_username')(e.target.value)} />}</Field>
          <Field label="Fecha de la experiencia">
            {(id) => <DateField id={id} value={f.plan_date} min="2020-01-01" onChange={(v) => setArrival(v ?? '')} placeholder="Sin fecha" clearable />}
          </Field>
          <Field label="Pasajeros">
            {(id) => <TextInput id={id} type="number" min={1} max={999} value={f.pax} onChange={(e) => set('pax')(e.target.value)} aria-invalid={paxBad} />}
          </Field>
        </div>
        {f.plan_date && <DateInWords iso={f.plan_date} />}
        {open && (
          <div className="rounded-2xl bg-sun/20 p-3 ring-1 ring-sun/50">
            <Field label="Volver a escribirle el">
              {(id) => (
                <DateField id={id} value={f.followup_date} min={today} max={f.plan_date && f.plan_date >= today ? f.plan_date : undefined} onChange={(v) => v && set('followup_date')(v)} placeholder="Elige el día" />
              )}
            </Field>
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <Sparkles className="size-3.5 text-navy/60" aria-hidden />
              Sugerido: <b>{day(suggestion.date, false)}</b> · {suggestion.reason}
              {suggestion.date !== f.followup_date && (
                <button type="button" className="font-extrabold text-deep underline" onClick={() => set('followup_date')(suggestion.date)}>Usar</button>
              )}
            </p>
          </div>
        )}
        <Field label="Nota de Superchat">{(id) => <TextArea id={id} value={f.notes} maxLength={1000} onChange={(e) => set('notes')(e.target.value)} />}</Field>
        <Field label="Nota del equipo">{(id) => <TextArea id={id} value={f.note} maxLength={500} onChange={(e) => set('note')(e.target.value)} />}</Field>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" busy={save.busy} disabled={!f.holder_name.trim() || paxBad} onClick={() => void save.run()}>
            <Check className="size-4" aria-hidden /> Guardar ficha
          </Button>
        </ModalFooter>
      </div>
    </Modal>
  )
}

/**
 * «Vender»: abre «Registrar venta» o «Cotizar» con los datos del potencial (nombre, celular, su experiencia del catálogo y pasajeros) para no
 * escribirlos otra vez. Al guardar, la venta o la cotización queda enlazada a este potencial. Si la venta ya se registró por otro lado,
 * «solo marcar como vendido» (lo de antes).
 */
function SellPanel({ p, onCancel, onMarked }: { p: Prospect; onCancel: () => void; onMarked: () => void }) {
  const { go } = useAdmin()
  const [kind, setKind] = useState<'sale' | 'quote' | null>(null)
  const start = useAction(async (k: 'sale' | 'quote') => {
    setKind(k)
    // El catálogo, para reconocer la experiencia del potencial. Si no carga, el formulario abre igual (sin producto elegido).
    const products = await api.get<Page<Product>>('sale-products', { size: 100, active: 1 }).then((r) => (r.rows ?? []).filter((x) => x.active), () => [] as Product[])
    if (k === 'sale') {
      setSalePrefill(salePrefillOf(p, products))
      go('nueva-venta')
    } else {
      setQuotePrefill(quotePrefillOf(p, products))
      go('nueva-venta', 'cotizar')
    }
  })
  const mark = useAction(async () => {
    await api.rpc('set_prospect_status', { p_id: p.id, p_status: 'won' })
    onMarked()
  })
  const busy = start.busy || mark.busy
  return (
    <div className="mt-3 space-y-2.5 rounded-2xl bg-sea-50 p-3 ring-1 ring-sea/30">
      <div>
        <p className="text-sm font-bold text-deep">Vender a {refOf(p).name}</p>
        <p className="text-xs text-slate-600">Se abre con sus datos ya llenos{p.plan ? ` (${p.plan}${p.pax ? `, ${p.pax} ${p.pax === 1 ? 'pasajero' : 'pasajeros'}` : ''})` : ''}: solo completas lo que falte.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button small variant="primary" className="px-2" busy={start.busy && kind === 'sale'} disabled={busy} onClick={() => void start.run('sale')}>
          <CheckCircle2 className="size-4" aria-hidden /> Registrar venta
        </Button>
        <Button small variant="secondary" className="px-2" busy={start.busy && kind === 'quote'} disabled={busy} onClick={() => void start.run('quote')}>
          <FileText className="size-4" aria-hidden /> Cotizar
        </Button>
      </div>
      <p className="text-xs text-slate-600"><b>Registrar venta:</b> ya pagó o abonó. <b>Cotizar:</b> le envías la propuesta con enlace y PDF.</p>
      {(start.error || mark.error) && <Notice tone="danger">{start.error ?? mark.error}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-dashed border-sea/30 pt-2">
        <button type="button" disabled={busy} onClick={() => void mark.run()} className="text-left text-xs font-extrabold text-deep underline disabled:opacity-50">
          Ya la registré: solo marcar como vendido
        </button>
        <Button small variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  )
}

/** «Perdido»: por qué (para el Embudo). «Otro» pide decir cuál. */
function LostPanel({ p, onCancel, onDone }: { p: Prospect; onCancel: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const save = useAction(async () => {
    await api.rpc('mark_prospect_lost', { p_id: p.id, p_reason: reason, ...(note.trim() ? { p_note: note.trim() } : {}) })
    onDone()
  })
  const needsNote = reason === 'otro' && note.trim().length < 3
  return (
    <div className="mt-3 space-y-2.5 rounded-2xl bg-rose-50 p-3 ring-1 ring-rose-200">
      <p className="text-sm font-bold text-ink">¿Por qué no compró?</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Motivo">
        {Object.entries(LOST_REASON).filter(([k]) => k !== 'sin_motivo').map(([k, label]) => (
          <button key={k} type="button" aria-pressed={reason === k} onClick={() => setReason(k)}
            className={cx('min-h-9 rounded-full px-3 text-sm font-bold ring-1 ring-inset', reason === k ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25')}>
            {label}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="mb-1 block text-xs font-bold text-ink">{reason === 'otro' ? '¿Cuál?' : 'Nota (opcional)'}</span>
        <TextArea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={reason === 'otro' ? 'Ej. viaja con una agencia' : 'Lo que te dijo'} />
      </label>
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button small variant="primary" busy={save.busy} disabled={!reason || needsNote} onClick={() => void save.run()}>
          <ThumbsDown className="size-4" aria-hidden /> Marcar perdido
        </Button>
        <Button small variant="ghost" onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  )
}

type Mode = 'idle' | 'follow' | 'remind' | 'send' | 'sent' | 'sell' | 'lost' | 'ai'

/** El administrador le pasa el potencial a otra persona del equipo o lo deja «por tomar». */
function AssignOwner({ p, onClose, onDone }: { p: Prospect; onClose: () => void; onDone: () => void }) {
  const team = useQuery<{ rows: TeamMember[] }>('team')
  const [owner, setOwner] = useState(p.owner_id ?? '')
  const save = useAction(async () => {
    await api.rpc('assign_prospect', { p_id: p.id, p_owner: owner || null })
    onDone()
  })
  return (
    <Modal title={`¿Quién atiende a ${p.holder_name}?`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <Field label="A cargo de" hint="Desde ahora sus seguimientos salen en «Hoy» de esa persona.">
          {(id) => (
            <Select id={id} value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">Nadie: queda por tomar</option>
              {(team.data?.rows ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          )}
        </Field>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.busy}>Guardar</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

/** Quién atiende al potencial: «Tuyo», el nombre de quien lo tiene o «Por tomar» con el botón para tomarlo. El administrador lo puede cambiar. */
function OwnerLine({ p, onChanged }: { p: Prospect; onChanged: () => void }) {
  const { me } = useAdmin()
  const [assigning, setAssigning] = useState(false)
  const take = useAction(async () => {
    await api.rpc('take_prospect', { p_id: p.id })
    onChanged()
  })
  const admin = me.role === 'admin'
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
      {p.owner_id ? (
        <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-extrabold', p.owner_id === me.id ? 'bg-palm/40 text-navy' : 'bg-navy/10 text-navy')}>
          <UserRound className="size-3.5" aria-hidden /> {p.owner_id === me.id ? 'Lo atiendes tú' : `Lo atiende ${p.owner_name ?? 'otra persona'}`}
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1 rounded-full bg-sand/70 px-2.5 py-0.5 font-extrabold text-navy">Por tomar</span>
          {p.status === 'open' && (
            <button type="button" disabled={take.busy} onClick={() => void take.run()} className="inline-flex items-center gap-1 rounded-full bg-navy px-2.5 py-0.5 font-extrabold text-white hover:bg-navy-soft disabled:opacity-50">
              <Hand className="size-3.5" aria-hidden /> Tomar
            </button>
          )}
        </>
      )}
      {admin && (
        <button type="button" onClick={() => setAssigning(true)} className="font-extrabold text-deep underline" aria-label={`Cambiar quién atiende a ${p.holder_name}`}>
          Cambiar
        </button>
      )}
      {take.error && <span role="alert" className="w-full font-semibold text-crab-strong">{take.error}</span>}
      {assigning && <AssignOwner p={p} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); onChanged() }} />}
    </div>
  )
}

export function ProspectCard({ p, onChanged }: { p: Prospect; onChanged: () => void }) {
  const today = todayIso()
  const { go } = useAdmin()
  const [mode, setMode] = useState<Mode>('idle')
  const [sentText, setSentText] = useState('')
  const [editing, setEditing] = useState(false)
  // La cotización más reciente hecha desde este potencial (la tarjeta la muestra y la abre).
  const quotes = [...(p.quotes ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const useSuggested = useAction(async (date: string) => {
    await api.rpc('update_prospect', { p_id: p.id, p_patch: { followup_date: date } })
    onChanged()
  })
  const late = daysFromToday(p.followup_date) < 0
  const canSend = !!(p.holder_phone || p.wa_handle_id)
  const sug = suggestRecontact(p.plan_date, today)
  const done = () => {
    setMode('idle')
    onChanged()
  }
  return (
    // Columna flexible: las acciones y «¿Cómo terminó?» van al pie, así quedan a la misma altura en todas las tarjetas de una fila.
    <li className={cx('flex flex-col rounded-3xl border-l-[5px] bg-white p-3.5 shadow-card ring-2 ring-navy/10', late ? 'border-l-crab' : daysFromToday(p.followup_date) === 0 ? 'border-l-sand' : 'border-l-lagoon')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-brand text-lg leading-tight text-navy"><CustomerName name={p.holder_name} phone={p.holder_phone} /></p>
          {(p.holder_phone || p.wa_username) && <p className="text-xs font-semibold text-slate-600">{[p.holder_phone, p.wa_username].filter(Boolean).join(' · ')}</p>}
          {p.document && <p className="text-xs text-slate-600">Documento {p.document}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          {late && <Badge tone="danger">Atrasado {relativeDay(p.followup_date)}</Badge>}
          <ChatLink phone={p.holder_phone} of={{ kind: 'prospect', id: p.id }} name={p.holder_name} label={`Abrir el chat de ${p.holder_name}`} className="grid size-8 place-items-center rounded-full bg-emerald-50 text-emerald-800 ring-2 ring-emerald-200 hover:ring-emerald-500">
            <MessageCircle className="size-4" aria-hidden />
          </ChatLink>
          <button type="button" onClick={() => setEditing(true)} className="grid size-8 place-items-center rounded-full text-navy ring-2 ring-navy/15 hover:ring-navy/40" aria-label={`Editar la ficha de ${p.holder_name}`}>
            <Pencil className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <OwnerLine p={p} onChanged={onChanged} />
      <p className="mt-1.5 text-sm">
        {p.plan ? <b className="rounded-full bg-lagoon/30 px-2 py-0.5 font-extrabold text-navy">{p.plan}</b> : null}
        {p.pax && <span className="text-slate-600">{p.plan ? ' · ' : ''}{p.pax} {p.pax === 1 ? 'pasajero' : 'pasajeros'}</span>}
        {p.plan_date && (
          <span className="text-slate-600">{p.plan || p.pax ? ' · ' : ''}experiencia el <b>{day(p.plan_date, false)}</b> ({relativeDay(p.plan_date)})</span>
        )}
      </p>
      {p.notes && <p className="mt-1.5 flex gap-1.5 text-sm text-slate-600"><MessageCircle className="mt-0.5 size-4 shrink-0 text-navy/50" aria-label="Nota de Superchat" />{p.notes}</p>}
      {p.note && <p className="mt-1 flex gap-1.5 text-sm text-slate-600"><NotebookPen className="mt-0.5 size-4 shrink-0 text-navy/50" aria-label="Nota del seguimiento" />{p.note}</p>}
      <p className="mt-1 text-xs text-slate-600">
        {p.followups > 0 ? `${p.followups} ${p.followups === 1 ? 'seguimiento' : 'seguimientos'} · último ${stamp(p.last_contact_at)}` : `Llegó de Superchat ${stamp(p.created_at)}`}
        {p.last_template_name && p.last_template_at && <> · plantilla «{p.last_template_name}» {stamp(p.last_template_at)}</>}
      </p>
      {quotes[0] && (
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <button type="button" onClick={() => go('cotizaciones', quotes[0]!.id)} className="inline-flex items-center gap-1 rounded-full bg-lagoon/25 px-2.5 py-0.5 font-extrabold text-navy hover:bg-lagoon/40" aria-label={`Abrir la cotización ${quoteLine(quotes[0], today)}`}>
            <FileText className="size-3.5" aria-hidden /> {quoteLine(quotes[0], today)}
          </button>
          {quotes.length > 1 && <span className="text-slate-600">y {quotes.length - 1} más</span>}
        </p>
      )}
      {/* Recontacto sugerido según la fecha de la experiencia y el calendario de Colombia. */}
      <p className="mt-1.5 flex items-start gap-1.5 text-xs text-slate-600">
        <Sparkles className="mt-px size-3.5 shrink-0 text-navy/60" aria-hidden />
        {sug.date === p.followup_date ? (
          <span>Recontacto el <b>{day(p.followup_date, false)}</b>: {sug.reason.toLowerCase()}</span>
        ) : (
          <span>
            Sugerido: <b>{day(sug.date, false)}</b> · {sug.reason.toLowerCase()}{' '}
            <button type="button" disabled={useSuggested.busy} onClick={() => void useSuggested.run(sug.date)} className="whitespace-nowrap font-extrabold text-deep underline disabled:opacity-50">
              Usar esa fecha
            </button>
          </span>
        )}
      </p>
      {p.auto_remind && (
        <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-sand/60 px-2.5 py-0.5 text-xs font-extrabold text-navy">
          <BellRing className="size-3.5" aria-hidden />
          {p.reminder_sent_at ? `Plantilla enviada ${stamp(p.reminder_sent_at)}` : `Se le enviará la plantilla el ${day(p.followup_date, false)}`}
        </p>
      )}
      {mode === 'sell' ? (
        <SellPanel p={p} onCancel={() => setMode('idle')} onMarked={done} />
      ) : mode === 'lost' ? (
        <LostPanel p={p} onCancel={() => setMode('idle')} onDone={done} />
      ) : mode === 'send' ? (
        <SendTemplateForm p={p} onCancel={() => setMode('idle')} onSent={(text) => { setSentText(text); setMode('sent') }} />
      ) : mode === 'sent' ? (
        <>
          <div className="mt-3"><Notice tone="success">Mensaje enviado por WhatsApp: «{sentText}»</Notice></div>
          <ReminderForm p={p} autoDefault={false} title="¿Cuándo le vuelves a escribir?" onCancel={done} onDone={done} />
        </>
      ) : mode === 'remind' ? (
        <ReminderForm p={p} onCancel={() => setMode('idle')} onDone={done} />
      ) : mode === 'follow' ? (
        <FollowupForm p={p} onCancel={() => setMode('idle')} onDone={done} />
      ) : mode === 'ai' ? (
        <AiSuggest kind="prospect" id={p.id} phone={p.holder_phone} onClose={() => setMode('idle')} />
      ) : (
        // Siempre los mismos tres botones, en el mismo orden y del mismo ancho: así no cambian de lugar de una tarjeta a otra.
        // Sin número de WhatsApp, «Enviar» se ve desactivado (en vez de desaparecer y correr los demás).
        <div className="mt-auto space-y-2 pt-2.5">
          <div className="grid grid-cols-3 gap-2">
            <Button small variant="primary" className="px-2" disabled={!canSend} title={canSend ? undefined : 'Sin número de WhatsApp: agrégalo en la ficha'} onClick={() => setMode('send')}>
              <Send className="size-4" aria-hidden /> Enviar
            </Button>
            <Button small variant="secondary" className="px-2" onClick={() => setMode('remind')}>
              <BellRing className="size-4" aria-hidden /> Recordar
            </Button>
            <Button small variant="secondary" className="px-2" onClick={() => setMode('follow')}>
              <CalendarClock className="size-4" aria-hidden /> Escribí
            </Button>
          </div>
          <AiSuggestButton onClick={() => setMode('ai')} />
          {/* Cerrar el caso va aparte, abajo: así no se confunde con las acciones del seguimiento. «Vender» abre la venta o la
              cotización con sus datos; «solo marcar como vendido» quedó adentro, para cuando la venta ya se registró. */}
          <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t-2 border-dashed border-navy/10 pt-2">
            <span className="text-xs font-extrabold text-navy/70">Cierre</span>
            <span className="flex gap-2">
              <Button small variant="secondary" onClick={() => setMode('sell')}>
                <ShoppingBag className="size-4" aria-hidden /> Vender
              </Button>
              <Button small variant="ghost" onClick={() => setMode('lost')}>
                <ThumbsDown className="size-4" aria-hidden /> Perdido
              </Button>
            </span>
          </div>
        </div>
      )}
      {useSuggested.error && <div className="mt-2"><Notice tone="danger">{useSuggested.error}</Notice></div>}
      {editing && <EditProspect p={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged() }} />}
    </li>
  )
}

/** Agenda: potenciales abiertos agrupados por el día del próximo seguimiento, con una tira de la semana que filtra por día. */
function Agenda({ q, owner, names }: { q: string; owner: string; names: Map<string, string> }) {
  const today = todayIso()
  const [focus, setFocus] = useState<string | null>(null)
  const res = useQuery<Page<Prospect>>('prospects', { status: 'open', q: q || undefined, owner: owner || undefined, size: 100 }, { refreshMs: 60_000 })
  const rows = (res.data?.rows ?? []).map((p) => ({ ...p, owner_name: p.owner_id ? names.get(p.owner_id) ?? null : null }))
  const groups = new Map<string, Prospect[]>()
  // Orden fijo dentro de cada día (fecha del seguimiento y, a igual fecha, quién llegó primero): sin esto, al actualizarse sola cada
  // minuto, los clientes con la misma fecha podían cambiar de lugar.
  const ordered = [...rows].sort((a, b) => (a.followup_date ?? '').localeCompare(b.followup_date ?? '') || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  for (const p of ordered) {
    const k = agendaKey(p.followup_date, today)
    groups.set(k, [...(groups.get(k) ?? []), p])
  }
  const keys = weekKeys(today)
  const shown = keys.filter((k) => groups.has(k) && (!focus || focus === k))

  if (res.loading) return <Loading rows={5} />
  if (res.error && !res.data) return <ErrorState message={res.error.message} onRetry={res.reload} />
  return (
    <div className="space-y-4">
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Semana">
        {keys.map((k) => {
          const n = groups.get(k)?.length ?? 0
          const on = focus === k
          return (
            <button
              key={k}
              type="button"
              onClick={() => setFocus(on ? null : k)}
              aria-pressed={on}
              disabled={n === 0}
              className={cx(
                'flex min-w-[4.75rem] shrink-0 flex-col items-center rounded-2xl px-2.5 py-1.5 sm:flex-1 text-xs font-extrabold shadow-sm transition hover:-translate-y-px active:translate-y-px disabled:opacity-40 disabled:shadow-none disabled:hover:translate-y-0',
                on ? 'bg-navy-soft text-white' : k === 'late' && n > 0 ? 'bg-bubble text-navy' : k === 'today' ? 'bg-sand text-navy' : 'bg-white text-navy ring-2 ring-navy/10',
              )}
            >
              <span className="whitespace-nowrap first-letter:uppercase">{keyLabel(k)}</span>
              <span className="font-brand text-xl leading-6">{n}</span>
            </button>
          )
        })}
      </div>
      {res.data && res.data.total > rows.length && <Notice tone="warning">Se muestran los {rows.length} primeros de {res.data.total}. Usa la búsqueda para encontrar a alguien.</Notice>}
      {rows.length === 0 && (
        <Empty
          title={q || owner ? 'Nadie con esa búsqueda' : 'No hay seguimientos pendientes'}
          hint={q ? undefined : 'En Superchat, marca «Potencial: SI» en el contacto (con «Fecha Xperiences» y «Pasajeros»).'}
        />
      )}
      {/*
        Los días van en una grilla: un día con 1 tarjeta ocupa una columna, con 2 ocupa dos y con 3 o más toda la fila. Así los días con
        pocos seguimientos quedan lado a lado (en orden: atrasados, hoy, mañana…) y no dejan media pantalla vacía. Las tarjetas miden lo mismo en todos los días.
      */}
      {shown.length > 0 && (
        <div className="grid gap-x-3 gap-y-4 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((k) => {
            const n = groups.get(k)!.length
            return (
              <section key={k} aria-label={keyLabel(k)} className={cx('flex flex-col', n === 2 && 'md:col-span-2', n >= 3 && 'md:col-span-2 2xl:col-span-3')}>
                <h2 className={cx('mb-2 px-1 font-brand text-lg leading-tight first-letter:uppercase', k === 'late' ? 'text-crab-strong' : 'text-navy')}>
                  {keyLabel(k)} <span className="font-sans text-sm font-bold text-navy/60">· {n}</span>
                </h2>
                {/* La lista llena el alto de la fila: tarjetas de días distintos en una misma fila terminan a la misma altura. */}
                <ul className={cx('grid flex-1 gap-3', n === 2 && 'md:grid-cols-2', n >= 3 && 'md:grid-cols-2 2xl:grid-cols-3')}>
                  {groups.get(k)!.map((p) => <ProspectCard key={p.id} p={p} onChanged={res.reload} />)}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Vendidos y perdidos: lista con la opción de reabrir (vuelve a la agenda para hoy). */
function Closed({ status, q, owner, names }: { status: 'won' | 'lost'; q: string; owner: string; names: Map<string, string> }) {
  const { me, go } = useAdmin()
  const [sort, setSort] = useState('closed.desc')
  const [page, setPage] = usePage(`${status}|${q}|${sort}`)
  const res = useQuery<Page<Prospect>>('prospects', { status, q: q || undefined, owner: owner || undefined, sort, page, size: 25 })
  const reopen = useAction(async (id: string) => {
    await api.rpc('set_prospect_status', { p_id: id, p_status: 'open' })
    res.reload()
  })
  const [editing, setEditing] = useState<Prospect | null>(null)
  const cols: Col<Prospect>[] = [
    { key: 'who', header: 'Cliente', mobile: 'title', wrap: true, render: (p) => <span className="block min-w-[9rem]"><CustomerName name={p.holder_name} phone={p.holder_phone} className="font-extrabold text-navy" /><span className="block text-xs font-semibold text-slate-600">{p.holder_phone}</span></span> },
    { key: 'plan', header: 'Fecha y pasajeros', mobile: 'subtitle', wrap: true, render: (p) => [p.plan, p.plan_date ? day(p.plan_date, false) : '', p.pax ? `${p.pax} pax` : ''].filter(Boolean).join(' · ') || '—' },
    { key: 'closed', header: status === 'won' ? 'Vendido' : 'Cerrado', sort: 'closed', render: (p) => stamp(p.closed_at) },
    ...(status === 'lost' ? [{ key: 'reason', header: 'Motivo', render: (p: Prospect) => (p.lost_reason ? LOST_REASON[p.lost_reason] ?? p.lost_reason : '—') }] : []),
    { key: 'owner', header: 'Lo atendió', render: (p) => (p.owner_id ? names.get(p.owner_id) ?? '—' : '—') },
    { key: 'note', header: 'Nota', wrap: true, render: (p) => <span className="block max-w-[16rem] text-xs text-slate-700">{p.note ?? ''}</span> },
    {
      key: 'act', header: '', render: (p) => (
        <span className="flex justify-end gap-2">
          {status === 'won' && p.booking_id && (
            <Button small variant="ghost" onClick={() => go(me.role === 'admin' ? 'reservas' : 'consulta', p.booking_id!)}>Ver venta</Button>
          )}
          <Button small variant="ghost" onClick={() => setEditing(p)}><Pencil className="size-4" aria-hidden /> Editar</Button>
          <Button small variant="secondary" disabled={reopen.busy} onClick={() => void reopen.run(p.id)}>Reabrir</Button>
        </span>
      ),
    },
  ]
  return (
    <>
      {reopen.error && <div className="p-3"><Notice tone="danger">{reopen.error}</Notice></div>}
      {res.loading && <Loading rows={5} />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && res.data.rows.length === 0 && <Empty title="Nada por aquí" />}
      {res.data && res.data.rows.length > 0 && (
        <Card pad={false}>
          <DataTable cols={cols} rows={res.data.rows} sort={sort} onSort={setSort} />
          <Pagination page={page} size={res.data.size} total={res.data.total} onPage={setPage} />
        </Card>
      )}
      {editing && <EditProspect p={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); res.reload() }} />}
    </>
  )
}

/** «Potenciales»: clientes que el equipo guardó en Superchat con plan y fecha. Agenda de a quién escribirle y cuándo. */
export default function Prospects() {
  const { me, route } = useAdmin()
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('open')
  // Desde la búsqueda rápida llega ya buscado (#/admin/potenciales/<celular o nombre>).
  const [text, setText] = useState(() => {
    try {
      return route.id ? decodeURIComponent(route.id) : ''
    } catch {
      return ''
    }
  })
  const [owner, setOwner] = useState('')
  const q = useDebounced(text.trim(), 300)
  const [nonce, setNonce] = useState(0)
  // Nombres del equipo: quién atiende cada potencial.
  const team = useQuery<{ rows: TeamMember[] }>('team')
  const names = useMemo(() => new Map((team.data?.rows ?? []).map((m) => [m.id, m.name] as const)), [team.data])
  return (
    <>
      <PageTitle
        title="Clientes potenciales"
        sub="Llegan de Superchat con «Potencial: SI». El sistema propone cuándo escribirles según la fecha de su experiencia."
        actions={<RefreshButton onClick={() => setNonce((n) => n + 1)} />}
      />
      <FilterBar>
        <Segmented label="Qué potenciales ver" value={tab} onChange={setTab} options={[...TABS]} />
        <SearchInput label="Buscar por nombre o teléfono" value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar cliente" />
        {/* El asesor solo ve los suyos: el filtro «de quién» es del administrador. */}
        {me.role === 'admin' && (
          <Select aria-label="De quién" value={owner} onChange={(e) => setOwner(e.target.value)} className="sm:w-auto">
            <option value="">De todos</option>
            <option value="me">Míos</option>
            <option value="none">Por tomar</option>
            {(team.data?.rows ?? []).filter((m) => m.id !== me.id).map((m) => <option key={m.id} value={m.id}>De {m.name}</option>)}
          </Select>
        )}
      </FilterBar>
      {tab === 'open' ? <Agenda key={nonce} q={q} owner={owner} names={names} /> : <Closed key={`${tab}${nonce}`} status={tab} q={q} owner={owner} names={names} />}
    </>
  )
}
