import { useState, type ReactNode } from 'react'
import { CheckCircle2, FileText, Mail, MapPin, Megaphone, MessageCircle, Phone, Trash2 } from 'lucide-react'
import { api } from '../api'
import { ModalFooter } from '../Actions'
import { ChatLink } from '../ChatLink'
import type { Page } from '../api'
import { useAdmin } from '../context'
import { setCampaignPrefill } from '../campaigns/prefill'
import { customerFill, purchasesText, SEGMENTS, type CustomerDetail, type CustomerRow, type SegmentKey } from '../customers/model'
import { StayEditor, stayText } from '../customers/StayFields'
import { day, money, peopleText, stamp } from '../format'
import { useAction, useDebounced, usePage, useQuery } from '../hooks'
import { BOOKING_STATUS, expLabel } from '../labels'
import { setSalePrefill } from '../prospectSale'
import { setQuotePrefill } from '../quotes/model'
import { Badge, Button, Card, DataTable, Empty, ErrorState, Field, FilterBar, Loading, Modal, Notice, PageTitle, Pagination, RefreshButton, SearchInput, TextInput, cx, type Col } from '../ui'
import { quoteLine } from './Prospects'
import { CustomerReferral } from '../referrals/CustomerReferral'

const PROSPECT_STATUS: Record<string, string> = { open: 'En seguimiento', won: 'Vendido', lost: 'Perdido' }
const LEAD_STATUS: Record<string, string> = { open: 'Sin contactar', contacted: 'Contactado', discarded: 'Descartado', checkout: 'Pulsó pagar', paid: 'Pagó' }

/** Un bloque del historial con su título y cuántos hay. */
function Section({ title, n, children }: { title: string; n: number; children: ReactNode }) {
  if (n === 0) return null
  return (
    <section aria-label={title} className="space-y-1.5">
      <h3 className="font-brand text-base text-navy">{title} <span className="font-sans text-sm font-bold text-navy/60">· {n}</span></h3>
      <ul className="space-y-1.5">{children}</ul>
    </section>
  )
}

const Item = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <li className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2 text-sm ring-1 ring-navy/10">
    <span className="min-w-0 flex-1">{children}</span>
    {action}
  </li>
)

/** Ficha del cliente (panel lateral): datos, cifras, historial y «Registrar venta» / «Cotizar» con sus datos ya llenos. Se abre desde cualquier pantalla con `openCustomer` (customers/CustomerDrawer). */
/**
 * Eliminar un cliente del directorio (solo administrador): clientes de prueba o con el número equivocado. Irreversible: motivo y ELIMINAR.
 * Con ventas reales la base no lo deja (customer_has_sales). Sin ventas, se borran también sus potenciales, «Sin pagar» y cotizaciones no vendidas.
 */
