import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import BookingDetail from './pages/BookingDetail'
import { auditSummary, type AuditRow } from './audit'
import { peopleText } from './format'
import { ERRORS } from './labels'
import { PeopleFields } from './PeopleFields'
import type { Me } from './api'

/** Infantes (0 a 4 años): gratis y sin cupo. Venta manual, edición por el administrador y los lugares donde se ven. */

const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const booking = (over: Record<string, unknown> = {}) => ({
  id: ID, holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', holder_email: 'a@x.co', lodging: 'Hotel Sol', experience_id: 'cabalgata', date: '2026-11-07', slot_id: 'afternoon',
  adults: 2, children: 0, infants: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'paid', online_status: 'paid',
  total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 260000, refunded_cop: 0, net_paid_cop: 260000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-06T22:32:00Z', source: 'web',
  start_time: null,
  ...over,
})
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

describe('texto de personas con infantes', () => {
  it('los infantes se agregan al final; en 0 no se escriben', () => {
    expect(peopleText(2, 1, 1)).toBe('2 adultos · 1 niño · 1 infante')
    expect(peopleText(2, 0, 3)).toBe('2 adultos · 3 infantes')
    expect(peopleText(1, 0, 0)).toBe('1 adulto')
    expect(peopleText(2, 1)).toBe('2 adultos · 1 niño')
    expect(peopleText(2, 1, null)).toBe('2 adultos · 1 niño')
  })
  it('el error de la base tiene su mensaje en español', () => {
    expect(ERRORS.invalid_infants).toMatch(/infantes/)
  })
})

describe('contador: adultos (+12), niños (5-11) e infantes (0-4)', () => {
  const Harness = ({ start = { adults: 2, children: 1, infants: 0 }, disabled }: { start?: { adults: number; children: number; infants: number }; disabled?: boolean }) => {
    const [v, setV] = useState(start)
    return <PeopleFields adults={v.adults} children={v.children} infants={v.infants} onChange={setV} disabled={disabled} />
  }

  it('muestra las edades de la web y avisa que los infantes son gratis y sin cupo', () => {
    render(<Harness />)
    expect(screen.getByLabelText('Adultos (+12 años)')).toBeInTheDocument()
    expect(screen.getByLabelText('Niños (5-11 años)')).toBeInTheDocument()
    expect(screen.getByLabelText('Infantes (0-4 años)')).toBeInTheDocument()
    expect(screen.getByText('Gratis y sin cupo.')).toBeInTheDocument()
  })

  it('los infantes no suman al total que paga, que se muestra aparte', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByText('3 personas')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    expect(screen.getByLabelText('Infantes (0-4 años)')).toHaveValue('2')
    expect(screen.getByText('3 personas')).toBeInTheDocument() // sigue siendo 3: adultos + niños
    expect(screen.getByText('2 infantes')).toBeInTheDocument()
  })

  it('hasta 20 infantes y nunca menos de 0', async () => {
    const user = userEvent.setup()
    render(<Harness start={{ adults: 1, children: 0, infants: 19 }} />)
    expect(screen.getByRole('button', { name: 'Más infantes' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    expect(screen.getByLabelText('Infantes (0-4 años)')).toHaveValue('20')
    expect(screen.getByRole('button', { name: 'Más infantes' })).toBeDisabled()
    await user.clear(screen.getByLabelText('Infantes (0-4 años)'))
    expect(screen.getByLabelText('Infantes (0-4 años)')).toHaveValue('0')
    expect(screen.getByRole('button', { name: 'Menos infantes' })).toBeDisabled()
  })

  it('«bloqueado» frena adultos y niños (mueven dinero) pero no los infantes', () => {
    render(<Harness disabled />)
    expect(screen.getByRole('button', { name: 'Más adultos' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Más niños' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Más infantes' })).toBeEnabled()
  })
})

/** Panel abierto como asesor: `auth/me` da la sesión; `extra` atiende lo demás (productos, RPC…). */
function stubAdvisorApp(extra: (url: string, init: { method?: string; body?: string }) => Response | undefined) {
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'b1', role: 'advisor', full_name: 'Asesora', provider_id: null, provider_name: null } }), { status: 200 })
    return extra(u, init) ?? new Response('{}', { status: 200 })
  })
}

