import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { CheckCircle2, PartyPopper, RefreshCw, Sun, type LucideIcon } from 'lucide-react'
import { Mascot } from '../../components/brand/Mascot'
import { expLabel } from '../labels'
import { day, money, num } from '../format'
import { cx } from '../ui'
import { Count, useMounted } from './motion'
import { bogotaMinutes, clockText, dueOf, greetingFor, isMarked, progressOf, stopsOf, untilText, type Item, type Summary } from './model'

/** Tarjeta blanca de la portada: título en la letra de la marca (Archivo expandido) y borde azul marino suave. */
export function BrandCard({ title, action, children, className, pad = true, grow }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean; grow?: boolean }) {
  return (
    <section className={cx('overflow-hidden rounded-[1.75rem] bg-white shadow-card ring-2 ring-navy/10', grow && 'flex flex-col', className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-navy/10 bg-cream/60 px-4 py-3">
        <h2 className="font-brand text-xl text-navy">{title}</h2>
        {action}
      </header>
      <div className={cx(pad && 'p-4', grow && 'grid flex-1 content-center')}>{children}</div>
    </section>
  )
}

const firstName = (full: string): string => full.trim().split(/\s+/)[0] || full

/** Bienvenida: saludo según la hora, el resumen del día en una frase y los tres botones que más se usan. */
export function Hero({ fullName, d, showMoney, now, refreshing, onRefresh }: { fullName: string; d: Summary | null; showMoney: boolean; now: number; refreshing: boolean; onRefresh: () => void }) {
  const line = !d
    ? 'Preparando tu día…'
    : d.today_n > 0
      ? `Hoy tienes ${num(d.today_n)} ${d.today_n === 1 ? 'actividad' : 'actividades'} · ${num(d.today_pax)} ${d.today_pax === 1 ? 'pasajero' : 'pasajeros'}`
      : showMoney && (d.to_collect_n ?? 0) > 0
        ? 'Día libre de actividades: buen momento para cobrar saldos.'
        : 'Hoy no hay actividades. ¡Día tranquilo!'
  return (
    <section aria-label="Bienvenida" className="waves waves-navy relative overflow-hidden rounded-[1.75rem] bg-[linear-gradient(120deg,#00365a_0%,#00456f_40%,#015ca2_100%)] p-5 shadow-card sm:p-7">
      <Mascot name="sol" className="absolute -bottom-px right-3 w-28 sm:right-8 sm:w-48" />
      <span className="ribbon ribbon-sun inline-flex items-center gap-1.5 !px-6 !py-1 text-sm">
        <Sun className="size-4" aria-hidden /> Tu día en Parasail Cartagena
      </span>
      <h1 className="mt-3 max-w-[16ch] font-brand text-3xl leading-tight text-white drop-shadow-sm sm:max-w-none sm:text-5xl">{greetingFor(bogotaMinutes(now))}, {firstName(fullName)}!</h1>
      <p className="mt-3 inline-block max-w-[calc(100%-6rem)] rounded-2xl bg-cream px-4 py-2 text-sm font-extrabold text-navy sm:max-w-none sm:text-base">{line}</p>
      {/* Sin atajos (Nueva venta, Operación, Buscar…): ya están en el menú y en el encabezado. «Actualizar» solo en pantallas grandes: en el celular está el botón de recargar del encabezado. */}
      <button type="button" onClick={onRefresh} aria-label="Actualizar" aria-busy={refreshing || undefined} className="absolute right-4 top-4 hidden items-center gap-1.5 rounded-full border-2 border-navy bg-cream px-3.5 py-1.5 text-sm font-extrabold text-navy shadow-sm transition hover:-translate-y-px active:translate-y-px lg:inline-flex">
        <RefreshCw className={cx('size-4', refreshing && 'animate-spin')} aria-hidden /> Actualizar
      </button>
    </section>
  )
}

/** Anillo que se llena al aparecer: lo hecho del día sobre el total. */
export function Ring({ value, total, done }: { value: number; total: number; done: boolean }) {
  const on = useMounted()
  const r = 52
  const c = 2 * Math.PI * r
  const pct = total > 0 ? value / total : 0
  return (
    <div className="relative size-28 shrink-0 sm:size-36">
      <svg viewBox="0 0 128 128" className="size-full -rotate-90" aria-hidden>
        <circle cx="64" cy="64" r={r} fill="none" strokeWidth="14" className="stroke-navy/10" />
        <circle
          cx="64" cy="64" r={r} fill="none" strokeWidth="14" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={on ? c * (1 - pct) : c}
          className={cx('transition-[stroke-dashoffset] duration-1000 ease-out', done ? 'stroke-palm' : 'stroke-crab')}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        {total === 0 ? (
          <Sun className="size-10 text-sand" aria-hidden />
        ) : done ? (
          <PartyPopper className="size-10 text-palm" aria-hidden />
        ) : (
          <div className="leading-none">
            <p className="font-brand text-3xl text-navy sm:text-4xl"><Count value={value} /><span className="text-xl text-navy/50 sm:text-2xl">/{num(total)}</span></p>
            <p className="mt-1 text-[11px] font-extrabold uppercase tracking-wide text-deep/70">marcadas</p>
          </div>
        )}
      </div>
    </div>
  )
}

function Bar({ label, text, pct, tone }: { label: string; text: ReactNode; pct: number; tone: 'palm' | 'sand' | 'crab' }) {
  const on = useMounted()
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-extrabold text-ink">{label}</span>
        <span className="font-bold tabular-nums text-deep">{text}</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="mt-1 h-3 overflow-hidden rounded-full bg-navy/10">
        <div className={cx('h-full rounded-full transition-[width] duration-1000 ease-out', tone === 'palm' ? 'bg-palm' : tone === 'sand' ? 'bg-sand' : 'bg-crab')} style={{ width: on ? `${pct}%` : '0%' }} />
      </div>
    </div>
  )
}

/** Progreso del día: cuántas actividades ya tienen la asistencia anotada, pasajeros atendidos y lo cobrado de las reservas de hoy. */
export function DayProgress({ d, showMoney, className }: { d: Summary; showMoney: boolean; className?: string }) {
  const p = progressOf(d.today)
  const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0)
  return (
    <BrandCard title="Progreso del día" className={className} grow>
      <div className="flex flex-wrap items-center gap-4 sm:gap-5">
        <Ring value={p.marked} total={p.total} done={p.complete} />
        <div className="min-w-[10rem] flex-1 space-y-3">
          {p.total === 0 ? (
            <p className="text-base font-extrabold text-navy">Hoy no hay actividades para marcar.</p>
          ) : p.complete ? (
            <p className="flex items-center gap-2 text-base font-extrabold text-emerald-800"><CheckCircle2 className="size-5 shrink-0" aria-hidden /> ¡Marcaste toda la asistencia de hoy!</p>
          ) : (
            <p className="text-base font-extrabold text-navy">Faltan {num(p.total - p.marked)} por marcar</p>
          )}
          {p.total > 0 && <Bar label="Pasajeros atendidos" text={`${num(p.paxDone)} de ${num(p.pax)}`} pct={pct(p.paxDone, p.pax)} tone="palm" />}
          {showMoney && p.payable > 0 && <Bar label="Cobrado de hoy" text={`${money(p.paid)} de ${money(p.payable)}`} pct={pct(p.paid, p.payable)} tone="sand" />}
        </div>
      </div>
    </BrandCard>
  )
}

