import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { addDaysISO, parseISODate, toISODate } from '../lib/dates'
import type { Lang } from '../config/types'

interface Props {
  id: string
  /** Fecha elegida, `YYYY-MM-DD` (o vacío). */
  value: string
  /** Primera fecha elegible, `YYYY-MM-DD`. Sin ella (panel interno: reportes, pagos), desde 2020. */
  min?: string
  onChange: (v: string) => void
  placeholder: string
  invalid?: boolean
  describedBy?: string
  /** Idioma de meses, días y textos. Por defecto español (la página del Club no usa el selector de idioma). */
  lang?: Lang
  /** Última fecha elegible. Por defecto, 18 meses después de `min`. */
  max?: string
  /** Días que la web conoce como cerrados (se ven tachados y no se pueden elegir). */
  isDayDisabled?: (iso: string) => boolean
  /** Obligatoria: el formulario no se envía vacío (validación del navegador, como el campo nativo). */
  required?: boolean
  /** Nombre del campo cuando no hay una etiqueta `<label>` a la vista. */
  ariaLabel?: string
  /** Fecha opcional: el calendario muestra «Quitar fecha» para dejarla vacía. */
  clearable?: boolean
}

const TEXT = {
  es: {
    title: '¿Qué día?',
    close: 'Cerrar calendario',
    prev: 'Mes anterior',
    next: 'Mes siguiente',
    today: 'Hoy',
    tomorrow: 'Mañana',
    yesterday: 'Ayer',
    clear: 'Quitar fecha',
    closed: 'cerrado',
    chosen: 'elegido',
    legendOpen: 'Disponible',
    legendChosen: 'Elegido',
    legendClosed: 'Cerrado',
    weekdays: ['L', 'M', 'M', 'J', 'V', 'S', 'D'],
  },
  en: {
    title: 'Which day?',
    close: 'Close calendar',
    prev: 'Previous month',
    next: 'Next month',
    today: 'Today',
    tomorrow: 'Tomorrow',
    yesterday: 'Yesterday',
    clear: 'Clear date',
    closed: 'closed',
    chosen: 'selected',
    legendOpen: 'Available',
    legendChosen: 'Selected',
    legendClosed: 'Closed',
    weekdays: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
  },
} as const

const MOBILE = '(max-width: 639px)'
const DEFAULT_RANGE_DAYS = 548
/** Sin `min` (fechas pasadas del panel interno): desde aquí. */
const EARLIEST = '2020-01-01'

/** En pantallas estrechas el calendario sube desde abajo como una hoja; en las anchas se despliega bajo el campo. */
function useIsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia?.(MOBILE)
      m?.addEventListener('change', cb)
      return () => m?.removeEventListener('change', cb)
    },
    () => window.matchMedia?.(MOBILE).matches ?? false,
    () => false,
  )
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const iso = (y: number, m: number, d: number) => toISODate(new Date(y, m, d))
const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"])'

interface Cell {
  iso: string
  day: number
}

/** Cuadrícula del mes: semanas de lunes a domingo; `null` rellena los huecos. */
function monthRows(y: number, m: number): (Cell | null)[][] {
  const lead = (new Date(y, m, 1).getDay() + 6) % 7
  const total = new Date(y, m + 1, 0).getDate()
  const cells: (Cell | null)[] = Array.from({ length: lead }, () => null)
  for (let d = 1; d <= total; d++) cells.push({ iso: iso(y, m, d), day: d })
  while (cells.length % 7) cells.push(null)
  const rows: (Cell | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7))
  return rows
}

/**
 * Selector de fecha de Parasail Cartagena: calendario mensual propio (sin librerías) con la identidad de la marca.
 * Escritorio: se despliega bajo el campo. Móvil: hoja inferior con atajos «Hoy / Mañana».
 * El valor sigue siendo texto `YYYY-MM-DD`, igual que antes: no cambia nada del estado ni del servidor.
 */
