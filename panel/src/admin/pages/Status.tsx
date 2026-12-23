import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Columns3, ExternalLink, Hourglass, Lock, MapPin, MessageCircle, PiggyBank, type LucideIcon } from 'lucide-react'
import { useAdmin } from '../context'
import { ChatLink } from '../ChatLink'
import { day, longDay, money, monthLabel, relativeDay, shortDay, todayIso, daysFromToday } from '../format'
import { useDebounced, useQuery } from '../hooks'
import { LOST_REASON } from '../labels'
import { Button, Empty, ErrorState, FilterBar, Loading, Modal, PageTitle, ROUND_BTN, SearchInput, Segmented, Select, cx } from '../ui'
import {
  PAY, PAY_ORDER, STAGES, TAG, byStage, matches, monthGrid, paySummary, shiftMonth, stageOf, stageTotal, tripsByDay,
  type Pay, type Stage, type StatusCard, type StatusData,
} from '../status/model'

/**
 * Ventas → Estatus (administrador y asesores): el avance de cada negocio, de la cotización en el chat hasta que el cliente asiste. En
 * tablero (una columna por etapa) o en calendario (por día del viaje), mes a mes, también los meses ya cerrados. Las etapas salen solas de
 * los datos (status_board): pasar de una a otra es cotizar, cobrar o marcar la asistencia, como siempre. El asesor ve solo su cartera.
 */

type View = 'board' | 'calendar'
type PayFilter = 'all' | Exclude<Pay, 'unpaid'>

const initial = (name: string | null | undefined) => (name?.trim()[0] ?? '?').toUpperCase()

/** El tipo de pago de una confirmada como etiqueta: «Pago completo», «Abonó $ 160.000», «Paga al guía / destino». */
function PayChip({ c }: { c: StatusCard }) {
  if (c.pay === 'unpaid') return null
  const p = PAY[c.pay]
  const text = c.pay === 'deposit' ? `Abonó ${money(c.paid_cop)}` : p.label
  return <span className={cx('whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold', p.chip)}>{text}</span>
}

/** «Hoy», «Mañana» o «En 3 días» si el viaje está cerca (como aviso en la tarjeta). */
function TripSoon({ iso, today }: { iso: string | null; today: string }) {
  if (!iso) return null
  const n = daysFromToday(iso, today)
  if (n < 0 || n > 3) return null
  return <span className="whitespace-nowrap rounded-full bg-crab/15 px-2 py-0.5 text-[11px] font-extrabold text-crab-strong first-letter:uppercase">{relativeDay(iso, today)}</span>
}