function DeleteCustomerModal({ id, name, onClose, onDone }: { id: string; name: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')
  const act = useAction(async () => {
    await api.rpc('admin_delete_customer', { p_id: id, p_reason: reason.trim(), p_confirm: confirm })
    onDone()
  })
  return (
    <Modal title="Eliminar cliente" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Notice tone="danger">
          Vas a eliminar a <b>{name || 'este cliente'}</b> del directorio. <b>No se puede deshacer.</b>
        </Notice>
        <p className="text-xs text-slate-600">
          Para clientes de prueba o creados con un número equivocado. También se borran sus potenciales, sus «Sin pagar» y sus cotizaciones no vendidas.
          Si tiene ventas reales no se puede eliminar. Queda una constancia en Auditoría, sin datos personales.
        </p>
        <Field label="Motivo">{(fid) => <TextInput id={fid} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} placeholder="Ej. Cliente de prueba / número equivocado" />}</Field>
        <Field label="Escribe ELIMINAR para confirmar">{(fid) => <TextInput id={fid} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="danger" busy={act.busy} disabled={confirm !== 'ELIMINAR' || reason.trim().length < 3}>Eliminar definitivamente</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

export function CustomerCard({ id, onClose, onDeleted }: { id: string; onClose: () => void; onDeleted?: () => void }) {
  const { me, go } = useAdmin()
  const [deleting, setDeleting] = useState(false)
  const res = useQuery<CustomerDetail>(`customers/${id}`)
  const d = res.data
  const c = d?.customer
  const sell = (kind: 'sale' | 'quote') => {
    if (!c) return
    const f = customerFill(c)
    if (kind === 'sale') {
      setSalePrefill({ first: f.first, last: f.last, phone: f.phone, hotel: f.hotel, stayUntil: f.stayUntil, productId: '', price: '', time: '', adults: 1 })
      go('nueva-venta')
    } else {
      setQuotePrefill({ first: f.first, last: f.last, phone: f.phone, email: f.email, hotel: f.hotel, stayUntil: f.stayUntil })
      go('nueva-venta', 'cotizar')
    }
  }
  const booking = (bid: string) => go(me.role === 'admin' ? 'reservas' : 'consulta', bid)
  return (
    <Modal title={c ? c.name || 'Cliente sin nombre' : 'Cliente'} onClose={onClose} drawer>
      {res.loading && <Loading rows={4} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {c && d && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-slate-700">
            <span className="inline-flex items-center gap-1.5"><Phone className="size-4 text-navy/60" aria-hidden /> {c.phone}</span>
            {c.email && <span className="inline-flex items-center gap-1.5"><Mail className="size-4 text-navy/60" aria-hidden /> {c.email}</span>}
            {c.hotel && <span className="inline-flex items-center gap-1.5"><MapPin className="size-4 text-navy/60" aria-hidden /> {c.hotel}</span>}
          </div>
          <p className="text-xs text-slate-600">Cliente desde {day(c.first_seen_at.slice(0, 10))} · último contacto {stamp(c.last_seen_at)}</p>
          <StayEditor key={`${c.stay_from}|${c.stay_until}`} phone={c.phone} from={c.stay_from ?? null} until={c.stay_until ?? null} onSaved={res.reload} />
          {(c.segments ?? []).length > 0 && (
            <p className="flex flex-wrap gap-1.5" aria-label="Grupos del cliente">
              {SEGMENTS.filter((g) => c.segments!.includes(g.key)).map((g) => <Badge key={g.key} tone={g.key === 'en_isla_sin_plan' || g.key === 'llegan_sin_comprar' ? 'warning' : 'info'}>{g.label}</Badge>)}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            {([
              ['Compras', String(c.purchases)],
              ['Valor comprado', money(c.spent_cop ?? 0)],
              ['Cotizaciones abiertas', String(c.open_quotes)],
              ['Potencial abierto', c.open_prospects > 0 ? 'Sí' : 'No'],
            ] as const).map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-sky-50 p-2.5"><dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{k}</dt><dd className="mt-0.5 text-base font-bold tabular-nums text-ink">{v}</dd></div>
            ))}
          </dl>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Button variant="primary" onClick={() => sell('sale')}><CheckCircle2 className="size-4" aria-hidden /> Registrar venta</Button>
            <Button onClick={() => sell('quote')}><FileText className="size-4" aria-hidden /> Cotizar</Button>
            {/* Escribirle sin buscarlo en el celular: abre su conversación (Superchat o WhatsApp). */}
            <ChatLink phone={c.phone} name={c.name} label={`Escribirle a ${c.name}`} className="col-span-2 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-emerald-50 px-4 text-sm font-extrabold text-emerald-800 ring-2 ring-inset ring-emerald-200 hover:bg-emerald-100 sm:col-span-1"><MessageCircle className="size-4" aria-hidden /> WhatsApp</ChatLink>
          </div>
          <p className="-mt-2 text-xs text-slate-600">Se abren con sus datos ya llenos (nombre, celular{c.email ? ', correo' : ''}{c.hotel ? ' y hotel' : ''}).</p>
          <CustomerReferral phone={c.phone} name={c.name} />

          <Section title="Reservas" n={d.bookings.length}>
            {d.bookings.map((b) => (
              <Item key={b.id} action={<Button small variant="ghost" onClick={() => booking(b.id)}>Ver</Button>}>
                <b className="text-navy">{expLabel(b.experience_id, b.plan_name)}</b> · {day(b.date, false)} · {peopleText(b.adults, b.children, b.infants ?? 0)} · {money(b.payable_cop)}{' '}
                {b.is_sale
                  ? <Badge tone={BOOKING_STATUS[b.booking_status]?.tone ?? 'neutral'}>{BOOKING_STATUS[b.booking_status]?.label ?? b.booking_status}</Badge>
                  : <Badge tone={b.booking_status === 'cancelled' ? 'neutral' : 'warning'}>{b.booking_status === 'cancelled' ? 'Cancelada' : 'Sin pagar'}</Badge>}
              </Item>
            ))}
          </Section>
          <Section title="Cotizaciones" n={d.quotes.length}>
            {d.quotes.map((q) => (
              <Item key={q.id} action={<Button small variant="ghost" onClick={() => go('cotizaciones', q.id)}>Abrir</Button>}>
                <b className="text-navy">{quoteLine(q)}</b> · {money(q.total_cop)} · {stamp(q.created_at)}
              </Item>
            ))}
          </Section>
          <Section title="Potenciales (Superchat)" n={d.prospects.length}>
            {d.prospects.map((p) => (
              <Item key={p.id} action={p.status === 'open' ? <Button small variant="ghost" onClick={() => go('potenciales')}>Agenda</Button> : undefined}>
                <b className="text-navy">{p.plan || 'Experiencia sin definir'}</b>{p.plan_date ? ` · llega ${day(p.plan_date, false)}` : ''}{p.pax ? ` · ${p.pax} pax` : ''} · {PROSPECT_STATUS[p.status] ?? p.status}
              </Item>
            ))}
          </Section>
          <Section title="Sin pagar (web)" n={d.leads.length}>
            {d.leads.map((l) => (
              <Item key={l.id}>
                <b className="text-navy">{l.summary || 'Solicitud'}</b> · {money(l.total_cop)} · {LEAD_STATUS[l.status] ?? l.status} · {stamp(l.created_at)}
              </Item>
            ))}
          </Section>
          {d.bookings.length + d.quotes.length + d.prospects.length + d.leads.length === 0 && <Notice>Todavía no tiene historial.</Notice>}
          {me.role === 'admin' && (
            <div className="border-t-2 border-navy/5 pt-3">
              <Button small variant="ghost" onClick={() => setDeleting(true)} className="text-rose-700"><Trash2 className="size-4" aria-hidden /> Eliminar cliente</Button>
            </div>
          )}
          {deleting && (
            <DeleteCustomerModal
              id={c.id}
              name={c.name}
              onClose={() => setDeleting(false)}
              onDone={() => { setDeleting(false); onDeleted?.(); onClose() }}
            />
          )}
        </div>
      )}
    </Modal>
  )
}

/**
 * «Clientes» (Reservas → Clientes): el directorio que se llena solo con cada venta, cotización, potencial y cliente «Sin pagar». Uno por
 * celular. Se busca por nombre o celular; la ficha muestra su historial y permite venderle o cotizarle sin volver a escribir sus datos.
 */
/** Los grupos con cuántos hay; tocar uno filtra la lista (otra vez lo quita). */
function SegmentBar({ value, onChange }: { value: SegmentKey | null; onChange: (v: SegmentKey | null) => void }) {
  const res = useQuery<{ counts: Partial<Record<SegmentKey, number>> }>('customer-segments', {}, { refreshMs: 120_000 })
  const counts = res.data?.counts ?? {}
  return (
    <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Grupos de clientes">
      {SEGMENTS.map((g) => {
        const on = value === g.key
        const n = counts[g.key] ?? 0
        return (
          <button
            key={g.key}
            type="button"
            title={g.help}
            aria-pressed={on}
            onClick={() => onChange(on ? null : g.key)}
            className={cx(
              'flex shrink-0 flex-col items-start rounded-2xl px-3 py-1.5 text-left text-xs font-extrabold transition',
              on ? 'bg-navy-soft text-white shadow-sm' : 'bg-white text-navy ring-2 ring-navy/10 hover:ring-navy/30',
            )}
          >
            <span className="whitespace-nowrap">{g.label}</span>
            <span className="font-brand text-xl leading-6">{res.data ? n : '·'}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * «Clientes» (Reservas → Clientes): el directorio que se llena solo con cada venta, cotización, potencial y cliente «Sin pagar». Uno por
 * celular. Se busca por nombre o celular y por grupos (en Cartagena sin plan, llegan esta semana…); la ficha muestra su historial y su estadía, y
 * permite venderle o cotizarle sin volver a escribir sus datos. El administrador arma una campaña de WhatsApp con un grupo en un clic.
 */
export default function Customers() {
  const { route, go, me } = useAdmin()
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 300)
  const [segment, setSegment] = useState<SegmentKey | null>(null)
  const [sort, setSort] = useState('recent.desc')
  const [page, setPage] = usePage(`${q}|${sort}|${segment}`)
  const res = useQuery<Page<CustomerRow>>('customers', { q: q || undefined, segment: segment ?? undefined, sort, page, size: 25 })
  const group = SEGMENTS.find((g) => g.key === segment) ?? null
  const toCampaign = () => {
    if (!group?.campaign) return
    setCampaignPrefill({ name: group.campaign.name, filters: group.campaign.filters, group: group.label })
    go('campanas', 'nueva')
  }
  const cols: Col<CustomerRow>[] = [
    {
      key: 'who', header: 'Cliente', sort: 'name', mobile: 'title', wrap: true,
      render: (c) => <span className="block min-w-[9rem]"><b className="font-extrabold text-navy">{c.name || 'Sin nombre'}</b><span className="block text-xs font-semibold text-slate-600">{c.phone}</span></span>,
    },
    { key: 'buys', header: 'Compras', sort: 'purchases', render: (c) => <span className="tabular-nums">{purchasesText(c.purchases)}{c.spent_cop ? ` · ${money(c.spent_cop)}` : ''}</span> },
    { key: 'last', header: 'Última compra', mobile: 'subtitle', wrap: true, render: (c) => (c.last_purchase_date ? `${expLabel(c.last_experience_id ?? 'otro', c.last_plan_name)} · ${day(c.last_purchase_date, false)}` : '—') },
    { key: 'stay', header: 'En Cartagena', sort: 'arrival', wrap: true, render: (c) => (c.stay_from || c.stay_until ? <span className="text-xs">{stayText(c.stay_from, c.stay_until)}</span> : '—') },
    {
      key: 'open', header: 'En curso', render: (c) => (
        <span className="flex flex-wrap gap-1">
          {c.open_prospects > 0 && <Badge tone="info">Potencial</Badge>}
          {c.open_quotes > 0 && <Badge tone="warning">{c.open_quotes === 1 ? 'Cotización' : `${c.open_quotes} cotizaciones`}</Badge>}
          {(c.expired_quotes ?? 0) > 0 && <Badge tone="danger">Cotización vencida</Badge>}
        </span>
      ),
    },
    { key: 'seen', header: 'Último contacto', sort: 'recent', render: (c) => stamp(c.last_seen_at) },
  ]
  return (
    <>
      <PageTitle
        title="Clientes"
        sub="Se crean solos con cada venta, cotización, potencial y cliente «Sin pagar». Uno por celular."
        actions={<RefreshButton onClick={res.reload} busy={res.refreshing} />}
      />
      <SegmentBar value={segment} onChange={setSegment} />
      {group && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sea-50 px-3.5 py-2.5 text-sm ring-1 ring-sea/30">
          <span className="min-w-0 flex-1 text-slate-700"><b className="text-navy">{group.label}:</b> {group.help}</span>
          {group.campaign && me.role === 'admin' && (
            <Button small variant="primary" onClick={toCampaign}><Megaphone className="size-4" aria-hidden /> Crear campaña de WhatsApp con este grupo</Button>
          )}
        </div>
      )}
      <FilterBar>
        <SearchInput label="Buscar por nombre o celular" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ej. Ana Pérez o 300 123" />
      </FilterBar>
      {res.loading && <Loading rows={6} />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && res.data.rows.length === 0 && (
        <Empty
          title={q || group ? 'Nadie con esa búsqueda' : 'Todavía no hay clientes'}
          hint={q || group ? undefined : 'Aparecen solos al vender, cotizar o cuando llega un potencial de Superchat.'}
        />
      )}
      {res.data && res.data.rows.length > 0 && (
        <Card pad={false}>
          <DataTable cols={cols} rows={res.data.rows} sort={sort} onSort={setSort} onRow={(c) => go('clientes', c.id)} />
          <Pagination page={page} size={res.data.size} total={res.data.total} onPage={setPage} />
        </Card>
      )}
      {res.data && res.data.rows.length > 0 && <p className="mt-2 px-1 text-xs text-slate-600">Toca un cliente para ver su historial y venderle o cotizarle con sus datos ya llenos.</p>}
      {route.id && <CustomerCard id={route.id} onClose={() => go('clientes')} onDeleted={res.reload} />}
    </>
  )
}
