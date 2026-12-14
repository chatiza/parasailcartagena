import { useState } from 'react'
import { CalendarDays, CalendarRange } from 'lucide-react'
import { DateField } from '../components/DateField'
import { PRESET_LABEL, presetRange, useAdmin, type Period } from './context'
import { day, shortDay, todayIso } from './format'
import { cx } from './ui'

/**
 * EL selector de fechas del panel: uno solo, igual y en el mismo lugar (debajo de las pestañas) en toda pantalla que trabaja con un periodo
 * (Resumen, Reservas, Pagos, Proveedores, Postventa, Reportes, Embudo). El periodo es uno para todo el panel: si eliges «Mes pasado» en
 * Resumen, Reservas y Pagos también muestran el mes pasado. «Anuncios» usa la misma barra con sus propias opciones (meses con meta).
 */

export const QUICK: { key: Exclude<Period['preset'], 'custom'>; label: string }[] = [
  { key: 'today', label: 'Hoy' },
  { key: 'week', label: '7 días' },
  { key: 'month', label: 'Este mes' },
  { key: 'lastMonth', label: 'Mes pasado' },
  { key: 'year', label: 'Este año' },
]

/** Una opción de un control segmentado (periodo, producto…): la elegida en marino, las demás en texto. La usan también Resumen y Anuncios. */
const SEG = 'inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-extrabold transition active:scale-[0.97]'
export const segCls = (on: boolean) => cx(SEG, on ? 'bg-navy-soft text-white shadow-sm' : 'text-navy hover:bg-white')

/** Qué periodo se está viendo, en una sola barra: un toque cambia toda la pantalla. `basis`: muestra cómo se miden las fechas (ventas u operación). */
export function PeriodStrip({ basis = false }: { basis?: boolean }) {
  const { period, setPeriod } = useAdmin()
  const [open, setOpen] = useState(false)
  const custom = open || period.preset === 'custom'
  const today = todayIso()
  return (
    <section aria-label="Periodo" className="mb-4 rounded-[1.5rem] bg-white p-2.5 shadow-card ring-2 ring-navy/10">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-sand text-navy shadow-sm"><CalendarDays className="size-5" /></span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-navy/60">Estás viendo</p>
            <h2 className="font-brand text-lg leading-tight text-navy sm:text-xl">{PRESET_LABEL[period.preset]} <span className="font-sans text-sm font-bold text-navy/70">· {period.from === period.to ? day(period.from, false) : `${shortDay(period.from)} – ${shortDay(period.to)}`}</span></h2>
          </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-0.5 rounded-[1.4rem] bg-cream/80 p-1 ring-2 ring-navy/10" role="group" aria-label="Periodos rápidos">
          {QUICK.map((o) => (
            <button key={o.key} type="button" aria-pressed={period.preset === o.key && !open} className={segCls(period.preset === o.key && !open)} onClick={() => { setOpen(false); setPeriod({ ...period, preset: o.key, ...presetRange(o.key) }) }}>{o.label}</button>
          ))}
          <button type="button" aria-pressed={custom} aria-expanded={custom} className={segCls(custom)} onClick={() => setOpen((v) => !v)}><CalendarRange className="size-4" aria-hidden /> Personalizado</button>
        </div>
      </div>
      {custom && (
        <div className="mt-2.5 grid max-w-md grid-cols-2 gap-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
          <div className="text-xs font-extrabold text-navy"><span aria-hidden>Desde</span><div className="mt-1"><DateField id="res-from" ariaLabel="Desde" value={period.from} max={period.to || today} onChange={(v) => v && setPeriod({ ...period, preset: 'custom', from: v })} placeholder="Desde" /></div></div>
          <div className="text-xs font-extrabold text-navy"><span aria-hidden>Hasta</span><div className="mt-1"><DateField id="res-to" ariaLabel="Hasta" value={period.to} min={period.from} onChange={(v) => v && setPeriod({ ...period, preset: 'custom', to: v })} placeholder="Hasta" /></div></div>
        </div>
      )}
      {basis && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t-2 border-navy/5 px-1 pt-2.5">
          <span className="text-xs font-extrabold text-navy/70">Las fechas se miden por</span>
          <div role="group" aria-label="Cómo se miden las fechas" className="flex gap-0.5 rounded-full bg-cream/80 p-1 ring-1 ring-navy/10">
            <button type="button" aria-pressed={period.basis === 'created'} className={segCls(period.basis === 'created')} onClick={() => setPeriod({ ...period, basis: 'created' })}>Cuándo se vendió</button>
            <button type="button" aria-pressed={period.basis === 'activity'} className={segCls(period.basis === 'activity')} onClick={() => setPeriod({ ...period, basis: 'activity' })}>Día de la actividad</button>
          </div>
          <span className="text-xs font-semibold text-slate-500">{period.basis === 'created' ? 'Ventas: cuenta la fecha en que se creó la reserva.' : 'Operación: cuenta el día en que se hace la actividad.'}</span>
        </div>
      )}
    </section>
  )
}
