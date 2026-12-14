import { useMemo, useState } from 'react'
import { GitCompareArrows } from 'lucide-react'
import { useQuery } from '../../hooks'
import { addDays, money, num, shortDay, todayIso } from '../../format'
import { Badge, Empty, ErrorState, Field, Loading, Notice, Segmented, Select, cx } from '../../ui'
import type { AdAttribution, MetaAdsData } from '../MetaAds'
import { accountMetrics, entityMetrics, experienceMetrics, windowsFor, type Metrics, type WindowData } from './compare'
import { COMPARABLE, dayOf, KIND_NAME, dec, plural, type AdsSummary, type ChangeRow, type Changelog } from './types'
import { Panel, THEAD, TROW } from './kit'

/**
 * Comparador de cambios: toma un cambio de la bitácora y compara el ANTES con el DESPUÉS en ventanas de igual duración (el día del cambio queda
 * fuera porque mezcla los dos estados): la cuenta (campaña de ventas), el objeto que cambió y cada experiencia. Mide gasto y conversaciones (Meta) y
 * clientes, ventas y revenue (nuestras reservas, enlazadas al anuncio por el celular en Superchat).
 */
const WINDOWS = [3, 7, 14] as const

type Win = { from: string; to: string } | null
/** Las tres fuentes de una ventana (nada se pide mientras no haya ventana). */
function useWindow(win: Win): { data: WindowData | null; loading: boolean; error: string | null; reload: () => void } {
  const params = win ? { from: win.from, to: win.to } : {}
  const meta = useQuery<MetaAdsData>(win ? 'meta-ads' : null, params)
  const summary = useQuery<AdsSummary>(win ? 'ads-summary' : null, params)
  const attribution = useQuery<AdAttribution>(win ? 'ad-attribution' : null, params)
  const data = meta.data && summary.data?.sales && attribution.data?.by_code ? { meta: meta.data, summary: summary.data, attribution: attribution.data } : null
  return {
    data,
    loading: !!win && (meta.loading || summary.loading || attribution.loading),
    error: meta.error?.message ?? summary.error?.message ?? attribution.error?.message ?? null,
    reload: () => { meta.reload(); summary.reload(); attribution.reload() },
  }
}

interface Line { k: keyof Metrics; label: string; fmt: (n: number) => string; better: 'up' | 'down' | null; additive: boolean }
const cop = (n: number): string => money(Math.round(n))
const LINES: Line[] = [
  { k: 'spend', label: 'Gasto', fmt: cop, better: null, additive: true },
  { k: 'conversations', label: 'Conversaciones', fmt: (n) => num(Math.round(n * 10) / 10), better: 'up', additive: true },
  { k: 'costPerConversation', label: 'Costo por conversación', fmt: cop, better: 'down', additive: false },
  { k: 'leads', label: 'Clientes', fmt: (n) => num(Math.round(n * 10) / 10), better: 'up', additive: true },
  { k: 'sales', label: 'Ventas', fmt: (n) => num(Math.round(n * 10) / 10), better: 'up', additive: true },
  { k: 'revenue', label: 'Revenue', fmt: cop, better: 'up', additive: true },
  { k: 'cac', label: 'CAC', fmt: cop, better: 'down', additive: false },
  { k: 'roas', label: 'ROAS', fmt: (n) => `${dec(n)}×`, better: 'up', additive: false },
]

/** El cambio de un valor: porcentaje con signo y flecha (el color nunca es lo único que lo dice). */
function change(a: number | null, b: number | null, better: Line['better']): { text: string; tone: 'good' | 'bad' | 'flat' } {
  if (a === null || b === null) return { text: '—', tone: 'flat' }
  if (a === 0) return b === 0 ? { text: '0 %', tone: 'flat' } : { text: 'nuevo', tone: better === 'down' ? 'bad' : better === 'up' ? 'good' : 'flat' }
  const pct = Math.round(((b - a) / a) * 100)
  if (pct === 0) return { text: '0 %', tone: 'flat' }
  const up = pct > 0
  return { text: `${up ? '▲ +' : '▼ −'}${Math.abs(pct)} %`, tone: better === null ? 'flat' : up === (better === 'up') ? 'good' : 'bad' }
}
const TONE = { good: 'text-emerald-700', bad: 'text-red-700', flat: 'text-slate-600' } as const