describe('Nueva venta con infantes', () => {
  let sent: Record<string, unknown>[]
  beforeEach(() => {
    sent = []
    window.location.hash = '#/admin/nueva-venta'
    stubAdvisorApp((u, init) => {
      if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      if (u.endsWith('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [], hotels: [] } }), { status: 200 })
      if (u.endsWith('rpc/create_manual_sale')) {
        sent.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, result: 'sale-1' }), { status: 200 })
      }
      return undefined
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText('Nombre'), 'Luis')
    await user.type(screen.getByLabelText('Apellido'), 'Gómez')
    await user.type(screen.getByLabelText(/Número de celular/), '3115550000')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), '__other')
    await user.type(screen.getByLabelText('Producto: escribe el nombre'), 'Tour Cabo de la Vela')
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-02-01')
    await user.type(screen.getByLabelText(/Precio por persona/), '200000')
  }

  it('2 adultos + 1 niño + 2 infantes: el valor es de 3 personas, los infantes van aparte y gratis', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    expect(screen.getByText('Valor de la venta').nextElementSibling).toHaveTextContent('600.000') // 3 × 200.000
    expect(screen.getByText(/2 infantes \(0-4 años\)/)).toBeInTheDocument()
    expect(screen.getByText('gratis')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(screen.getByText(/2 adultos · 1 niño · 2 infantes/)).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ p_pax: 3, p_adults: 2, p_children: 1, p_infants: 2, p_total: 600000 })
  })

  it('«Revisa antes de guardar»: cliente, producto, personas y la plata juntos encima del botón, que dice el valor', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByLabelText('Nombre')
    expect(screen.queryByRole('region', { name: 'Revisa antes de guardar' })).toBeNull() // sin producto, fecha ni valor no hay nada que revisar
    expect(screen.getByRole('button', { name: 'Guardar venta' })).toBeDisabled()
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    await user.type(screen.getByLabelText('Abonó (COP)'), '100000')
    const review = screen.getByRole('region', { name: 'Revisa antes de guardar' })
    expect(review).toHaveTextContent('Luis Gómez')
    expect(review).toHaveTextContent(/Tour Cabo de la Vela · 2 adultos · /)
    expect(within(review).getByText('Valor').nextElementSibling).toHaveTextContent('400.000')
    expect(within(review).getByText('Abonó').nextElementSibling).toHaveTextContent('100.000')
    expect(within(review).getByText('Por cobrar').nextElementSibling).toHaveTextContent('300.000')
    await user.click(screen.getByRole('button', { name: /^Guardar venta · \$\s?400\.000$/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ p_total: 400000, p_deposit: 100000 })
  })

  it('sin infantes la llamada NO lleva p_infants (igual que antes de esta función)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(sent[0]).not.toHaveProperty('p_infants')
    expect(sent[0]).toMatchObject({ p_pax: 1, p_adults: 1, p_children: 0 })
  })

  it('después de guardar, el formulario siguiente empieza con 0 infantes', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    await user.click(await screen.findByRole('button', { name: 'Registrar otra venta' }))
    expect(await screen.findByLabelText('Infantes (0-4 años)')).toHaveValue('0')
  })
})

