import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { OperatorLossModal } from './Actions'
import BookingDetail from './pages/BookingDetail'
import Closings from './pages/Closings'
import type { Me } from './api'

/**
 * Ventas perdidas por el operador: el asesor cerró la venta, el operador (p. ej. Discovery) no la reportó a tiempo y se agotó el cupo.
 * Se marca en la ficha de la reserva y en el cierre del mes sale aparte («el cierre estuvo bien; falló el operador»).
 */

const ID = 'aaaaaaaa-0000-0000-0000-00000000000b'
const DISCOVERY = 'dddddddd-0000-0000-0000-00000000000d'
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const booking = {
  id: ID, holder_name: 'Laura Gómez', holder_phone: '+573001234567', holder_email: '', lodging: '', experience_id: 'velero', date: '2026-12-12', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'partial', online_status: 'none',
  total_cop: 480000, discount_cop: 0, payable_cop: 480000, deposit_cop: 0, received_cop: 200000, refunded_cop: 0, net_paid_cop: 200000, unverified_cop: 0, balance_due_cop: 280000,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: DISCOVERY, provider_name: 'Discovery', advisor_id: 'u2', advisor_name: 'Ana',
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'manual', bold_payment_id: null, created_at: '2026-12-01T15:00:00Z', source: 'manual', start_time: null,
}

let calls: { url: string; body: Record<string, unknown> }[]
let detail: Record<string, unknown>
let report: Record<string, unknown>

beforeEach(() => {
  calls = []
  detail = { booking, payments: [], changes: [], audit: [], operator_loss: null }
  report = {}
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} })
    if (u.includes('/rpc/')) return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    if (u.includes('/providers')) return new Response(JSON.stringify({ rows: [{ id: DISCOVERY, name: 'Discovery', active: true }, { id: 'p2', name: 'Wayuu Adventures', active: true }], total: 2 }), { status: 200 })
    if (u.includes(`/bookings/${ID}`)) return new Response(JSON.stringify(detail), { status: 200 })
    if (u.includes('/closings/preview')) return new Response(JSON.stringify(report), { status: 200 })
    if (u.includes('/closings')) return new Response(JSON.stringify({ rows: [], total: 0 }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`rpc/${name}`)).map((c) => c.body)
const wrap = (ui: React.ReactNode) => render(<AdminProvider me={ADMIN} signOut={() => undefined}>{ui}</AdminProvider>)

