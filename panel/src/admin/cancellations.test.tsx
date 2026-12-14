import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import BookingDetail from './pages/BookingDetail'
import Closings from './pages/Closings'
import { activityRows } from '../../api/_lib/admin/handlers'
import type { Me } from './api'

/**
 * Cancelaciones con motivo y traslados de saldo: el Parasail de hoy no se hace por clima y su dinero pasa al Parasail de mañana del mismo
 * cliente. El de hoy queda «No realizada por clima» con su venta original; el traslado no es un pago ni una venta nueva.
 */

const HOY = 'aaaaaaaa-0000-0000-0000-0000000000a1'
const MANANA = 'aaaaaaaa-0000-0000-0000-0000000000a2'
const OPERATOR = 'dddddddd-0000-0000-0000-00000000000d'
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const hoy = {
  id: HOY, holder_name: 'Ana Cliente', holder_phone: '+573001112233', holder_email: '', lodging: 'Hotel', experience_id: 'parasail', date: '2026-12-12', slot_id: 'manual',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'paid', online_status: 'none',
  total_cop: 100000, discount_cop: 0, payable_cop: 100000, deposit_cop: 0, received_cop: 100000, refunded_cop: 0, net_paid_cop: 100000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: OPERATOR, provider_name: 'Marine Parasail', advisor_id: 'u2', advisor_name: 'Luis',
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'manual', bold_payment_id: null, created_at: '2026-12-01T15:00:00Z', source: 'manual', start_time: '09:00',
  cancel_category: null, cancel_provider_id: null, cancel_provider_name: null, transfer_in_cop: 0, transfer_out_cop: 0, transfer_value_cop: 0,
}

let calls: { url: string; body: Record<string, unknown> }[]
let detail: Record<string, unknown>
let report: Record<string, unknown>
let candidates: Record<string, unknown>

beforeEach(() => {
  calls = []
  detail = { booking: hoy, payments: [], changes: [], audit: [], operator_loss: null, transfers: [] }
  report = {}
  candidates = {
    origin: { id: HOY, status: 'cancelled', category: 'weather', value_cop: 100000, net_paid: 100000, available: 100000 },
    candidates: [{ id: MANANA, holder_name: 'Ana Cliente', experience_id: 'parasail', plan_name: null, date: '2026-12-13', pax: 2, payable_cop: 150000, net_paid_cop: 30000, open_cop: 120000, commission_status: 'none', same_purchase: false }],
  }
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} })
    if (u.endsWith('rpc/transfer_candidates')) return new Response(JSON.stringify({ ok: true, result: candidates }), { status: 200 })
    if (u.includes('/rpc/')) return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    if (u.includes('/providers')) return new Response(JSON.stringify({ rows: [{ id: OPERATOR, name: 'Marine Parasail', active: true }, { id: 'p2', name: 'Otro Operador', active: true }], total: 2 }), { status: 200 })
    if (u.includes(`/bookings/${HOY}`)) return new Response(JSON.stringify(detail), { status: 200 })
    if (u.includes('/closings/preview')) return new Response(JSON.stringify(report), { status: 200 })
    if (u.includes('/closings')) return new Response(JSON.stringify({ rows: [], total: 0 }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`rpc/${name}`)).map((c) => c.body)
const wrap = (ui: React.ReactNode) => render(<AdminProvider me={ADMIN} signOut={() => undefined}>{ui}</AdminProvider>)