function CardItem({ c, today, onOpen }: { c: StatusCard; today: string; onOpen: (c: StatusCard) => void }) {
  const cancelled = c.stage === 'cancelled'
  const edge = c.stage === 'confirmed' && c.pay !== 'unpaid' ? PAY[c.pay].edge : c.stage === 'preconfirmed' && c.pay === 'verifying' ? PAY.verifying.edge : 'border-l-transparent'
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(c)}
        className={cx('w-full rounded-xl border border-l-4 border-navy/10 bg-white p-2.5 text-left shadow-sm transition hover:-translate-y-px hover:shadow-md', edge, cancelled && 'opacity-75')}
      >
        <span className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
          <span title="Registro">{shortDay(c.created_date)}</span>
          {c.number ? <span className="font-extrabold text-crab-strong">#{c.number}</span> : <span />}
          <span title="Fecha del viaje">{c.trip_date ? shortDay(c.trip_date) : 'Sin fecha'}</span>
        </span>
        <span className="mt-1 flex items-center gap-1.5">
          <span title={c.owner_name ?? 'Sin asesor'} className="grid size-5 shrink-0 place-items-center rounded-full bg-navy/10 text-[10px] font-extrabold text-navy">{initial(c.owner_name)}</span>
          <span className="truncate text-sm font-extrabold text-navy">{c.name}</span>
          {!cancelled && <TripSoon iso={c.trip_date} today={today} />}
        </span>
        {c.plans && <span className="mt-0.5 block truncate text-xs text-slate-600">{c.plans}</span>}
        <span className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
          <span className={cx('text-sm font-bold tabular-nums text-navy', cancelled && 'line-through')}>{c.kind === 'prospect' ? (c.pax ? `${c.pax} pax · en chat` : 'Cotizó en chat') : money(c.amount_cop)}</span>
          {c.stage === 'confirmed' && <PayChip c={c} />}
          {c.stage === 'preconfirmed' && c.pay === 'verifying' && <PayChip c={c} />}
          {c.tag && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-extrabold text-rose-800">{TAG[c.tag]}</span>}
          {c.stage === 'preconfirmed' && c.kind === 'quote' && !c.tag && !!c.views && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-800">Vista {c.views}×</span>}
        </span>
        {c.stage === 'confirmed' && c.pay === 'deposit' && <span className="mt-1 block text-[11px] font-semibold text-amber-800">Falta {money(c.balance_cop)}</span>}
      </button>
    </li>
  )
}

/** Las cuatro formas de confirmar: pastillas de color (no tarjetas), para que no se confundan con las reservas. Elegida = color sólido. */
const PILLS: Record<(typeof PAY_ORDER)[number], { label: string; icon: LucideIcon; soft: string; solid: string }> = {
  paid: { label: 'Pago completo', icon: CircleCheck, soft: 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200', solid: 'bg-emerald-600 text-white' },
  deposit: { label: 'Abono', icon: PiggyBank, soft: 'bg-amber-200/70 text-amber-950 hover:bg-amber-200', solid: 'bg-amber-500 text-white' },
  onsite: { label: 'Paga al guía', icon: MapPin, soft: 'bg-sky-100 text-sky-900 hover:bg-sky-200', solid: 'bg-sky-600 text-white' },
  verifying: { label: 'Por verificar', icon: Hourglass, soft: 'bg-violet-100 text-violet-900 hover:bg-violet-200', solid: 'bg-violet-600 text-white' },
}

/** Dentro de Confirmada: cómo pagó cada una (completo, abono, al guía o por verificar). Tocar una filtra la columna; tocarla otra vez, todas. */
function PayFilters({ cards, value, onChange }: { cards: StatusCard[]; value: PayFilter; onChange: (v: PayFilter) => void }) {
  const sum = paySummary(cards)
  return (
    <div className="grid gap-1 border-b border-amber-300/70 px-2 py-2" role="group" aria-label="Tipo de pago">
      {PAY_ORDER.map((k) => {
        const t = PILLS[k]
        const on = value === k
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            title={PAY[k].label}
            onClick={() => onChange(on ? 'all' : k)}
            className={cx('flex h-7 items-center gap-2 rounded-full pl-2.5 pr-1 text-xs font-extrabold transition active:scale-[0.97]', on ? cx(t.solid, 'shadow-sm') : t.soft, sum[k].n === 0 && !on && 'opacity-50')}
          >
            <t.icon className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-left">{t.label}</span>
            <span className={cx('grid min-w-6 place-items-center rounded-full px-1.5 text-[11px] tabular-nums leading-5', on ? 'bg-white/25' : 'bg-white/80')}>{sum[k].n}</span>
          </button>
        )
      })}
    </div>
  )
}

const PHONE = '(max-width: 767px)'

/** Sigue un media query (se actualiza al girar el celular o cambiar el tamaño de la ventana). */
function useMedia(query: string): boolean {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
  const [on, setOn] = useState(get)
  useEffect(() => {
    const mq = window.matchMedia?.(query)
    if (!mq) return
    const fn = () => setOn(mq.matches)
    mq.addEventListener?.('change', fn)
    return () => mq.removeEventListener?.('change', fn)
  }, [query])
  return on
}

/**
 * Una etapa. La columna mide lo que queda de pantalla debajo de los filtros: se ven las tarjetas que caben y el resto se recorre con scroll
 * DENTRO de la columna (la página no se alarga). Una columna con pocas tarjetas queda corta.
 */
function Column({ s, all, today, onOpen, pay, setPay }: {
  s: (typeof STAGES)[number]; all: StatusCard[]; today: string; onOpen: (c: StatusCard) => void; pay: PayFilter; setPay: (p: PayFilter) => void
}) {
  const list = s.id === 'confirmed' && pay !== 'all' ? all.filter((c) => c.pay === pay) : all
  return (
    <section aria-label={s.label} className={cx('flex max-h-[var(--col-h,calc(100dvh-19rem))] min-w-0 flex-col overflow-hidden rounded-2xl', s.id === 'confirmed' ? 'bg-amber-50 shadow-md ring-2 ring-amber-400' : 'bg-slate-50 ring-1 ring-navy/10')}>
      <header className={cx('flex items-center justify-between gap-2 border-b-[3px] px-3 py-2', s.head)} title={s.hint}>
        <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-extrabold uppercase tracking-wide">
          <span className={cx('size-2 shrink-0 rounded-full', s.dot)} aria-hidden />
          {s.label}
          {s.auto && <Lock className="size-3 shrink-0 opacity-60" aria-label="Automática" />}
        </span>
        <span className="rounded-full bg-white px-2 text-xs font-extrabold tabular-nums">{all.length}</span>
      </header>
      {s.id === 'confirmed' && all.length > 0 && <PayFilters cards={all} value={pay} onChange={setPay} />}
      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-2" aria-label={`Tarjetas de ${s.label}`}>
        {list.map((c) => <CardItem key={c.key} c={c} today={today} onOpen={onOpen} />)}
        {list.length === 0 && <li className="p-3 text-center text-xs font-semibold text-slate-500">Nada en este mes</li>}
      </ul>
      <footer className="border-t border-navy/10 bg-white px-3 py-2">
        <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Total etapa</p>
        <p className="font-brand text-lg leading-tight text-navy tabular-nums">{money(stageTotal(list))}</p>
      </footer>
    </section>
  )
}

/**
 * El tablero se adapta a la pantalla: en el computador, las cinco etapas lado a lado (en una pantalla angosta se desliza de lado); en el
 * celular, una etapa a la vez a todo el ancho, elegida con las pestañas de arriba (con cuántas tiene cada una).
 */
/**
 * Alto de las columnas: lo que queda de la ventana debajo del tablero (en laptop, en pantalla grande o en el celular), para que la página no se
 * alargue y cada columna se recorra por dentro. Se guarda como variable de CSS (--col-h) y se recalcula al cambiar el tamaño de la ventana.
 */
function useFitHeight(deps: unknown) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY
      // Abajo: el relleno de la página (y, en el celular, la barra de navegación y las pestañas de etapa, que van arriba de la columna).
      const gap = window.innerWidth >= 1024 ? 72 : window.innerWidth >= 768 ? 116 : 160
      el.style.setProperty('--col-h', `${Math.max(256, Math.round(window.innerHeight - top - gap))}px`)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [deps])
  return ref
}