function Table({ title, before, after, dBefore, dAfter, className }: { title: string; before: Metrics; after: Metrics; dBefore: number; dAfter: number; className?: string }) {
  // Si las ventanas no duran lo mismo (el «después» no ha terminado), lo sumable se compara por día.
  const perDay = dBefore !== dAfter
  const val = (m: Metrics, k: keyof Metrics, additive: boolean, days: number): number | null => (m[k] === null ? null : additive && perDay ? (m[k] as number) / days : (m[k] as number))
  return (
    <Panel title={title} pad={false} className={className}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[24rem] text-sm">
          <caption className="sr-only">{title}: antes y después del cambio</caption>
          <thead className={THEAD}>
            <tr>
              <th scope="col" className="px-3 py-2 text-left">{perDay ? 'Por día' : 'Total de la ventana'}</th>
              <th scope="col" className="px-3 py-2 text-right">Antes</th>
              <th scope="col" className="px-3 py-2 text-right">Después</th>
              <th scope="col" className="px-3 py-2 text-right">Cambio</th>
            </tr>
          </thead>
          <tbody>
            {LINES.map((l) => {
              const a = val(before, l.k, l.additive, dBefore)
              const b = val(after, l.k, l.additive, dAfter)
              const c = change(a, b, l.better)
              return (
                <tr key={l.k} className={TROW}>
                  <th scope="row" className="px-3 py-2 text-left font-bold text-ink">{l.label}</th>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{a === null ? '—' : l.fmt(a)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{b === null ? '—' : l.fmt(b)}</td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums ${TONE[c.tone]}`}>{c.text}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

export default function Comparador({ selected, onSelect }: { selected: ChangeRow | null; onSelect: (c: ChangeRow | null) => void }) {
  const today = todayIso()
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(7)
  const list = useQuery<Changelog>('changelog', { from: addDays(today, -59), to: today })
  const options = useMemo(() => {
    const rows = (list.data?.rows ?? []).filter((r) => COMPARABLE.has(r.kind))
    return selected && !rows.some((r) => r.id === selected.id) ? [selected, ...rows] : rows
  }, [list.data, selected])
  const change = selected ?? null
  const changeDay = change ? dayOf(change.at) : null
  const wins = change && changeDay ? windowsFor(changeDay, days, today) : null
  const before = useWindow(wins ? wins.before : null)
  const after = useWindow(wins ? wins.after : null)

  const label = (r: ChangeRow): string => `${shortDay(dayOf(r.at))} · ${KIND_NAME[r.kind] ?? r.kind} · ${r.affected ?? r.description}`.slice(0, 110)
  return (
    <section aria-label="Comparador de cambios" className="space-y-3">
      <Panel title="Comparar un cambio" icon={GitCompareArrows}>
        {list.loading && !list.data ? <Loading rows={1} /> : null}
        {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
        {list.data && options.length === 0 && <Empty title="No hay cambios para comparar" hint="Los cambios salen de la «Bitácora» (de Meta o notas del equipo) de los últimos 60 días." />}
        {options.length > 0 && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1">
              <Field label="Cambio">
                {(id) => (
                  <Select id={id} value={change ? String(change.id) : ''} onChange={(e) => onSelect(options.find((r) => String(r.id) === e.target.value) ?? null)}>
                    <option value="">Elige un cambio…</option>
                    {options.map((r) => <option key={r.id} value={String(r.id)}>{label(r)}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <div>
              <p aria-hidden className="mb-1 text-xs font-extrabold text-navy">Días a cada lado</p>
              <Segmented label="Días a cada lado" options={WINDOWS.map((n) => ({ id: String(n), label: String(n) }))} value={String(days)} onChange={(v) => setDays(Number(v) as (typeof WINDOWS)[number])} />
            </div>
          </div>
        )}
        <p className="mt-3 text-xs font-medium text-slate-600">
          Se comparan los {days} días de antes con los {days} de después; el día del cambio no cuenta porque mezcla los dos estados. Un cambio no prueba por sí solo la causa (las ventas llegan días después del clic y hay más cosas moviéndose): sirve como señal.
        </p>
      </Panel>

      {change && changeDay && (
        <>
          <Panel>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={change.source === 'note' ? 'info' : 'neutral'}>{KIND_NAME[change.kind] ?? change.kind}</Badge>
              <b className="break-words text-ink">{change.description}</b>
            </p>
            {change.affected && <p className="mt-1 break-words text-xs font-medium text-slate-600">{change.affected}</p>}
            {wins && <p className="mt-2 text-sm text-slate-700">Antes: {shortDay(wins.before.from)} – {shortDay(wins.before.to)} ({plural(wins.before.days, 'día', 'días')}) · Después: {shortDay(wins.after.from)} – {shortDay(wins.after.to)} ({plural(wins.after.days, 'día', 'días')})</p>}
          </Panel>
          {!wins && <Notice tone="info">El cambio es de hoy: todavía no hay días después para comparar. Vuelve mañana.</Notice>}
          {wins && !wins.complete && <Notice tone="warning">Solo hay {plural(wins.after.days, 'día', 'días')} después del cambio (faltan {wins.before.days - wins.after.days} para completar la ventana): se comparan los promedios por día y los números van a moverse.</Notice>}
          {wins && (before.loading || after.loading) && !(before.data && after.data) && <Panel pad={false}><Loading rows={4} /></Panel>}
          {wins && (before.error || after.error) && !(before.data && after.data) && <Panel><ErrorState message={(before.error ?? after.error)!} onRetry={() => { before.reload(); after.reload() }} /></Panel>}
          {wins && before.data && after.data && (() => {
            const a = entityMetrics(before.data, change.object_type, change.object_id)
            const b = entityMetrics(after.data, change.object_type, change.object_id)
            const exps = experienceMetrics(before.data)
            const later = experienceMetrics(after.data)
            // Si queda una tabla sola en la última fila, ocupa todo el ancho (sin medio renglón vacío).
            const odd = (exps.length + (a && b ? 1 : 0)) % 2 === 1
            return (
              // La cuenta arriba, a lo ancho; debajo, de a dos: lo que cambió y cada experiencia.
              <div className="grid gap-3 lg:grid-cols-2">
                <Table className="lg:col-span-2" title="La cuenta (campaña de ventas)" before={accountMetrics(before.data)} after={accountMetrics(after.data)} dBefore={wins.before.days} dAfter={wins.after.days} />
                {a && b
                  ? <Table title={`Lo que cambió: ${change.affected ?? 'el objeto de Meta'}`} before={a} after={b} dBefore={wins.before.days} dAfter={wins.after.days} />
                  : <div className="lg:col-span-2"><Notice tone="info">{!change.object_id ? 'El cambio no está ligado a un objeto de Meta: se compara la cuenta.' : 'El objeto que cambió no es de la campaña de ventas (o no tuvo gasto en las ventanas): se compara la cuenta.'}</Notice></div>}
                {exps.map((e, i) => (
                  <Table key={e.id} className={cx(odd && i === exps.length - 1 && 'lg:col-span-2')} title={e.name} before={e.m} after={later[i]!.m} dBefore={wins.before.days} dAfter={wins.after.days} />
                ))}
              </div>
            )
          })()}
        </>
      )}
      {!change && options.length > 0 && <Notice tone="info">Elige un cambio para ver cómo le fue a la cuenta, al objeto que cambió y a cada experiencia antes y después.</Notice>}
    </section>
  )
}
