import { useMemo, useState } from 'react'
import { CalendarClock, History, MapPin, Sun, Sunrise, Ticket, Users } from 'lucide-react'
import type { Page } from '../api'
import { useDebounced, useQuery } from '../hooks'
import { addDays, day, stamp, todayIso, waLink } from '../format'
import { Badge, Card, Empty, ErrorState, FilterBar, Kpi, Loading, Notice, PageTitle, SearchInput, Segmented, Select } from '../ui'
import { PRODUCTS, cap, mapsLink, productLabel, turnLabel } from '../availability/model'
import { levelLabel } from './AvailabilityUsers'

/**
 * Operación → Ventas de aliados (solo administrador): TODO lo que registran los usuarios de disponibilidad (vendedores, guías y
 * admins del operador) con su detalle: cliente, cupos, fecha, salida, hotel, contacto y quién lo vendió. La base lo entrega solo al
 * administrador (y a guías / operadores, de sus productos, en su propio panel).
 */
interface Sale {
  id: string; created_at: string; experience_id: string; activity_date: string; turn: string; units: number
  customer_name: string | null; lodging: string | null; contact: string | null; note: string | null; seller: string | null; seller_level: string
}
const RANGES = [
  { id: 'upcoming', label: 'Próximas', icon: CalendarClock, from: 0, to: 365 },
  { id: 'today', label: 'Hoy', icon: Sun, from: 0, to: 0 },
  { id: 'tomorrow', label: 'Mañana', icon: Sunrise, from: 1, to: 1 },
  { id: 'past', label: 'Últimos 30 días', icon: History, from: -30, to: -1 },
] as const