function Board({ cards, today, onOpen }: { cards: StatusCard[]; today: string; onOpen: (c: StatusCard) => void }) {
  const cols = byStage(cards)
  const [pay, setPay] = useState<PayFilter>('all')
  const phone = useMedia(PHONE)
  const [stage, setStage] = useState<Stage>('confirmed')
  const fit = useFitHeight(phone)
  if (phone) {
    const s = stageOf(stage)
    return (
      <div ref={fit} className="space-y-3">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Etapa">
          {STAGES.map((x) => (
            <button key={x.id} type="button" aria-pressed={stage === x.id} onClick={() => setStage(x.id)} className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold ring-1 ring-navy/15', stage === x.id ? 'bg-navy-soft text-white' : 'bg-white text-navy')}>
              <span className={cx('size-2 rounded-full', x.dot)} aria-hidden />{x.label}<span className="tabular-nums opacity-80">{cols[x.id].length}</span>
            </button>
          ))}
        </div>
        <Column key={s.id} s={s} all={cols[s.id]} today={today} onOpen={onOpen} pay={pay} setPay={setPay} />
      </div>
    )
  }
  return (
    <div ref={fit} className="-mx-1 overflow-x-auto px-1 pb-2">
      <div className="grid min-w-[60rem] grid-cols-5 items-start gap-3">
        {STAGES.map((s) => <Column key={s.id} s={s} all={cols[s.id]} today={today} onOpen={onOpen} pay={pay} setPay={setPay} />)}
      </div>
    </div>
  )
}

