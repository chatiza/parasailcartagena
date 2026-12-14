import { useState } from 'react'
import { customerOpener } from '../customers/CustomerDrawer'
import { FilePlus2 } from 'lucide-react'
import { adminState, quoteCode } from '../../lib/quotes'
import type { Page } from '../api'
import { useAdmin } from '../context'
import { useDebounced, usePage, useQuery } from '../hooks'
import { day, daysFromToday, money, stamp, todayIso } from '../format'
import { QUOTE_STATE } from '../labels'
import { QuoteDetail } from '../quotes/QuoteDetail'
import type { QuoteRow } from '../quotes/model'
import { Badge, Button, Card, ClientCell, DataTable, Empty, ErrorState, FilterBar, Loading, PageTitle, Pagination, SearchInput, Segmented, StatusBadge, cx, type Col } from '../ui'

const TABS = [
  { id: 'open', label: 'Abiertas' },
  { id: 'paid', label: 'Pagó en línea' },
  { id: 'expired', label: 'Vencidas' },
  { id: 'sold', label: 'Vendidas' },
  { id: 'cancelled', label: 'Anuladas' },
  { id: 'all', label: 'Todas' },
] as const
type Tab = (typeof TABS)[number]['id']

/**
 * Reservas → Cotizaciones: todas las cotizaciones (Nueva venta → Cotizar) con su estado: abierta (y si el cliente ya la vio), pagada en
 * línea por convertir, vencida, vendida o anulada. Al tocar una se abre su ficha para enviarla, editarla o convertirla en venta.
 */
export default function Quotes() {
  const { me, route, go } = useAdmin()
  const [tab, setTab] = useState<Tab>('open')
  const [text, setText] = useState('')
  const [mine, setMine] = useState(false)
  const q = useDebounced(text.trim(), 300)
  const [page, setPage] = usePage(`${tab}|${q}|${mine}`)
  const res = useQuery<Page<QuoteRow>>(route.id ? null : 'quotes', { status: tab === 'all' ? undefined : tab, q: q || undefined, mine: mine ? 1 : undefined, page, size: 25 }, { refreshMs: 60_000 })
  // Contador de «pagó en línea» (urgente: el cliente ya pagó y falta la venta).
  const paid = useQuery<Page<QuoteRow>>(route.id ? null : 'quotes', { status: 'paid', size: 1 }, { refreshMs: 60_000 })

  if (route.id) return <QuoteDetail id={route.id} />

  const today = todayIso()
  const cols: Col<QuoteRow>[] = [
    { key: 'code', header: 'Código', render: (r) => <b className="font-extrabold text-navy">{quoteCode(r.number)}</b>, mobile: 'subtitle' },
    { key: 'client', header: 'Cliente', wrap: true, render: (r) => <span className="block md:min-w-[9rem]"><ClientCell name={`${r.first_name} ${r.last_name}`.trim()} onOpen={customerOpener(me.role, { phone: r.phone, name: `${r.first_name} ${r.last_name}`.trim() })} /></span>, mobile: 'title' },
    // Un producto por línea con la fecha del tour debajo: es lo que más importa para venderla (si es hoy o mañana, se resalta).
    { key: 'items', header: 'Tour y fecha', wrap: true, render: (r) => {
      const items = (r.items ?? []).sort((a, b) => a.position - b.position)
      return items.length ? (
        <span className="block space-y-1 md:min-w-[11rem] md:max-w-[16rem]">
          {items.map((i, n) => {
            const d = i.date ? daysFromToday(i.date, today) : null
            return (
              <span key={n} className="block leading-tight">
                <span className="block font-semibold text-slate-800">{i.name}</span>
                <span className={cx('block text-xs font-bold', d === null ? 'text-slate-500' : d < 0 ? 'text-slate-500 line-through' : d <= 1 ? 'text-crab-strong' : 'text-deep')}>
                  {i.date ? `${day(i.date, false)}${d === 0 ? ' · hoy' : d === 1 ? ' · mañana' : ''}` : 'Sin fecha'}
                </span>
              </span>
            )
          })}
        </span>
      ) : '—'
    } },
    { key: 'total', header: 'Valor', align: 'right', sort: 'total_cop', render: (r) => <span className="font-bold text-navy">{money(r.total_cop)}</span> },
    { key: 'valid', header: 'Vence', sort: 'valid_until', render: (r) => <span className="font-semibold text-slate-800">{day(r.valid_until, false)}</span> },
    // Vencida que el cliente pidió renovar desde su enlace: se marca para renovarla primero (la ficha lo hace con un toque).
    { key: 'state', header: 'Estado', render: (r) => {
      const st = adminState(r, today)
      return (
        <span className="inline-flex flex-wrap items-center gap-1">
          <StatusBadge dict={QUOTE_STATE} value={st} />
          {st === 'expired' && r.renew_requested_at && <Badge tone="danger">Pide renovar</Badge>}
        </span>
      )
    } },
    { key: 'created', header: 'Creada', sort: 'created_at', wrap: true, render: (r) => <span className="block md:max-w-[6rem] md:text-balance text-xs font-semibold text-slate-600">{stamp(r.created_at)}</span> },
    ...(me.role === 'admin' ? [{ key: 'by', header: 'Asesor', render: (r: QuoteRow & { created_by_name?: string | null }) => <span className="text-slate-700">{r.created_by_name ?? '—'}</span> }] : []),
  ]

  return (
    <>
      <PageTitle
        title="Cotizaciones"
        sub="Cuando el cliente paga, se convierten en venta."
        actions={<Button small variant="primary" onClick={() => go('nueva-venta', 'cotizar')}><FilePlus2 className="size-4" aria-hidden /> Nueva cotización</Button>}
      />
      <FilterBar>
        <Segmented label="Estado de la cotización" value={tab} onChange={(v) => setTab(v)} options={TABS.map((t) => ({ id: t.id, label: t.label, count: t.id === 'paid' ? paid.data?.total : undefined }))} />
        <SearchInput label="Buscar cotización" placeholder="Nombre, celular o código" value={text} onChange={(e) => setText(e.target.value)} />
        <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-3 text-sm font-extrabold text-navy hover:bg-sea-50">
          <input type="checkbox" className="size-4 accent-[#1d4ed8]" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Solo las mías
        </label>
      </FilterBar>
      <Card pad={false}>
        {res.error && !res.data ? (
          <ErrorState message={res.error.message} onRetry={res.reload} />
        ) : !res.data ? (
          <Loading />
        ) : res.data.rows.length === 0 ? (
          <Empty title="No hay cotizaciones aquí" hint={tab === 'open' ? 'Crea una con «Nueva cotización».' : undefined} />
        ) : (
          <>
            <DataTable cols={cols} rows={res.data.rows} onRow={(r) => go('cotizaciones', r.id)} />
            <Pagination page={page} size={res.data.size} total={res.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  )
}
