import { useState } from 'react'
import { Ban, CheckCircle2, MessageCircle, PhoneOutgoing, Trash2, UserRoundCheck } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useDebounced, useAction, usePage, useQuery } from '../hooks'
import { DeleteLeadsModal } from './DeleteLeads'
import { money, stamp } from '../format'
import { SendChat } from '../SendChat'
import { Badge, Button, Card, DataTable, Empty, ErrorState, FilterBar, Loading, Notice, PageTitle, Pagination, RefreshButton, SearchInput, Segmented, type Col } from '../ui'

interface Lead {
  id: string; created_at: string; updated_at: string; status: 'open' | 'contacted' | 'discarded' | 'checkout' | 'paid'
  summary: string; activity_date: string | null; total_cop: number
  holder_name: string; holder_email: string; holder_phone: string; lodging: string
  note: string | null; contacted_at: string | null; reminded_at: string | null
}

const TABS = [
  { id: 'open', label: 'Por contactar', icon: PhoneOutgoing },
  { id: 'contacted', label: 'Contactados', icon: UserRoundCheck },
  { id: 'done', label: 'Ya avanzaron', icon: CheckCircle2 },
  { id: 'discarded', label: 'Descartados', icon: Ban },
] as const

const STATUS: Record<Lead['status'], { label: string; tone: 'warning' | 'info' | 'neutral' | 'success' }> = {
  open: { label: 'Por contactar', tone: 'warning' },
  contacted: { label: 'Contactado', tone: 'info' },
  discarded: { label: 'Descartado', tone: 'neutral' },
  checkout: { label: 'Pulsó pagar', tone: 'info' },
  paid: { label: 'Pagó', tone: 'success' },
}

/** Enlace a WhatsApp con la forma del botón verde de WhatsApp (`<Button small variant="whatsapp">`): mismo alto que «Descartar». */
const WA_LINK = 'inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-emerald-600 px-4 text-sm font-bold text-white shadow-sm shadow-emerald-700/30 transition hover:bg-emerald-700 active:scale-[0.98] [&_svg]:shrink-0'

/** Mensaje con el que el asesor abre el chat: habla de lo que el cliente estaba reservando. */
export const leadMessage = (l: Pick<Lead, 'holder_name' | 'summary'>): string =>
  `Hola ${l.holder_name.trim().split(/\s+/)[0]}, soy del equipo de Parasail Cartagena 🪂. Vi que estabas reservando ${l.summary} y no alcanzaste a terminar. ¿Te ayudo a completar tu reserva?`