describe('cancelar con motivo', () => {
  it('elige el motivo (clima) y el operador de la reserva; el detalle es opcional', async () => {
    const user = userEvent.setup()
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: /Cancelar \/ no realizada/ }))
    const form = screen.getByRole('dialog', { name: 'Cancelar / no realizada' })
    const save = within(form).getByRole('button', { name: /Registrar/ })
    expect(save).toBeDisabled() // falta el motivo
    await user.click(within(form).getByLabelText('Clima'))
    expect(within(form).getByText(/Queda como «No realizada por clima»/)).toBeInTheDocument()
    await waitFor(() => expect(within(form).getByLabelText('Operador de la actividad')).toHaveValue(OPERATOR))
    expect(save).toBeEnabled()
    await user.type(within(form).getByLabelText('Detalle (opcional)'), 'Mar picado')
    await user.click(save)
    await waitFor(() => expect(rpc('cancel_activity')).toEqual([{ p_booking: HOY, p_category: 'weather', p_provider: OPERATOR, p_detail: 'Mar picado' }]))
    expect(rpc('admin_cancel_booking')).toEqual([])
  })

  it('«Otro motivo» exige describirlo', async () => {
    const user = userEvent.setup()
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: /Cancelar \/ no realizada/ }))
    const form = screen.getByRole('dialog', { name: 'Cancelar / no realizada' })
    await user.click(within(form).getByLabelText('Otro motivo'))
    const save = within(form).getByRole('button', { name: /Registrar/ })
    expect(save).toBeDisabled()
    await user.type(within(form).getByLabelText('Describe el motivo'), 'Cierre del puerto')
    expect(save).toBeEnabled()
  })

  it('una cancelación vieja sin motivo pide registrarlo antes de trasladar', async () => {
    detail = { ...detail, booking: { ...hoy, booking_status: 'cancelled', cancel_reason: 'el cliente no vino' } }
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    expect(await screen.findByText('Cancelada sin motivo clasificado')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar motivo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Trasladar saldo/ })).not.toBeInTheDocument()
    expect(screen.getByText(/primero registra el motivo/)).toBeInTheDocument()
  })
})