/** En el calendario no cabe el nombre largo del pago. */
const PAY_SHORT: Record<Exclude<Pay, 'unpaid'>, string> = { paid: 'Completo', deposit: 'Abono', onsite: 'Guía', verifying: 'Verificar' }

const WEEK = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const PER_DAY = 3

function Calendar({ month, cards, today, onOpen, onDay }: { month: string; cards: StatusCard[]; today: string; onOpen: (c: StatusCard) => void; onDay: (iso: string) => void }) {
  const trips = tripsByDay(cards)
  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-navy/10">
      <div className="grid min-w-[52rem] grid-cols-7">
        {WEEK.map((w) => <div key={w} className="border-b border-navy/10 py-2 text-center text-xs font-extrabold uppercase text-slate-500">{w}</div>)}
        {monthGrid(month).flat().map((d) => {
          const list = trips.get(d.iso) ?? []
          const isToday = d.iso === today
          return (
            <div key={d.iso} className={cx('min-h-[7.5rem] border-b border-r border-navy/10 p-1.5', !d.inMonth && 'bg-slate-50 text-slate-400')}>
              <div className="flex items-center justify-between">
                <span className={cx('grid size-6 place-items-center rounded-full text-xs font-bold', isToday ? 'bg-deep text-white' : 'text-navy')}>{Number(d.iso.slice(8))}</span>
                {list.length > 0 && (
                  <button type="button" onClick={() => onDay(d.iso)} className="rounded-full bg-violet-100 px-2 text-[11px] font-extrabold text-violet-800 hover:bg-violet-200">
                    {list.length} {list.length === 1 ? 'viaje' : 'viajes'}
                  </button>
                )}
              </div>
              <ul className="mt-1 space-y-0.5">
                {list.slice(0, PER_DAY).map((c) => (
                  <li key={c.key}>
                    <button type="button" onClick={() => onOpen(c)} className="flex w-full items-center gap-1 truncate rounded px-0.5 text-left text-[11px] text-navy hover:bg-navy/5" title={`${stageOf(c.stage).label}${c.stage === 'confirmed' && c.pay !== 'unpaid' ? ` · ${PAY[c.pay].label}` : ''}`}>
                      <span className={cx('size-1.5 shrink-0 rounded-full', stageOf(c.stage).dot)} aria-hidden />
                      <span className="truncate">{c.name}</span>
                      {c.stage === 'confirmed' && c.pay !== 'unpaid' && <span className={cx('ml-auto shrink-0 rounded px-1 text-[10px] font-extrabold', PAY[c.pay].chip)}>{PAY_SHORT[c.pay]}</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {list.length > PER_DAY && <button type="button" onClick={() => onDay(d.iso)} className="mt-0.5 text-[11px] font-bold text-deep hover:underline">+{list.length - PER_DAY} más</button>}
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-3 border-t border-navy/10 px-3 py-2 text-xs font-semibold text-slate-600">
        {STAGES.filter((s) => s.id !== 'cancelled').map((s) => <span key={s.id} className="flex items-center gap-1"><span className={cx('size-2 rounded-full', s.dot)} />{s.label}</span>)}
        <span className="ml-auto flex flex-wrap items-center gap-1.5">Confirmadas: {(['paid', 'deposit', 'onsite'] as const).map((k) => <span key={k} className={cx('rounded px-1.5 text-[11px] font-extrabold', PAY[k].chip)}>{PAY[k].label}</span>)}</span>
      </div>
    </div>
  )
}

/** Detalle corto de una tarjeta, con el atajo a su cotización, su reserva o su potencial. */
function Detail({ c, onClose }: { c: StatusCard; onClose: () => void }) {
  const { me, go } = useAdmin()
  const open = () => {
    onClose()
    if (c.kind === 'quote') go('cotizaciones', c.id)
    else if (c.kind === 'booking') go(me.role === 'admin' ? 'reservas' : 'consulta', c.id)
    else go('potenciales')
  }
  const s = stageOf(c.stage)
  const rows: [string, React.ReactNode][] = [
    ['Etapa', <span className="inline-flex items-center gap-1.5"><span className={cx('size-2 rounded-full', s.dot)} />{s.label}{c.tag ? ` · ${TAG[c.tag]}` : ''}</span>],
    ...(c.stage === 'confirmed' && c.pay !== 'unpaid' ? [['Pago', PAY[c.pay].label] as [string, React.ReactNode]] : []),
    ['Viaje', c.trip_date ? `${longDay(c.trip_date)}${c.trip_end && c.trip_end !== c.trip_date ? ` al ${day(c.trip_end, false)}` : ''}` : 'Sin fecha'],
    ['Experiencias', c.plans ?? '—'],
    ...(c.kind !== 'prospect' ? [['Valor', money(c.amount_cop)], ['Pagado', money(c.paid_cop)], ['Falta', money(c.balance_cop)]] as [string, React.ReactNode][] : []),
    ...(c.pax ? [['Pasajeros', String(c.pax)] as [string, React.ReactNode]] : []),
    ...(c.kind === 'quote' && c.valid_until ? [['Vigente hasta', day(c.valid_until)] as [string, React.ReactNode]] : []),
    ...(c.followup_date ? [['Próximo seguimiento', day(c.followup_date)] as [string, React.ReactNode]] : []),
    ...(c.reason ? [['Motivo', LOST_REASON[c.reason] ?? c.reason] as [string, React.ReactNode]] : []),
    ...(c.note ? [['Nota', c.note] as [string, React.ReactNode]] : []),
    ['Asesor', c.owner_name ?? (c.kind === 'booking' ? 'Web (sin asesor)' : 'Sin asignar')],
    ['Registro', day(c.created_date)],
  ]
  return (
    <Modal title={`${c.name}${c.number ? ` · #${c.number}` : ''}`} onClose={onClose}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-bold text-slate-500">{k}</dt>
            <dd className="font-semibold text-navy">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" onClick={open}><ExternalLink className="size-4" aria-hidden /> {c.kind === 'quote' ? 'Abrir cotización' : c.kind === 'booking' ? 'Abrir reserva' : 'Ir a Potenciales'}</Button>
        <ChatLink phone={c.phone} of={{ kind: c.kind, id: c.id }} name={c.name} label={`Escribirle a ${c.name}`} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700"><MessageCircle className="size-4" aria-hidden /> Chat</ChatLink>
      </div>
    </Modal>
  )
}

function DayList({ iso, cards, onOpen, onClose }: { iso: string; cards: StatusCard[]; onOpen: (c: StatusCard) => void; onClose: () => void }) {
  return (
    <Modal title={`Viajes del ${longDay(iso)}`} onClose={onClose}>
      <ul className="space-y-2">
        {cards.map((c) => (
          <li key={c.key}>
            <button type="button" onClick={() => onOpen(c)} className="flex w-full items-center justify-between gap-2 rounded-xl bg-slate-50 p-2 text-left hover:bg-navy/5">
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-extrabold text-navy"><span className={cx('size-2 rounded-full', stageOf(c.stage).dot)} />{c.name}</span>
                <span className="block truncate text-xs text-slate-600">{stageOf(c.stage).label}{c.plans ? ` · ${c.plans}` : ''}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-bold tabular-nums text-navy">{c.kind === 'prospect' ? '' : money(c.amount_cop)}</span>
                {c.stage === 'confirmed' && <PayChip c={c} />}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

export default function Status() {
  const { me } = useAdmin()
  const today = todayIso()
  const [view, setView] = useState<View>('board')
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`)
  const [basis, setBasis] = useState<'trip' | 'sale'>('trip')
  const [owner, setOwner] = useState('')
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 250)
  const [opened, setOpened] = useState<StatusCard | null>(null)
  const [dayOpen, setDayOpen] = useState<string | null>(null)
  // El calendario siempre va por fecha del viaje.
  const res = useQuery<StatusData>('status-board', { month, basis: view === 'calendar' ? 'trip' : basis }, { refreshMs: 120_000 })
  const all = useMemo(() => res.data?.cards ?? [], [res.data])
  const owners = useMemo(() => [...new Map(all.filter((c) => c.owner_id).map((c) => [c.owner_id!, c.owner_name ?? 'Sin nombre'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all])
  const cards = all.filter((c) => (!owner || (owner === 'none' ? !c.owner_id : c.owner_id === owner)) && matches(c, q))
  const dayCards = dayOpen ? tripsByDay(cards).get(dayOpen) ?? [] : []

  return (
    <>
      <PageTitle
        title="Estatus"
        // En pantallas bajas (laptop) se esconde la explicación: más espacio para las tarjetas.
        sub={<span className="[@media(max-height:820px)]:hidden">El avance de cada venta: de la cotización en el chat hasta que el cliente asiste. Cambia sola al cotizar, cobrar o marcar la asistencia.</span>}
      />
      <FilterBar>
        <Segmented label="Vista" value={view} onChange={setView} options={[{ id: 'board', label: 'Tablero', icon: Columns3 }, { id: 'calendar', label: 'Calendario', icon: CalendarDays }]} />
        <div className="flex items-center gap-1.5" role="group" aria-label="Mes">
          <button type="button" className={ROUND_BTN} onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Mes anterior"><ChevronLeft className="size-4" /></button>
          <span className="min-w-[9.5rem] text-center font-brand text-lg text-navy first-letter:uppercase">{monthLabel(month)}</span>
          <button type="button" className={ROUND_BTN} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Mes siguiente"><ChevronRight className="size-4" /></button>
          {month.slice(0, 7) !== today.slice(0, 7) && <Button small variant="ghost" onClick={() => setMonth(`${today.slice(0, 7)}-01`)}>Hoy</Button>}
        </div>
        {view === 'board' && (
          <Segmented label="Qué fecha cuenta" value={basis} onChange={setBasis} options={[{ id: 'trip', label: 'Por fecha de viaje' }, { id: 'sale', label: 'Por fecha de venta' }]} />
        )}
        <SearchInput label="Buscar cliente, celular, número o experiencia" value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar cliente o #cotización" />
        {me.role === 'admin' && (
          <Select aria-label="De quién" value={owner} onChange={(e) => setOwner(e.target.value)} className="sm:w-auto">
            <option value="">Todo el equipo</option>
            {owners.map(([id, name]) => <option key={id} value={id}>{id === me.id ? 'Míos' : name}</option>)}
            <option value="none">Sin asesor (web)</option>
          </Select>
        )}
      </FilterBar>
      {view === 'board' && basis === 'sale' && <p className="mb-2 text-xs font-semibold text-slate-600">Por fecha de venta: cada negocio cae en el mes en que se cotizó, se vendió o se canceló. Úsalo para revisar los cierres de meses anteriores.</p>}
      {res.loading && !res.data && <Loading rows={6} />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && all.length === 0 && <Empty title="Nada en este mes" hint="Cambia de mes o de fecha (viaje o venta)." />}
      {res.data && all.length > 0 && (view === 'board'
        ? <Board key={`${month}${basis}`} cards={cards} today={res.data.today ?? today} onOpen={setOpened} />
        : <Calendar month={month} cards={cards} today={res.data.today ?? today} onOpen={setOpened} onDay={setDayOpen} />)}
      {dayOpen && !opened && <DayList iso={dayOpen} cards={dayCards} onOpen={(c) => setOpened(c)} onClose={() => setDayOpen(null)} />}
      {opened && <Detail c={opened} onClose={() => setOpened(null)} />}
    </>
  )
}