export default function PartnerSales() {
  const today = todayIso()
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('upcoming')
  const [product, setProduct] = useState('')
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const r = RANGES.find((x) => x.id === range)!
  const list = useQuery<Page<Sale>>('partner-sales', { from: addDays(today, r.from), to: addDays(today, r.to), experience: product || undefined, q: dq || undefined, size: 100 }, { refreshMs: 60_000 })
  const rows = useMemo(() => list.data?.rows ?? [], [list.data])
  const bySeller = useMemo(() => {
    const m = new Map<string, { units: number; n: number; level: string }>()
    for (const s of rows) {
      const k = s.seller ?? 'Sin nombre'
      const e = m.get(k) ?? { units: 0, n: 0, level: s.seller_level }
      e.units += s.units
      e.n++
      m.set(k, e)
    }
    return [...m.entries()].sort((a, b) => b[1].units - a[1].units)
  }, [rows])
  const byDay = useMemo(() => {
    const out: { date: string; items: Sale[] }[] = []
    for (const s of rows) {
      let g = out.at(-1)
      if (!g || g.date !== s.activity_date) out.push((g = { date: s.activity_date, items: [] }))
      g.items.push(s)
    }
    return out
  }, [rows])
  const productOptions = ['', ...PRODUCTS].map((p) => ({ id: p, label: p ? productLabel(p) : 'Todos' }))
  return (
    <>
      <PageTitle title="Ventas de aliados" sub="Lo que registran vendedores, guías y operadores en su panel" />
      <div className="space-y-4">
        <FilterBar className="!mb-0">
          {/* Computador: opciones a la vista. Celular: dos listas lado a lado (las opciones no caben en una fila). */}
          <div className="hidden flex-wrap gap-2 md:flex">
            <Segmented label="Fechas" value={range} onChange={setRange} options={[...RANGES]} />
            <Segmented label="Producto" value={product} onChange={setProduct} options={productOptions} />
          </div>
          <div className="grid w-full grid-cols-2 gap-2 md:hidden">
            <Select aria-label="Fechas" value={range} onChange={(e) => setRange(e.target.value as typeof range)}>{RANGES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select>
            <Select aria-label="Producto" value={product} onChange={(e) => setProduct(e.target.value)}>{productOptions.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select>
          </div>
          <SearchInput label="Buscar por cliente, vendedor, hotel o contacto" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, vendedor, hotel o contacto" />
        </FilterBar>
        {list.loading && <Loading />}
        {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
        {list.data && rows.length === 0 && <Card><Empty title="No hay ventas de aliados en estas fechas" hint="Prueba con otro rango o producto." /></Card>}
        {rows.length > 0 && (
          // Cifras a la izquierda (una sobre otra en el computador) y el resumen por vendedor a la derecha, del mismo alto.
          <div className="grid gap-3 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-1 lg:grid-rows-2">
              <Kpi color="sea" icon={Ticket} label="Ventas" value={rows.length} hint="en estas fechas" />
              <Kpi color="sun" icon={Users} label="Cupos" value={rows.reduce((n, s) => n + s.units, 0)} hint="personas vendidas" />
            </div>
            <Card title="Por vendedor" pad={false} className="h-full">
              <ul className="divide-y divide-navy/5" aria-label="Por vendedor">
                {bySeller.map(([name, e]) => (
                  <li key={name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                    <span className="min-w-0"><b className="font-extrabold text-navy">{name}</b> <span className="text-xs font-semibold text-slate-600">· {levelLabel(e.level)}</span></span>
                    <span className="whitespace-nowrap tabular-nums text-slate-700">{e.n} {e.n === 1 ? 'venta' : 'ventas'} · <b className="text-navy">{e.units}</b> cupos</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}
        {byDay.map((g) => (
          <section key={g.date} className="space-y-2" aria-label={cap(day(g.date, false))}>
            <h2 className="px-1 font-brand text-lg text-navy">{g.date === today ? 'Hoy' : g.date === addDays(today, 1) ? 'Mañana' : cap(day(g.date, false))}</h2>
            <Card pad={false}>
              <ul className="divide-y divide-navy/5">
                {g.items.map((s) => {
                  const wa = s.contact && /^[+\d\s().-]+$/.test(s.contact) ? waLink(s.contact) : null
                  return (
                    <li key={s.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 px-4 py-3 sm:grid-cols-[7rem_minmax(0,1fr)_auto] sm:items-center">
                      <span className="w-fit self-start whitespace-nowrap rounded-2xl bg-sea-50 sm:self-center px-2.5 py-1.5 text-center font-brand text-base leading-tight tabular-nums text-navy ring-1 ring-sea/25">{turnLabel(s.turn)}</span>
                      <span className="min-w-0">
                        <b className="block font-extrabold text-navy">{s.customer_name ?? 'Sin nombre'}</b>
                        <span className="block text-sm text-slate-700">{productLabel(s.experience_id)} · <b>{s.units}</b> {s.units === 1 ? 'cupo' : 'cupos'}{s.note ? ` · ${s.note}` : ''}</span>
                        <span className="mt-0.5 flex flex-wrap gap-x-3 text-sm">
                          {s.lodging && <a className="inline-flex items-center gap-1 font-bold text-deep underline" href={mapsLink(s.lodging)} target="_blank" rel="noreferrer"><MapPin className="size-3.5" aria-hidden />{s.lodging}</a>}
                          {s.contact && (wa ? <a className="font-bold text-emerald-700 underline" href={wa} target="_blank" rel="noreferrer">{s.contact}</a> : <span className="font-bold text-sky-800">{s.contact}</span>)}
                        </span>
                      </span>
                      <span className="col-start-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 sm:col-start-auto sm:block sm:text-right">
                        <Badge tone="info">{s.seller ?? 'Sin nombre'}</Badge>
                        <span className="block text-xs text-slate-600">Registrada {stamp(s.created_at)}</span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </Card>
          </section>
        ))}
        {(list.data?.total ?? 0) > rows.length && <Notice>Se muestran las primeras {rows.length}. Usa la búsqueda o elige otro rango para ver las demás.</Notice>}
      </div>
    </>
  )
}
