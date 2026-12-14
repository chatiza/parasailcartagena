import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUp, CalendarClock, CalendarDays, Check, ChevronRight, CircleAlert, CircleCheck, Contact, Copy, FileText, Loader2, MessageCircle, RotateCcw, Send, X } from 'lucide-react'
import { Mascot } from '../../components/brand/Mascot'
import { api, ApiFail } from '../api'
import { useAdmin } from '../context'
import { useQuery } from '../hooks'
import { cx } from '../ui'
import { startSend } from '../quotes/send'
import type { CrabyStatus } from './CrabyLauncher'
import { MyTelegram } from './MyTelegram'
import { MyWhatsapp } from './MyWhatsapp'

/**
 * Copiloto · el panel: saludo con el resumen del día (sin gastar IA), alertas que se pueden tocar, accesos rápidos y el chat. Las respuestas
 * traen tarjetas que abren el registro en el panel y mensajes listos para copiar. La conversación vive en esta pestaña (no se guarda).
 */

export interface CrabyCard { kind: 'reserva' | 'cliente' | 'cotizacion' | 'potencial' | 'chat'; id: string; title: string; subtitle: string; badge?: string; tone?: 'ok' | 'warn' | 'danger' | 'info'; href: string }
/** Una acción que Copiloto dejó preparada: solo se hace al confirmarla (y su resultado lo dice el servidor). */
export interface CrabyAction {
  id: string; kind: string; summary: string; details: string[]; confirm: string; tone: 'normal' | 'send' | 'danger'; expires_at: string
  state?: 'pending' | 'busy' | 'done' | 'failed' | 'cancelled'
  message?: string
  /** El registro que se creó (una venta o una cotización), para abrirlo. */
  open?: { label: string; href: string }
}
export interface Turn { role: 'user' | 'assistant'; text: string; cards?: CrabyCard[]; actions?: CrabyAction[] }
interface Answer { reply: string; cards: CrabyCard[]; actions?: CrabyAction[]; used_today: number; daily_limit: number }
interface Confirmed { status: 'done'; message: string; handoff?: { kind: 'quote_send'; quote_id: string }; open?: { label: string; href: string } }
interface Alert { id: string; tone: 'danger' | 'warn' | 'info' | 'ok'; text: string; ask?: string; go?: string }
export interface Briefing {
  name: string
  today: { date: string; bookings: number | null; pax: number | null; arriving: number | null }
  tomorrow: { date: string; bookings: number | null; pax: number | null; owing: number }
  pending: number
  alerts: Alert[]
}

const STORE = (user: string) => `craby:v1:${user}`
const load = (user: string): Turn[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORE(user)) ?? '[]') as unknown
    return Array.isArray(v) ? (v as Turn[]).filter((t) => (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string').slice(-30) : []
  } catch {
    return []
  }
}
const save = (user: string, turns: Turn[]) => {
  try {
    sessionStorage.setItem(STORE(user), JSON.stringify(turns.slice(-30)))
  } catch {
    /* sin almacenamiento: la conversación solo vive mientras el panel esté abierto */
  }
}

/** Accesos rápidos: los que necesitan un dato quedan escritos para completarlos. */
function quick(role: string): { label: string; send?: string; draft?: string }[] {
  return [
    ...(role === 'admin' ? [
      { label: '¿Cómo vamos hoy?', send: '¿Cómo vamos hoy? Reservas, personas, ventas y pendientes del equipo.' },
      { label: '¿Cómo van los anuncios?', send: '¿Cómo van los anuncios este mes? Inversión, conversaciones, ventas atribuidas, costo por venta y ROAS por campaña. ¿Cuáles conviene escalar o apagar?' },
    ] : []),
    { label: '¿Qué tengo pendiente?', send: '¿Qué tengo pendiente hoy? Priorízamelo.' },
    { label: 'Reservas de mañana', send: '¿Qué reservas hay para mañana? ¿Alguna con saldo pendiente?' },
    { label: 'Consultar cupos', draft: '¿Hay cupos para 4 personas en ' },
    { label: 'Seguimientos de hoy', send: '¿Qué seguimientos tengo para hoy y por cuál empiezo?' },
    { label: role === 'admin' ? 'Ventas de la semana' : 'Mis ventas de la semana', send: role === 'admin' ? '¿Cuánto vendimos esta semana y cómo va cada asesor?' : '¿Cuánto he vendido esta semana y cómo voy con mi meta?' },
    { label: 'Ayúdame a cerrar una venta', draft: 'Ayúdame a cerrar la venta con ' },
    { label: 'Registrar una venta', draft: 'Registra la venta de ' },
    { label: 'Mis tareas', send: '¿Qué tareas tengo pendientes? Primero las atrasadas.' },
  ]
}

