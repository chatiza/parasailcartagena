import type { ReactNode } from 'react'
import { ArrowUpRight, FileText, PlusCircle, Target } from 'lucide-react'
import { money, monthLabel, monthStart, num, todayIso } from '../format'
import { paceTone, progress, type TeamMonthData } from '../goals'
import { cx } from '../ui'

/**
 * La cifra del mes arriba de Pendientes: lo que más importa en grande, dos datos al lado y las dos acciones que más se usan, al alcance del
 * pulgar. El asesor ve lo suyo (vendido contra su meta, comisión y ritmo); el administrador ve el equipo y lo que solo él puede hacer
 * (pagos por verificar y novedades por aprobar). Un solo bloque de color fuerte en la pantalla: azul marino con las ondas del manual.
 */

export interface AdminPending {
  /** Pagos por verificar (null mientras carga o si falló). */
  payN: number | null
  /** Suma de esos pagos (null si son más de los que se traen de una vez: no se muestra una suma a medias). */
  payCop: number | null
  /** Novedades (cambios, reprogramaciones) por aprobar. */
  changesN: number | null
}

interface Props {
  admin: boolean
  data: TeamMonthData | null
  loading: boolean
  pending?: AdminPending
  go: (page: string, id?: string) => void
}

const BAR: Record<'good' | 'close' | 'behind', string> = { good: 'bg-palm', close: 'bg-sand', behind: 'bg-crab' }

function Tile({ label, value, hint, onClick, alert }: { label: string; value: ReactNode; hint?: ReactNode; onClick?: () => void; alert?: boolean }) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        {/* Dos renglones reservados: si una etiqueta se parte y la otra no, las cifras quedan igual a la misma altura. */}
        <span className={cx('line-clamp-2 min-h-[2.5em] text-xs font-extrabold leading-tight', alert ? 'text-navy/80' : 'text-cream/80')}>{label}</span>
        {onClick && <ArrowUpRight aria-hidden className="size-4 shrink-0 transition group-hover:rotate-12" />}
      </span>
      <span className={cx('mt-0.5 block truncate font-brand text-xl leading-tight tabular-nums sm:text-2xl', alert ? 'text-navy' : 'text-white')}>{value}</span>
      {hint && <span className={cx('mt-0.5 line-clamp-2 text-xs font-bold leading-snug', alert ? 'text-navy/75' : 'text-cream/70')}>{hint}</span>}
    </>
  )
  const cls = cx('block min-w-0 rounded-2xl p-2.5 text-left sm:p-3', alert ? 'bg-sand text-navy shadow-sm' : 'bg-white/10 text-cream ring-1 ring-inset ring-white/15')
  if (!onClick) return <div className={cls}>{body}</div>
  return (
    <button type="button" onClick={onClick} className={cx(cls, 'group w-full transition hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-sand')}>
      {body}
    </button>
  )
}

