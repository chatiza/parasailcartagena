import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pickDate } from '../test/pickDate'
import { AdminProvider } from './context'
import AdminApp from './AdminApp'
import BookingDetail from './pages/BookingDetail'
import { altPayload, altReady, emptyAlt } from './AltOperator'
import type { Me } from './api'

/** Operador alternativo (venta por fuera de la capacidad habitual): Nueva venta, la ficha y lo que se manda a la base. */

const DISCOVERY = '11111111-0000-0000-0000-000000000001'
const ECORA = '11111111-0000-0000-0000-000000000002'
const VELAS = '11111111-0000-0000-0000-000000000003'
const VELERO = '22222222-0000-0000-0000-000000000001'
const OPTIONS = {
  providers: [
    { id: DISCOVERY, name: 'Discovery', contact_name: null, phone: null },
    { id: VELAS, name: 'Velas del Caribe', contact_name: 'Pedro', phone: '+573009998877' },
  ],
  // Velero: Discovery es proveedor y operador. Ecora (Sara) es la dueña del barco: desactivada, no se ofrece como operador.
  regular: { velero: { provider_id: DISCOVERY, provider_name: 'Discovery', operator_id: DISCOVERY, operator_name: 'Discovery' } },
  recipients: [{ id: 'r-sara', provider_id: ECORA, provider_name: 'Ecora' }],
}
const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 })

describe('lo que se manda a la base', () => {
  it('operador existente: se le paga a él mismo, o a quien intermedia', () => {
    const f = { ...emptyAlt(), operator: VELAS, cost: '220.000' }
    expect(altReady(f)).toBe(true)
    expect(altPayload(f)).toEqual({ mode: 'alternative', cost_cop: 220000, reason: 'Operador habitual sin disponibilidad de cupos', provider_id: VELAS })
    expect(altPayload({ ...f, payTo: DISCOVERY })).toMatchObject({ provider_id: DISCOVERY, operator_id: VELAS })
  })
  it('operador nuevo: se crea con su contacto', () => {
    const f = { ...emptyAlt(), operator: '__new', newName: 'Otro Barco', newContact: 'Ana', newPhone: '3001112233', cost: '0' }
    expect(altReady(f)).toBe(true) // el valor puede ser 0, pero tiene que estar escrito
    expect(altPayload(f)).toMatchObject({ new_provider: { name: 'Otro Barco', contact_name: 'Ana', phone: '3001112233' }, cost_cop: 0, contact_name: 'Ana' })
  })
  it('sin operador, sin valor o sin motivo no está listo', () => {
    expect(altReady({ ...emptyAlt(), cost: '1000' })).toBe(false)
    expect(altReady({ ...emptyAlt(), operator: VELAS })).toBe(false)
    expect(altReady({ ...emptyAlt(), operator: VELAS, cost: '1000', reason: 'no' })).toBe(false)
  })
})