describe('el administrador edita los infantes de una reserva', () => {
  let posts: { path: string; body: Record<string, unknown> }[]
  let current: Record<string, unknown>

  beforeEach(() => {
    posts = []
    current = booking()
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') {
        posts.push({ path: String(url).replace('/api/admin/', ''), body: JSON.parse(init.body ?? '{}') })
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      if (String(url).includes('users') || String(url).includes('providers')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      return new Response(JSON.stringify({ booking: current, payments: [], changes: [], audit: [] }), { status: 200 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const openDetail = () =>
    render(
      <AdminProvider me={ADMIN} signOut={() => undefined}>
        <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
      </AdminProvider>,
    )
  const openEdit = async () => {
    const user = userEvent.setup()
    openDetail()
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    await screen.findByLabelText(/^Infantes/)
    return user
  }
  const save = async (user: ReturnType<typeof userEvent.setup>, reason: string) => {
    await user.type(screen.getByLabelText(/Motivo del cambio/), reason)
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  }

  it('la ficha muestra los infantes junto a adultos y niños', async () => {
    current = booking({ adults: 2, children: 1, infants: 1 })
    openDetail()
    expect(await screen.findByText('2 adultos · 1 niño · 1 infante')).toBeInTheDocument()
  })

  it('una reserva anterior (sin la columna) se sigue viendo sin infantes', async () => {
    current = booking({ infants: undefined })
    openDetail()
    expect(await screen.findByText('2 adultos')).toBeInTheDocument()
  })

  it('agrega infantes: viaja SOLO infants (ni precio ni adultos ni niños)', async () => {
    const user = await openEdit()
    expect(screen.getByLabelText(/^Infantes/)).toHaveValue('0')
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    await save(user, 'Llegan con dos bebés')
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'rpc/admin_update_booking', body: { p_id: ID, p_patch: { infants: 2 }, p_reason: 'Llegan con dos bebés' } })
  })

  it('cambiar solo los infantes NO abre el precio de una compra de la web ni propone otro valor', async () => {
    const user = await openEdit()
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    expect(screen.getByLabelText(/Precio total/)).toBeDisabled()
    expect(screen.getByLabelText(/Precio total/)).toHaveValue('260000')
    expect(screen.queryByText(/saldo por cobrar/)).not.toBeInTheDocument()
  })

  it('adultos e infantes en el mismo cambio: el precio sigue a los adultos y los infantes viajan aparte', async () => {
    current = booking({ source: 'manual', slot_id: 'manual', experience_id: 'otro', plan_name: 'Tour', start_time: '09:00', sale_channel: 'whatsapp', total_cop: 300000, payable_cop: 300000, net_paid_cop: 300000 })
    const user = await openEdit()
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    expect(screen.getByLabelText(/Precio total/)).toHaveValue('450000') // 150.000 por persona × 3 (el infante no cuenta)
    await save(user, 'Suma un adulto y un bebé')
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { adults: 3, infants: 1, total_cop: 450000 }, p_reason: 'Suma un adulto y un bebé' })
  })

  it('con la comisión liquidada, adultos y niños quedan bloqueados pero los infantes se pueden corregir', async () => {
    current = booking({ commission_status: 'in_settlement', provider_id: 'p1', provider_name: 'Caballos' })
    const user = await openEdit()
    expect(screen.getByRole('button', { name: 'Más adultos' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Más infantes' }))
    await save(user, 'Corrige el registro')
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { infants: 1 }, p_reason: 'Corrige el registro' })
  })

  it('el historial muestra «Infantes: 0 → 2»', () => {
    const r: AuditRow = {
      id: 1, at: '2026-11-06T12:00:00Z', actor_id: 'u1', actor_id_name: 'Jaider', actor_role: 'admin', action: 'update', table_name: 'bookings', record_id: ID,
      old_values: { infants: 0 }, new_values: { infants: 2 }, reason: 'Llegan con bebés',
    }
    expect(auditSummary(r, 'cabalgata').changes).toEqual(['Infantes: 0 → 2'])
  })
})

describe('Operación (asesores y proveedores) muestra los infantes', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('«2 pasajeros (1 niño) · + 2 infantes (0-4 años, sin cupo)»', async () => {
    window.location.hash = '#/admin/operacion'
    const row = {
      id: 'r1', date: '2030-01-15', slot_id: 'manual', experience_id: 'otro', pax: 3, adults: 2, children: 1, infants: 2, holder_name: 'Ana Pérez', holder_phone: null, lodging: null, provider_name: null,
      payable_cop: null, paid_cop: null, balance_due_cop: null, booking_status: 'confirmed', attendance_status: 'pending', notes: null, original_date: null, reschedule_count: 0, pending_changes: 0,
    }
    stubAdvisorApp((u) => (u.includes('ops-bookings') ? new Response(JSON.stringify({ rows: [row], total: 1, page: 1, size: 20 }), { status: 200 }) : undefined))
    render(<AdminApp />)
    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument()
    expect(screen.getByText(/\+ 2 infantes \(0-4 años, sin cupo\)/)).toBeInTheDocument()
    expect(screen.getByText('3 pasajeros')).toBeInTheDocument()
  })
})
