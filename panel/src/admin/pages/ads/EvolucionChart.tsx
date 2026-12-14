import { useMemo, useRef, useState } from 'react'
import { money, num, shortDay } from '../../format'
import { cx } from '../../ui'
import { MAX_SERIES, seriesValues, type EvoMode, type EvoSeries } from './evolution'

/* Gráfica «Evolución por código de anuncio»: una línea por código (los que más gastaron), con tres vistas (ROAS acumulado, gasto diario,
 * revenue diario), una línea vertical que sigue el puntero con el valor de cada código ese día, leyenda para ocultar/mostrar líneas y la
 * tabla de totales para leerla sin colores. El color sigue al código (orden por gasto), no cambia al ocultar otras líneas. */

/** Paleta categórica validada (8 tonos, orden fijo). */
const COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'] as const

const MODES: { id: EvoMode; label: string }[] = [
  { id: 'roas', label: 'ROAS acumulado' },
  { id: 'spend', label: 'Gasto diario' },
  { id: 'revenue', label: 'Revenue diario' },
]

const W = 720
const H = 260
const PAD = { l: 56, r: 12, t: 12, b: 28 }

const xFmt = (n: number): string => `${n.toLocaleString('es-CO', { maximumFractionDigits: n >= 10 ? 1 : 2 })}x`
const short = (n: number): string => (n >= 1_000_000 ? `$${(n / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : n >= 1_000 ? `$${Math.round(n / 1_000)} mil` : `$${Math.round(n)}`)

/** Un máximo «redondo» para el eje (1, 2, 2,5, 5 × 10^n) y sus marcas. */
function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1]
  const raw = max / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag
  const top = Math.ceil(max / step) * step
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
}

export default function EvolucionChart({ days, series, note }: { days: string[]; series: EvoSeries[]; note?: string }) {
  const [mode, setMode] = useState<EvoMode>('roas')
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const colored = useMemo(() => series.slice(0, MAX_SERIES).map((s, i) => ({ s, color: COLORS[i]! })), [series])
  const visible = colored.filter((c) => !hidden.has(c.s.code))
  const lines = visible.map((c) => ({ ...c, values: seriesValues(c.s, mode) }))
  const max = Math.max(0, ...lines.flatMap((l) => l.values.filter((v): v is number => v !== null)))
  const ticks = niceTicks(max)
  const top = ticks[ticks.length - 1]!
  const fmt = mode === 'roas' ? xFmt : money
  const axisFmt = mode === 'roas' ? xFmt : short

  const n = days.length
  const x = (i: number) => PAD.l + (n <= 1 ? (W - PAD.l - PAD.r) / 2 : (i / (n - 1)) * (W - PAD.l - PAD.r))
  const y = (v: number) => PAD.t + (1 - v / (top || 1)) * (H - PAD.t - PAD.b)
  const path = (values: (number | null)[]) => {
    let d = ''
    let open = false
    values.forEach((v, i) => {
      if (v === null) {
        open = false
        return
      }
      d += `${open ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      open = true
    })
    return d
  }
  const labelEvery = Math.max(1, Math.ceil(n / 7))

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = svgRef.current?.getBoundingClientRect()
    if (!box || !box.width || n === 0) return
    const px = ((e.clientX - box.left) / box.width) * W
    const i = n <= 1 ? 0 : Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1))
    setHover(Math.min(n - 1, Math.max(0, i)))
  }

  const toggle = (code: string) =>
    setHidden((h) => {
      const next = new Set(h)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })

  const tip = hover === null ? null : lines.map((l) => ({ code: l.s.code, color: l.color, v: l.values[hover] ?? null })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1))

  return (
    <section aria-labelledby="evo-title" className="rounded-2xl bg-white p-3 ring-2 ring-navy/10">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="evo-title" className="font-sans text-xs font-extrabold uppercase tracking-wide text-navy">Evolución por código de anuncio</h3>
          <p className="text-xs text-slate-500">Revenue = ventas de los leads que entraron por ese anuncio, por fecha de venta. Los {Math.min(series.length, MAX_SERIES)} códigos que más gastaron.</p>
        </div>
        <div role="group" aria-label="Qué mostrar" className="inline-flex rounded-full bg-cream/80 p-1 text-xs font-extrabold ring-2 ring-navy/10">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              onClick={() => setMode(m.id)}
              className={cx('rounded-full px-3 py-1.5 transition active:scale-[0.97]', mode === m.id ? 'bg-navy text-white shadow-sm' : 'text-navy hover:bg-white')}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="-mx-3 mt-2 overflow-x-auto px-3">
      <div className="relative min-w-[34rem]">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="h-60 w-full touch-pan-x sm:h-64"
          role="img"
          aria-label={`${MODES.find((m) => m.id === mode)!.label} por código de anuncio, del ${shortDay(days[0] ?? '')} al ${shortDay(days[n - 1] ?? '')}`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth="1" strokeDasharray={t === 0 ? undefined : '3 3'} />
              <text x={PAD.l - 6} y={y(t) + 4} fontSize="11" fill="#64748b" textAnchor="end">{axisFmt(t)}</text>
            </g>
          ))}
          {days.map((d, i) =>
            // Una fecha cada `labelEvery` días y siempre la última; la anterior se salta si quedaría encima de la última.
            (i % labelEvery === 0 && n - 1 - i >= labelEvery) || i === n - 1 ? (
              <text key={d} x={x(i)} y={H - 8} fontSize="11" fill="#64748b" textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
                {shortDay(d)}
              </text>
            ) : null,
          )}
          {lines.map((l) => (
            <path key={l.s.code} d={path(l.values)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="#94a3b8" strokeWidth="1" />
              {lines.map((l) => {
                const v = l.values[hover]
                return v === null || v === undefined ? null : <circle key={l.s.code} cx={x(hover)} cy={y(v)} r="4" fill={l.color} stroke="#fff" strokeWidth="2" />
              })}
            </g>
          )}
        </svg>
        {hover !== null && tip && (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-lg bg-white/95 px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200"
            style={x(hover) > W / 2 ? { right: `${((W - x(hover)) / W) * 100 + 2}%` } : { left: `${(x(hover) / W) * 100 + 2}%` }}
          >
            <p className="mb-1 font-bold text-slate-700">{shortDay(days[hover]!)}</p>
            {tip.map((t) => (
              <p key={t.code} className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-slate-600"><i className="inline-block h-0.5 w-3 rounded" style={{ background: t.color }} aria-hidden />{t.code}</span>
                <b className="tabular-nums text-ink">{t.v === null ? '—' : fmt(t.v)}</b>
              </p>
            ))}
          </div>
        )}
      </div>
      </div>

      <div className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs">
        {colored.map((c) => {
          const off = hidden.has(c.s.code)
          return (
            <button
              key={c.s.code}
              type="button"
              aria-pressed={!off}
              title={off ? 'Mostrar' : 'Ocultar'}
              onClick={() => toggle(c.s.code)}
              className={cx('inline-flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-slate-50', off ? 'text-slate-400 line-through' : 'text-slate-700')}
            >
              <i className="inline-block h-0.5 w-4 rounded" style={{ background: off ? '#cbd5e1' : c.color }} aria-hidden />
              {c.s.code}
            </button>
          )
        })}
      </div>

      <details className="mt-2 text-xs text-slate-600">
        <summary className="cursor-pointer select-none font-semibold text-deep">Ver como tabla</summary>
        <div className="overflow-x-auto">
          <table className="mt-1 w-full min-w-[24rem]">
            <caption className="sr-only">Totales del periodo por código de anuncio</caption>
            <thead className="text-left font-bold text-slate-600">
              <tr>
                <th scope="col" className="py-1 pr-3">Código</th>
                <th scope="col" className="py-1 pr-3 text-right">Gasto</th>
                <th scope="col" className="py-1 pr-3 text-right">Revenue</th>
                <th scope="col" className="py-1 pr-3 text-right">ROAS</th>
                <th scope="col" className="py-1 text-right">Días con gasto</th>
              </tr>
            </thead>
            <tbody>
              {colored.map(({ s }) => {
                const rev = s.revenue.reduce((a, b) => a + b, 0)
                return (
                  <tr key={s.code} className="border-t border-slate-100">
                    <th scope="row" className="py-1 pr-3 text-left font-semibold">{s.code}</th>
                    <td className="py-1 pr-3 text-right tabular-nums">{money(Math.round(s.totalSpend))}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{money(rev)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{s.totalSpend > 0 ? xFmt(rev / s.totalSpend) : '—'}</td>
                    <td className="py-1 text-right tabular-nums">{num(s.spend.filter((v) => v > 0).length)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
      {note && <p className="mt-1 text-xs text-amber-700">{note}</p>}
    </section>
  )
}