describe('marcar una venta como perdida por el operador', () => {
  it('el operador viene del proveedor de la reserva y el motivo es obligatorio', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<OperatorLossModal bookingId={ID} name="Laura Gómez" providerId={DISCOVERY} cancelled={false} paid={200000} onClose={() => {}} onDone={onDone} />)
    const form = screen.getByRole('dialog', { name: /Perdida por el operador · Laura Gómez/ })
    await waitFor(() => expect(within(form).getByLabelText('Operador que no la reportó')).toHaveValue(DISCOVERY))
    expect(within(form).getByText(/La reserva queda cancelada con este motivo/)).toBeInTheDocument()
    expect(within(form).getByText(/tiene \$\s?200\.000 pagados/)).toBeInTheDocument()
    const save = within(form).getByRole('button', { name: 'Marcar como perdida' })
    expect(save).toBeDisabled()
    await user.type(within(form).getByLabelText('Qué pasó'), 'No la reportó y se llenó el cupo')
    await user.click(save)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(rpc('mark_operator_loss')).toEqual([{ p_booking: ID, p_provider: DISCOVERY, p_reason: 'No la reportó y se llenó el cupo' }])
  })

  it('si ya estaba cancelada, solo se marca', () => {
    render(<OperatorLossModal bookingId={ID} name="Laura Gómez" providerId={null} cancelled paid={0} onClose={() => {}} onDone={() => {}} />)
    expect(screen.getByText(/ya está cancelada: solo queda marcada/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Marcar como perdida' })).toBeDisabled() // falta elegir el operador
  })

  it('la ficha muestra la marca y permite quitarla', async () => {
    const user = userEvent.setup()
    detail = { ...detail, booking: { ...booking, booking_status: 'cancelled' }, operator_loss: { provider_name: 'Discovery', reason: 'No la reportó a tiempo', marked_at: '2026-12-05T15:00:00Z', was_cancelled: false } }
    wrap(<BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />)
    expect(await screen.findByText(/Perdida por el operador · Discovery/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Perdida por el operador$/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Quitar la marca' }))
    const form = screen.getByRole('dialog', { name: /Quitar «Perdida por el operador»/ })
    await user.type(within(form).getByLabelText('Motivo'), 'Me equivoqué de reserva')
    await user.click(within(form).getByRole('button', { name: 'Quitar la marca' }))
    await waitFor(() => expect(rpc('unmark_operator_loss')).toEqual([{ p_booking: ID, p_reason: 'Me equivoqué de reserva' }]))
  })

  it('sin marca: el botón está en las acciones delicadas', async () => {
    wrap(<BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />)
    expect(await screen.findByRole('button', { name: /Perdida por el operador/ })).toBeInTheDocument()
  })
})

describe('cierre del mes: ventas perdidas por el operador', () => {
  const totals = {
    sales_created_n: 40, sales_created_cop: 12000000, activities_n: 30, activities_pax: 80, attended_n: 28, no_show_n: 2, cancellations_n: 5, reschedules_n: 1,
    cash_in_cop: 10000000, cash_refunds_cop: 0, cash_net_cop: 10000000, balance_pending_cop: 0, commissions_generated_cop: 0, commissions_paid_cop: 0, commissions_pending_cop: 0, adjustments_cop: 0,
  }
  const base = { period: '2026-11-01', by_experience: [], by_provider: [], bookings: [], blockers: { payments_pending_verification: 0, changes_pending_approval: 0 }, warnings: {} }

  it('muestra cuántas cerró el equipo, por operador, por asesor y la lista', async () => {
    report = {
      ...base,
      totals: { ...totals, operator_lost_n: 3, operator_lost_cop: 1440000, operator_lost_pax: 6 },
      operator_losses: {
        by_provider: [{ provider_name: 'Discovery', n: 3, pax: 6, value_cop: 1440000 }],
        by_advisor: [{ advisor_name: 'Ana', n: 2, value_cop: 960000 }, { advisor_name: 'Luis', n: 1, value_cop: 480000 }],
        rows: [{ booking_id: ID, holder_name: 'Laura Gómez', experience: 'velero', activity_date: '2026-11-20', sale_date: '2026-11-03', provider_name: 'Discovery', advisor_name: 'Ana', value_cop: 480000, pax: 2, net_paid_cop: 200000, reason: 'No la reportó y se llenó el cupo' }],
      },
    }
    wrap(<Closings />)
    const card = (await screen.findByRole('heading', { name: 'Ventas perdidas por el operador' })).closest('section, div') as HTMLElement
    expect(await screen.findByText(/se cayeron porque el operador no las reportó a tiempo/)).toBeInTheDocument()
    expect(screen.getByText(/cierres del equipo: 43/)).toBeInTheDocument()
    const parent = within(card.parentElement as HTMLElement)
    expect(parent.getAllByText('Discovery').length).toBeGreaterThan(0)
    expect(parent.getByText('Luis')).toBeInTheDocument()
    expect(parent.getByText('No la reportó y se llenó el cupo')).toBeInTheDocument()
  })

  it('sin marcadas: dice cómo se marca', async () => {
    report = { ...base, totals: { ...totals, operator_lost_n: 0, operator_lost_cop: 0, operator_lost_pax: 0 }, operator_losses: { by_provider: [], by_advisor: [], rows: [] } }
    wrap(<Closings />)
    expect(await screen.findByText(/Ninguna venta del mes se marcó como perdida por el operador/)).toBeInTheDocument()
  })
})