/** «Sin pagar»: clientes que dejaron sus datos y llegaron al resumen pero no pulsaron «Pagar». El equipo les escribe desde aquí. */
export default function Leads() {
  const { me } = useAdmin()
  const isAdmin = me.role === 'admin'
  // Solo el administrador elimina (registros de prueba): selecciona, y el modal pide motivo y escribir ELIMINAR.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('open')
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 300)
  const [sort, setSort] = useState('created.desc')
  const [page, setPage] = usePage(`${tab}|${q}|${sort}`)
  const res = useQuery<Page<Lead>>('leads', { status: tab, q: q || undefined, sort, page, size: 25 }, { refreshMs: 30_000 })
  const open = useQuery<Page<Lead>>('leads', { status: 'open', size: 1 }, { refreshMs: 30_000 })
  const mark = useAction(async (id: string, status: 'open' | 'contacted' | 'discarded') => {
    await api.rpc('set_lead_status', { p_id: id, p_status: status })
    res.reload()
    open.reload()
  })

  const rows = res.data?.rows ?? []
  const picked = rows.filter((r) => selected.has(r.id)).map((r) => r.id)
  const allPicked = rows.length > 0 && picked.length === rows.length
  const toggle = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = () => setSelected(allPicked ? new Set() : new Set(rows.map((r) => r.id)))

  const cols: Col<Lead>[] = [
    ...(isAdmin
      ? [{ key: 'sel', header: '', mobile: 'hide' as const, render: (l: Lead) => <span onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-5" checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Seleccionar a ${l.holder_name}`} /></span> }]
      : []),
    { key: 'who', header: 'Cliente', mobile: 'title', wrap: true, render: (l) => <span className="block min-w-[9rem]"><b className="font-extrabold text-navy">{l.holder_name}</b><span className="block text-xs font-semibold text-slate-600">{l.holder_phone}</span></span> },
    { key: 'what', header: 'Quería reservar', mobile: 'subtitle', wrap: true, render: (l) => <span className="block max-w-[18rem] font-semibold text-slate-700">{l.summary}</span> },
    { key: 'total', header: 'Total', sort: 'total', align: 'right', render: (l) => <b className="font-extrabold text-navy">{money(l.total_cop)}</b> },
    // Día y hora en dos líneas parejas: deja sitio para que los botones de la fila no se partan en dos renglones.
    { key: 'when', header: 'Dejó sus datos', sort: 'created', wrap: true, render: (l) => <span className="block md:max-w-[6rem] md:text-balance text-xs font-semibold text-slate-600">{stamp(l.created_at)}</span> },
    { key: 'st', header: 'Estado', render: (l) => <Badge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</Badge> },
    { key: 'note', header: 'Nota', wrap: true, render: (l) => <span className="block max-w-[12rem] text-xs text-slate-700">{l.note ?? ''}</span> },
    {
      key: 'act',
      header: '',
      render: (l) => {
        return (
          <span className="flex flex-wrap gap-2 md:flex-nowrap md:justify-end" onClick={(e) => e.stopPropagation()}>
            {/* Abrir el chat cuenta como contactado (si estaba por contactar): un clic menos para el asesor. */}
            <SendChat kind="lead" id={l.id} phone={l.holder_phone} name={l.holder_name} text={leadMessage(l)} label={`Escribirle a ${l.holder_name}`} onSent={() => { if (l.status === 'open') void mark.run(l.id, 'contacted') }} className={WA_LINK}>
              <MessageCircle className="size-4" aria-hidden /> Escribir
            </SendChat>
            {(l.status === 'open' || l.status === 'contacted') && (
              <Button small variant="secondary" disabled={mark.busy} onClick={() => void mark.run(l.id, 'discarded')}>Descartar</Button>
            )}
            {l.status === 'discarded' && (
              <Button small variant="secondary" disabled={mark.busy} onClick={() => void mark.run(l.id, 'open')}>Reabrir</Button>
            )}
          </span>
        )
      },
    },
  ]

  const pending = open.data?.total ?? 0
  return (
    <>
      <PageTitle
        title="Clientes que no pagaron"
        sub="Llegaron al resumen pero no pulsaron «Pagar». Escríbeles pronto."
        actions={<RefreshButton onClick={res.reload} busy={res.refreshing} />}
      />
      <FilterBar>
        <Segmented label="Qué clientes ver" value={tab} onChange={setTab} options={TABS.map((t) => ({ ...t, count: t.id === 'open' ? pending : undefined }))} />
        <SearchInput label="Buscar por nombre, teléfono o correo" value={text} onChange={(e) => setText(e.target.value)} placeholder="Nombre, teléfono o correo" />
      </FilterBar>
      <Card pad={false}>
        {isAdmin && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-t-[1.5rem] border-b-2 border-navy/5 px-3 py-2 text-sm">
            <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-semibold text-deep">
              <input type="checkbox" className="size-5" checked={allPicked} onChange={toggleAll} aria-label="Seleccionar todos los clientes de esta página" />
              Seleccionar todos
            </label>
            {picked.length > 0 && (
              <Button small variant="danger" onClick={() => setDeleting(true)}>
                <Trash2 className="size-4" aria-hidden /> Eliminar ({picked.length})
              </Button>
            )}
          </div>
        )}
        {mark.error && <div className="p-3"><Notice tone="danger">{mark.error}</Notice></div>}
        {res.loading && <Loading rows={5} />}
        {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
        {res.data && res.data.rows.length === 0 && (
          <Empty
            title={tab === 'open' ? 'No hay nadie pendiente' : 'Nada por aquí'}
            hint={tab === 'open' ? 'Aquí sale quien deja sus datos en la web y no paga.' : undefined}
          />
        )}
        {res.data && res.data.rows.length > 0 && (
          <>
            <DataTable cols={cols} rows={res.data.rows} sort={sort} onSort={setSort} />
            <Pagination page={page} size={res.data.size} total={res.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {deleting && (
        <DeleteLeadsModal
          ids={picked}
          onClose={() => setDeleting(false)}
          onDone={() => {
            setSelected(new Set())
            res.reload()
            open.reload()
          }}
        />
      )}
    </>
  )
}
