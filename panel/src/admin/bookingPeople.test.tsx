import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import BookingDetail from './pages/BookingDetail'
import { auditSummary, type AuditRow } from './audit'
import { money, peopleText } from './format'
import { PeopleFields } from './PeopleFields'
import type { Me } from './api'

/** Adultos y niños: venta manual (Nueva venta) y edición del número de personas por el administrador. */

const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const booking = (over: Record<string, unknown> = {}) => ({
  id: ID, holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', holder_email: 'a@x.co', lodging: 'Hotel Sol', experience_id: 'cabalgata', date: '2026-11-07', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'paid', online_status: 'paid',
  total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 260000, refunded_cop: 0, net_paid_cop: 260000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-06T22:32:00Z', source: 'web',
  start_time: null,
  ...over,
})
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

describe('texto de personas', () => {
  it('singular, plural y sin niños', () => {
    expect(peopleText(1, 0)).toBe('1 adulto')
    expect(peopleText(2, 0)).toBe('2 adultos')
    expect(peopleText(2, 1)).toBe('2 adultos · 1 niño')
    expect(peopleText(1, 3)).toBe('1 adulto · 3 niños')
    expect(peopleText(undefined, null)).toBe('0 adultos')
  })
})

describe('contador de adultos y niños', () => {
  const Harness = ({ start = { adults: 1, children: 0, infants: 0 } }: { start?: { adults: number; children: number; infants: number } }) => {
    const [v, setV] = useState(start)
    return <PeopleFields adults={v.adults} children={v.children} infants={v.infants} onChange={setV} />
  }

  it('siempre hay al menos 1 adulto; los niños pueden ser 0; el total se muestra', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Menos adultos' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Menos niños' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    expect(screen.getByLabelText(/^Adultos/)).toHaveValue('2')
    expect(screen.getByLabelText(/^Niños/)).toHaveValue('2')
    expect(screen.getByText('4 personas')).toBeInTheDocument()
    await user.clear(screen.getByLabelText(/^Adultos/))
    expect(screen.getByLabelText(/^Adultos/)).toHaveValue('1') // nunca baja de 1
  })

  it('no pasa de 200 personas entre adultos y niños', async () => {
    const user = userEvent.setup()
    render(<Harness start={{ adults: 150, children: 50, infants: 0 }} />)
    expect(screen.getByRole('button', { name: 'Más adultos' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Más niños' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Menos niños' }))
    expect(screen.getByRole('button', { name: 'Más adultos' })).toBeEnabled()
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

describe('Nueva venta: adultos y niños', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('el valor se calcula con adultos + niños y la RPC recibe cada número y el total', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const sent: Record<string, unknown>[] = []
    const prod = { id: '11111111-1111-1111-1111-111111111111', name: 'Cabalgata', price_cop: 130000, duration_min: 60, times: [], experience_id: 'cabalgata', active: true }
    stubAdvisorApp((u, init) => {
      if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: [prod], total: 1, page: 1, size: 100 }), { status: 200 })
      if (u.endsWith('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [], hotels: [] } }), { status: 200 })
      if (u.endsWith('rpc/create_manual_sale')) {
        sent.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, result: 'sale-1' }), { status: 200 })
      }
      return undefined
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText('Apellido'), 'Pérez')
    await user.type(screen.getByLabelText(/Número de celular/), '3001234567')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), prod.id)
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-01-15')
    await user.click(screen.getByRole('button', { name: 'Más adultos' })) // 2 adultos
    await user.click(screen.getByRole('button', { name: 'Más niños' })) // 1 niño
    expect(screen.getByText('Valor de la venta').nextElementSibling).toHaveTextContent('390.000') // 3 personas × 130.000
    expect(screen.getByText(/3 personas \(2 adultos · 1 niño\)/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(screen.getByText(/2 adultos · 1 niño/)).toBeInTheDocument() // también en la pantalla de confirmación
    expect(sent[0]).toMatchObject({ p_pax: 3, p_adults: 2, p_children: 1, p_total: 390000 })
  })

  it('sin niños manda 1 adulto y 0 niños por defecto', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const sent: Record<string, unknown>[] = []
    stubAdvisorApp((u, init) => {
      if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      if (u.endsWith('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [], hotels: [] } }), { status: 200 })
      if (u.endsWith('rpc/create_manual_sale')) {
        sent.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, result: 'sale-2' }), { status: 200 })
      }
      return undefined
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Luis')
    await user.type(screen.getByLabelText('Apellido'), 'Gómez')
    await user.type(screen.getByLabelText(/Número de celular/), '3115550000')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), '__other')
    await user.type(screen.getByLabelText('Producto: escribe el nombre'), 'Tour Cabo de la Vela')
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-02-01')
    await user.type(screen.getByLabelText(/Precio por persona/), '200000')
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ p_pax: 1, p_adults: 1, p_children: 0, p_total: 200000 })
  })
})

