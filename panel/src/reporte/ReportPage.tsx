import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { CalendarDays, Clock, RefreshCw, Ship, Ticket, Users } from 'lucide-react'
import { MONEY_INFO, PRODUCT_NAME, PRODUCT_SHORT, customView, type Agg, type CustomData, type CustomView } from '../lib/customReport'

/**
 * Reporte en vivo de un contacto (https://<dominio>/r/<enlace>): lo mismo que trae su PDF, pero al día y con el día que quiera ver.
 * Sin usuario ni contraseña: el enlace personal es la llave. Solo lectura.
 */

interface Payload {
  contact: string
  today: string
  yesterday: string
  min: string
  data: CustomData
}
type State = { status: 'loading' } | { status: 'ok'; payload: Payload; at: number } | { status: 'gone' } | { status: 'error' }

const int = (n: number): string => Math.round(n).toLocaleString('es-CO')
const money = (n: number): string => `$ ${Math.round(n).toLocaleString('es-CO')}`
const date = (iso: string, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', ...o }).format(new Date(`${iso}T12:00:00Z`))
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** El enlace personal: lo que va después de /r/ en la dirección. */
export const tokenOf = (path: string): string => /^\/r\/([^/?#]+)/.exec(path)?.[1] ?? ''

function Card({ title, tag, color = 'bg-cream', children }: { title: string; tag?: string; color?: string; children: ReactNode }) {
  return (
    <section className={cx('rounded-[1.75rem] p-4 shadow-card ring-2 ring-navy sm:p-5', color)}>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-brand text-xl leading-tight text-navy">{title}</h2>
        {tag && <span className="ribbon ribbon-navy !px-5 !py-0.5 !text-xs">{tag}</span>}
      </header>
      {children}
    </section>
  )
}

function Tiles({ a, label, extra }: { a: Agg; label: string | null; extra?: { k: string; v: string; s?: string } }) {
  const items = [
    { k: 'Ventas', v: int(a.sales), icon: Ticket },
    { k: 'Pasajeros', v: int(a.people), icon: Users },
    ...(label && a.value !== null ? [{ k: label, v: money(a.value), icon: null }] : []),
    ...(extra ? [{ ...extra, icon: null }] : []),
  ]
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((t, i) => (
        // Con un número impar de cifras, la última ocupa todo el ancho (no queda un hueco).
        <div key={t.k} className={cx('min-w-0 rounded-2xl bg-white p-3 ring-2 ring-navy/15', items.length % 2 === 1 && i === items.length - 1 && 'col-span-2')}>
          <p className="flex items-center gap-1.5 text-xs font-extrabold text-navy/70">{t.icon && <t.icon className="size-3.5" aria-hidden />}{t.k}</p>
          <p className="mt-0.5 truncate font-brand text-2xl leading-tight tabular-nums text-navy">{t.v}</p>
          {'s' in t && t.s && <p className="text-xs font-semibold text-navy/60">{t.s}</p>}
        </div>
      ))}
    </div>
  )
}

/** Pasajeros por día: barras que se pueden tocar para ver el detalle del día. */
function DayBars({ v }: { v: CustomView }) {
  const [sel, setSel] = useState<number | null>(null)
  const max = Math.max(1, ...v.byDay.map((d) => d.people))
  const picked = sel !== null ? v.byDay[sel] : null
  if (!v.byDay.some((d) => d.people > 0)) return <p className="rounded-2xl bg-white/70 px-3 py-6 text-center text-sm font-bold text-navy/60">Todavía no hay ventas este mes.</p>
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px] rounded-2xl bg-white p-2 ring-2 ring-navy/15" role="group" aria-label="Pasajeros por día">
        {v.byDay.map((d, i) => (
          <button
            key={d.day}
            type="button"
            onClick={() => setSel(sel === i ? null : i)}
            aria-pressed={sel === i}
            aria-label={`${date(d.day, { day: 'numeric', month: 'long' })}: ${int(d.people)} pasajeros`}
            className="group flex h-full min-w-0 flex-1 flex-col justify-end"
          >
            <span
              className={cx('block w-full rounded-t-md transition-[height,background-color] duration-500', sel === i ? 'bg-navy' : d.day === v.bestDay ? 'bg-sol' : 'bg-turquesa group-hover:bg-azul')}
              style={{ height: `${d.people > 0 ? Math.max((d.people / max) * 100, 4) : 0}%` }}
            />
          </button>
        ))}
      </div>
      <p className="mt-2 min-h-5 text-sm font-bold text-navy" role="status">
        {picked
          ? <>{cap(date(picked.day, { weekday: 'long', day: 'numeric', month: 'long' }))}: {int(picked.people)} pasajeros en {int(picked.sales)} {picked.sales === 1 ? 'venta' : 'ventas'}{v.moneyLabel && picked.value !== null ? <> · {money(picked.value)}</> : null}</>
          : <span className="font-semibold text-navy/60">Toca una barra para ver ese día. En amarillo, el mejor día.</span>}
      </p>
    </div>
  )
}

