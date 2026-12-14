import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import SettlementReview, { type Review } from './settlements/SettlementReview'
import { buildClosingReport, clientUnpaidCop, type ClosingBooking } from './settlements/closingReport'
import type { Me } from './api'

/**
 * Revisar y liquidar: Discovery · Velero · un mes · solo las que asistieron. Se revisan los pagos de cada reserva, una por una (chat,
 * ficha, aprobar, quién recibió, copiar el cierre para el grupo) y al final se crea la liquidación con esos mismos filtros.
 */

const DISCOVERY = 'dddddddd-0000-0000-0000-00000000000d'
const CABALLOS = 'cccccccc-0000-0000-0000-00000000000c'
const V1 = 'aaaaaaaa-0000-0000-0000-000000000001'
const V2 = 'aaaaaaaa-0000-0000-0000-000000000002'
const PAY_ECORA = 'bbbbbbbb-0000-0000-0000-000000000001'
const PAY_PENDING = 'bbbbbbbb-0000-0000-0000-000000000002'
const SETT = 'eeeeeeee-0000-0000-0000-0000000000a1'
const TODAY = '2026-12-02' // el velero fue el 20 de noviembre
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const providers = [
  { id: CABALLOS, name: 'Caballos SAS', active: true },
  { id: DISCOVERY, name: 'Discovery', active: true },
] as never

const row = (over: Record<string, unknown>) => ({
  id: V1, date: '2026-11-20', experience_id: 'velero', plan_name: null, holder_name: 'Vera Uno', holder_phone: '3003000001', pax: 2, attendance_status: 'attended',
  payable_cop: 400000, commission_cop: 200000, net_paid_cop: 150000, balance_cop: 250000, provider_collected_cop: 150000, owner_cop: 150000, transfer_net_cop: 0,
  unverified_n: 1, reviewed_at: null, review_note: null, reviewed_by_name: null, advisor_name: 'Ana',
  payments: [
    { id: PAY_ECORA, kind: 'manual', status: 'approved', amount_cop: 150000, method: 'nequi', received_by: 'owner', occurred_at: '2026-11-10T15:00:00Z', reference: null, note: null, reported_by_name: 'Admin' },
    { id: PAY_PENDING, kind: 'manual', status: 'pending_verification', amount_cop: 50000, method: 'transferencia', received_by: 'us', occurred_at: '2026-11-19T15:00:00Z', reference: 'C-1', note: null, reported_by_name: 'Ana' },
  ],
  ...over,
})

let review: Review
let calls: { url: string; body: Record<string, unknown> }[]

