import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import BookingDetail from './pages/BookingDetail'
import { auditSummary, type AuditRow } from './audit'
import { SLOT_TIME } from './labels'
import type { Me } from './api'

/** «Historial de modificaciones» de la ficha de la reserva: resumido (solo el último movimiento) y con un botón para ver todo. */

const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const booking = {
  id: ID, holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', holder_email: 'a@x.co', lodging: 'Hotel Sol', experience_id: 'parasail', date: '2026-11-07', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'paid', online_status: 'paid',
  total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 260000, refunded_cop: 0, net_paid_cop: 260000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-06T22:32:00Z', source: 'web', start_time: null,
}
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

// De la más reciente a la más antigua (como la entrega la API).
const row = (id: number, reason: string, at: string): AuditRow => ({
  id, at, actor_id: 'u1', actor_id_name: 'Jaider Sánchez', actor_role: 'admin', action: 'update', table_name: 'bookings', record_id: ID,
  old_values: { notes: 'antes' }, new_values: { notes: 'después' }, reason,
})
let audit: AuditRow[]

beforeEach(() => {
  audit = [row(3, 'Motivo tres', '2026-11-06T12:00:00Z'), row(2, 'Motivo dos', '2026-11-06T11:00:00Z'), row(1, 'Motivo uno', '2026-11-06T10:00:00Z')]
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ booking, payments: [], changes: [], audit }), { status: 200 }))
})
afterEach(() => vi.unstubAllGlobals())

const open = () =>
  render(
    <AdminProvider me={ADMIN} signOut={() => undefined}>
      <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
    </AdminProvider>,
  )

const section = async () => (await screen.findByRole('heading', { name: /Historial de modificaciones/ })).closest('section') as HTMLElement

describe('Historial de modificaciones (ficha de la reserva)', () => {
  it('empieza resumido: solo el último movimiento y un botón con el total', async () => {
    open()
    const s = within(await section())
    expect(s.getByText(/Motivo: Motivo tres/)).toBeInTheDocument()
    expect(s.queryByText(/Motivo: Motivo dos/)).not.toBeInTheDocument()
    expect(s.queryByText(/Motivo: Motivo uno/)).not.toBeInTheDocument()
    expect(s.getByRole('button', { name: 'Ver todo el historial (3)' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('el botón muestra todo y vuelve a resumir', async () => {
    const user = userEvent.setup()
    open()
    const s = within(await section())
    await user.click(s.getByRole('button', { name: 'Ver todo el historial (3)' }))
    expect(s.getByText(/Motivo: Motivo tres/)).toBeInTheDocument()
    expect(s.getByText(/Motivo: Motivo dos/)).toBeInTheDocument()
    expect(s.getByText(/Motivo: Motivo uno/)).toBeInTheDocument()
    const less = s.getByRole('button', { name: 'Mostrar solo el último' })
    expect(less).toHaveAttribute('aria-expanded', 'true')
    await user.click(less)
    expect(s.queryByText(/Motivo: Motivo uno/)).not.toBeInTheDocument()
    expect(s.getByText(/Motivo: Motivo tres/)).toBeInTheDocument()
  })

  it('con un solo movimiento lo muestra completo y sin botón; sin movimientos, el aviso de siempre', async () => {
    audit = [row(1, 'Único motivo', '2026-11-06T10:00:00Z')]
    const first = open()
    const s = within(await section())
    expect(s.getByText(/Motivo: Único motivo/)).toBeInTheDocument()
    expect(s.queryByRole('button')).not.toBeInTheDocument()
    first.unmount()
    audit = []
    open()
    expect(await within(await section()).findByText('Sin movimientos.')).toBeInTheDocument()
  })
})

describe('el historial dice el horario en palabras, no con nombres técnicos', () => {
  const base: AuditRow = { id: 1, at: '2026-11-06T10:00:00Z', actor_id: 'u', actor_role: 'admin', action: 'update', table_name: 'bookings', record_id: ID, old_values: null, new_values: null, reason: null }

  // Los horarios de la web de Parasail están PENDIENTES (SLOT_TIME.parasail vacío): el test pone una lista de prueba y la deja como estaba.
  const real = SLOT_TIME.parasail!
  beforeEach(() => { SLOT_TIME.parasail = { morning: '5:00 a. m.', afternoon: '5:00 p. m.' } })
  afterEach(() => { SLOT_TIME.parasail = real })

  it('reserva de la web: «Horario: 5:00 a. m. → 5:00 p. m.» con la hora de SU experiencia', () => {
    const r = { ...base, old_values: { slot_id: 'morning' }, new_values: { slot_id: 'afternoon' } }
    expect(auditSummary(r, 'parasail').changes).toEqual(['Horario: 5:00 a. m. → 5:00 p. m.'])
    // la hora sale de la lista de ESA experiencia: una sin ese horario en su lista (venta manual) no inventa la hora
    expect(auditSummary({ ...base, old_values: { slot_id: 'morning' }, new_values: { slot_id: 'morning' } }, 'otro').changes).toEqual(['Horario: Mañana → Mañana'])
  })

  it('sin saber la experiencia (auditoría general) usa el nombre del horario, sin inventar la hora', () => {
    const r = { ...base, old_values: { slot_id: 'morning' }, new_values: { slot_id: 'afternoon_1600' } }
    expect(auditSummary(r).changes).toEqual(['Horario: Mañana → Tarde'])
  })

  it('venta manual: la hora escrita sale en formato de reloj', () => {
    const r = { ...base, old_values: { start_time: '09:00' }, new_values: { start_time: '15:30' } }
    expect(auditSummary(r).changes).toEqual(['Hora: 9:00 a. m. → 3:30 p. m.'])
    expect(auditSummary({ ...base, old_values: { start_time: null }, new_values: { start_time: '15:30' } }).changes).toEqual(['Hora: — → 3:30 p. m.'])
  })
})