describe('Nueva venta con operador alternativo (asesor)', () => {
  let calls: { name: string; body: Record<string, unknown> }[]
  beforeEach(() => {
    calls = []
    window.location.hash = '#/admin/nueva-venta'
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'b1', role: 'advisor', full_name: 'Asesora', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('sale-products')) {
        return new Response(JSON.stringify({ rows: [{ id: VELERO, name: 'Velero al amanecer', price_cop: 180000, duration_min: null, times: ['05:00'], experience_id: 'velero', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      }
      const rpc = /rpc\/([a-z_]+)$/.exec(u)?.[1]
      if (rpc) {
        calls.push({ name: rpc, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
        if (rpc === 'fulfillment_options') return ok(OPTIONS)
        if (rpc === 'sale_plan_names') return ok({ plans: [], hotels: [] })
        if (rpc === 'create_alternative_sale' || rpc === 'create_manual_sale') return ok('sale-1')
      }
      if (u.includes('availability-board')) return new Response(JSON.stringify({ slots: [{ turn: '05:00', capacity: 8, available: 0 }] }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText('Nombre'), 'Caro')
    await user.type(screen.getByLabelText('Apellido'), 'Tres')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112235')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), VELERO)
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-03-10')
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
  }

  it('Discovery sin cupos: la venta se registra con otro barco, sin el aviso de cupos y con el valor a pagar', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    // Lo de siempre: capacidad habitual (con el nombre del operador) y el aviso de que no hay cupos.
    expect(await screen.findByRole('radio', { name: 'Capacidad habitual (Discovery)' })).toHaveAttribute('aria-checked', 'true')
    expect(await screen.findByText(/No alcanza para 2 personas/)).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Operador alternativo' }))
    expect(screen.queryByText(/No alcanza para 2 personas/)).toBeNull()
    const operator = screen.getByLabelText('Operador que presta el servicio')
    // El habitual (Discovery) no se ofrece como alternativo, ni Ecora (dueña del barco, no opera).
    expect(within(operator).queryByRole('option', { name: 'Discovery' })).toBeNull()
    expect(within(operator).queryByRole('option', { name: 'Ecora' })).toBeNull()
    await user.selectOptions(operator, VELAS)
    await user.type(screen.getByLabelText(/Valor a pagar al operador/), '220000')
    expect(screen.getByText('Utilidad Parasail Cartagena').nextElementSibling).toHaveTextContent('140.000') // 2 × 180.000 − 220.000

    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(screen.getByText(/operador alterno: Velas del Caribe/)).toBeInTheDocument()
    const sent = calls.find((c) => c.name === 'create_alternative_sale')!
    expect(calls.some((c) => c.name === 'create_manual_sale')).toBe(false)
    expect(sent.body.p_sale).toMatchObject({ p_product: VELERO, p_pax: 2, p_total: 360000, p_first_name: 'Caro' })
    expect(sent.body.p_data).toEqual({ mode: 'alternative', provider_id: VELAS, cost_cop: 220000, reason: 'Operador habitual sin disponibilidad de cupos' })
  })

  it('sin el valor a pagar no se puede guardar; operador nuevo creado al vuelo', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.click(await screen.findByRole('radio', { name: 'Operador alternativo' }))
    await user.selectOptions(screen.getByLabelText('Operador que presta el servicio'), '__new')
    await user.type(screen.getByLabelText('Nombre del operador'), 'Otro Barco')
    expect(screen.getByRole('button', { name: /^Guardar venta/ })).toBeDisabled()
    await user.type(screen.getByLabelText(/Valor a pagar al operador/), '200000')
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(calls.find((c) => c.name === 'create_alternative_sale')!.body.p_data).toMatchObject({ new_provider: { name: 'Otro Barco' }, cost_cop: 200000 })
  })

  it('con la capacidad habitual todo sigue igual (create_manual_sale)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(calls.map((c) => c.name)).toContain('create_manual_sale')
    expect(calls.map((c) => c.name)).not.toContain('create_alternative_sale')
  })
})

describe('la ficha: sección «Operador»', () => {
  const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
  const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
  const booking = {
    id: ID, holder_name: 'Caro Tres', holder_phone: '+573001112235', holder_email: '', lodging: 'Hotel', experience_id: 'velero', date: '2030-03-10', slot_id: 'manual',
    adults: 2, children: 0, infants: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'partial', online_status: 'paid',
    total_cop: 360000, discount_cop: 0, payable_cop: 360000, deposit_cop: 0, received_cop: 100000, refunded_cop: 0, net_paid_cop: 100000, unverified_cop: 0, balance_due_cop: 260000,
    original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: VELAS, provider_name: 'Velas del Caribe', advisor_id: 'b1', advisor_name: 'Asesora',
    commission_cop: 220000, commission_rule: { kind: 'manual_override', reason: 'Operador alternativo: sin cupos' }, commission_status: 'pending', settlement_id: null, origin: 'whatsapp',
    bold_payment_id: null, created_at: '2030-03-09T15:00:00Z', source: 'manual', start_time: '05:00',
  }
  const assignment = {
    id: 'as1', mode: 'alternative', assigned_at: '2030-03-09T15:00:00Z', reason: 'Operador habitual sin disponibilidad de cupos',
    regular_provider_name: 'Discovery', regular_operator_name: 'Discovery', provider_name: 'Velas del Caribe', operator_name: 'Velas del Caribe',
    contact_name: 'Pedro', contact_phone: '+573009998877', sale_value_cop: 360000, cost_cop: 220000, margin_cop: 140000, advisor_name: 'Asesora', assigned_by_name: 'Asesora',
  }
  let rpcs: { name: string; body: Record<string, unknown> }[]
  let assignments: Record<string, unknown>[]
  let changeResult: unknown
  beforeEach(() => {
    rpcs = []
    assignments = [assignment]
    changeResult = { mode: 'regular', notice: null }
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      const u = String(url)
      const rpc = /rpc\/([a-z_]+)$/.exec(u)?.[1]
      if (rpc) {
        rpcs.push({ name: rpc, body: JSON.parse(init?.body ?? '{}') as Record<string, unknown> })
        return ok(rpc === 'fulfillment_options' ? OPTIONS : rpc === 'set_booking_fulfillment' ? changeResult : null)
      }
      if (u.includes('users') || u.includes('providers')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      return new Response(JSON.stringify({ booking, payments: [], changes: [], audit: [], assignments }), { status: 200 })
    })
  })
  const open = () => render(<AdminProvider me={ADMIN} signOut={() => undefined}><BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} /></AdminProvider>)

  it('«Confirmar al operador»: WhatsApp al contacto con la reserva armada y queda la hora', async () => {
    const user = userEvent.setup()
    open()
    const section = await screen.findByRole('region', { name: 'Operador' })
    expect(within(section).getByText(/Falta confirmarle la reserva al operador/)).toBeInTheDocument()
    const link = within(section).getByRole('link', { name: /Confirmar al operador/ })
    const href = decodeURIComponent(link.getAttribute('href')!)
    expect(href).toMatch(/^https:\/\/wa\.me\/573009998877\?text=/)
    expect(href).toContain('Hola Pedro, te confirmamos una reserva de Parasail Cartagena con Velas del Caribe')
    expect(href).toContain('• Cliente: Caro Tres')
    expect(href).toContain('• Personas: 2 adultos')
    expect(href).toMatch(/• Valor acordado: \$\s?220\.000/)
    await user.click(link)
    await vi.waitFor(() => expect(rpcs.find((r) => r.name === 'mark_operator_notified')?.body).toEqual({ p_booking: ID }))
  })

  it('ya confirmada: lo dice con la hora y deja enviarla otra vez', async () => {
    assignments = [{ ...assignment, operator_notified_at: '2030-03-09T16:00:00Z' }]
    open()
    const section = await screen.findByRole('region', { name: 'Operador' })
    expect(within(section).getByText(/Confirmación enviada al operador el/)).toBeInTheDocument()
    expect(within(section).getByRole('link', { name: /Enviar otra vez/ })).toBeInTheDocument()
  })

  it('pasar a otro operador sin la plantilla aprobada: ofrece avisarles a mano a quienes la pierden', async () => {
    const user = userEvent.setup()
    assignments = []
    changeResult = { mode: 'alternative', notice: { gained: 0, lost: 2, manual: [{ name: 'Sara', phone: '+573161234567' }, { name: 'Oscar', phone: '+573151112233' }], message: 'Hola, te avisamos de Parasail Cartagena que la reserva de Caro Tres ya no la operan ustedes' } }
    open()
    const section = await screen.findByRole('region', { name: 'Operador' })
    expect(within(section).getByText('Capacidad habitual')).toBeInTheDocument()
    await user.click(within(section).getByRole('button', { name: /Operador alternativo/ }))
    await user.selectOptions(await screen.findByLabelText('Operador que presta el servicio'), VELAS)
    await user.type(screen.getByLabelText(/Valor a pagar al operador/), '220000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    const sara = await within(section).findByRole('link', { name: 'Avisarle a Sara' })
    expect(decodeURIComponent(sara.getAttribute('href')!)).toMatch(/wa\.me\/573161234567\?text=Hola, te avisamos .*ya no la operan ustedes/)
    expect(within(section).getByRole('link', { name: 'Avisarle a Oscar' })).toBeInTheDocument()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('muestra quién la opera, el valor, la utilidad y el motivo; y la devuelve a la capacidad habitual', async () => {
    const user = userEvent.setup()
    open()
    const section = await screen.findByRole('region', { name: 'Operador' })
    expect(within(section).getByText('Operador alterno')).toBeInTheDocument()
    expect(within(section).getByText('Lo opera').nextElementSibling).toHaveTextContent('Velas del Caribe')
    expect(within(section).getByText('Habitual').nextElementSibling).toHaveTextContent('Discovery')
    expect(within(section).getByText('Utilidad Parasail Cartagena').nextElementSibling).toHaveTextContent('140.000')
    expect(within(section).getByText('Motivo').nextElementSibling).toHaveTextContent('Operador habitual sin disponibilidad de cupos')

    await user.click(within(section).getByRole('button', { name: /Cambiar operador/ }))
    await user.click(await screen.findByRole('radio', { name: 'Volver a la capacidad habitual (Discovery)' }))
    await user.type(screen.getByLabelText('Motivo'), 'Discovery liberó cupo')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await vi.waitFor(() => expect(rpcs.find((r) => r.name === 'set_booking_fulfillment')?.body).toEqual({ p_booking: ID, p_data: { mode: 'regular', reason: 'Discovery liberó cupo' } }))
  })
})