describe('trasladar el saldo a otra actividad del cliente', () => {
  it('Parasail de hoy (clima) → Parasail de mañana sumando al valor: muestra cómo queda y llama a la base', async () => {
    const user = userEvent.setup()
    detail = { ...detail, booking: { ...hoy, booking_status: 'cancelled', cancel_category: 'weather', cancel_reason: 'No realizada por clima: Mar picado', cancel_provider_name: 'Marine Parasail' } }
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    expect(await screen.findByText('No realizada por clima')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Trasladar saldo a otra actividad/ }))
    const form = await screen.findByRole('dialog', { name: /Trasladar saldo · Ana Cliente/ })
    await waitFor(() => expect(within(form).getByLabelText('Valor a trasladar (COP)')).toHaveValue('100000'))
    const go = within(form).getByRole('button', { name: /Trasladar/ })
    expect(go).toBeDisabled() // falta elegir cómo se usa y el motivo
    await user.click(within(form).getByLabelText(/Sumar al valor/))
    await user.type(within(form).getByLabelText('Motivo'), 'Clima; sale mañana de Cartagena')
    expect(within(form).getByText(/valor original \$\s?150\.000 · valor final \$\s?250\.000/)).toBeInTheDocument()
    expect(within(form).getByText(/el recaudo del día no cambia/)).toBeInTheDocument()
    await user.click(go)
    await waitFor(() => expect(rpc('transfer_booking_balance')).toEqual([{ p_from: HOY, p_to: MANANA, p_amount: 100000, p_mode: 'add_value', p_reason: 'Clima; sale mañana de Cartagena' }]))
  })

  it('«Abonar al saldo» no deja pasar del saldo pendiente de la receptora', async () => {
    const user = userEvent.setup()
    candidates = { ...candidates, candidates: [{ ...(candidates.candidates as Record<string, unknown>[])[0], open_cop: 50000 }] }
    detail = { ...detail, booking: { ...hoy, booking_status: 'cancelled', cancel_category: 'weather' } }
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: /Trasladar saldo a otra actividad/ }))
    const form = await screen.findByRole('dialog', { name: /Trasladar saldo/ })
    await waitFor(() => expect(within(form).getByLabelText('Valor a trasladar (COP)')).toHaveValue('100000'))
    await user.click(within(form).getByLabelText(/Abonar al saldo/))
    await user.type(within(form).getByLabelText('Motivo'), 'abono')
    expect(within(form).getByText(/El máximo es \$\s?50\.000/)).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: /Trasladar/ })).toBeDisabled()
  })

  it('lo que cobró Marine Parasail pasa al Parasail de Marine Parasail, no a la actividad de otro proveedor', async () => {
    const user = userEvent.setup()
    const manana = (candidates.candidates as Record<string, unknown>[])[0]
    candidates = {
      origin: { id: HOY, status: 'cancelled', category: 'weather', value_cop: 520000, net_paid: 104000, available: 0, provider_held: 104000, provider_name: 'Marine Parasail' },
      candidates: [
        { ...manana, payable_cop: 400000, net_paid_cop: 0, open_cop: 400000, same_provider: true },
        // venta manual de otro plan con otro proveedor
        { ...manana, id: 'otro-1', experience_id: 'otro', plan_name: 'Tour Islas del Rosario', payable_cop: 260000, net_paid_cop: 0, open_cop: 260000, same_provider: false },
      ],
    }
    detail = { ...detail, booking: { ...hoy, booking_status: 'cancelled', cancel_category: 'weather' } }
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: /Trasladar saldo a otra actividad/ }))
    const form = await screen.findByRole('dialog', { name: /Trasladar saldo/ })
    expect(await within(form).findByText(/de eso lo tiene Marine Parasail/)).toBeInTheDocument()
    expect(within(form).queryByText(/no tiene dinero/)).not.toBeInTheDocument()
    expect(within(form).getByText(/no puede recibir lo que tiene Marine Parasail/)).toBeInTheDocument()
    const radios = within(form).getAllByRole('radio', { name: /·/ })
    expect(radios[1]).toBeDisabled()
    await user.click(radios[0]!)
    expect(within(form).getByLabelText('Valor a trasladar (COP)')).toHaveValue('104000')
    await user.click(within(form).getByLabelText(/Abonar al saldo/))
    await user.type(within(form).getByLabelText('Motivo'), 'Clima; pasa al de mañana')
    expect(within(form).getByText(/Marine Parasail ya tiene \$\s?104\.000 de este cliente/)).toBeInTheDocument()
    await user.click(within(form).getByRole('button', { name: /Trasladar/ }))
    await waitFor(() => expect(rpc('transfer_booking_balance')).toEqual([{ p_from: HOY, p_to: MANANA, p_amount: 104000, p_mode: 'pay_balance', p_reason: 'Clima; pasa al de mañana' }]))
  })

  it('la receptora muestra el traslado recibido y se puede anular con motivo', async () => {
    const user = userEvent.setup()
    detail = {
      ...detail,
      booking: { ...hoy, date: '2026-12-13', total_cop: 250000, payable_cop: 250000, net_paid_cop: 130000, received_cop: 130000, balance_due_cop: 120000, payment_status: 'partial', transfer_in_cop: 100000, transfer_value_cop: 100000 },
      transfers: [{ id: 't1', direction: 'in', other_id: HOY, other_holder: 'Ana Cliente', other_experience: 'parasail', other_plan: null, other_date: '2026-12-12', other_status: 'cancelled',
        amount_cop: 100000, mode: 'add_value', from_value_cop: 100000, from_category: 'weather', to_value_before_cop: 150000, to_value_after_cop: 250000,
        reason: 'Clima', created_at: '2026-12-12T20:00:00Z', created_by_name: 'Admin', voided_at: null, void_reason: null, voided_by_name: null }],
    }
    wrap(<BookingDetail id={HOY} onClose={() => undefined} onChanged={() => undefined} />)
    expect(await screen.findByText(/Recibido de Parasail/)).toBeInTheDocument()
    expect(screen.getByText(/Origen: venta original \$\s?100\.000 · No realizada por clima/)).toBeInTheDocument()
    expect(screen.getByText(/total aplicado \$\s?250\.000/)).toBeInTheDocument()
    expect(screen.getByText(/trasladados de otra actividad del cliente que no se realizó/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Anular traslado/ }))
    const form = screen.getByRole('dialog', { name: 'Anular traslado de saldo' })
    await user.type(within(form).getByLabelText('Motivo'), 'Me equivoqué')
    await user.click(within(form).getByRole('button', { name: 'Anular traslado' }))
    await waitFor(() => expect(rpc('void_balance_transfer')).toEqual([{ p_id: 't1', p_reason: 'Me equivoqué' }]))
  })
})

