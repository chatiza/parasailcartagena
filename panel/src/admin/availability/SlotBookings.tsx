import { MapPin, MessageCircle, Users } from 'lucide-react'
import type { Page } from '../api'
import { ChatLink } from '../ChatLink'
import { useAdmin } from '../context'
import { useQuery } from '../hooks'
import { money } from '../format'
import { ATTENDANCE, BOOKING_STATUS } from '../labels'
import { Badge, ErrorState, Loading, StatusBadge } from '../ui'
import { bookingTurn, productLabel, shortName, type AdminSlot } from './model'

/**
 * Las reservas de UNA salida (producto, día y hora), dentro de su detalle en Operación → Disponibilidad: quién va, cuántos son, dónde se
 * hospedan, si ya pagaron y si asistieron. Las mismas que cuenta «Reservas de Parasail Cartagena»: la hora se reparte con la regla de la base.
 *  - Administrador: todas; aparte, las del operador alternativo (otro barco: van ese día pero no ocupan cupo).
 *  - Asesor: solo las que vendió él (regla del negocio: cada venta es de su asesor). El número de cupos sí cuenta las de todo el equipo.
 */

interface Row {
  id: string
  date: string
  experience_id: string
  slot_id: string | null
  start_time: string | null
  holder_name: string
  holder_phone: string | null
  lodging: string | null
  pax: number
  adults: number
  children: number
  infants?: number | null
  booking_status: string
  attendance_status: string
  payable_cop: number | null
  /** Administrador (admin_bookings). */
  net_paid_cop?: number | null
  /** Asesor (ops_bookings). */
  paid_cop?: number | null
  advisor_name?: string | null
  plan_name?: string | null
  notes?: string | null
  fulfillment?: string | null
  operator_name?: string | null
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** «(2 adultos · 1 niño)» solo si hay niños; los infantes (0-4 años) van aparte porque no ocupan cupo. */
function paxDetail(b: Row): string {
  const kids = b.children > 0 ? ` (${plural(b.adults, 'adulto', 'adultos')} · ${plural(b.children, 'niño', 'niños')})` : ''
  const infants = (b.infants ?? 0) > 0 ? ` · + ${plural(b.infants!, 'infante', 'infantes')} sin cupo` : ''
  return kids + infants
}

/** «Pagado» o cuánto falta por cobrar. */
function PayBadge({ b }: { b: Row }) {
  if (b.payable_cop === null) return null
  const paid = Math.max(0, b.net_paid_cop ?? b.paid_cop ?? 0)
  const due = b.payable_cop - paid
  if (due <= 0) return <Badge tone="success">Pagado</Badge>
  return <Badge tone="warning">Por cobrar {money(due)}</Badge>
}

function BookingItem({ b, href, showSeller }: { b: Row; href: string; showSeller: boolean }) {
  const plan = b.plan_name && !b.plan_name.toLowerCase().includes(productLabel(b.experience_id).toLowerCase()) ? b.plan_name : ''
  const status = b.booking_status !== 'confirmed' && b.booking_status !== 'completed' ? b.booking_status : ''
  return (
    <li className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <a href={href} className="block break-words font-extrabold leading-tight text-navy underline decoration-navy/25 decoration-2 underline-offset-4 hover:text-deep hover:decoration-deep">
            {b.holder_name}
          </a>
          <p className="flex items-center gap-1.5 text-sm text-slate-700">
            <Users className="size-4 shrink-0 text-deep/70" aria-hidden />
            <span><b>{plural(b.pax, 'persona', 'personas')}</b><span className="text-slate-500">{paxDetail(b)}</span></span>
          </p>
          <p className="flex items-center gap-1.5 text-sm text-slate-700">
            <MapPin className="size-4 shrink-0 text-deep/70" aria-hidden />
            {b.lodging ? <span className="min-w-0 break-words">{b.lodging}</span> : <span className="text-slate-500">Sin hotel registrado</span>}
          </p>
          {plan && <p className="text-xs font-semibold text-deep">{plan}</p>}
          {b.fulfillment === 'alternative' && b.operator_name && <p className="text-xs font-semibold text-slate-600">Opera: {b.operator_name}</p>}
        </div>
        <ChatLink
          phone={b.holder_phone}
          name={b.holder_name}
          label={`Escribirle a ${b.holder_name}`}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-emerald-800 ring-2 ring-inset ring-emerald-200 hover:bg-emerald-50"
        >
          <MessageCircle className="size-5" aria-hidden />
        </ChatLink>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <PayBadge b={b} />
        {b.attendance_status !== 'pending' && <StatusBadge dict={ATTENDANCE} value={b.attendance_status} />}
        {status && <StatusBadge dict={BOOKING_STATUS} value={status} />}
        {showSeller && b.advisor_name && <span className="text-xs font-semibold text-slate-500">Vendió {shortName(b.advisor_name)}</span>}
      </div>
      {b.notes && <p className="mt-2 line-clamp-3 whitespace-pre-line rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 ring-1 ring-amber-200">{b.notes}</p>}
    </li>
  )
}

export function SlotBookings({ s, turns }: { s: AdminSlot; turns: readonly string[] }) {
  const { me } = useAdmin()
  const admin = me.role === 'admin'
  const res = useQuery<Page<Row>>(
    admin ? 'slot-bookings' : 'ops-bookings',
    admin ? { date: s.date, experience: s.experience_id, size: 100 } : { from: s.date, to: s.date, experience: s.experience_id, size: 100, sort: 'name.asc' },
    { refreshMs: 30_000 },
  )
  const all = (res.data?.rows ?? []).filter((b) => b.date === s.date && b.experience_id === s.experience_id && bookingTurn(b, turns) === s.turn)
  const rows = all.filter((b) => b.fulfillment !== 'alternative')
  const elsewhere = all.filter((b) => b.fulfillment === 'alternative')
  const pax = rows.reduce((n, b) => n + b.pax, 0)
  const href = (b: Row) => `#/admin/${admin ? 'reservas' : 'consulta'}/${b.id}`
  return (
    <section aria-label={admin ? 'Reservas de esta salida' : 'Tus reservas en esta salida'} className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wide text-navy/70">{admin ? 'Reservas de esta salida' : 'Tus reservas en esta salida'}</h3>
        {rows.length > 0 && <p className="text-xs font-bold text-slate-600">{plural(rows.length, 'reserva', 'reservas')} · {plural(pax, 'persona', 'personas')}</p>}
      </div>
      {res.loading && <Loading rows={2} />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && rows.length === 0 && (
        <p className="rounded-2xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600 ring-1 ring-inset ring-slate-200">
          {admin || s.company_n === 0 ? 'Todavía no hay reservas de Parasail Cartagena en esta salida.' : 'No tienes reservas en esta salida.'}
        </p>
      )}
      {rows.length > 0 && <ul className="space-y-2">{rows.map((b) => <BookingItem key={b.id} b={b} href={href(b)} showSeller={admin} />)}</ul>}
      {res.data && !admin && s.company_n > rows.length && (
        <p className="text-xs text-slate-500">Solo ves las que vendiste tú. Los cupos sí cuentan las reservas de todo el equipo.</p>
      )}
      {elsewhere.length > 0 && (
        <>
          <h3 className="pt-2 text-xs font-extrabold uppercase tracking-wide text-navy/70">Con operador alternativo · no ocupan cupo</h3>
          <ul className="space-y-2 opacity-90">{elsewhere.map((b) => <BookingItem key={b.id} b={b} href={href(b)} showSeller={admin} />)}</ul>
        </>
      )}
    </section>
  )
}
