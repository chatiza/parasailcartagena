import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { AlertTriangle, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, Inbox, Loader2, RefreshCw, Search, X, type LucideIcon } from 'lucide-react'
import type { Tone } from './labels'
import { daysFromToday, longDay, relativeDay } from './format'
import { channelName, channelShort } from '../lib/channel.js'

/*
 * Primitivas visuales del panel, con el lenguaje del manual de marca (el mismo del Resumen y de Anuncios): tarjetas con el título en Archivo expandido
 * sobre crema y borde marino suave, cifras como «stickers» sobre los colores de la marca, tablas con cabecera crema y botones redondos.
 * Todas las pantallas que usan estas piezas quedan con la marca sin tocarlas una por una.
 */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

const TONES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  success: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-rose-50 text-rose-800 ring-rose-200',
  info: 'bg-sky-50 text-sky-800 ring-sky-200',
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('inline-flex max-w-full items-center whitespace-normal rounded-full px-2 py-0.5 text-center text-xs font-bold leading-tight ring-1 ring-inset md:whitespace-nowrap', TONES[tone])}>{children}</span>
}

export function StatusBadge({ dict, value }: { dict: Record<string, { label: string; tone: Tone }>; value: string | null | undefined }) {
  const d = value ? dict[value] : undefined
  return <Badge tone={d?.tone ?? 'neutral'}>{d?.label ?? value ?? '—'}</Badge>
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'cta' | 'whatsapp' | 'danger-ghost'; busy?: boolean; small?: boolean }
export function Button({ variant = 'secondary', busy, small, className, children, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: 'bg-azul text-white shadow-sm shadow-azul/30 hover:bg-profundo',
    secondary: 'bg-white text-deep ring-2 ring-inset ring-deep/20 hover:bg-sea-50 hover:ring-deep/40',
    danger: 'bg-coral-strong text-white shadow-sm shadow-coral-strong/30 hover:bg-coral-dark',
    ghost: 'text-deep hover:bg-sea-50',
    // La acción principal de la marca: marino sobre sol.
    cta: 'bg-sol text-marino shadow-md shadow-sol/30 hover:brightness-105',
    // Enviar por WhatsApp: el verde de WhatsApp, el mismo de los avisos del conductor.
    whatsapp: 'bg-emerald-600 text-white shadow-sm shadow-emerald-700/30 hover:bg-emerald-700',
    // Acción delicada discreta (Anular, Eliminar al pie de una ficha): roja pero sin fondo, para no competir con la principal.
    'danger-ghost': 'text-crab-strong hover:bg-rose-50',
  }[variant]
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      // Un botón nunca parte su texto en varias líneas (el texto debe ser corto: 1 a 3 palabras) y el ícono no se encoge.
      className={cx('inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-bold leading-tight transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:shrink-0', small ? 'min-h-9 px-4 text-sm' : 'min-h-11 px-5 text-sm', styles, className)}
    >
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

/** Un enlace que se ve como el botón secundario pequeño (encabezados: descargas, «Exportar»). Mismo alto que `<Button small>`. */
export const LINK_BTN = 'inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-white px-4 text-sm font-bold text-deep ring-2 ring-inset ring-deep/20 transition hover:bg-sea-50 hover:ring-deep/40 active:scale-[0.98] [&_svg]:shrink-0'
/** Un enlace que se ve como el botón secundario normal (dentro de tarjetas y fichas). Mismo alto que `<Button>`. */
export const LINK_BTN_MD = cx(LINK_BTN, 'min-h-11 px-5')

/**
 * Ancho de una pantalla, centrado: el título y el contenido comparten el mismo ancho, así todo queda alineado y sin huecos a un lado.
 *  · narrow  formularios de una columna (Nueva venta, Cotizar)
 *  · medium  fichas y pantallas de una columna con tarjetas
 *  · wide    fichas con columna lateral, tableros
 * Las listas con tabla no lo necesitan: ya ocupan todo el ancho del panel.
 */
export function Page({ width = 'medium', children, className }: { width?: 'narrow' | 'medium' | 'wide'; children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full', width === 'narrow' ? 'max-w-xl' : width === 'medium' ? 'max-w-3xl' : 'max-w-6xl', className)}>{children}</div>
}

/**
 * Menú pequeño que se despliega desde un botón: junta acciones que se usan poco (limpiezas, exportaciones) para que no llenen el
 * encabezado. Se cierra al elegir una opción, al tocar fuera o con Escape.
 */
export function MenuButton({ label, icon: Icon, children, align = 'right' }: { label: ReactNode; icon?: LucideIcon; children: (close: () => void) => ReactNode; align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [])
  return (
    <details ref={ref} open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="group relative">
      <summary className={cx(LINK_BTN, 'cursor-pointer list-none [&::-webkit-details-marker]:hidden')}>
        {Icon && <Icon className="size-4" aria-hidden />}
        {label}
        <ChevronDown className="size-4 transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className={cx('absolute z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] space-y-1 rounded-2xl bg-white p-2 shadow-xl ring-2 ring-navy/15', align === 'right' ? 'right-0' : 'left-0')}>{children(close)}</div>
    </details>
  )
}

/** Una opción del `MenuButton`: ícono, texto y una línea que explica qué hace. */
export function MenuItem({ icon: Icon, label, hint, onClick, disabled, danger }: { icon?: LucideIcon; label: ReactNode; hint?: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left transition hover:bg-sea-50 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent">
      {Icon && <Icon className={cx('mt-0.5 size-4 shrink-0', danger ? 'text-crab-strong' : 'text-navy')} aria-hidden />}
      <span className="min-w-0">
        <span className={cx('block text-sm font-extrabold', danger ? 'text-crab-strong' : 'text-navy')}>{label}</span>
        {hint && <span className="block text-xs font-medium text-slate-500">{hint}</span>}
      </span>
    </button>
  )
}

/**
 * Tarjeta de contenido con la marca: título en Archivo expandido sobre arena y borde marino suave (igual que `Panel` de Anuncios y `BrandCard` de la
 * portada). Sin `overflow-hidden` a propósito: los buscadores y calendarios que se despliegan dentro no deben quedar cortados.
 */
export function Card({ title, action, children, className, pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-[1.5rem] bg-white shadow-card ring-2 ring-navy/10', className)}>
      {/* Cabecera con alto mínimo fijo: dos tarjetas lado a lado (una con botón en la cabecera y otra sin él) quedan parejas. */}
      {(title || action) && (
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 rounded-t-[1.5rem] border-b-2 border-navy/10 bg-cream/60 px-4 py-2.5">
          <h2 className="flex min-w-0 items-center gap-2 font-brand text-lg leading-tight text-navy">{title}</h2>
          {action}
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

/** Etiqueta del canal de la reserva: Web (compra en línea), WhatsApp o Llamada (venta manual). */
/** Canal de venta (Web / WhatsApp / Llamada). En una venta web con `origin`, en vez de «Web» dice de dónde llegó, abreviado (IG, SEO, FICHA…). */
export function ChannelBadge({ value, origin }: { value: string | null | undefined; origin?: string | null }) {
  const c = value ?? 'web'
  const from = c === 'web' ? channelShort(origin) : null
  const title = from ? `Venta web · ${channelName(origin)}` : undefined
  const map: Record<string, { label: string; cls: string }> = {
    web: { label: 'Web', cls: 'bg-sky-50 text-deep ring-sea/40' },
    whatsapp: { label: 'WhatsApp', cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
    call: { label: 'Llamada', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  }
  const m = map[c] ?? { label: c, cls: 'bg-slate-50 text-slate-700 ring-slate-200' }
  return <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset', m.cls)} title={title}>{from ?? m.label}</span>
}

/**
 * Nombre de una persona en una fila de tabla, sin que un nombre largo ensanche la columna y empuje a las demás fuera de la pantalla.
 * En escritorio el nombre ocupa a lo sumo 2 líneas (con «…» si aún es más largo; el nombre completo sale al pasar el cursor y en la
 * ficha) y la columna tiene un ancho máximo: más estrecho en pantallas medianas y más holgado en las grandes. En las tarjetas del
 * celular se parte en las líneas que haga falta. Una «palabra» larguísima, sin espacios, también se parte.
 * `extra` (etiqueta del canal, etc.) queda a un lado y no se encoge.
 */
export function ClientCell({ name, extra, onOpen }: { name: string; extra?: ReactNode; onOpen?: () => void }) {
  return (
    <span className="flex min-w-0 items-center gap-x-2 md:max-w-[14rem] 2xl:max-w-[20rem]">
      {/* Con `onOpen`, el nombre abre la ficha del cliente (panel lateral) sin salir de la pantalla. */}
      {onOpen ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpen() }}
          // Al pasar el cursor se ve el nombre completo (en la tabla puede salir cortado).
          title={name}
          className="min-w-0 break-words text-left font-semibold text-slate-900 underline decoration-navy/25 decoration-2 underline-offset-4 transition hover:text-deep hover:decoration-deep md:line-clamp-2"
        >
          {name}
        </button>
      ) : (
        <span className="min-w-0 break-words font-semibold text-slate-900 md:line-clamp-2" title={name}>{name}</span>
      )}
      {extra && <span className="shrink-0">{extra}</span>}
    </span>
  )
}

/** Colores de la marca para una cifra: blanco con borde marino (por defecto) o el fondo de color, como las cifras del Resumen. */
export const KPI_COLORS = {
  white: 'bg-white text-navy ring-2 ring-navy/10',
  sea: 'bg-lagoon text-navy',
  sun: 'bg-sand text-navy',
  palm: 'bg-palm text-navy',
  bubble: 'bg-bubble text-navy',
  // Atención (nos deben, no contactar, peligro): rojo suave, el único color que no es de la marca.
  rose: 'bg-rose-200 text-navy',
  navy: 'bg-navy text-cream',
} as const
export type KpiColor = keyof typeof KPI_COLORS

/**
 * Una cifra como «sticker» de la marca. `tone` la colorea según lo que significa (`warning` → sol, `danger` → rojo suave, `success` → lima,
 * `info` → turquesa); `color` elige el color a mano. Con `onClick` o `href` se vuelve botón: se levanta al pasar y se hunde al tocar.
 */
export function Kpi({ label, value, hint, tone, icon: Icon, color, onClick, href, active, className }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; icon?: LucideIcon; color?: KpiColor; onClick?: () => void; href?: string; active?: boolean; className?: string }) {
  const c: KpiColor = color ?? (tone === 'danger' ? 'rose' : tone === 'warning' ? 'sun' : tone === 'success' ? 'palm' : tone === 'info' ? 'sea' : 'white')
  const dark = c === 'navy'
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className={cx('text-xs font-extrabold leading-tight', dark ? 'text-cream/80' : 'text-navy/75')}>{label}</p>
        {/* Si lleva a otra parte, la flecha lo dice (gira un poco al pasar); si no, el ícono de lo que mide. */}
        {onClick || href ? (
          <span aria-hidden className={cx('grid size-7 shrink-0 place-items-center rounded-full transition group-hover:rotate-12', dark ? 'bg-white/15' : c === 'white' ? 'bg-sea-50 text-navy' : 'bg-white/60')}><ArrowUpRight className="size-4" /></span>
        ) : Icon ? (
          <span aria-hidden className={cx('grid size-7 shrink-0 place-items-center rounded-full', dark ? 'bg-white/15' : c === 'white' ? 'bg-sea-50 text-navy' : 'bg-white/60')}><Icon className="size-3.5" /></span>
        ) : null}
      </div>
      <p className="mt-1 truncate font-brand text-[clamp(1.05rem,4.6vw,1.6rem)] leading-tight tabular-nums">{value}</p>
      {hint && <p className={cx('mt-0.5 line-clamp-2 text-xs font-bold leading-snug', dark ? 'text-cream/75' : 'text-navy/70')}>{hint}</p>}
    </>
  )
  // `className`: para ubicarla en una grilla (p. ej. `col-span-2`) sin envolverla en otro div.
  const cls = cx('block min-w-0 rounded-3xl p-3.5 text-left shadow-md sm:p-4', KPI_COLORS[c], active && 'outline outline-[3px] outline-offset-2 outline-navy', className)
  const press = 'group transition duration-150 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0.5 active:shadow-none focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-navy'
  if (href) return <a href={href} className={cx(cls, press)}>{body}</a>
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={active} className={cx(cls, press, 'w-full')}>{body}</button>
  return <div className={cls}>{body}</div>
}

/** «Actualizar»: vuelve a pedir los datos de la pantalla sin recargar la app (gira mientras actualiza). */
export function RefreshButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label="Actualizar" title="Actualizar" aria-busy={busy || undefined} className={ROUND_BTN}>
      <RefreshCw className={cx('size-4', busy && 'animate-spin')} aria-hidden />
    </button>
  )
}

export function PageTitle({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-brand text-2xl leading-tight text-navy sm:text-3xl">{title}</h1>
        {sub && <p className="mt-0.5 text-sm font-semibold text-navy/65">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-xl bg-navy/[0.07]', className)} aria-hidden />
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Cargando" className="space-y-2 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
      <span className="sr-only">Cargando…</span>
    </div>
  )
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <span aria-hidden className="grid size-14 place-items-center rounded-full bg-sea-50 text-navy/50 ring-2 ring-navy/10"><Inbox className="size-7" /></span>
      <p className="mt-1 font-brand text-lg text-navy">{title}</p>
      {hint && <p className="max-w-sm text-sm font-semibold text-navy/60">{hint}</p>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <AlertTriangle className="size-8 text-rose-400" aria-hidden />
      <p className="max-w-md text-sm font-medium text-slate-700">{message}</p>
      {onRetry && (
        <Button small onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  )
}

export function Notice({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('rounded-2xl px-3.5 py-2.5 text-sm font-medium ring-1 ring-inset', TONES[tone])}>{children}</div>
}

/* ---------- Formularios ---------- */
/** 16 px en el celular: con menos, iOS hace zoom solo al tocar un campo y la pantalla se mueve. Desde 768 px vuelve a 14 px. */
const inputCls = 'min-h-11 w-full rounded-2xl border-2 border-navy/15 bg-white px-3.5 text-base font-semibold text-navy md:text-sm placeholder:font-medium placeholder:text-slate-400 hover:border-navy/30 focus:border-navy-soft focus:outline-none focus:ring-4 focus:ring-lagoon/30 disabled:bg-slate-50 disabled:text-slate-400'

export function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-extrabold text-navy">
        {label}
      </label>
      {children(id)}
      {hint && <p className="mt-1 text-xs font-medium text-slate-500">{hint}</p>}
    </div>
  )
}
/**
 * La fecha escrita en palabras bajo un campo de fecha («lunes 9 de noviembre de 2026 · en 2 días»): un error de captura
 * (un 16 en vez de un 9) salta a la vista antes de guardar. En ámbar si la fecha está muy lejos (más de 90 días).
 */
export function DateInWords({ iso }: { iso: string }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const far = Math.abs(daysFromToday(iso)) > 90
  return (
    <p className={cx('mt-1 text-sm font-extrabold first-letter:uppercase', far ? 'text-amber-700' : 'text-deep')}>
      {longDay(iso)} · {relativeDay(iso)}{far ? ' — revisa que sea la fecha correcta' : ''}
    </p>
  )
}
// Fechas y horas: en el iPhone (Safari) el campo nativo trae un ancho mínimo propio y se sale de la pantalla; con
// `appearance-none` + `min-w-0` respeta el ancho de su columna, y el texto queda a la izquierda como en los demás campos.
const DATE_FIX = 'min-w-0 appearance-none text-left [&::-webkit-date-and-time-value]:text-left'
export const TextInput = (p: React.InputHTMLAttributes<HTMLInputElement>) => (
  <input {...p} className={cx(inputCls, (p.type === 'date' || p.type === 'time' || p.type === 'datetime-local') && DATE_FIX, p.className)} />
)
export const TextArea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, 'min-h-20 py-2', p.className)} />
export function Select({ children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx(inputCls, 'pr-8', p.className)}>
      {children}
    </select>
  )
}

