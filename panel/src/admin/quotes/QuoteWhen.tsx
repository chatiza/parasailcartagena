import { useId } from 'react'
import { AlertCircle, AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, ChevronRight, CircleDashed } from 'lucide-react'
import { DateField } from '../../components/DateField'
import { DEFAULT_VALID_DAYS } from '../../lib/quotes'
import { addDays, longDay, relativeDay } from '../format'
import { DateInWords, cx } from '../ui'

const fmt = (iso: string, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', ...o }).format(new Date(`${iso}T12:00:00Z`)).replace('.', '')
/** «dom 22 nov». */
export const shortDay = (iso: string): string => `${fmt(iso, { weekday: 'short' })} ${fmt(iso, { day: 'numeric' })} ${fmt(iso, { month: 'short' })}`

/**
 * Los próximos 7 días como fichas de calendario (un toque, sin abrir el calendario): casi todas las actividades se cotizan para esta
 * semana. Cada ficha se anuncia con la fecha completa («domingo, 22 de noviembre de 2026»).
 */
export function DayStrip({ value, today, onPick, label }: { value: string; today: string; onPick: (iso: string) => void; label: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  return (
    <div role="group" aria-label={label} className="grid grid-cols-7 gap-1 sm:gap-1.5">
      {days.map((iso, i) => {
        const on = value === iso
        return (
          <button key={iso} type="button" aria-pressed={on} aria-label={longDay(iso)} onClick={() => onPick(iso)}
            className={cx('flex min-w-0 flex-col items-center rounded-xl py-1.5 ring-2 ring-inset transition active:scale-95',
              on ? 'bg-deep text-white ring-deep shadow-md shadow-deep/30' : 'bg-white text-navy ring-navy/10 hover:ring-deep/40')}>
            <span className={cx('text-[10px] font-extrabold uppercase leading-tight', !on && i === 0 && 'text-coral-strong')}>{i === 0 ? 'Hoy' : fmt(iso, { weekday: 'short' })}</span>
            <span className="font-brand text-lg leading-tight">{fmt(iso, { day: 'numeric' })}</span>
            <span className={cx('text-[10px] font-bold leading-tight', on ? 'text-white/80' : 'text-slate-500')}>{fmt(iso, { month: 'short' })}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * «¿Qué día es la actividad?» de un producto: va arriba, justo después de elegirlo. Los próximos 7 días a un toque, «Otra fecha» para
 * cualquier día y «Por definir» si el cliente aún no sabe. Dejarla vacía sin decidir no se puede: es lo que más se olvida.
 */
export function ActivityWhen({ anchor, date, tbd, today, onDate, onTbd, children }: {
  anchor: string; date: string; tbd: boolean; today: string; onDate: (iso: string) => void; onTbd: () => void; children?: React.ReactNode
}) {
  const id = useId()
  const missing = !date && !tbd
  // Un día de la tira ya se ve marcado arriba: «Otra fecha» solo muestra los que quedan fuera de ella.
  const inStrip = !!date && date >= today && date <= addDays(today, 6)
  return (
    <div id={anchor} className={cx('scroll-mt-24 rounded-2xl p-2.5 ring-2 transition sm:p-3', missing ? 'bg-amber-50 ring-amber-300' : 'bg-sea-50 ring-sea-100')}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-extrabold text-navy"><CalendarDays className="size-4" aria-hidden /> ¿Qué día es la actividad?</p>
        {missing && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-extrabold text-amber-900">Falta</span>}
      </div>
      <DayStrip value={date} today={today} onPick={onDate} label="Próximos 7 días" />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <label htmlFor={id} className="sr-only">Fecha de la actividad</label>
          <DateField id={id} value={inStrip ? '' : date} min={today} clearable onChange={onDate} placeholder="Otra fecha" />
        </div>
        <button type="button" aria-pressed={!date && tbd} onClick={onTbd}
          className={cx('flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border-2 px-2 text-sm font-bold transition',
            !date && tbd ? 'border-navy bg-navy text-white' : 'border-navy/15 bg-white text-navy hover:border-navy/30')}>
          <CircleDashed className="size-4" aria-hidden /> Por definir
        </button>
      </div>
      {date ? <DateInWords iso={date} />
        : tbd ? <p className="mt-1.5 text-xs font-semibold text-slate-600">El cliente verá «Fecha por definir». Para venderla sí se necesita la fecha.</p>
          : <p className="mt-1.5 text-xs font-bold text-amber-800">Elige el día, o «Por definir» si el cliente aún no sabe.</p>}
      {children && <div className="mt-3">{children}</div>}
    </div>
  )
}

/**
 * «Vigente hasta» con atajos. Mientras el asesor no la toca es automática: 3 días, o hasta el día de la primera actividad si es antes.
 * Avisa si vence después de la actividad y no deja guardar una que ya venció (al editar una cotización vieja).
 */
export function ValidityPicker({ value, auto, today, firstActivity, onPick }: {
  value: string; auto: boolean; today: string; firstActivity: string | null; onPick: (iso: string) => void
}) {
  const id = useId()
  const chips = [
    { iso: today, label: 'Hoy' },
    { iso: addDays(today, 1), label: 'Mañana' },
    { iso: addDays(today, DEFAULT_VALID_DAYS), label: `En ${DEFAULT_VALID_DAYS} días` },
    { iso: addDays(today, 7), label: 'En 1 semana' },
  ]
  if (firstActivity && !chips.some((c) => c.iso === firstActivity)) chips.push({ iso: firstActivity, label: 'Día de la actividad' })
  const expired = !value || value < today
  const afterActivity = !expired && !!firstActivity && value > firstActivity
  return (
    <div id="q-valid" className="scroll-mt-24">
      <label htmlFor={id} className="mb-1 flex items-center gap-1.5 text-xs font-extrabold text-navy"><CalendarClock className="size-4" aria-hidden /> Vigente hasta</label>
      <div role="group" aria-label="Atajos de vigencia" className="mb-2 flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button key={c.label} type="button" aria-pressed={value === c.iso} onClick={() => onPick(c.iso)}
            className={cx('min-h-9 rounded-full px-3 text-xs font-bold ring-1 transition', value === c.iso ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}>
            {c.label}
          </button>
        ))}
      </div>
      <DateField id={id} value={value} min={today} onChange={onPick} required placeholder="Elige la fecha" />
      {expired ? (
        <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-sm font-bold text-red-700"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> La vigencia ya pasó: elige hasta cuándo puede pagarla.</p>
      ) : (
        <p className="mt-1.5 text-sm font-extrabold text-deep first-letter:uppercase">
          Vence el {longDay(value)} · {relativeDay(value, today)}
          {auto && <span className="ml-1.5 rounded-full bg-sea-100 px-2 py-0.5 align-middle text-[11px] font-extrabold text-navy">automática</span>}
        </p>
      )}
      {afterActivity && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="size-4 shrink-0" aria-hidden /> Vence después de la actividad ({shortDay(firstActivity)}).
          <button type="button" onClick={() => onPick(firstActivity)} className="font-extrabold text-deep underline">Que venza ese día</button>
        </div>
      )}
      <p className="mt-1 text-xs font-medium text-slate-500">
        {auto ? `Automática: ${DEFAULT_VALID_DAYS} días, o hasta el día de la actividad si es antes. ` : ''}Después de esta fecha el cliente ve la cotización vencida y no puede pagarla en línea.
      </p>
    </div>
  )
}

/** Un punto de «Antes de enviar». `missing` no deja guardar; `warn` avisa; `info` es una decisión ya tomada (p. ej. «Por definir»). */
export interface QuoteCheck {
  key: string
  /** Id del bloque al que lleva el toque. */
  anchor: string
  /** El producto que hay que abrir (si es de un producto). */
  itemKey?: string
  label: string
  detail: string
  /** Lo que falta, en dos o tres palabras (para la barra del total en el celular). */
  short?: string
  state: 'ok' | 'missing' | 'warn' | 'info'
}

const ICON = {
  ok: { Icon: CheckCircle2, cls: 'text-emerald-600', text: 'text-ink' },
  missing: { Icon: AlertCircle, cls: 'text-coral-strong', text: 'text-coral-strong' },
  warn: { Icon: AlertTriangle, cls: 'text-amber-600', text: 'text-amber-800' },
  info: { Icon: CircleDashed, cls: 'text-slate-400', text: 'text-slate-600' },
} as const

/** «Antes de enviar»: cliente, cada producto con su fecha, vigencia y pago. Cada punto lleva a donde se arregla. */
export function QuoteChecklist({ checks, onGo }: { checks: QuoteCheck[]; onGo: (c: QuoteCheck) => void }) {
  const missing = checks.filter((c) => c.state === 'missing').length
  return (
    <section aria-label="Antes de enviar" className="rounded-[1.5rem] bg-white p-2 shadow-card ring-2 ring-navy/10">
      <header className="flex items-center justify-between gap-2 px-2 pb-1 pt-1.5">
        <h2 className="font-brand text-lg leading-tight text-navy">Antes de enviar</h2>
        <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-extrabold', missing ? 'bg-rose-50 text-coral-strong ring-1 ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200')}>
          {missing ? `Falta${missing > 1 ? 'n' : ''} ${missing}` : 'Todo listo'}
        </span>
      </header>
      <ul>
        {checks.map((c) => {
          const { Icon, cls, text } = ICON[c.state]
          return (
            <li key={c.key}>
              <button type="button" onClick={() => onGo(c)} className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition hover:bg-sea-50">
                <Icon className={cx('size-5 shrink-0', cls)} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-extrabold uppercase tracking-wide text-navy/55">{c.label}</span>
                  <span className={cx('block truncate text-sm font-bold', text)}>{c.detail}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-navy/30" aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