function Upcoming({ v }: { v: CustomView }) {
  const t = v.upcomingTotals
  if (!v.upcoming.length) return <p className="rounded-2xl bg-white/70 px-3 py-6 text-center text-sm font-bold text-navy/60">Parasail Cartagena no tiene ventas para los próximos 7 días.</p>
  return (
    <div className="space-y-2.5">
      {v.upcoming.map((d) => (
        <div key={d.date} className="overflow-hidden rounded-2xl bg-white ring-2 ring-navy/15">
          <p className="flex items-center justify-between gap-2 bg-sand/50 px-3 py-1.5 text-sm font-extrabold text-navy">
            <span className="first-letter:uppercase">{date(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
            <span className="tabular-nums">{int(d.people)} pax</span>
          </p>
          <ul className="divide-y divide-navy/10">
            {d.rows.map((r) => (
              <li key={`${r.product}-${r.turn}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <span className="inline-flex items-center gap-1 font-brand text-base tabular-nums text-navy"><Clock className="size-3.5" aria-hidden />{r.turn ?? '—'}</span>
                {!v.single && <span className="rounded-full bg-sea-50 px-2 py-0.5 text-xs font-extrabold text-navy ring-1 ring-navy/15">{PRODUCT_SHORT[r.product] ?? r.product}</span>}
                <span className="ml-auto text-sm font-bold text-navy"><b className="font-brand text-lg tabular-nums">{int(r.people)}</b> de Parasail Cartagena</span>
                {v.has.occupancy && (
                  <span className="flex w-full flex-wrap gap-1.5 text-xs font-extrabold">
                    {!!r.partner_units && <span className="rounded-full bg-navy/10 px-2 py-0.5 text-navy">{int(r.partner_units)} de aliados</span>}
                    {r.free !== null && <span className={cx('rounded-full px-2 py-0.5', r.free === 0 ? 'bg-coral/20 text-coral-dark' : 'bg-palm/30 text-navy')}>{r.free === 0 ? 'Lleno' : `${int(r.free)} libres`}</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-sm font-extrabold text-navy">Total: {int(t.departures)} {t.departures === 1 ? 'salida' : 'salidas'} · {int(t.people)} pasajeros de Parasail Cartagena{v.has.occupancy && t.partner > 0 ? ` · ${int(t.partner)} de aliados` : ''}</p>
    </div>
  )
}

function Body({ p, onDay, busy, onRefresh, at }: { p: Payload; onDay: (d: string) => void; busy: boolean; onRefresh: () => void; at: number }) {
  const v = useMemo(() => customView(p.data), [p.data])
  const dayName = v.day === p.yesterday ? 'Ayer' : v.day === p.today ? 'Hoy' : cap(date(v.day, { weekday: 'long' }))
  const prev = date(v.prev.monthFrom, { month: 'long' })
  const note = MONEY_INFO[v.money].note
  const seg = (on: boolean) => cx('min-h-10 rounded-full px-4 text-sm font-extrabold transition active:scale-[0.97]', on ? 'bg-navy text-white shadow-sm' : 'text-navy hover:bg-white')
  return (
    <>
      <section aria-label="Día" className="rounded-[1.75rem] bg-white p-3 shadow-card ring-2 ring-navy">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-sand text-navy"><CalendarDays className="size-5" /></span>
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-navy/60">Estás viendo</p>
              <p className="font-brand text-lg leading-tight text-navy first-letter:uppercase">{date(v.day, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-[1.4rem] bg-cream p-1 ring-2 ring-navy/15" role="group" aria-label="Cambiar el día">
            <button type="button" className={seg(v.day === p.yesterday)} aria-pressed={v.day === p.yesterday} onClick={() => onDay(p.yesterday)}>Ayer</button>
            <button type="button" className={seg(v.day === p.today)} aria-pressed={v.day === p.today} onClick={() => onDay(p.today)}>Hoy</button>
            <label className="relative">
              <span className="sr-only">Otro día</span>
              <input type="date" value={v.day} min={p.min} max={p.today} onChange={(e) => e.target.value && onDay(e.target.value)} className="min-h-10 rounded-full bg-white px-3 text-sm font-extrabold text-navy ring-2 ring-navy/15" />
            </label>
          </div>
        </div>
      </section>

      {v.has.yesterday && (
        <Card title={`${dayName}, ${date(v.day, { day: 'numeric', month: 'long' })}`} tag="El día" color="bg-sun">
          <Tiles a={v.yesterday} label={v.moneyLabel} />
        </Card>
      )}
      {v.has.month && (
        <Card title={`${cap(date(v.day, { month: 'long' }))}, del 1 al ${v.dayN}`} tag="Acumulado" color="bg-sea">
          <Tiles
            a={v.month}
            label={v.moneyLabel}
            extra={{ k: `Frente a ${prev}`, v: v.vsPrev === null ? '—' : `${v.vsPrev >= 0 ? '+' : '−'}${int(Math.abs(v.vsPrev) * 100)} %`, s: v.vsPrev === null ? `sin ventas de ${prev} a esta fecha` : `${int(v.prev.people)} pasajeros al mismo día` }}
          />
        </Card>
      )}
      {v.has.by_day && (
        <Card title="Pasajeros por día">
          <DayBars v={v} />
        </Card>
      )}
      {v.has.by_product && v.byProduct.length > 0 && (
        <Card title="Por producto">
          <ul className="space-y-2">
            {v.byProduct.map((r) => (
              <li key={r.product} className="rounded-2xl bg-white p-3 ring-2 ring-navy/15">
                <div className="flex items-baseline justify-between gap-2 text-sm font-extrabold text-navy">
                  <span>{PRODUCT_NAME[r.product] ?? r.product}</span>
                  <span className="tabular-nums">{int(r.people)} pax · {int(r.sales)} {r.sales === 1 ? 'venta' : 'ventas'}{v.moneyLabel && r.value !== null ? ` · ${money(r.value)}` : ''}</span>
                </div>
                <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-navy/10"><div className="h-full rounded-full bg-ocean" style={{ width: `${Math.max(r.share * 100, r.people > 0 ? 3 : 0)}%` }} /></div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {v.has.upcoming && (
        <Card title="Próximas salidas" tag="7 días">
          <Upcoming v={v} />
        </Card>
      )}

      <section className="rounded-[1.75rem] bg-white/90 p-4 text-sm text-navy ring-2 ring-navy/15">
        <p className="font-extrabold">Qué incluye</p>
        <p className="mt-1 text-navy/80">Solo las ventas hechas por Parasail Cartagena (web y asesores) de {v.productsLabel.toLowerCase()}, por fecha de venta.{note ? ` ${note}` : ''} Información confidencial, de uso exclusivo de quien recibió este enlace.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={onRefresh} disabled={busy} className="btn-deep !min-h-10 !px-4 !py-1.5 text-sm"><RefreshCw className={cx('size-4', busy && 'animate-spin')} aria-hidden /> Actualizar</button>
          <span className="text-xs font-semibold text-navy/60">Actualizado a las {new Date(at).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' })} (hora de Colombia)</span>
        </div>
      </section>
    </>
  )
}

export default function ReportPage() {
  const token = useMemo(() => tokenOf(window.location.pathname), [])
  const [day, setDay] = useState<string | null>(null)
  const [state, setState] = useState<State>({ status: 'loading' })
  const [busy, setBusy] = useState(false)

  // Cada vez que cambia el día (o se pide actualizar) se vuelve a pedir el reporte; la respuesta de un día anterior se descarta.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const ctl = new AbortController()
    fetch(`/api/report-view?t=${encodeURIComponent(token)}${day ? `&day=${day}` : ''}`, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal })
      .then(async (res) => {
        if (res.status === 404) return setState({ status: 'gone' })
        if (!res.ok) throw new Error(String(res.status))
        setState({ status: 'ok', payload: (await res.json()) as Payload, at: Date.now() })
      })
      .catch(() => {
        // Si ya había datos a la vista, se quedan: un fallo de red no borra el reporte.
        if (!ctl.signal.aborted) setState((s) => (s.status === 'ok' ? s : { status: 'error' }))
      })
      .finally(() => {
        if (!ctl.signal.aborted) setBusy(false)
      })
    return () => ctl.abort()
  }, [token, day, tick])

  // Se mantiene al día solo mientras esté abierto y a la vista.
  useEffect(() => {
    const id = window.setInterval(() => document.visibilityState === 'visible' && setTick((t) => t + 1), 5 * 60_000)
    return () => window.clearInterval(id)
  }, [])

  const refresh = useCallback(() => {
    setBusy(true)
    setTick((t) => t + 1)
  }, [])

  const ok = state.status === 'ok' ? state : null
  return (
    <div className="waves waves-ocean min-h-dvh bg-ocean pb-10 text-ink">
      <header className="waves waves-navy relative overflow-hidden bg-navy px-4 pb-8 pt-5 text-cream">
        <div className="mx-auto flex max-w-2xl items-start gap-3">
          <img src="/brand/parasail-cartagena-negativo.webp" alt="Parasail Cartagena" width={640} height={376} className="h-14 w-auto shrink-0 sm:h-16" />
          <div className="min-w-0 flex-1">
            <span className="ribbon ribbon-sun !px-5 !py-0.5 !text-xs">Reporte en vivo</span>
            <h1 className="mt-1.5 font-brand text-2xl leading-tight text-white sm:text-3xl">{ok ? ok.payload.data.report.name : 'Reporte de ventas'}</h1>
            {ok && <p className="mt-1 text-sm font-bold text-cream/80">Hola, {ok.payload.contact} <span aria-hidden>·</span> <Ship className="inline size-4" aria-hidden /> {customView(ok.payload.data).productsLabel}</p>}
          </div>
        </div>
      </header>
      <main className="mx-auto -mt-4 max-w-2xl space-y-4 px-3 sm:px-4">
        {state.status === 'loading' && <div role="status" className="rounded-[1.75rem] bg-cream p-8 text-center font-brand text-xl text-navy ring-2 ring-navy">Cargando tu reporte…</div>}
        {state.status === 'gone' && (
          <div role="alert" className="rounded-[1.75rem] bg-cream p-6 text-center ring-2 ring-navy shadow-card">
            <p className="font-brand text-2xl text-navy">Este enlace ya no está activo</p>
            <p className="mt-2 text-sm font-semibold text-navy/80">Puede que lo hayan renovado o pausado. Abre el botón «Ver en vivo» del PDF más reciente o pídele uno nuevo al equipo de Parasail Cartagena.</p>
          </div>
        )}
        {state.status === 'error' && (
          <div role="alert" className="rounded-[1.75rem] bg-cream p-6 text-center ring-2 ring-navy">
            <p className="font-brand text-2xl text-navy">No pudimos cargar el reporte</p>
            <p className="mt-2 text-sm font-semibold text-navy/80">Revisa tu conexión e inténtalo otra vez.</p>
            <button type="button" onClick={refresh} className="btn-primary mt-4">Reintentar</button>
          </div>
        )}
        {ok && <Body p={ok.payload} onDay={setDay} busy={busy} onRefresh={refresh} at={ok.at} />}
      </main>
    </div>
  )
}
