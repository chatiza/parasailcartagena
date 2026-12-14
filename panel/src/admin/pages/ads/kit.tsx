import type { CSSProperties, ReactNode } from 'react'
import { ArrowUpRight, type LucideIcon } from 'lucide-react'
import { cx } from '../../ui'

/* Piezas visuales de «Anuncios» con el lenguaje de la marca (las mismas de la portada del panel): tarjetas de borde marino con el título
 * en Archivo expandido, cifras sobre los colores del manual que se «presionan» como stickers cuando llevan a otra sección, y tablas con cabecera crema. */

/** Tarjeta de contenido: título en la letra de la marca sobre crema y borde marino suave. */
export function Panel({ title, icon: Icon, action, children, className, pad = true }: { title?: ReactNode; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('overflow-hidden rounded-[1.5rem] bg-white shadow-card ring-2 ring-navy/10', className)}>
      {(title || action) && (
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b-2 border-navy/10 bg-cream/60 px-4 py-2.5">
          <h2 className="flex items-center gap-2 font-brand text-lg leading-tight text-navy">
            {Icon && <Icon className="size-[18px] shrink-0 text-crab-strong" aria-hidden />}
            {title}
          </h2>
          {action}
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

const COLORS = {
  white: 'bg-white text-navy ring-2 ring-navy/10',
  sea: 'bg-lagoon text-navy',
  sun: 'bg-sand text-navy',
  palm: 'bg-palm text-navy',
  bubble: 'bg-bubble text-navy',
  navy: 'bg-navy text-cream',
} as const
export type StatColor = keyof typeof COLORS

interface StatProps {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: LucideIcon
  color?: StatColor
  /** Lleva a otra sección: la cifra se vuelve un botón tipo sticker. */
  href?: string
  /** Texto del destino para lectores de pantalla y el `title` («Ver la atribución»). */
  cta?: string
  /** Va peor que antes: la nota sale resaltada. */
  tone?: 'danger' | 'warning'
  /** Orden de entrada (las cifras aparecen una tras otra). */
  index?: number
}

/** Una cifra grande sobre un color de la marca. Con `href`, es un enlace que se levanta al pasar y se hunde al pulsar. */
export function Stat({ label, value, hint, icon: Icon, color = 'white', href, cta, tone, index = 0 }: StatProps) {
  const dark = color === 'navy'
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className={cx('text-xs font-extrabold leading-tight', dark ? 'text-cream/80' : 'text-navy/75')}>{label}</p>
        {href ? (
          <span aria-hidden className={cx('grid size-7 shrink-0 place-items-center rounded-full transition group-hover:rotate-12', dark ? 'bg-white/15' : 'bg-white/60')}><ArrowUpRight className="size-4" /></span>
        ) : Icon ? (
          <span aria-hidden className={cx('grid size-7 shrink-0 place-items-center rounded-full', dark ? 'bg-white/15' : 'bg-white/60')}><Icon className="size-3.5" /></span>
        ) : null}
      </div>
      <p className="mt-1 truncate font-brand text-[clamp(1.05rem,4.6vw,1.7rem)] leading-tight tabular-nums">{value}</p>
      {hint && (
        <p className={cx('mt-1 line-clamp-2 text-xs font-bold leading-snug', tone === 'danger' ? 'w-fit rounded-lg bg-white/80 px-1.5 py-0.5 text-coral-dark' : tone === 'warning' ? 'w-fit rounded-lg bg-white/80 px-1.5 py-0.5 text-amber-800' : dark ? 'text-cream/75' : 'text-navy/70')}>{hint}</p>
      )}
    </>
  )
  const cls = cx('rise-in block min-w-0 rounded-3xl p-3.5 text-left shadow-md sm:p-4', COLORS[color])
  const style = { '--d': `${index * 0.05}s` } as CSSProperties
  if (!href) return <div className={cls} style={style}>{body}</div>
  return (
    <a href={href} title={cta} className={cx(cls, 'group transition duration-150 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0.5 active:shadow-none')} style={style}>
      {body}
      {cta && <span className="sr-only"> · {cta}</span>}
    </a>
  )
}

/** Cabecera de las tablas de «Anuncios»: crema con letra marina (en vez del gris del resto del panel). */
export const THEAD = 'bg-cream/70 text-xs font-extrabold text-navy'
/** Fila de totales. */
export const TFOOT = 'border-t-2 border-navy/15 bg-cream/50 font-extrabold text-navy'
/** Fila de datos: se resalta al pasar el cursor para no perder la línea en tablas anchas. */
export const TROW = 'border-t border-navy/5 text-slate-700 transition-colors hover:bg-sea-50/70'

/** Botón redondo tipo sticker (flechas del mes, acciones pequeñas): vive en `ui` y lo comparte todo el panel. */
export { ROUND_BTN } from '../../ui'