beforeEach(() => {
  calls = []
  review = {
    provider_id: DISCOVERY, provider_name: 'Discovery', from: '2026-11-01', to: '2026-11-30', experience_id: 'velero', only_attended: true,
    rows: [row({}), row({ id: V2, date: '2026-11-21', holder_name: 'Vico Dos', holder_phone: '3003000002', pax: 1, payable_cop: 200000, commission_cop: 100000, net_paid_cop: 200000, balance_cop: 0, provider_collected_cop: 200000, owner_cop: 0, unverified_n: 0, payments: [] })] as never,
    totals: { n: 2, pax: 3, commission_cop: 300000, collected_cop: 350000, net_cop: -50000, reviewed_n: 0, unverified_n: 1, balance_cop: 250000, with_balance_n: 1 },
    left_out: { attendance_pending: 1, no_show: 1 },
    left_out_rows: [{ bucket: 'attendance_pending', id: 'x3', date: '2026-11-22', experience_id: 'velero', plan_name: null, holder_name: 'Vane Tres', holder_phone: null, pax: 1, attendance_status: 'pending' }],
    other_experiences_n: 1,
  }
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    const u = String(url)
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    calls.push({ url: u, body })
    if (u.endsWith('rpc/settlement_review')) return new Response(JSON.stringify({ ok: true, result: review }), { status: 200 })
    if (u.endsWith('rpc/create_settlement')) return new Response(JSON.stringify({ ok: true, result: 'eeeeeeee-0000-0000-0000-00000000000e' }), { status: 200 })
    if (u.endsWith('rpc/settle_booking')) return new Response(JSON.stringify({ ok: true, result: { settlement_id: SETT, status: body.p_paid ? 'paid' : 'draft', net_cop: -100000, payment_method: body.p_method ?? null, payment_reference: body.p_reference ?? null } }), { status: 200 })
    if (u.includes('/rpc/')) return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    if (u.includes('/experience-providers')) return new Response(JSON.stringify({ rows: [{ experience_id: 'velero', provider_id: DISCOVERY }, { experience_id: 'cabalgata', provider_id: CABALLOS }], total: 2 }), { status: 200 })
    if (u.includes(`/bookings/${V1}`)) {
      return new Response(JSON.stringify({ booking: { ...closingBooking, commission_status: 'pending' }, payments: [
        { kind: 'manual', status: 'approved', amount_cop: 150000, method: 'nequi', received_by: 'owner' },
      ] }), { status: 200 })
    }
    return new Response(JSON.stringify({}), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`rpc/${name}`)).map((c) => c.body)
const wrap = (props: Partial<Parameters<typeof SettlementReview>[0]> = {}) =>
  render(<AdminProvider me={ADMIN} signOut={() => undefined}><SettlementReview providers={providers} onBack={() => {}} onCreated={() => {}} onLegacy={() => {}} {...props} /></AdminProvider>)

const closingBooking: ClosingBooking = {
  id: V1, holder_name: 'Vera Uno', holder_phone: '3003000001', holder_document: null, experience_id: 'velero', plan_name: null, hotel_name: null, lodging: 'Hotel Caribe',
  date: '2026-11-20', slot_id: 'morning', start_time: null, adults: 2, children: 0, infants: 0, payable_cop: 400000, advisor_name: 'Ana', sale_channel: 'whatsapp', notes: null,
  attendance_status: 'attended', provider_name: 'Discovery', commission_cop: 200000, commission_status: 'in_settlement', provider_collected_cop: 150000,
}

describe('revisar y liquidar', () => {
  it('al elegir la actividad pone su proveedor y pide la revisión con los filtros', async () => {
    const user = userEvent.setup()
    wrap()
    await waitFor(() => expect(screen.getByLabelText('Actividad')).toBeInTheDocument())
    await waitFor(() => expect(calls.some((c) => c.url.includes('/experience-providers'))).toBe(true))
    await user.selectOptions(screen.getByLabelText('Actividad'), 'velero')
    expect(screen.getByLabelText('Proveedor')).toHaveValue(DISCOVERY)
    await waitFor(() => expect(rpc('settlement_review').at(-1)).toMatchObject({ p_provider: DISCOVERY, p_experience: 'velero', p_only_attended: true }))
    const last = rpc('settlement_review').at(-1)!
    expect(String(last.p_from)).toMatch(/^\d{4}-\d{2}-01$/)
  })

  it('si la lista de proveedores llega después, toma el primero y pide la revisión', async () => {
    const view = render(<AdminProvider me={ADMIN} signOut={() => undefined}><SettlementReview providers={[]} onBack={() => {}} onCreated={() => {}} onLegacy={() => {}} /></AdminProvider>)
    await new Promise((r) => setTimeout(r, 300))
    expect(rpc('settlement_review')).toEqual([])
    view.rerender(<AdminProvider me={ADMIN} signOut={() => undefined}><SettlementReview providers={providers} onBack={() => {}} onCreated={() => {}} onLegacy={() => {}} /></AdminProvider>)
    await waitFor(() => expect(rpc('settlement_review').at(-1)).toMatchObject({ p_provider: CABALLOS }))
  })

  it('muestra las cifras, lo que queda por fuera y la primera reserva abierta con sus pagos', async () => {
    const user = userEvent.setup()
    wrap()
    expect(await screen.findByText('Revisadas 0 de 2')).toBeInTheDocument()
    expect(screen.getByText('Discovery nos debe')).toBeInTheDocument()
    expect(screen.getByText(/1 sin asistencia marcada/)).toBeInTheDocument()
    expect(screen.getByText(/1 no asistió/)).toBeInTheDocument()
    expect(screen.getByText(/1 de otras actividades de Discovery/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Ver cuáles \(1\)/ }))
    expect(screen.getByText('Vane Tres')).toBeInTheDocument()
    // La primera reserva está abierta: sus pagos con quién los recibió, el chat y la ficha.
    const first = screen.getByRole('button', { name: /Vera Uno/, expanded: true })
    expect(first).toBeInTheDocument()
    expect(screen.getByText(/recibió Ecora \(dueña del velero\)/)).toBeInTheDocument()
    expect(screen.getByText(/recibió Parasail Cartagena/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Aprobar/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Abrir la conversación con Vera Uno en Superchat/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abrir ficha (registrar o corregir pagos)' })).toBeInTheDocument()
  })

  it('«Revisada · siguiente» guarda la marca con la nota y abre la siguiente', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    await user.type(screen.getByLabelText('Nota de la revisión de Vera Uno (opcional)'), 'Sara confirmó el abono')
    await user.click(screen.getByRole('button', { name: /Revisada · siguiente/ }))
    await waitFor(() => expect(rpc('set_payment_review')).toEqual([{ p_booking: V1, p_on: true, p_note: 'Sara confirmó el abono' }]))
    expect(await screen.findByRole('button', { name: /Vico Dos/, expanded: true })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Vera Uno/ })).not.toBeInTheDocument() // en «Por revisar» ya no está
    expect(screen.getByText('Revisadas 1 de 2')).toBeInTheDocument()
  })

  it('deja cambiar quién recibió un pago (con motivo)', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    await user.click(screen.getByRole('button', { name: /Cambiar quién recibió \$\s?50\.000/ }))
    const dlg = screen.getByRole('dialog', { name: /¿Quién recibió/ })
    await user.click(within(dlg).getByLabelText('Discovery'))
    await user.type(within(dlg).getByLabelText('Motivo del cambio'), 'Lo recibió Discovery en el muelle')
    await user.click(within(dlg).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpc('set_payment_received_by')).toEqual([{ p_id: PAY_PENDING, p_received_by: 'provider', p_reason: 'Lo recibió Discovery en el muelle' }]))
  })

  it('deja corregir un pago: el medio (p. ej. efectivo → transferencia) o el valor', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    await user.click(screen.getByRole('button', { name: /Corregir el pago de \$\s?150\.000/ }))
    const dlg = screen.getByRole('dialog', { name: /Corregir pago de \$\s?150\.000/ })
    expect(dlg).toHaveTextContent('Nequi')
    await user.click(within(dlg).getByRole('radio', { name: 'Transferencia' }))
    await user.click(within(dlg).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpc('correct_payment')).toEqual([{ p_id: PAY_ECORA, p_method: 'transferencia' }]))
  })

  it('copia el cierre de la reserva para el grupo', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    const btn = await screen.findByRole('button', { name: /Copiar para el grupo/ })
    await waitFor(() => expect(calls.some((c) => c.url.includes(`/bookings/${V1}`))).toBe(true))
    await user.click(btn)
    expect(await screen.findByText(/¡Copiado!/)).toBeInTheDocument()
    const text = await navigator.clipboard.readText()
    expect(text).toContain('*CIERRE DE RESERVA*')
    expect(text).toContain('lo recibió Ecora')
  })

  it('crea la liquidación con los mismos filtros y avisa lo que falta revisar', async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    wrap({ onCreated })
    await screen.findByText('Revisadas 0 de 2')
    await user.click(screen.getByRole('button', { name: /Crear liquidación/ }))
    const dlg = screen.getByRole('dialog', { name: 'Liquidación · Discovery' })
    expect(within(dlg).getByText(/Te faltan 2 reservas por revisar/)).toBeInTheDocument()
    expect(within(dlg).getByText(/1 pago por verificar/)).toBeInTheDocument()
    await user.click(within(dlg).getByRole('button', { name: /Crear liquidación/ }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('eeeeeeee-0000-0000-0000-00000000000e'))
    const created = rpc('create_settlement')[0]!
    expect(created).toMatchObject({ p_provider: CABALLOS, p_only_attended: true })
    expect(created.p_experience).toBeUndefined() // sin actividad elegida: todas
  })

  it('«Ya la revisé» la marca desde la lista sin abrirla (la abierta sigue abierta)', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    await user.click(screen.getByRole('button', { name: 'Ya revisé la reserva de Vico Dos' }))
    await waitFor(() => expect(rpc('set_payment_review')).toEqual([{ p_booking: V2, p_on: true }]))
    expect(screen.getByRole('button', { name: /Vera Uno/, expanded: true })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Vico Dos/ })).not.toBeInTheDocument()
    expect(screen.getByText('Revisadas 1 de 2')).toBeInTheDocument()
  })

  it('liquida una reserva sola y la marca pagada con el medio y la referencia; luego da el mensaje para el grupo', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    await user.click(screen.getByRole('button', { name: /Vico Dos/, expanded: false }))
    expect(screen.getByText(/Discovery le debe a Mr\. Crab \$\s?100\.000/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Liquidar esta reserva/ }))
    const dlg = screen.getByRole('dialog', { name: 'Liquidar · Vico Dos' })
    expect(within(dlg).getByText('Discovery le paga a Parasail Cartagena')).toBeInTheDocument()
    await user.click(within(dlg).getByLabelText('Sí, Discovery ya nos pagó'))
    await user.selectOptions(within(dlg).getByLabelText('Medio con que nos pagó'), 'nequi')
    await user.type(within(dlg).getByLabelText('Referencia (opcional)'), 'NQ-9')
    await user.click(within(dlg).getByRole('button', { name: /Liquidar y marcar pagada/ }))
    await waitFor(() => expect(rpc('settle_booking')).toEqual([{ p_booking: V2, p_paid: true, p_method: 'nequi', p_reference: 'NQ-9' }]))
    const ok = await screen.findByRole('dialog', { name: 'Liquidada · Vico Dos' })
    expect(within(ok).getByText(/quedó liquidada y pagada/)).toBeInTheDocument()
    expect(within(ok).getByRole('button', { name: /Copiar para el grupo/ })).toBeInTheDocument()
    const before = rpc('settlement_review').length
    await user.click(within(ok).getByRole('button', { name: /Listo · seguir/ }))
    await waitFor(() => expect(rpc('settlement_review').length).toBeGreaterThan(before))
  })

  it('también la deja en borrador, y no deja liquidar con un pago por verificar', async () => {
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    // Vera Uno (abierta) tiene un pago por verificar.
    await user.click(screen.getByRole('button', { name: /Liquidar esta reserva/ }))
    let dlg = screen.getByRole('dialog', { name: 'Liquidar · Vera Uno' })
    expect(within(dlg).getByText(/tiene un pago por verificar/)).toBeInTheDocument()
    expect(within(dlg).getByRole('button', { name: /Liquidar y marcar pagada/ })).toBeDisabled()
    await user.click(within(dlg).getByRole('button', { name: 'Cancelar' }))
    await user.click(screen.getByRole('button', { name: /Vico Dos/, expanded: false }))
    await user.click(screen.getByRole('button', { name: /Liquidar esta reserva/ }))
    dlg = screen.getByRole('dialog', { name: 'Liquidar · Vico Dos' })
    await user.click(within(dlg).getByLabelText('Todavía no: dejarla en borrador'))
    expect(within(dlg).queryByLabelText('Medio con que nos pagó')).not.toBeInTheDocument()
    await user.click(within(dlg).getByRole('button', { name: /Liquidar \(pagar después\)/ }))
    await waitFor(() => expect(rpc('settle_booking')).toEqual([{ p_booking: V2, p_paid: false }]))
    expect(await screen.findByText(/quedó liquidada en borrador/)).toBeInTheDocument()
  })

  it('las ya liquidadas salen aparte, con su estado y el mensaje para el grupo', async () => {
    review.settled_rows = [{ id: 'aaaaaaaa-0000-0000-0000-000000000009', date: '2026-11-05', experience_id: 'velero', plan_name: null, holder_name: 'Vale Nueve', pax: 2, commission_cop: 200000, net_cop: 200000,
      settlement_id: SETT, settlement_status: 'paid', paid_at: '2026-12-02T20:00:00Z', payment_method: 'transferencia', payment_reference: 'TR-1', settlement_n: 1 }]
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 2')
    expect(screen.queryByText('Vale Nueve')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Ver$/ }))
    const li = screen.getByText('Vale Nueve').closest('li')!
    expect(within(li).getByText(/le pagamos a Discovery \$\s?200\.000.*ref\. TR-1/)).toBeInTheDocument()
    expect(within(li).getByText('Pagada')).toBeInTheDocument()
    expect(within(li).getByRole('button', { name: /Copiar para el grupo/ })).toBeInTheDocument()
  })

  it('el saldo del cliente que cobra Discovery se descuenta: Parasail Cartagena solo le paga lo que recibió menos su parte', async () => {
    review.rows = [row({ id: V2, holder_name: 'Vico Dos', payable_cop: 560000, commission_cop: 400000, net_paid_cop: 200000, balance_cop: 360000, provider_collected_cop: 0, owner_cop: 0, unverified_n: 0, client_unpaid_cop: 360000,
      payments: [{ id: PAY_ECORA, kind: 'manual', status: 'approved', amount_cop: 200000, method: 'nequi', received_by: 'us', occurred_at: '2026-11-10T15:00:00Z', reference: null, note: null, reported_by_name: 'Ana' }] })] as never
    review.totals = { n: 1, pax: 2, commission_cop: 400000, collected_cop: 0, unpaid_cop: 360000, net_cop: 40000, reviewed_n: 0, unverified_n: 0, balance_cop: 360000, with_balance_n: 1 }
    const user = userEvent.setup()
    wrap()
    await screen.findByText('Revisadas 0 de 1')
    expect(screen.getByText(/incluye \$\s?360\.000 de saldos de clientes/)).toBeInTheDocument()
    expect(screen.getByText('Saldo del cliente · lo cobra Discovery')).toBeInTheDocument()
    expect(screen.getByText(/Mr\. Crab le debe a Discovery \$\s?40\.000/)).toBeInTheDocument()
    expect(screen.getByText(/Ya descontado el saldo del cliente/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Liquidar esta reserva/ }))
    const dlg = screen.getByRole('dialog', { name: 'Liquidar · Vico Dos' })
    expect(within(dlg).getByText('Saldo del cliente, lo cobra Discovery')).toBeInTheDocument()
    expect(within(dlg).getByText('Parasail Cartagena le paga a Discovery')).toBeInTheDocument()
    expect(within(dlg).getByText(/se da por cobrado por Discovery/)).toBeInTheDocument()
    expect(within(dlg).queryByText(/El cliente todavía debe/)).not.toBeInTheDocument()
    expect(within(dlg).getByLabelText('Sí, ya le transferí a Discovery')).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(screen.getByRole('button', { name: /Crear liquidación con todas/ }))
    expect(within(screen.getByRole('dialog', { name: 'Liquidación · Discovery' })).getByText(/saldos de clientes que cobra Discovery/)).toBeInTheDocument()
  })

  it('sin la actualización de la base, avisa y deja crear la liquidación como antes', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('rpc/settlement_review')) return new Response(JSON.stringify({ error: 'migration_pending' }), { status: 503 })
      return new Response(JSON.stringify({ rows: [], total: 0 }), { status: 200 })
    })
    const user = userEvent.setup()
    const onLegacy = vi.fn()
    wrap({ onLegacy })
    expect(await screen.findByText(/aplicar-revisar-y-liquidar\.sql/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'crear la liquidación como antes' }))
    expect(onLegacy).toHaveBeenCalled()
  })
})