/* ------------------------------------------ El texto de Copiloto ------------------------------------------ */

/** **negrita** dentro de una línea (nada de HTML: React lo escapa todo). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i} className="font-extrabold text-navy">{p.slice(2, -2)}</strong> : <Fragment key={i}>{p}</Fragment>))
}

/** Párrafos y viñetas («- »). */
function Prose({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: string[] = []
  const flush = () => {
    if (list.length) blocks.push(<ul key={`u${blocks.length}`} className="ml-4 list-disc space-y-1 marker:text-deep">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>)
    list = []
  }
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    const item = /^\s*[-•*]\s+(.*)$/.exec(line)
    if (item) {
      list.push(item[1]!)
      continue
    }
    flush()
    if (line.trim()) blocks.push(<p key={`p${blocks.length}`}>{inline(line.replace(/^#+\s*/, ''))}</p>)
  }
  flush()
  return <div className="space-y-2">{blocks}</div>
}

/** Un mensaje para el cliente, listo para copiar y pegar en Superchat. */
function Draft({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }
  return (
    <figure className="rounded-2xl bg-[#e7fbe9] p-3 ring-1 ring-palm/40">
      <figcaption className="mb-1 text-[0.7rem] font-extrabold uppercase tracking-wide text-palm">Mensaje para el cliente</figcaption>
      <p className="whitespace-pre-wrap text-sm text-ink">{text}</p>
      <button type="button" onClick={() => void copy()} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-white px-3 text-sm font-bold text-navy ring-2 ring-navy/15 hover:ring-navy/40">
        {copied ? <Check className="size-4 text-palm" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? 'Copiado' : 'Copiar'}
      </button>
    </figure>
  )
}

const KIND = { reserva: { icon: CalendarDays, label: 'Reserva' }, cliente: { icon: Contact, label: 'Cliente' }, cotizacion: { icon: FileText, label: 'Cotización' }, potencial: { icon: CalendarClock, label: 'Potencial' }, chat: { icon: MessageCircle, label: 'Chat' } }
const TONE = { ok: 'border-l-palm', warn: 'border-l-sun', danger: 'border-l-crab-strong', info: 'border-l-deep' }
const BADGE = { ok: 'bg-emerald-100 text-emerald-900', warn: 'bg-amber-100 text-amber-900', danger: 'bg-red-100 text-red-900', info: 'bg-sky-100 text-sky-900' }

function RecordCard({ c, onOpen }: { c: CrabyCard; onOpen: () => void }) {
  const k = KIND[c.kind]
  const Icon = k.icon
  return (
    <a href={c.href} onClick={onOpen} className={cx('flex items-center gap-2.5 rounded-xl border-l-4 bg-white p-2.5 ring-1 ring-navy/10 transition hover:ring-navy/30', TONE[c.tone ?? 'info'])}>
      <Icon className="size-5 shrink-0 text-deep" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-extrabold text-navy">{c.title}</span>
        <span className="block truncate text-xs font-semibold text-slate-600"><span className="sr-only">{k.label}: </span>{c.subtitle}</span>
        {c.badge && <span className={cx('mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-bold', BADGE[c.tone ?? 'info'])}>{c.badge}</span>}
      </span>
      <ChevronRight className="size-4 shrink-0 text-navy/40" aria-hidden />
    </a>
  )
}

const hour = (iso: string) => new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(new Date(iso))
const BTN = { normal: 'bg-navy hover:bg-deep', send: 'bg-emerald-700 hover:bg-emerald-800', danger: 'bg-crab-strong hover:brightness-95' }

/** Una acción preparada: qué se va a hacer, «Confirmar» o «Cancelar», y después lo que respondió el panel. */
/** La hora actual, al minuto (para saber si una acción ya venció sin recargar). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  return now
}

export function ActionCard({ a, onConfirm, onCancel, onOpen }: { a: CrabyAction; onConfirm: () => void; onCancel: () => void; onOpen?: () => void }) {
  const state = a.state ?? 'pending'
  const now = useNow()
  const expired = state === 'pending' && Date.parse(a.expires_at) <= now
  return (
    <section aria-label={`Acción: ${a.summary}`} className={cx('rounded-2xl p-3 ring-2', state === 'done' ? 'bg-emerald-50 ring-emerald-200' : state === 'failed' ? 'bg-red-50 ring-red-200' : 'bg-sea-50 ring-deep/25')}>
      <p className="text-[0.7rem] font-extrabold uppercase tracking-wide text-deep">
        {state === 'done' ? 'Hecho' : state === 'failed' ? 'No se pudo' : state === 'cancelled' ? 'Cancelada' : expired ? 'Venció' : 'Preparada · falta tu confirmación'}
      </p>
      <p className="mt-0.5 font-extrabold text-navy">{a.summary}</p>
      {!!a.details.length && <ul className="mt-1 space-y-0.5 text-xs font-semibold text-slate-700">{a.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
      {state === 'pending' && !expired && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onConfirm} className={cx('inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-extrabold text-white transition', BTN[a.tone])}>
            {a.tone === 'send' ? <Send className="size-4" aria-hidden /> : <Check className="size-4" aria-hidden />} {a.confirm}
          </button>
          <button type="button" onClick={onCancel} className="min-h-10 rounded-full bg-white px-4 text-sm font-bold text-navy ring-2 ring-navy/15 hover:ring-navy/40">Cancelar</button>
          <span className="text-xs font-semibold text-slate-500">Vence a las {hour(a.expires_at)}</span>
        </div>
      )}
      {expired && <p className="mt-1 text-xs font-semibold text-slate-600">Pasaron 15 minutos. Pídele a Copiloto que la prepare de nuevo si todavía la necesitas.</p>}
      {state === 'busy' && <p role="status" className="mt-2 flex items-center gap-1.5 text-sm font-bold text-navy"><Loader2 className="size-4 animate-spin" aria-hidden /> Haciéndolo…</p>}
      {state === 'done' && <p role="status" className="mt-1.5 flex items-start gap-1.5 text-sm font-bold text-emerald-900"><CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> {a.message}</p>}
      {state === 'done' && a.open && /^#\/admin\/[a-z-]+\/[0-9a-f-]{36}$/.test(a.open.href) && (
        <a href={a.open.href} onClick={onOpen} className="mt-1.5 inline-flex min-h-10 items-center gap-1 rounded-full bg-white px-4 text-sm font-extrabold text-navy ring-2 ring-navy/15 hover:ring-navy/40">
          {a.open.label} <ChevronRight className="size-4" aria-hidden />
        </a>
      )}
      {state === 'failed' && <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-sm font-bold text-red-800"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {a.message}</p>}
    </section>
  )
}

/** Una respuesta de Copiloto: texto, mensajes para copiar (```mensaje … ```), tarjetas y acciones para confirmar. */
export function AnswerView({ turn, onOpen, onAction }: { turn: Turn; onOpen: () => void; onAction?: (id: string, what: 'confirm' | 'cancel') => void }) {
  const parts = turn.text.split(/```mensaje[^\n]*\n([\s\S]*?)```/g)
  return (
    <div className="space-y-2">
      {parts.map((p, i) => (i % 2 ? <Draft key={i} text={p.trim()} /> : p.trim() ? <Prose key={i} text={p} /> : null))}
      {!!turn.actions?.length && <div className="space-y-2 pt-1">{turn.actions.map((a) => <ActionCard key={a.id} a={a} onConfirm={() => onAction?.(a.id, 'confirm')} onCancel={() => onAction?.(a.id, 'cancel')} onOpen={onOpen} />)}</div>}
      {!!turn.cards?.length && <div className="space-y-1.5 pt-1">{turn.cards.map((c) => <RecordCard key={c.id} c={c} onOpen={onOpen} />)}</div>}
    </div>
  )
}

/** Cómo salió cada acción, para que Copiloto lo sepa en la próxima pregunta (no lo que dijo antes). */
export function withOutcomes(t: Turn): string {
  if (t.role !== 'assistant' || !t.actions?.length) return t.text
  const st = (a: CrabyAction) => {
    const s = a.state ?? 'pending'
    if (s === 'done') return `confirmada y hecha (el panel respondió: ${a.message ?? 'listo'})`
    if (s === 'failed') return `confirmada pero NO se pudo (${a.message ?? 'error'})`
    if (s === 'cancelled') return 'cancelada por el asesor'
    if (Date.parse(a.expires_at) <= Date.now()) return 'venció sin confirmar'
    return 'todavía sin confirmar'
  }
  return `${t.text}\n\n[Estado de las acciones que preparaste: ${t.actions.map((a) => `«${a.summary}»: ${st(a)}`).join('; ')}]`
}

/* ------------------------------------------ El panel ------------------------------------------ */

const ALERT = { danger: 'bg-red-50 text-red-900 ring-red-200', warn: 'bg-amber-50 text-amber-950 ring-amber-200', info: 'bg-sky-50 text-navy ring-sky-200', ok: 'bg-emerald-50 text-emerald-900 ring-emerald-200' }

function hello(name: string): string {
  const h = Number(new Intl.DateTimeFormat('es-CO', { hour: 'numeric', hour12: false, timeZone: 'America/Bogota' }).format(new Date()))
  const part = h < 12 ? '¡Buenos días' : h < 19 ? '¡Buenas tardes' : '¡Buenas noches'
  return `${part}${name ? `, ${name}` : ''}!`
}

function Welcome({ role, onAsk, onDraft, onGo }: { role: string; onAsk: (q: string) => void; onDraft: (t: string) => void; onGo: (page: string) => void }) {
  const b = useQuery<Briefing>('craby/briefing')
  const d = b.data
  return (
    <div className="space-y-4">
      <div>
        <p className="font-brand text-2xl text-navy">{hello(d?.name ?? '')} 🪂</p>
        {d ? (
          <p className="mt-1 text-sm font-semibold text-slate-700">
            {d.today.bookings !== null && <>Hoy hay <b className="text-navy">{d.today.bookings} {d.today.bookings === 1 ? 'reserva' : 'reservas'}</b> ({d.today.pax} personas)</>}
            {d.tomorrow.bookings !== null && <> y mañana <b className="text-navy">{d.tomorrow.bookings}</b>.</>}
            {' '}{d.pending ? <>Tienes <b className="text-navy">{d.pending} pendientes</b> en «Hoy».</> : <>No tienes pendientes en «Hoy». ¡Vamos muy bien!</>}
          </p>
        ) : (
          <p className="mt-1 text-sm font-semibold text-slate-600">{b.error ? 'No pude leer el resumen del día, pero pregúntame lo que necesites.' : 'Revisando cómo va el día…'}</p>
        )}
      </div>
      {!!d?.alerts.length && (
        <section aria-label="Alertas" className="space-y-1.5">
          {d.alerts.map((a) => (
            <button key={a.id} type="button" onClick={() => (a.ask ? onAsk(a.ask) : a.go && onGo(a.go))}
              className={cx('flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-bold ring-1 transition hover:brightness-95', ALERT[a.tone])}>
              <span className="min-w-0 flex-1">{a.text}</span>
              <span className="shrink-0 text-xs font-extrabold underline-offset-2 hover:underline">{a.ask ? 'Revisar' : 'Ver'}</span>
              <ChevronRight className="size-4 shrink-0" aria-hidden />
            </button>
          ))}
        </section>
      )}
      <section aria-label="Accesos rápidos">
        <p className="mb-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500">Pregúntame</p>
        <div className="flex flex-wrap gap-1.5">
          {quick(role).map((q) => (
            <button key={q.label} type="button" onClick={() => (q.send ? onAsk(q.send) : onDraft(q.draft ?? ''))}
              className="min-h-9 rounded-full bg-white px-3 text-sm font-bold text-deep ring-2 ring-deep/20 transition hover:bg-sea-50 hover:ring-deep/40">
              {q.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

export default function CrabyPanel({ status, onStatus, onClose }: { status: CrabyStatus; onStatus: (s: CrabyStatus) => void; onClose: () => void }) {
  const { me, route, go } = useAdmin()
  const [turns, setTurns] = useState<Turn[]>(() => load(me.id))
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** El chat o «Copiloto en Telegram y WhatsApp» (vincular el celular). */
  const [view, setView] = useState<'chat' | 'telegram'>('chat')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    save(me.id, turns)
  }, [me.id, turns])
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [turns, busy])
  useEffect(() => {
    inputRef.current?.focus()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const send = async (text: string) => {
    const q = text.trim()
    if (!q || busy) return
    const next: Turn[] = [...turns, { role: 'user', text: q }]
    setTurns(next)
    setInput('')
    setError(null)
    setBusy(true)
    try {
      const r = await api.post<Answer>('craby/ask', {
        messages: next.slice(-16).map((t) => ({ role: t.role, text: withOutcomes(t).slice(0, t.role === 'user' ? 1500 : 6000) })),
        context: { page: route.page, ...(route.id ? { id: route.id } : {}) },
      })
      setTurns([...next, { role: 'assistant', text: r.reply, cards: r.cards, ...(r.actions?.length ? { actions: r.actions.map((a) => ({ ...a, state: 'pending' as const })) } : {}) }])
      onStatus({ ...status, used_today: r.used_today, daily_limit: r.daily_limit })
    } catch (e) {
      // La pregunta vuelve al campo para intentarla otra vez.
      setTurns(turns)
      setInput(q)
      setError(e instanceof ApiFail ? e.message : 'Copiloto no pudo responder. Intenta de nuevo.')
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }

  const patchAction = (id: string, patch: Partial<CrabyAction>) =>
    setTurns((all) => all.map((t) => (t.actions?.some((a) => a.id === id) ? { ...t, actions: t.actions.map((a) => (a.id === id ? { ...a, ...patch } : a)) } : t)))
  /** Confirmar o cancelar: lo hace el servidor y el resultado es lo que él responde (nunca lo que dijo Copiloto). */
  const act = async (id: string, what: 'confirm' | 'cancel') => {
    patchAction(id, { state: 'busy' })
    try {
      if (what === 'cancel') {
        await api.post(`craby/actions/${id}/cancel`, {})
        patchAction(id, { state: 'cancelled' })
        return
      }
      const r = await api.post<Confirmed>(`craby/actions/${id}/confirm`, {})
      patchAction(id, { state: 'done', message: r.message, ...(r.open ? { open: r.open } : {}) })
      // La cotización sale con el envío de siempre (4 mensajes con su avance), en su ficha.
      if (r.handoff?.kind === 'quote_send') {
        startSend(r.handoff.quote_id)
        go('cotizaciones', r.handoff.quote_id)
        opened()
      }
    } catch (e) {
      patchAction(id, { state: 'failed', message: e instanceof ApiFail ? e.message : 'No se pudo. Inténtalo desde el panel.' })
    }
  }

  const reset = () => {
    setTurns([])
    setError(null)
    setInput('')
    inputRef.current?.focus()
  }
  const draft = (t: string) => {
    setInput(t)
    window.requestAnimationFrame(() => {
      const el = inputRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(t.length, t.length)
      }
    })
  }
  // En el celular el panel ocupa la pantalla: al abrir un registro se cierra para verlo.
  const opened = () => {
    if (!window.matchMedia?.('(min-width: 1024px)').matches) onClose()
  }
  const left = Math.max(status.daily_limit - status.used_today, 0)

  return (
    <div role="dialog" aria-modal="false" aria-label="Copiloto, tu asistente"
      className="fixed inset-0 z-50 flex flex-col bg-cream lg:inset-y-3 lg:left-auto lg:right-3 lg:w-[440px] lg:overflow-hidden lg:rounded-[1.75rem] lg:border-[3px] lg:border-navy lg:shadow-card">
      <header className="flex items-center gap-2.5 border-b-[3px] border-navy bg-sun px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <span aria-hidden className="grid size-11 place-items-center rounded-full bg-white ring-2 ring-navy/20"><Mascot name="paracaidas" className="w-9" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-brand text-xl leading-tight text-navy">Copiloto</h2>
          <p className="truncate text-xs font-bold text-navy/70">
            <span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-palm align-middle" />Tu copiloto · consulta y prepara en vivo
          </p>
        </div>
        {view === 'chat' && !!turns.length && (
          <button type="button" onClick={reset} className="grid size-10 place-items-center rounded-full text-navy hover:bg-white/60" aria-label="Nueva conversación" title="Nueva conversación"><RotateCcw className="size-5" aria-hidden /></button>
        )}
        {view === 'chat' ? (
          <button type="button" onClick={() => setView('telegram')} className="grid size-10 place-items-center rounded-full text-navy hover:bg-white/60" aria-label="Copiloto en Telegram y WhatsApp" title="Copiloto en Telegram y WhatsApp"><Send className="size-5" aria-hidden /></button>
        ) : (
          <button type="button" onClick={() => setView('chat')} className="grid size-10 place-items-center rounded-full text-navy hover:bg-white/60" aria-label="Volver al chat" title="Volver al chat"><ArrowLeft className="size-5" aria-hidden /></button>
        )}
        <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full text-navy hover:bg-white/60" aria-label="Cerrar Copiloto"><X className="size-5" aria-hidden /></button>
      </header>

      {view === 'telegram' ? (
        <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4">
          <div className="space-y-6">
            <MyWhatsapp isAdmin={me.role === 'admin'} onSettings={() => { go('asistente-ia'); opened() }} />
            <MyTelegram isAdmin={me.role === 'admin'} onSettings={() => { go('asistente-ia'); opened() }} />
          </div>
        </div>
      ) : (<>
      <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-4" aria-live="polite">
        {!turns.length ? (
          <Welcome role={me.role} onAsk={(q) => void send(q)} onDraft={draft} onGo={(p) => { go(p); opened() }} />
        ) : (
          turns.map((t, i) => (t.role === 'user' ? (
            <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-navy px-3.5 py-2 text-sm font-semibold text-white">{t.text}</p>
          ) : (
            <div key={i} className="flex gap-2">
              <span aria-hidden className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-white ring-2 ring-navy/15"><Mascot name="paracaidas" className="w-6" /></span>
              <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md bg-white px-3.5 py-2.5 text-sm text-ink ring-1 ring-navy/10"><AnswerView turn={t} onOpen={opened} onAction={(id, what) => void act(id, what)} /></div>
            </div>
          )))
        )}
        {busy && (
          <p role="status" className="flex items-center gap-2 text-sm font-bold text-navy/70">
            <span aria-hidden className="grid size-8 place-items-center rounded-full bg-white ring-2 ring-navy/15"><Mascot name="paracaidas" className="w-6 animate-bounce" /></span>
            Consultando el panel…
          </p>
        )}
        {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 ring-1 ring-red-200">{error}</p>}
        <div ref={endRef} />
      </div>

      <form className="border-t-2 border-navy/10 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2" onSubmit={(e) => { e.preventDefault(); void send(input) }}>
        <div className="flex items-end gap-2">
          <label htmlFor="craby-input" className="sr-only">Escríbele a Copiloto</label>
          <textarea
            id="craby-input"
            ref={inputRef}
            rows={1}
            value={input}
            maxLength={1500}
            disabled={busy || left === 0}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send(input)
              }
            }}
            placeholder={left === 0 ? 'Llegaste al tope de preguntas de hoy' : 'Pregúntale a Copiloto…'}
            className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl bg-sea-50 px-3.5 py-2.5 text-[16px] text-ink outline-none ring-2 ring-navy/10 placeholder:text-slate-500 focus:ring-deep/50 sm:text-sm"
          />
          <button type="submit" disabled={busy || !input.trim() || left === 0} aria-label="Enviar" className="grid size-11 shrink-0 place-items-center rounded-full bg-navy text-white transition hover:bg-deep disabled:opacity-40">
            <ArrowUp className="size-5" aria-hidden />
          </button>
        </div>
        <p className="mt-1.5 text-[0.7rem] font-semibold text-slate-500">
          {left} de {status.daily_limit} preguntas hoy · Copiloto consulta y prepara; nada se hace sin tu «Confirmar».
        </p>
      </form>
      </>)}
    </div>
  )
}