describe('el administrador edita las personas de una reserva', () => {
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

  const openEdit = async (me: Me = ADMIN) => {
    const user = userEvent.setup()
    render(
      <AdminProvider me={me} signOut={() => undefined}>
        <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
      </AdminProvider>,
    )
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    await screen.findByLabelText(/^Adultos/)
    return user
  }

  it('la ficha muestra adultos y niños con el mismo texto', async () => {
    current = booking({ adults: 2, children: 1, pax: 3 })
    render(
      <AdminProvider me={ADMIN} signOut={() => undefined}>
        <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
      </AdminProvider>,
    )
    expect(await screen.findByText('2 adultos · 1 niño')).toBeInTheDocument()
  })

  it('venta manual: al sumar personas se propone el mismo valor por persona y viaja solo lo que cambió', async () => {
    current = booking({ source: 'manual', slot_id: 'manual', experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', start_time: '09:00', sale_channel: 'whatsapp', adults: 2, children: 0, pax: 2, total_cop: 300000, payable_cop: 300000, net_paid_cop: 100000, balance_due_cop: 200000, payment_status: 'partial' })
    const user = await openEdit()
    expect(screen.getByLabelText(/^Adultos/)).toHaveValue('2')
    expect(screen.getByLabelText(/^Niños/)).toHaveValue('0')
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    expect(screen.getByLabelText(/Precio total/)).toHaveValue('600000') // 150.000 por persona × 4
    expect(screen.getByText(/Antes: 2 adultos\./)).toBeInTheDocument()
    expect(screen.getByText(/saldo por cobrar de/)).toHaveTextContent('500.000') // 600.000 − 100.000 pagados
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Llegan dos niños más')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'rpc/admin_update_booking', body: { p_id: ID, p_patch: { children: 2, total_cop: 600000 }, p_reason: 'Llegan dos niños más' } })
  })

  it('si el administrador escribe el precio a mano, ya no se recalcula', async () => {
    current = booking({ source: 'manual', slot_id: 'manual', experience_id: 'otro', plan_name: 'Tour', start_time: '09:00', sale_channel: 'call', total_cop: 300000, payable_cop: 300000 })
    const user = await openEdit()
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    const total = screen.getByLabelText(/Precio total/)
    await user.clear(total)
    await user.type(total, '420000') // los niños pagan menos
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    expect(total).toHaveValue('420000')
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Dos niños con tarifa especial')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { children: 2, total_cop: 420000 }, p_reason: 'Dos niños con tarifa especial' })
  })

  it('reserva de la web: el precio sigue fijo mientras no cambien las personas; al cambiarlas se puede ajustar el total (pero no el descuento)', async () => {
    const user = await openEdit()
    expect(screen.getByLabelText(/Precio total/)).toBeDisabled()
    expect(screen.getByLabelText('Descuento (COP)')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    expect(screen.getByLabelText(/Precio total/)).toBeEnabled()
    expect(screen.getByLabelText(/Precio total/)).toHaveValue('390000')
    expect(screen.getByLabelText('Descuento (COP)')).toBeDisabled()
    // Vuelve al número original: el precio vuelve a ser el pagado y se bloquea otra vez.
    await user.click(screen.getByRole('button', { name: 'Menos adultos' }))
    expect(screen.getByLabelText(/Precio total/)).toHaveValue('260000')
    expect(screen.getByLabelText(/Precio total/)).toBeDisabled()
  })

  it('reserva de la web: avisa el saldo por cobrar y guarda adultos, niños y total juntos', async () => {
    const user = await openEdit()
    await user.click(screen.getByRole('button', { name: 'Más niños' }))
    expect(screen.getByText(/saldo por cobrar de/)).toHaveTextContent('130.000')
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Suman un niño')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { children: 1, total_cop: 390000 }, p_reason: 'Suman un niño' })
  })

  it('si se quita a alguien y ya se pagó más que el valor nuevo, avisa que hay que devolver', async () => {
    current = booking({ adults: 3, children: 0, pax: 3, total_cop: 390000, payable_cop: 390000, net_paid_cop: 390000 })
    const user = await openEdit()
    await user.click(screen.getByRole('button', { name: 'Menos adultos' }))
    expect(screen.getByText(/registra el reembolso después de guardar/)).toBeInTheDocument()
  })

  it('sin cambios no manda nada, aunque se abran y cierren los contadores', async () => {
    const user = await openEdit()
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    await user.click(screen.getByRole('button', { name: 'Menos adultos' }))
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Nada')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(await screen.findByText('No hay cambios para guardar.')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it('con la comisión ya liquidada no se pueden cambiar las personas', async () => {
    current = booking({ commission_status: 'in_settlement', provider_id: 'p1', provider_name: 'Caballos' })
    await openEdit()
    expect(screen.getByRole('button', { name: 'Más adultos' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Más niños' })).toBeDisabled()
    expect(screen.getByText(/no se puede cambiar proveedor, personas, precio ni descuento/)).toBeInTheDocument()
  })
})

describe('historial de modificaciones', () => {
  it('el cambio de personas se lee «Adultos: 2 → 3» y «Niños: 0 → 1»', () => {
    const r: AuditRow = {
      id: 1, at: '2026-11-06T12:00:00Z', actor_id: 'u1', actor_id_name: 'Jaider', actor_role: 'admin', action: 'update', table_name: 'bookings', record_id: ID,
      old_values: { adults: 2, children: 0, total_cop: 260000 }, new_values: { adults: 3, children: 1, total_cop: 390000 }, reason: 'Suman gente',
    }
    expect(auditSummary(r, 'cabalgata').changes).toEqual(['Adultos: 2 → 3', 'Niños: 0 → 1', `Precio total: ${money(260000)} → ${money(390000)}`])
  })
})