describe('el cierre para el grupo', () => {
  const pays = [
    { kind: 'manual', status: 'approved', amount_cop: 150000, method: 'nequi', received_by: 'owner', occurred_at: '2026-11-10T15:00:00Z', reference: null },
    { kind: 'manual', status: 'pending_verification', amount_cop: 50000, method: 'transferencia', received_by: 'us', occurred_at: '2026-11-19T15:00:00Z', reference: 'C-1' },
    { kind: 'manual', status: 'rejected', amount_cop: 99000, method: 'efectivo', received_by: 'provider', occurred_at: '2026-11-19T16:00:00Z', reference: null },
  ]

  it('detalla la reserva: asistencia, cada pago con fecha, medio, quién lo recibió y referencia, y las cuentas con el proveedor', () => {
    const text = buildClosingReport({ booking: closingBooking, payments: pays, today: TODAY })
    expect(text.split('\n')[0]).toBe('🪂 *RESERVA EN LIQUIDACIÓN*')
    expect(text).toContain('👤 *Vera Uno*')
    expect(text).toContain('🏨 Hotel Caribe')
    expect(text).toContain('✅ Asistió')
    expect(text).toContain('💰 *Pagos del cliente*')
    expect(text).toMatch(/Valor de la reserva: \$\s?400\.000/)
    expect(text).toMatch(/1\. 10 nov · \$\s?150\.000 · Nequi · lo recibió Ecora/)
    expect(text).toMatch(/2\. 19 nov · \$\s?50\.000 · Transferencia · lo recibió Mr\. Crab · ref\. C-1 \(por verificar\)/)
    expect(text).not.toContain('99.000') // un pago rechazado no cuenta
    expect(text).toMatch(/\*Saldo del cliente: \$\s?200\.000\* · lo cobra Discovery/)
    expect(text).toContain('🤝 *Cuentas con Discovery*')
    expect(text).toMatch(/Valor neto de Discovery: \$\s?200\.000 \(2 × \$\s?100\.000\)/)
    expect(text).toMatch(/Ecora ya cobró: −\$\s?150\.000/)
    // Parasail Cartagena recibió $50.000 de una reserva de $400.000 en la que le tocan $200.000: el saldo lo cobra Discovery, que le debe $150.000.
    expect(text).toMatch(/Saldo del cliente, lo cobra Discovery: −\$\s?200\.000/)
    expect(text).toMatch(/\*Discovery le debe a Mr\. Crab: \$\s?150\.000\*/)
    expect(text).toContain('⏳ En liquidación: pendiente de pago')
    expect(text).toContain('🧑‍💼 Vendió: Ana · WhatsApp')
    expect(text).toContain('🔖 AAAAAAAA')
  })

  it('si el proveedor cobró de más, dice cuánto nos debe', () => {
    const owes = buildClosingReport({ booking: { ...closingBooking, commission_status: 'pending', provider_collected_cop: 400000 }, payments: [{ kind: 'manual', status: 'approved', amount_cop: 400000, method: 'efectivo', received_by: 'provider', occurred_at: '2026-11-20T15:00:00Z' }], today: TODAY })
    expect(owes.split('\n')[0]).toBe('🪂 *CIERRE DE RESERVA*')
    expect(owes).toMatch(/Discovery ya cobró: −\$\s?400\.000/)
    expect(owes).toMatch(/\*Discovery le debe a Mr\. Crab: \$\s?200\.000\*/)
    expect(owes).toMatch(/\*Saldo del cliente: \$\s?0\* ✅/)
    expect(owes).not.toContain('lo cobra Discovery')
  })

  it('pagada: cuándo, con qué y la referencia; y si fue junto con otras, el total', () => {
    const settlement = { status: 'paid', paid_at: '2026-12-02T20:00:00Z', payment_method: 'transferencia', payment_reference: 'TR-1', net_cop: 50000, bookings_n: 1 }
    const all = [...pays.slice(0, 1), { kind: 'manual', status: 'approved', amount_cop: 250000, method: 'transferencia', received_by: 'us', occurred_at: '2026-11-12T15:00:00Z', reference: null }]
    const paid = buildClosingReport({ booking: { ...closingBooking, commission_status: 'paid' }, payments: all, settlement, today: TODAY })
    expect(paid.split('\n')[0]).toBe('🪂 *RESERVA LIQUIDADA* ✅')
    expect(paid).toMatch(/\*Mr\. Crab le transfirió a Discovery: \$\s?50\.000\*/)
    expect(paid).toContain('✅ Pagado · 2 dic · Transferencia · ref. TR-1')
    expect(paid).not.toContain('📎')
    const many = buildClosingReport({ booking: { ...closingBooking, commission_status: 'paid' }, payments: all, settlement: { ...settlement, net_cop: 500000, bookings_n: 3 }, today: TODAY })
    expect(many).toMatch(/📎 Va en una liquidación de 3 reservas: Mr\. Crab le paga a Discovery \$\s?500\.000 en total/)
  })

  it('el dinero del proveedor que llegó por un traslado también se descuenta, y el traslado cuenta en lo pagado', () => {
    const text = buildClosingReport({
      booking: { ...closingBooking, commission_status: 'pending', provider_collected_cop: 254000, transfer_in_cop: 104000 },
      payments: [{ kind: 'manual', status: 'approved', amount_cop: 150000, method: 'nequi', received_by: 'provider', occurred_at: '2026-11-10T15:00:00Z' }],
      today: '2026-11-19', // el día antes de la actividad: el saldo del cliente todavía no se da por cobrado por Discovery
    })
    expect(text).toMatch(/Saldo traído de otra actividad: \$\s?104\.000/)
    expect(text).toMatch(/\*Saldo del cliente: \$\s?146\.000\*/)
    expect(text).toMatch(/Discovery ya lo tiene de otra actividad: −\$\s?104\.000/)
    expect(text).toMatch(/\*Discovery le debe a Mr\. Crab: \$\s?54\.000\*/)
    expect(text).not.toContain('lo cobra Discovery')
  })

  // «Solo debo lo que yo recibo» (20270304000000): velero de $560.000, neto de Discovery $400.000, el cliente le pagó $200.000 a Parasail Cartagena.
  const velero: ClosingBooking = { ...closingBooking, payable_cop: 560000, commission_cop: 400000, commission_status: 'pending', provider_collected_cop: 0 }
  const toUs = [{ kind: 'manual', status: 'approved', amount_cop: 200000, method: 'nequi', received_by: 'us', occurred_at: '2026-11-10T15:00:00Z', reference: null }]

  it('el saldo que el cliente no le pagó a Parasail Cartagena lo cobra Discovery: Parasail Cartagena solo debe lo que recibió menos su parte', () => {
    const text = buildClosingReport({ booking: velero, payments: toUs, today: TODAY })
    expect(text).toMatch(/\*Saldo del cliente: \$\s?360\.000\* · lo cobra Discovery/)
    expect(text).toMatch(/Valor neto de Discovery: \$\s?400\.000 \(2 × \$\s?200\.000\)/)
    expect(text).toMatch(/Saldo del cliente, lo cobra Discovery: −\$\s?360\.000/)
    expect(text).toMatch(/\*Mr\. Crab le debe a Discovery: \$\s?40\.000\*/)
    // Si Parasail Cartagena recibió menos que su parte ($160.000), Discovery le debe la diferencia.
    const less = buildClosingReport({ booking: velero, payments: [{ ...toUs[0]!, amount_cop: 100000 }], today: TODAY })
    expect(less).toMatch(/\*Discovery le debe a Mr\. Crab: \$\s?60\.000\*/)
  })

  it('si el cliente no asistió o todavía no es el día, el saldo no se descuenta', () => {
    const noShow = buildClosingReport({ booking: { ...velero, attendance_status: 'no_show' }, payments: toUs, today: TODAY })
    expect(noShow).not.toContain('lo cobra Discovery')
    expect(noShow).toMatch(/\*Mr\. Crab le debe a Discovery: \$\s?400\.000\*/)
    const before = buildClosingReport({ booking: velero, payments: toUs, today: '2026-11-19' })
    expect(before).not.toContain('lo cobra Discovery')
    expect(before).toMatch(/\*Mr\. Crab le debe a Discovery: \$\s?400\.000\*/)
    expect(clientUnpaidCop({ ...velero, booking_status: 'cancelled' }, 200000, TODAY)).toBe(0)
    expect(clientUnpaidCop(velero, 200000, TODAY)).toBe(360000)
  })
})