export function DateField({ id, value, min: minProp, onChange, placeholder, invalid, describedBy, lang = 'es', max, isDayDisabled, required, ariaLabel, clearable }: Props) {
  const min = minProp || EARLIEST
  const t = TEXT[lang]
  const locale = lang === 'es' ? 'es-CO' : 'en-US'
  const mobile = useIsMobile()
  const titleId = useId()
  const monthId = useId()
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(() => ({ y: 0, m: 0 }))
  const [focusIso, setFocusIso] = useState(min)

  const selected = parseISODate(value) ? value : ''
  const todayIso = toISODate(new Date())
  // Web: 18 meses desde el mínimo. Panel interno sin mínimo (ventas, reprogramaciones): hasta 5 años adelante.
  const last = max || addDaysISO(min > todayIso ? min : todayIso, minProp ? DEFAULT_RANGE_DAYS : 5 * 366)
  const clamp = (v: string) => (v < min ? min : v > last ? last : v)
  const stateOf = (v: string): 'past' | 'far' | 'closed' | null => (v < min ? 'past' : v > last ? 'far' : isDayDisabled?.(v) ? 'closed' : null)
  const pickable = (v: string) => stateOf(v) === null

  const longDay = (v: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(parseISODate(v)!)
  const triggerText = selected ? cap(new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(parseISODate(selected)!)) : ''
  const monthTitle = `${cap(new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(view.y, view.m, 1)))} ${view.y}`

  const showView = (v: string) => {
    const d = parseISODate(v)!
    setView({ y: d.getFullYear(), m: d.getMonth() })
  }
  const openPanel = () => {
    const start = selected && pickable(selected) ? selected : clamp(todayIso)
    setFocusIso(start)
    showView(start)
    setOpen(true)
  }
  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus({ preventScroll: true })
  }
  const pick = (v: string) => {
    if (!pickable(v)) return
    onChange(v)
    close()
  }

  // Al abrir (y al moverse con el teclado) el foco va al día correspondiente.
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    panel?.querySelector<HTMLElement>(`[data-iso="${focusIso}"]`)?.focus({ preventScroll: true })
  }, [open, focusIso])

  // Escritorio: que el desplegable no quede cortado por el borde inferior de la pantalla.
  useEffect(() => {
    if (open && !mobile) panelRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, mobile])

  // Móvil: la página de fondo no se desplaza mientras la hoja está abierta.
  useEffect(() => {
    if (!open || !mobile) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open, mobile])

  // Escritorio: tocar fuera cierra el desplegable.
  useEffect(() => {
    if (!open || mobile) return
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open, mobile])

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      // Dentro del modal de reserva, Esc cierra solo el calendario y no toda la reserva.
      e.stopPropagation()
      e.preventDefault()
      close()
      return
    }
    if (e.key !== 'Tab' || !panelRef.current) return
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (!items.length) return
    const first = items[0]!
    const lastItem = items[items.length - 1]!
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      lastItem.focus()
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault()
      first.focus()
    }
  }

  const monthKey = iso(view.y, view.m, 1).slice(0, 7)
  const canPrev = monthKey > min.slice(0, 7)
  const canNext = monthKey < last.slice(0, 7)
  const shiftView = (delta: number) => {
    const d = new Date(view.y, view.m + delta, 1)
    setView({ y: d.getFullYear(), m: d.getMonth() })
  }
  // Solo un día del mes entra en el orden de Tab (el resto se recorre con flechas).
  const tabIso = focusIso.slice(0, 7) === monthKey ? focusIso : clamp(iso(view.y, view.m, 1))

  const onGridKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const cur = parseISODate(tabIso)
    if (!cur) return
    const monthShift = (n: number) => {
      const target = new Date(cur.getFullYear(), cur.getMonth() + n, 1)
      const days = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
      return iso(target.getFullYear(), target.getMonth(), Math.min(cur.getDate(), days))
    }
    const weekday = (cur.getDay() + 6) % 7
    const next: string | null =
      e.key === 'ArrowLeft' ? addDaysISO(tabIso, -1)
      : e.key === 'ArrowRight' ? addDaysISO(tabIso, 1)
      : e.key === 'ArrowUp' ? addDaysISO(tabIso, -7)
      : e.key === 'ArrowDown' ? addDaysISO(tabIso, 7)
      : e.key === 'Home' ? addDaysISO(tabIso, -weekday)
      : e.key === 'End' ? addDaysISO(tabIso, 6 - weekday)
      : e.key === 'PageUp' ? monthShift(e.shiftKey ? -12 : -1)
      : e.key === 'PageDown' ? monthShift(e.shiftKey ? 12 : 1)
      : null
    if (!next) return
    e.preventDefault()
    const target = clamp(next)
    setFocusIso(target)
    showView(target)
  }

  // Atajos: «Hoy / Mañana»; si mañana no se puede (fechas pasadas: pagos, ventas), «Ayer / Hoy».
  const quick = (pickable(addDaysISO(todayIso, 1))
    ? [{ key: 'today', label: t.today, iso: todayIso }, { key: 'tomorrow', label: t.tomorrow, iso: addDaysISO(todayIso, 1) }]
    : [{ key: 'yesterday', label: t.yesterday, iso: addDaysISO(todayIso, -1) }, { key: 'today', label: t.today, iso: todayIso }]
  ).filter((q) => pickable(q.iso))

  const rows = open ? monthRows(view.y, view.m) : []
  const hasClosedDays = Boolean(isDayDisabled)

  return (
    <div ref={wrapRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={ariaLabel ? `${ariaLabel}${selected ? `: ${triggerText}` : ''}` : undefined}
        onClick={() => (open ? close(false) : openPanel())}
        className={`field flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 text-left ${invalid ? 'field-error' : ''}`}
      >
        <span className={`truncate ${selected ? '' : 'text-ink/55'}`}>{selected ? triggerText : placeholder}</span>
        <CalendarDays aria-hidden="true" className="size-5 shrink-0 text-deep" />
      </button>
      {/* Obligatoria: un campo invisible con el mismo valor deja que el navegador avise si el formulario se envía vacío. */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={selected}
          onChange={() => {}}
          onFocus={() => triggerRef.current?.focus()}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
        />
      )}

      {open && (
        <>
          {mobile && <div className="fixed inset-0 z-[60] bg-ink/55" onClick={() => close()} aria-hidden="true" />}
          <div
            ref={panelRef}
            role="dialog"
            aria-modal={mobile || undefined}
            aria-labelledby={titleId}
            onKeyDown={onPanelKeyDown}
            className={
              mobile
                ? 'animate-sheet-up fixed inset-x-0 bottom-0 z-[61] max-h-[92dvh] overflow-y-auto rounded-t-[1.75rem] border-t-2 border-navy/15 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-12px_32px_-12px_rgb(16_38_95/0.35)]'
                : 'animate-sheet-up absolute left-0 top-full z-[45] mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-3xl border-2 border-navy/15 bg-white p-4 shadow-card'
            }
          >
            {mobile && <div aria-hidden="true" className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-navy/15" />}
            <div className={`flex items-center justify-between gap-3 ${mobile ? 'mb-3' : 'sr-only'}`}>
              <h3 id={titleId} className="text-xl text-deep">
                {t.title}
              </h3>
              {mobile && (
                <button type="button" onClick={() => close()} aria-label={t.close} className="grid size-11 shrink-0 place-items-center rounded-full text-ink hover:bg-slate-100">
                  <X aria-hidden="true" className="size-6" />
                </button>
              )}
            </div>

            {(quick.length > 0 || (clearable && selected)) && (
              <div className="mb-3 flex flex-wrap gap-2">
                {quick.map((q) => (
                  <button
                    key={q.key}
                    type="button"
                    onClick={() => pick(q.iso)}
                    aria-pressed={selected === q.iso}
                    className={`min-h-11 rounded-full border-2 px-4 text-sm font-extrabold transition ${
                      selected === q.iso ? 'border-navy bg-sea text-navy' : 'border-navy/20 bg-white text-deep hover:border-navy/50 hover:bg-sea-50'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
                {clearable && selected && (
                  <button type="button" onClick={() => { onChange(''); close() }} className="min-h-11 rounded-full border-2 border-navy/20 bg-white px-4 text-sm font-extrabold text-coral-strong transition hover:border-coral-strong/50">
                    {t.clear}
                  </button>
                )}
              </div>
            )}

            <div className="mb-2 flex items-center justify-between">
              <button type="button" onClick={() => shiftView(-1)} disabled={!canPrev} aria-label={t.prev} className="grid size-11 place-items-center rounded-full border-2 border-navy/15 text-deep transition hover:bg-sea-50 disabled:opacity-30 disabled:hover:bg-transparent">
                <ChevronLeft aria-hidden="true" className="size-5" />
              </button>
              <p id={monthId} aria-live="polite" className="font-display text-lg text-deep">
                {monthTitle}
              </p>
              <button type="button" onClick={() => shiftView(1)} disabled={!canNext} aria-label={t.next} className="grid size-11 place-items-center rounded-full border-2 border-navy/15 text-deep transition hover:bg-sea-50 disabled:opacity-30 disabled:hover:bg-transparent">
                <ChevronRight aria-hidden="true" className="size-5" />
              </button>
            </div>

            <table role="grid" aria-labelledby={monthId} onKeyDown={onGridKeyDown} className="w-full border-separate border-spacing-y-1 text-center">
              <thead>
                <tr>
                  {t.weekdays.map((w, i) => (
                    <th key={i} scope="col" abbr={new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(2024, 0, 1 + i))} className="pb-1 text-xs font-extrabold uppercase tracking-wide text-ink/55">
                      {w}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => {
                      if (!cell) return <td key={c} />
                      const st = stateOf(cell.iso)
                      const isSel = cell.iso === selected
                      const isToday = cell.iso === todayIso
                      const label = [longDay(cell.iso), isToday ? t.today.toLowerCase() : '', st === 'closed' ? t.closed : '', isSel ? t.chosen : ''].filter(Boolean).join(', ')
                      const tone = isSel
                        ? 'border-2 border-azul bg-azul text-white shadow-sm'
                        : st === 'closed'
                          ? 'cursor-not-allowed bg-slate-50 text-ink/45 line-through'
                          : st
                            ? 'cursor-default text-ink/30'
                            : 'text-ink hover:bg-sea-50 hover:text-deep'
                      return (
                        <td key={c} role="gridcell" aria-selected={isSel} className="p-0">
                          <button
                            type="button"
                            data-iso={cell.iso}
                            tabIndex={cell.iso === tabIso ? 0 : -1}
                            aria-disabled={st ? true : undefined}
                            aria-label={label}
                            onClick={() => pick(cell.iso)}
                            className={`mx-auto grid size-11 place-items-center rounded-full text-[0.95rem] font-bold tabular-nums transition sm:size-10 ${tone} ${isToday && !isSel ? 'ring-2 ring-sea' : ''}`}
                          >
                            {cell.day}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>

            {hasClosedDays && (
              <ul aria-hidden="true" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-navy/10 pt-3 text-xs font-semibold text-ink/65">
                <li className="flex items-center gap-1.5">
                  <span className="size-3 rounded-full border-2 border-navy/25 bg-white" />
                  {t.legendOpen}
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="size-3 rounded-full border-2 border-azul bg-azul" />
                  {t.legendChosen}
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="size-3 rounded-full bg-slate-200" />
                  {t.legendClosed}
                </li>
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  )
}