describe('cierre del mes y reportes: vendido vs. realizado', () => {
  const activity = {
    from: '2026-12-01', to: '2026-12-31',
    totals: {
      sold_n: 2, sold_cop: 250000, sold_pax: 4, activities_n: 2, realized_n: 1, realized_cop: 250000, realized_pax: 2, upcoming_n: 0, upcoming_cop: 0, no_show_n: 0, no_show_cop: 0,
      not_realized_n: 1, not_realized_cop: 100000, not_realized_pax: 2, not_realized_paid_cop: 100000, not_realized_transferred_cop: 100000, not_realized_refunded_cop: 0, not_realized_retained_cop: 0,
      transfers_n: 1, transferred_cop: 100000, transferred_add_value_cop: 100000, transferred_pay_balance_cop: 0, transfer_receivers_n: 1, transfers_voided_n: 0,
    },
    by_category: [{ category: 'weather', n: 1, pax: 2, value_cop: 100000, transferred_cop: 100000, refunded_cop: 0, retained_cop: 0 }],
    by_operator: [{ operator: 'Marine Parasail', n: 1, value_cop: 100000, weather_n: 1, operator_n: 0, client_n: 0, logistics_n: 0, other_n: 0 }],
    cancellations: [{ booking_id: HOY, holder_name: 'Ana Cliente', experience: 'parasail', plan_name: null, activity_date: '2026-12-12', sale_date: '2026-12-01', pax: 2, value_cop: 100000, category: 'weather', reason: 'No realizada por clima: Mar picado', operator: 'Marine Parasail', advisor_name: 'Luis', paid_cop: 100000, transferred_cop: 100000, refunded_cop: 0, retained_cop: 0 }],
    transfers: [{ id: 't1', day: '2026-12-12', amount_cop: 100000, mode: 'add_value', reason: 'Clima', voided: false, void_reason: null, by: 'Admin', from_holder: 'Ana Cliente', from_experience: 'parasail', from_plan: null, from_date: '2026-12-12', from_value_cop: 100000, from_category: 'weather', to_experience: 'parasail', to_plan: null, to_date: '2026-12-13', to_value_before_cop: 150000, to_value_after_cop: 250000, to_applied_cop: 250000 }],
    by_day: [{ day: '2026-12-12', sold_n: 0, sold_cop: 0, activities_n: 1, realized_n: 0, realized_cop: 0, not_realized_n: 1, not_realized_cop: 100000, weather_n: 1, operator_n: 0, client_n: 0, other_n: 0, transferred_cop: 100000 }],
  }

  it('el cierre muestra vendido, no realizadas por motivo y el traslado sin duplicar', async () => {
    const totals = {
      sales_created_n: 1, sales_created_cop: 250000, activities_n: 1, activities_pax: 2, attended_n: 1, no_show_n: 0, cancellations_n: 1, reschedules_n: 0,
      cash_in_cop: 130000, cash_refunds_cop: 0, cash_net_cop: 130000, balance_pending_cop: 120000, commissions_generated_cop: 0, commissions_paid_cop: 0, commissions_pending_cop: 0, adjustments_cop: 0,
      not_realized_n: 1, not_realized_cop: 100000, transfers_n: 1, transferred_cop: 100000,
    }
    report = { period: '2026-12-01', totals, by_experience: [], by_provider: [], bookings: [], blockers: { payments_pending_verification: 0, changes_pending_approval: 0 }, warnings: {}, activity }
    wrap(<Closings />)
    expect(await screen.findByRole('heading', { name: 'Vendido, realizado y no realizado' })).toBeInTheDocument()
    expect(screen.getAllByText('No realizadas').length).toBeGreaterThan(0)
    expect(screen.getByText(/no es recaudo nuevo/)).toBeInTheDocument()
    expect(screen.getAllByText('Clima').length).toBeGreaterThan(0)
    expect(screen.getByText(/Venta original \$\s?100\.000 · Clima · trasladado \$\s?100\.000 a Parasail/)).toBeInTheDocument()
    expect(screen.getByText(/total aplicado \$\s?250\.000/)).toBeInTheDocument()
  })

  it('las filas exportables usan los nombres del panel', () => {
    const [t] = activityRows('traslados_saldo', activity as never)
    expect(t).toMatchObject({ 'Valor de origen (COP)': 100000, 'Motivo de origen': 'No realizada por clima', 'Trasladado (COP)': 100000, 'Valor original receptora (COP)': 150000, 'Total aplicado a la receptora (COP)': 250000, 'Estado': 'Vigente' })
    const [c] = activityRows('cancelaciones_motivo', activity as never)
    expect(c).toMatchObject({ 'Motivo': 'No realizada por clima', 'Operador': 'Marine Parasail', 'Trasladado (COP)': 100000 })
    const [d] = activityRows('vendido_realizado', activity as never)
    expect(d).toMatchObject({ 'No realizadas': 1, 'Por clima': 1, 'Trasladado (COP)': 100000 })
  })
})
