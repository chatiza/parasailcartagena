import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import OnlineTransactions from './pages/OnlineTransactions'
import BookingDetail from './pages/BookingDetail'
import type { Me } from './api'

/** Finanzas → En línea: pasarela activa (Bold / Wompi), cambio con motivo, comparativo y lista de transacciones. */

const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const settings = { active_provider: 'bold', bold_fee_pct: 2.99, bold_fee_fixed_cop: 900, wompi_fee_pct: 2.65, wompi_fee_fixed_cop: 700, fee_vat: true, updated_at: '2026-11-28T10:00:00Z' }
const gateways = (wompiConfigured = true) => ({
  bold: { configured: true, mode: 'live', webhook: 'https://parasail.co/api/bold-webhook', reconcile: true },
  wompi: { configured: wompiConfigured, mode: 'live', webhook: 'https://parasail.co/api/wompi-webhook', reconcile: wompiConfigured, missing: wompiConfigured ? [] : ['WOMPI_PUBLIC_KEY'] },
})
const summary = {
  settings,
  providers: [
    { provider: 'bold', attempts: 10, approved_n: 6, rejected_n: 2, expired_n: 2, review_n: 0, approved_cop: 1_000_000, refunded_cop: 0, fee_cop: 46_300 },
    { provider: 'wompi', attempts: 8, approved_n: 6, rejected_n: 1, expired_n: 1, review_n: 0, approved_cop: 1_000_000, refunded_cop: 0, fee_cop: 37_200 },
  ],
}
let gw: Record<string, unknown>
let posts: { path: string; body: Record<string, unknown> }[]
let gets: string[]

beforeEach(() => {
  posts = []
  gets = []
  gw = { settings, gateways: gateways() }
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url).replace(/^.*\/api\/admin\//, '')
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      posts.push({ path, body })
      if (path === 'rpc/online_gateway_summary') return new Response(JSON.stringify({ ok: true, result: summary }), { status: 200 })
      return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    }
    gets.push(path)
    if (path.startsWith('payment-gateway')) return new Response(JSON.stringify(gw), { status: 200 })
    if (path.startsWith('payments')) {
      return new Response(JSON.stringify({
        rows: [{ id: 'p1', booking_id: 'b1', kind: 'online', status: 'approved', amount_cop: 52000, method: 'wompi', provider_txn_id: 'wompi:1234-99', occurred_at: '2026-11-27T15:00:00Z', verification_result: null, error: null, booking: { holder_name: 'Wilson Wompi', experience_id: 'cabalgata', date: '2026-11-30' } }],
        total: 1, page: 1, size: 25,
      }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const open = () =>
  render(
    <AdminProvider me={ADMIN} signOut={() => undefined}>
      <OnlineTransactions />
    </AdminProvider>,
  )

describe('Transacciones en línea', () => {
  it('muestra la pasarela activa, el comparativo y las transacciones', async () => {
    open()
    expect(await screen.findByText('Cobrando ahora')).toBeInTheDocument()
    expect(await screen.findByText('Más barata')).toBeInTheDocument() // Wompi: 3,72 % frente a 4,63 %
    expect(screen.getByText('Aprueba más')).toBeInTheDocument() // Wompi: 6/8 frente a 6/10
    expect((await screen.findAllByText('Wilson Wompi')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('1234-99').length).toBeGreaterThan(0) // el id de Wompi sin el prefijo interno
    expect(gets.some((g) => g.includes('method=online'))).toBe(true)
  })

  it('cambiar a Wompi pide motivo y llama a la base con las comisiones', async () => {
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('button', { name: /Cobrar con Wompi/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), 'Probar Wompi dos semanas')
    await user.click(within(dialog).getByRole('button', { name: /Cambiar a Wompi/ }))
    await waitFor(() => expect(posts.some((p) => p.path === 'rpc/admin_set_payment_gateway')).toBe(true))
    const call = posts.find((p) => p.path === 'rpc/admin_set_payment_gateway')!
    expect(call.body).toMatchObject({ p_provider: 'wompi', p_reason: 'Probar Wompi dos semanas', p_fees: { wompi_fee_pct: 2.65, wompi_fee_fixed_cop: 700, bold_fee_pct: 2.99, fee_vat: true } })
  })

  it('sin las llaves de Wompi no deja cambiar y dice qué falta', async () => {
    gw = { settings, gateways: gateways(false) }
    open()
    expect(await screen.findByText(/Faltan en Vercel: WOMPI_PUBLIC_KEY/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Cobrar con Wompi/ })).toBeDisabled()
  })

  it('sin la migración avisa y no muestra el cambio de pasarela', async () => {
    gw = { settings: null, migration_pending: true, gateways: gateways() }
    open()
    expect(await screen.findByText(/aplicar-pasarelas-de-pago.sql/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Cobrar con/ })).not.toBeInTheDocument()
  })
})

describe('plantilla «completa tu pago» de Wompi', () => {
  it('sin plantilla muestra el botón y al pulsarlo la crea en Superchat', async () => {
    const user = userEvent.setup()
    open()
    expect(await screen.findByText('Sin plantilla')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Crear plantilla en Superchat/ }))
    await waitFor(() => expect(posts.some((p) => p.path === 'payment-gateway/template')).toBe(true))
  })
  it('con la plantilla creada muestra su estado en Meta', async () => {
    gw = { settings, gateways: gateways(), template: { id: 'tn_web', source: 'panel', status: 'submitted', name: 'pago_pendiente_web' } }
    open()
    expect(await screen.findByText('En revisión de Meta')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Crear plantilla/ })).not.toBeInTheDocument()
  })
})

describe('detalle de la reserva pagada con Wompi', () => {
  it('el botón de confirmar a mano y el pago dicen Wompi', async () => {
    const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({
        booking: {
          id: ID, holder_name: 'Wendy Wompi', holder_phone: '+573001234567', holder_email: 'w@x.co', lodging: 'Hotel', experience_id: 'cabalgata', date: '2026-11-30', slot_id: 'morning',
          adults: 2, children: 0, pax: 2, booking_status: 'pending_confirmation', attendance_status: 'pending', payment_status: 'pending', online_status: 'pending_payment',
          total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 0, refunded_cop: 0, net_paid_cop: 0, unverified_cop: 0, balance_due_cop: 0,
          original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
          commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-28T10:00:00Z', source: 'web',
        },
        payments: [{ id: 'p1', booking_id: ID, kind: 'online', status: 'initiated', amount_cop: 52000, method: 'wompi', provider_txn_id: null, reference: null, occurred_at: '2026-11-28T10:00:00Z', verification_result: null, error: null, note: null, source: 'system', received_by: 'us' }],
        changes: [], audit: [],
      }), { status: 200 }),
    )
    render(
      <AdminProvider me={ADMIN} signOut={() => undefined}>
        <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
      </AdminProvider>,
    )
    expect(await screen.findByRole('button', { name: /Confirmar pago de Wompi/ })).toBeInTheDocument()
  })
})