const STATUS_DOT: Record<string, string> = { attended: 'bg-palm', no_show: 'bg-crab', incident: 'bg-sand' }

function StopCard({ it, next, late, showMoney, onOpen }: { it: Item; next: boolean; late: boolean; showMoney: boolean; onOpen: (id: string) => void }) {
  const due = dueOf(it)
  const chip =
    it.attendance_status === 'attended' ? { t: 'Asistió ✓', c: 'bg-palm text-navy' }
    : it.attendance_status === 'no_show' ? { t: 'No asistió', c: 'bg-crab-strong text-white' }
    : it.attendance_status === 'incident' ? { t: 'Incidencia', c: 'bg-sand text-navy' }
    : late ? { t: 'Sin marcar', c: 'bg-sand text-navy' }
    : null
  const owes = showMoney && it.payable_cop != null && due > 0 && it.payment_status !== 'in_verification'
  return (
    <button
      type="button"
      onClick={() => onOpen(it.id)}
      className={cx('w-full rounded-2xl bg-white p-2.5 text-left ring-2 transition hover:-translate-y-0.5 hover:ring-navy/40 sm:flex sm:items-center sm:justify-between sm:gap-3', next ? 'ring-sand ping-sun' : 'ring-navy/10')}
    >
      <span className="block min-w-0">
        <b className="block truncate text-sm text-ink">{it.holder_name}</b>
        <span className="block truncate text-xs font-bold text-deep/80">{expLabel(it.experience_id, it.plan_name, it.hotel_name)} · {it.pax} pax</span>
      </span>
      {(chip || owes) && (
        <span className="mt-1.5 flex flex-wrap gap-1 sm:mt-0 sm:shrink-0 sm:justify-end">
          {chip && <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-extrabold', chip.c)}>{chip.t}</span>}
          {owes && <span className="rounded-full bg-cream px-2 py-0.5 text-[11px] font-extrabold text-amber-800 ring-1 ring-amber-300">Debe {money(due)}</span>}
        </span>
      )}
    </button>
  )
}

/** Línea de tiempo del día: las actividades de hoy por hora, con el «Ahora» marcado y la siguiente destacada. */
export function DayTimeline({ d, showMoney, now, onOpen, className }: { d: Summary; showMoney: boolean; now: number; onOpen: (id: string) => void; className?: string }) {
  const stops = stopsOf(d.today)
  const nowMin = bogotaMinutes(now)
  const nextIdx = stops.findIndex((s) => s.at !== null && s.at >= nowMin && !isMarked(s.it))
  const next = nextIdx >= 0 ? stops[nextIdx]! : null
  const lateN = stops.filter((s) => s.at !== null && s.at < nowMin && !isMarked(s.it)).length
  // El «Ahora» va antes de la primera actividad con hora que todavía no ha empezado.
  // Si ya pasaron todas las que tienen hora, el «Ahora» queda al final.
  const nowAt = stops.findIndex((s) => s.at !== null && s.at >= nowMin)
  const lastTimed = stops.reduce((acc, s, i) => (s.at !== null ? i : acc), -1)
  const nowAtEnd = nowAt === -1 && lastTimed >= 0
  // La línea de tiempo crece hacia abajo (hora | riel | tarjeta): nunca hace scroll, en ningún tamaño de pantalla.
  const COLS = 'grid-cols-[3.4rem_1.5rem_minmax(0,1fr)] sm:grid-cols-[5.6rem_1.5rem_minmax(0,1fr)]'
  const RAIL = 'before:absolute before:inset-y-0 before:left-[4.46rem] before:w-1.5 sm:before:left-[6.66rem]'
  const NowMark = (
    <li className={cx('relative grid items-center gap-x-2 pb-2', COLS, RAIL, 'before:bg-navy/15')}>
      <span className="block text-right text-[11px] font-extrabold uppercase text-crab-strong">Ahora</span>
      <span className="relative z-10 mx-auto block size-3.5 rounded-full border-2 border-white bg-crab" aria-hidden />
      <span className="border-t-2 border-dashed border-crab/50" aria-hidden />
    </li>
  )

  const message = next
    ? `Sigue ${next.it.holder_name.trim().split(/\s+/)[0]} · ${expLabel(next.it.experience_id, next.it.plan_name, next.it.hotel_name)} · ${untilText(next.at! - nowMin)}`
    : stops.length === 0
      ? 'Sin actividades hoy.'
      : lateN > 0
        ? 'Ya pasaron las actividades de hoy.'
        : 'Terminaste las actividades de hoy.'

  return (
    <BrandCard title="Línea de tiempo del día" className={className} pad={false} action={<span className="rounded-full bg-sea px-3 py-1 text-xs font-extrabold text-navy">{message}</span>}>
      {lateN > 0 && (
        <p className="border-b-2 border-navy/10 bg-sand/40 px-4 py-2 text-sm font-extrabold text-navy">
          {lateN === 1 ? 'Te falta marcar la asistencia de 1 actividad.' : `Te faltan por marcar ${lateN} actividades.`}
        </p>
      )}
      {stops.length === 0 ? (
        <div className="relative flex items-center gap-3 overflow-hidden px-4 py-6">
          <Mascot name="sol" className="sway w-16 shrink-0" />
          <div>
            <p className="font-brand text-lg text-navy">Día libre</p>
            <p className="text-sm font-bold text-deep/80">{d.upcoming[0] ? `Lo próximo: ${d.upcoming[0].holder_name} · ${day(d.upcoming[0].date, false)}` : 'No hay actividades en los próximos días.'}</p>
          </div>
        </div>
      ) : (
        <ol aria-label="Actividades de hoy por hora" className="flex flex-col px-3 pb-1 pt-3 sm:px-4">
          {stops.map((s, i) => {
            const past = s.at !== null && s.at < nowMin
            const late = past && !isMarked(s.it)
            // «5:30 a. m.»: en pantallas angostas la hora va apilada («5:30» y debajo «a. m.») para que quepa la tarjeta.
            const [hm, ...rest] = (s.at !== null ? clockText(s.at) : 'Sin hora').split(' ')
            return (
              <Fragment key={s.it.id}>
                {i === nowAt && NowMark}
                <li
                  data-stop={s.it.id}
                  className={cx('relative grid gap-x-2 pb-3', COLS, RAIL, 'last:before:bottom-auto last:before:h-6', past ? 'before:bg-palm' : 'before:bg-navy/15')}
                >
                  <p className="pt-0.5 text-right font-brand text-base leading-tight text-navy sm:pt-1">
                    {hm} <span className="block text-[11px] sm:inline sm:text-base">{rest.join(' ')}</span>
                  </p>
                  <div className="relative" aria-hidden>
                    <span className={cx('relative z-10 mx-auto mt-1 block size-5 rounded-full border-[3px] border-navy', STATUS_DOT[s.it.attendance_status ?? ''] ?? (late ? 'bg-sand' : i === nextIdx ? 'bg-sand' : 'bg-white'))} />
                  </div>
                  <StopCard it={s.it} next={i === nextIdx} late={late} showMoney={showMoney} onOpen={onOpen} />
                </li>
                {nowAtEnd && i === lastTimed && NowMark}
              </Fragment>
            )
          })}
        </ol>
      )}
    </BrandCard>
  )
}

const TILE: Record<string, string> = {
  sea: 'bg-lagoon text-navy',
  sun: 'bg-sand text-navy',
  palm: 'bg-palm text-navy',
  bubble: 'bg-bubble text-navy',
  crab: 'bg-crab-strong text-white',
}

/** Cifra grande sobre un fondo de color de la marca. */
export function Tile({ label, value, unit, hint, icon: Icon, color, index = 0 }: { label: string; value: ReactNode; unit?: string; hint: string; icon: LucideIcon; color: keyof typeof TILE; index?: number }) {
  return (
    <div className={cx('rise-in relative rounded-3xl p-4 shadow-md', TILE[color])} style={{ '--d': `${index * 0.06}s` } as CSSProperties}>
      <span aria-hidden className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-white/55"><Icon className="size-[18px]" /></span>
      <p className="pr-10 text-sm font-extrabold">{label}</p>
      {/* La cifra se achica en pantallas angostas: «$ 1.764.000» no se sale de la tarjeta en el celular. */}
      <p className="mt-1 font-brand text-[clamp(1.15rem,4.6vw,1.875rem)] leading-tight tabular-nums">{value}{unit && <span className="ml-1.5 font-sans text-sm font-extrabold">{unit}</span>}</p>
      <p className="text-sm font-bold">{hint}</p>
    </div>
  )
}