export function MonthHero({ admin, data, loading, pending, go }: Props) {
  const month = data?.month ?? monthStart(todayIso())
  const monthName = monthLabel(month).split(' ')[0] ?? ''
  const team = data?.team ?? []
  const mine = data?.me ?? null
  const sold = admin ? team.reduce((n, t) => n + t.sales_cop, 0) : mine?.sales_cop ?? 0
  const goal = admin ? team.reduce((n, t) => n + (t.goal_cop ?? 0), 0) || null : mine?.goal_cop ?? null
  const projection = admin ? team.reduce((n, t) => n + t.projection_cop, 0) : mine?.projection_cop ?? 0
  const p = progress(sold, goal)
  const tone = paceTone(projection, goal)
  const running = !!data && data.days_elapsed > 0 && data.days_elapsed < data.days_total

  const goalLine = !goal
    ? admin ? 'El equipo no tiene metas este mes.' : sold > 0 ? 'Este mes no tienes meta.' : 'Aún no tienes ventas ni meta este mes.'
    : sold >= goal
      ? admin ? `¡Meta del equipo cumplida! (${money(goal)})` : `¡Meta cumplida! (${money(goal)})`
      : admin ? `${p} % de la meta del equipo (${money(goal)})` : `${p} % de tu meta · te faltan ${money(goal - sold)}`

  return (
    <section aria-label={admin ? 'El equipo este mes' : 'Tu mes'} className="waves waves-navy relative overflow-hidden rounded-[1.75rem] bg-navy p-4 text-cream shadow-card sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="ribbon ribbon-sun inline-flex items-center gap-1.5 !px-5 !py-1 text-sm">
          <Target className="size-4" aria-hidden /> {admin ? 'El equipo' : 'Tu mes'} · {monthName}
        </span>
        <button type="button" onClick={() => go('metas')} className="inline-flex min-h-9 items-center gap-1 rounded-full px-2 text-sm font-extrabold text-cream/90 hover:bg-white/10 hover:text-white">
          {admin ? 'Metas' : 'Mis metas'} <ArrowUpRight className="size-4" aria-hidden />
        </button>
      </div>

      <p className="mt-2.5 text-xs font-extrabold uppercase tracking-wide text-cream/75">{admin ? 'Vendido por el equipo' : 'Llevas vendido'}</p>
      {loading && !data ? (
        <div className="mt-1 space-y-2" aria-hidden>
          <div className="h-10 w-48 animate-pulse rounded-xl bg-white/15" />
          <div className="h-3 w-full animate-pulse rounded-full bg-white/15" />
        </div>
      ) : !data ? (
        <p className="mt-1 text-sm font-bold text-cream/80">No se pudo cargar el mes. Toca «Actualizar» para intentarlo de nuevo.</p>
      ) : (
        <>
          <p className="font-brand text-[clamp(2rem,9vw,3rem)] leading-tight text-white tabular-nums drop-shadow-sm">{money(sold)}</p>
          {goal && (
            <div role="progressbar" aria-label={admin ? 'Avance de la meta del equipo' : 'Avance de tu meta'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, p ?? 0)} className="mt-2 h-3 overflow-hidden rounded-full bg-white/15">
              <div className={cx('h-full rounded-full', tone ? BAR[tone] : 'bg-palm')} style={{ width: `${Math.min(100, Math.max(0, p ?? 0))}%` }} />
            </div>
          )}
          <p className="mt-1.5 text-sm font-bold text-cream/90">{goalLine}</p>
        </>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2">
        {admin ? (
          <>
            <Tile
              label="Pagos por verificar"
              value={pending?.payN == null ? '—' : num(pending.payN)}
              hint={pending?.payN ? (pending.payCop != null ? `${money(pending.payCop)} por revisar` : 'Por revisar') : 'Nada por revisar'}
              alert={!!pending?.payN}
              onClick={() => go('pagos')}
            />
            <Tile
              label="Novedades por aprobar"
              value={pending?.changesN == null ? '—' : num(pending.changesN)}
              hint={pending?.changesN ? 'Cambios y reprogramaciones' : 'Nada por aprobar'}
              alert={!!pending?.changesN}
              onClick={() => go('novedades')}
            />
          </>
        ) : data && mine ? (
          <>
            <Tile label={data.closed ? 'Comisión del mes' : 'Comisión estimada'} value={money(mine.commission_cop)} hint={data.closed ? 'Mes cerrado' : 'Con las ventas de hoy'} />
            {running
              ? <Tile label="Al ritmo que vas" value={money(mine.projection_cop)} hint="cierras el mes" />
              : <Tile label="Ventas" value={num(mine.sales_count)} hint="este mes" />}
          </>
        ) : null}
      </div>

      {/* Las dos acciones que más se usan, al alcance del pulgar: vender (crema, la principal) y cotizar (solo contorno). */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => go('nueva-venta')} className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-cream px-4 text-base font-extrabold text-navy shadow-sm transition hover:-translate-y-px active:translate-y-px focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-sand">
          <PlusCircle className="size-5" aria-hidden /> Nueva venta
        </button>
        <button type="button" onClick={() => go('nueva-venta', 'cotizar')} className="inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-base font-extrabold text-cream ring-2 ring-inset ring-cream/60 transition hover:bg-white/10 active:translate-y-px focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-sand">
          <FileText className="size-5" aria-hidden /> Cotizar
        </button>
      </div>
    </section>
  )
}