/* ---------- Filtros (el mismo lenguaje de Operación y del Resumen) ---------- */

/** Una sola barra blanca que junta lo que se está viendo y cómo filtrarlo: opciones, buscador y listas. */
export function FilterBar({ children, className, label = 'Filtros' }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <div role="group" aria-label={label} className={cx('mb-3 flex flex-wrap items-center gap-2 rounded-[1.5rem] bg-white p-2 shadow-card ring-2 ring-navy/10', className)}>
      {children}
    </div>
  )
}

export interface SegOption<K extends string> {
  id: K
  label: ReactNode
  icon?: LucideIcon
  /** Contador al lado (p. ej. cuántos pendientes): se pinta como una burbuja. */
  count?: number
}

/** Opciones excluyentes (pestañas pequeñas): pista crema y la elegida en marino suave, como en Operación y el Resumen. */
export function Segmented<K extends string>({ options, value, onChange, label, className }: { options: SegOption<K>[]; value: K; onChange: (v: K) => void; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cx('flex max-w-full flex-wrap gap-1 rounded-[1.4rem] bg-cream/70 p-1 ring-1 ring-navy/10', className)}>
      {options.map((o) => {
        const on = o.id === value
        return (
          <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(o.id)} className={cx('inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-extrabold transition active:scale-[0.97]', on ? 'bg-navy-soft text-white shadow-sm' : 'text-navy hover:bg-white')}>
            {o.icon && <o.icon className="size-4 shrink-0" aria-hidden />}
            {o.label}
            {!!o.count && <span className={cx('grid min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-extrabold tabular-nums', on ? 'bg-white text-navy' : 'bg-crab text-white')}>{o.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Buscador con la lupa adentro. */
export function SearchInput({ label, className, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className={cx('relative min-w-[12rem] flex-1', className)}>
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-navy/45" aria-hidden />
      <input type="search" {...p} className={cx(inputCls, 'pl-10')} />
    </label>
  )
}

/* ---------- Ventanas ---------- */
export function Modal({ title, onClose, children, wide, drawer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; drawer?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  // El foco se lleva a la ventana UNA vez, al abrirla. `onClose` casi siempre es una función nueva en cada pintada de quien la abre: si el
  // efecto dependiera de ella, cada refresco de fondo (los contadores del menú, una búsqueda que termina) le quitaría el foco al campo
  // donde se está escribiendo y se perderían letras. Por eso se guarda la última en una referencia.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    ref.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current()
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      prev?.focus()
    }
  }, [])
  return (
    <div className={cx('fixed inset-0 z-50 flex bg-navy/50', drawer ? 'justify-end' : 'items-end justify-center sm:items-center sm:p-4')} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cx(
          'flex max-h-[92dvh] w-full flex-col bg-white shadow-xl outline-none',
          drawer ? 'h-dvh max-h-dvh max-w-2xl border-l-[3px] border-navy' : cx('overflow-hidden rounded-t-3xl border-x-[3px] border-t-[3px] border-navy sm:rounded-3xl sm:border-[3px]', wide ? 'max-w-3xl' : 'max-w-lg'),
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b-[3px] border-navy bg-cream px-4 py-3">
          <h2 className="font-brand text-xl text-navy">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="grid size-9 place-items-center rounded-full text-navy hover:bg-navy/10">
            <X className="size-5" />
          </button>
        </header>
        <div className={cx('overflow-y-auto overscroll-contain p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]', drawer && 'bg-sky-50/60 pb-[calc(env(safe-area-inset-bottom)+7rem)]')}>{children}</div>
      </div>
    </div>
  )
}

/* ---------- Tablas ---------- */
export interface Col<T> {
  key: string
  header: string
  render: (row: T) => ReactNode
  /** clave de orden en el servidor (si existe, la cabecera es un botón) */
  sort?: string
  align?: 'right'
  /** permite que el texto de la celda ocupe varias líneas (por defecto no se parte) */
  wrap?: boolean
  /** en móvil se muestra como línea principal / secundaria de la tarjeta; sin esto aparece como "etiqueta: valor" */
  mobile?: 'title' | 'subtitle' | 'hide'
}

export function DataTable<T extends { id?: string | number }>({
  cols, rows, onRow, sort, onSort,
}: {
  cols: Col<T>[]
  rows: T[]
  onRow?: (row: T) => void
  sort?: string
  onSort?: (s: string) => void
}) {
  const [sortKey, dir] = (sort ?? '').split('.')
  return (
    <>
      {/* Escritorio: tabla */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-navy/10 bg-cream/70 text-left text-xs font-extrabold text-navy">
              {cols.map((c) => (
                <th key={c.key} scope="col" className={cx('whitespace-nowrap px-3 py-2', c.align === 'right' && 'text-right')} aria-sort={c.sort && c.sort === sortKey ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {c.sort && onSort ? (
                    <button type="button" className="inline-flex items-center gap-1 rounded-full hover:text-crab-strong" onClick={() => onSort(`${c.sort}.${c.sort === sortKey && dir === 'desc' ? 'asc' : 'desc'}`)}>
                      {c.header}
                      {c.sort === sortKey && <span aria-hidden>{dir === 'asc' ? '↑' : '↓'}</span>}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-navy/5">
            {rows.map((r, i) => (
              <tr
                key={r.id ?? i}
                className={cx('transition-colors hover:bg-sea-50/70', onRow && 'cursor-pointer focus-visible:bg-sea-50 focus-visible:outline-none')}
                onClick={() => onRow?.(r)}
                onKeyDown={(e) => onRow && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onRow(r))}
                tabIndex={onRow ? 0 : undefined}
              >
                {cols.map((c) => (
                  <td key={c.key} className={cx('px-3 py-2.5 align-middle', !c.wrap && 'whitespace-nowrap', c.align === 'right' && 'text-right tabular-nums')}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Móvil: tarjetas */}
      <ul className="divide-y divide-navy/5 md:hidden">
        {rows.map((r, i) => {
          const title = cols.find((c) => c.mobile === 'title')
          const sub = cols.find((c) => c.mobile === 'subtitle')
          const rest = cols.filter((c) => !c.mobile)
          return (
            <li key={r.id ?? i}>
              <button type="button" disabled={!onRow} onClick={() => onRow?.(r)} className="block w-full px-4 py-3 text-left active:bg-sea-50 disabled:cursor-default">
                {title && <div className="font-bold text-navy">{title.render(r)}</div>}
                {sub && <div className="mt-0.5 text-sm font-medium text-slate-600">{sub.render(r)}</div>}
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  {rest.map((c) => (
                    <div key={c.key}>
                      <dt className="font-bold text-navy/55">{c.header}</dt>
                      <dd className="font-medium text-slate-800">{c.render(r)}</dd>
                    </div>
                  ))}
                </dl>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/** Botón redondo tipo sticker (flechas, acciones pequeñas): el mismo de Anuncios. */
export const ROUND_BTN = 'grid size-9 shrink-0 place-items-center rounded-full bg-white text-navy ring-2 ring-navy/15 transition hover:-translate-y-px hover:ring-navy/40 active:translate-y-px disabled:pointer-events-none disabled:opacity-40'

export function Pagination({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size))
  const from = total === 0 ? 0 : (page - 1) * size + 1
  const to = Math.min(total, page * size)
  return (
    <nav aria-label="Paginación" className="flex items-center justify-between gap-3 border-t-2 border-navy/5 px-4 py-3 text-sm font-bold text-navy/70">
      <span className="tabular-nums">
        {from}–{to} de {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" className={ROUND_BTN} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Página anterior">
          <ChevronLeft className="size-4" />
        </button>
        <span className="min-w-12 rounded-full bg-cream px-2.5 py-1 text-center font-extrabold tabular-nums text-navy">
          {page} / {pages}
        </span>
        <button type="button" className={ROUND_BTN} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Página siguiente">
          <ChevronRight className="size-4" />
        </button>
      </div>
    </nav>
  )
}

/* ---------- Gráficos (SVG simple, sin dependencias) ---------- */
export function BarList({ items, format }: { items: { label: string; value: number; sub?: string }[]; format: (n: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  if (!items.length) return <p className="py-6 text-center text-sm text-slate-500">Sin datos en el periodo.</p>
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.label}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate font-bold text-navy">{i.label}</span>
            <span className="shrink-0 font-brand tabular-nums text-navy">{format(i.value)}</span>
          </div>
          <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-cream" role="img" aria-label={`${i.label}: ${format(i.value)}`}>
            <div className="h-full rounded-full bg-navy-soft" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </div>
          {i.sub && <p className="mt-0.5 text-xs font-semibold text-navy/55">{i.sub}</p>}
        </li>
      ))}
    </ul>
  )
}

export function LineChart({ points, series, format }: { points: string[]; series: { name: string; color: string; values: number[] }[]; format: (n: number) => string }) {
  const W = 640
  const H = 180
  const pad = { l: 8, r: 8, t: 10, b: 22 }
  const all = series.flatMap((s) => s.values)
  const max = Math.max(1, ...all)
  const min = Math.min(0, ...all)
  const x = (i: number) => pad.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - pad.l - pad.r))
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min || 1)) * (H - pad.t - pad.b)
  if (!points.length) return null
  const tickIdx = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((v, i, a) => a.indexOf(v) === i)
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full sm:h-56" role="img" aria-label={series.map((s) => `${s.name}: total ${format(s.values.reduce((a, b) => a + b, 0))}`).join('; ')}>
        {[0, 0.5, 1].map((t) => (
          <line key={t} x1={pad.l} x2={W - pad.r} y1={pad.t + t * (H - pad.t - pad.b)} y2={pad.t + t * (H - pad.t - pad.b)} stroke="#e2e8f0" strokeWidth="1" />
        ))}
        {series.slice(0, 1).map((s) => (
          <polygon key={`${s.name}-area`} fill={s.color} fillOpacity="0.08" points={`${x(0)},${y(min)} ${s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} ${x(points.length - 1)},${y(min)}`} />
        ))}
        {series.map((s) => (
          <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
        ))}
        {tickIdx.map((i) => (
          <text key={i} x={x(i)} y={H - 6} fontSize="11" fill="#64748b" textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}>
            {points[i]}
          </text>
        ))}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {series.map((s) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            <i className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} aria-hidden />
            {s.name}: <b className="tabular-nums text-slate-800">{format(s.values.reduce((a, b) => a + b, 0))}</b>
          </span>
        ))}
      </figcaption>
    </figure>
  )
}

export { cx }
