import { useState } from 'react'
import { DateField } from '../../../components/DateField'
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react'
import { todayIso } from '../../format'
import { Button, Notice } from '../../ui'
import { segCls } from '../../PeriodStrip'
import { ROUND_BTN } from './kit'
import { customError, monthPeriod, periodText, quickRange, type Period, type RangeKey } from './period'

/**
 * Selector de periodo de «Anuncios»: una sola barra, distinta de las secciones. A la izquierda, QUÉ periodo se está viendo (con las flechas
 * para pasar de mes); a la derecha, un control segmentado para cambiarlo (Hoy, Ayer, 7 y 15 días, este mes, mes pasado o un rango propio).
 */

/** El servidor acepta de 24 meses atrás a 12 adelante (la meta se puede fijar con anticipación). */
const MONTHS_BACK = 24
const MONTHS_AHEAD = 12

/** «2026-11» desplazado `by` meses (siempre por calendario, sin zonas horarias). */
export const shiftMonth = (ym: string, by: number): string => {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

const QUICK: { key: Exclude<RangeKey, 'custom'>; label: string }[] = [
  { key: 'today', label: 'Hoy' },
  { key: 'yesterday', label: 'Ayer' },
  { key: '7d', label: '7 días' },
  { key: '15d', label: '15 días' },
]

/** Una opción del control segmentado. */
function Seg({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      // El mismo botón del selector de fechas del resto del panel (PeriodStrip): las barras de fechas se ven iguales en todas partes.
      className={segCls(on)}
    >
      {children}
    </button>
  )
}

export default function PeriodBar({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  const today = todayIso()
  const nowMonth = today.slice(0, 7)
  const lastMonth = shiftMonth(nowMonth, -1)
  const [custom, setCustom] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const problem = from && to ? customError(from, to, today) : null
  const month = period.kind === 'month' ? period.month : null
  const canPrev = month !== null && month > shiftMonth(nowMonth, -MONTHS_BACK)
  const canNext = month !== null && month < shiftMonth(nowMonth, MONTHS_AHEAD)
  const isCustom = period.kind === 'range' && period.key === 'custom'

  const pick = (p: Period) => {
    setCustom(false)
    onChange(p)
  }
  return (
    <section aria-label="Periodo" className="rounded-[1.5rem] bg-white p-2.5 shadow-card ring-2 ring-navy/10">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-sand text-navy shadow-sm"><CalendarDays className="size-5" /></span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-navy/60">Estás viendo</p>
            <h2 className="font-brand text-lg leading-tight text-navy first-letter:uppercase sm:text-xl">{periodText(period)}</h2>
          </div>
          {month !== null && (
            <div className="ml-1 flex items-center gap-1.5">
              <button type="button" className={ROUND_BTN} aria-label="Mes anterior" disabled={!canPrev} onClick={() => pick(monthPeriod(shiftMonth(month, -1)))}><ChevronLeft className="size-4" aria-hidden /></button>
              <button type="button" className={ROUND_BTN} aria-label="Mes siguiente" disabled={!canNext} onClick={() => pick(monthPeriod(shiftMonth(month, 1)))}><ChevronRight className="size-4" aria-hidden /></button>
            </div>
          )}
        </div>
        <div className="max-w-full">
          {/* En el celular son dos filas completas (días arriba, meses y rango abajo): nada queda escondido tras un desplazamiento lateral. */}
          <div className="flex flex-wrap items-center gap-0.5 rounded-[1.4rem] bg-cream/80 p-1 ring-2 ring-navy/10" role="group" aria-label="Periodos rápidos">
            <span className="flex items-center gap-0.5">
              {QUICK.map((q) => (
                <Seg key={q.key} on={period.kind === 'range' && period.key === q.key} onClick={() => pick(quickRange(q.key, today))}>{q.label}</Seg>
              ))}
            </span>
            <span aria-hidden className="mx-1 hidden h-5 w-0.5 rounded bg-navy/15 lg:block" />
            <span className="flex items-center gap-0.5">
              <Seg on={month === nowMonth} onClick={() => pick(monthPeriod(nowMonth))}>Este mes</Seg>
              <Seg on={month === lastMonth} onClick={() => pick(monthPeriod(lastMonth))}>Mes pasado</Seg>
              <span aria-hidden className="mx-1 hidden h-5 w-0.5 rounded bg-navy/15 lg:block" />
              <Seg on={custom || isCustom} onClick={() => setCustom((v) => !v)}><CalendarRange className="size-4" aria-hidden /> Personalizado</Seg>
            </span>
          </div>
        </div>
      </div>
      {custom && (
        <form
          className="mt-2.5 flex flex-wrap items-end gap-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10"
          onSubmit={(e) => {
            e.preventDefault()
            if (from && to && !problem) pick({ kind: 'range', key: 'custom', from, to })
          }}
        >
          <div className="w-48 text-xs font-extrabold text-navy">
            <span aria-hidden>Desde</span>
            <div className="mt-1"><DateField id="ads-from" ariaLabel="Desde" value={from} max={to || today} onChange={setFrom} placeholder="Desde" /></div>
          </div>
          <div className="w-48 text-xs font-extrabold text-navy">
            <span aria-hidden>Hasta</span>
            <div className="mt-1"><DateField id="ads-to" ariaLabel="Hasta" value={to} min={from || undefined} max={today} onChange={setTo} placeholder="Hasta" /></div>
          </div>
          <Button type="submit" variant="primary" disabled={!from || !to || !!problem}>Aplicar</Button>
          {problem && <div className="basis-full"><Notice tone="warning">{problem}</Notice></div>}
        </form>
      )}
    </section>
  )
}
