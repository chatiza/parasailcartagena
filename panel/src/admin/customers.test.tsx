import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { customerFill } from './customers/model'

/** Directorio de clientes: se busca al vender y cotizar, avisa si el celular ya es de alguien, pantalla Clientes y búsqueda rápida. */

const today = todayIso()
const ANA_ID = 'aaaaaaaa-1111-4111-8111-111111111111'
const EVA_ID = 'eeeeeeee-2222-4222-8222-222222222222'
const ANA = {
  id: ANA_ID, name: 'Ana María Pérez', phone: '+573001112233', phone_key: '3001112233', email: 'ana@correo.co', hotel: 'Hotel Sol',
  first_seen_at: '2026-10-01T15:00:00Z', last_seen_at: '2026-11-10T15:00:00Z', purchases: 2, spent_cop: 380000, last_purchase_date: addDays(today, 5),
  last_plan_name: 'Cabalgata', last_experience_id: 'cabalgata', open_quotes: 1, open_prospects: 0,
}
const EVA = { ...ANA, id: EVA_ID, name: 'Eva Ruiz', phone: '3209998877', phone_key: '3209998877', email: null, hotel: null, purchases: 0, spent_cop: null, last_purchase_date: null, last_plan_name: null, last_experience_id: null, open_quotes: 0, open_prospects: 1 }
const DETAIL = {
  customer: ANA,
  bookings: [
    { id: 'b1', created_at: '2026-11-10T15:00:00Z', date: addDays(today, 5), start_time: '17:00', experience_id: 'cabalgata', plan_name: 'Cabalgata', adults: 2, children: 0, infants: 0, booking_status: 'confirmed', status: 'paid', sale_channel: 'whatsapp', payable_cop: 260000, is_sale: true },
    { id: 'b2', created_at: '2026-11-01T15:00:00Z', date: addDays(today, 3), start_time: null, experience_id: 'velero', plan_name: null, adults: 1, children: 0, infants: 0, booking_status: 'cancelled', status: 'paid', sale_channel: 'call', payable_cop: 150000, is_sale: false },
  ],
  quotes: [{ id: 'q1', number: 7, status: 'open', total_cop: 520000, created_at: '2026-11-09T15:00:00Z', sent_at: '2026-11-09T15:01:00Z', first_viewed_at: null, views: 0, valid_until: addDays(today, 4), online_paid_cop: null }],
  prospects: [{ id: 'p1', status: 'won', plan: 'Cabalgata', plan_date: addDays(today, 5), pax: 2, followup_date: today, created_at: '2026-10-01T15:00:00Z', closed_at: '2026-11-10T15:00:00Z' }],
  leads: [],
}

let calls: string[]
let role: 'admin' | 'advisor'
let deleteReply: { status: number; body: unknown }
const posts: { url: string; body: Record<string, unknown> }[] = []
beforeEach(() => {
  calls = []
  role = 'advisor'
  deleteReply = { status: 200, body: { ok: true, result: { quotes: 1, prospects: 1, leads: 0 } } }
  posts.length = 0
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push(u)
    if (init.method === 'POST') posts.push({ url: u, body: init.body ? JSON.parse(init.body) : {} })
    if (u.endsWith('rpc/admin_delete_customer')) return new Response(JSON.stringify(deleteReply.body), { status: deleteReply.status })
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    const page = (rows: unknown[]) => ok({ rows, total: rows.length, page: 1, size: 25 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Asesor Uno', provider_id: null, provider_name: null } })
    if (u.includes(`/customers/${ANA_ID}`)) return ok(DETAIL)
    if (u.includes('/customers?')) {
      const p = new URL(u, 'http://x').searchParams
      if (p.get('phone')) return page([ANA, EVA].filter((c) => c.phone_key === p.get('phone')))
      const q = (p.get('q') ?? '').toLowerCase()
      return page(q ? [ANA, EVA].filter((c) => c.name.toLowerCase().includes(q)) : [ANA, EVA])
    }
    if (u.includes('/quotes?')) return page([{ id: 'q9', number: 9, status: 'open', channel: 'whatsapp', first_name: 'Ana María', last_name: 'Pérez', phone: '300 111 2233', valid_until: addDays(today, 3), total_cop: 260000, deposit_cop: 0, created_by: 'u1', created_by_name: 'Asesor Uno', created_at: '2026-11-19T15:00:00Z', sent_at: null, items: [] }])
    if (u.includes('/sale-products')) return page([{ id: 'prod-cab', name: 'Cabalgata', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'cabalgata', active: true }])
    if (u.endsWith('rpc/sale_plan_names')) return ok({ ok: true, result: { plans: [], hotels: [] } })
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    return page([])
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('buscar un cliente al vender', () => {
  it('«Buscar cliente» llena nombre, apellido, celular y hotel', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Buscar cliente (opcional)'), 'ana')
    const results = await screen.findByRole('region', { name: 'Clientes encontrados' })
    expect(await within(results).findByText(/2 compras · última: Cabalgata/)).toBeInTheDocument()
    await user.click(within(results).getByRole('button', { name: 'Usar los datos de Ana María Pérez' }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText('Apellido')).toHaveValue('María Pérez')
    expect(screen.getByLabelText(/Número de celular/)).toHaveValue('3001112233')
    expect(screen.getByLabelText('Hotel o alojamiento del cliente')).toHaveValue('Hotel Sol')
    // Con el celular de un cliente que ya existe, lo dice (y no ofrece reemplazar: es el mismo nombre).
    expect(await screen.findByRole('status', { name: 'Cliente registrado' })).toHaveTextContent('Cliente que vuelve · 2 compras')
  })

  it('al escribir un celular que ya es de alguien: «Usar sus datos»', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText(/Número de celular/), '320 999 8877')
    const hint = await screen.findByRole('status', { name: 'Cliente registrado' })
    expect(hint).toHaveTextContent('Este celular ya es de Eva Ruiz')
    await user.click(within(hint).getByRole('button', { name: 'Usar sus datos' }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Eva')
    expect(screen.getByLabelText('Apellido')).toHaveValue('Ruiz')
    expect(calls.some((c) => c.includes('/customers?') && c.includes('phone=3209998877'))).toBe(true)
  })

  it('en Cotizar también, con el correo', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Buscar cliente (opcional)'), 'ana')
    await user.click(await screen.findByRole('button', { name: 'Usar los datos de Ana María Pérez' }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText('Apellido (opcional)')).toHaveValue('María Pérez')
    expect(screen.getByLabelText('Correo (opcional)')).toHaveValue('ana@correo.co')
  })

  it('si nadie coincide, se escribe a mano', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Buscar cliente (opcional)'), 'zoe')
    expect(await screen.findByText(/Nadie con «zoe»/)).toBeInTheDocument()
  })
})

describe('pantalla Clientes', () => {
  it('lista los clientes con sus compras y abre la ficha con su historial', async () => {
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect((await screen.findAllByText('Ana María Pérez')).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/2 compras/).length).toBeGreaterThan(0)
    await user.click(screen.getAllByText('Eva Ruiz')[0]!)
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/clientes/${EVA_ID}`))
  })

  it('la ficha muestra reservas, cotizaciones y potenciales, y «Registrar venta» abre el formulario lleno', async () => {
    window.location.hash = `#/admin/clientes/${ANA_ID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('region', { name: 'Reservas' })).toHaveTextContent('Confirmada')
    expect(within(dialog).getByRole('region', { name: 'Reservas' })).toHaveTextContent('Cancelada')
    expect(within(dialog).getByRole('region', { name: 'Cotizaciones' })).toHaveTextContent('COT-0007 · enviada, sin abrir')
    expect(within(dialog).getByRole('region', { name: 'Potenciales (Superchat)' })).toHaveTextContent('Vendido')
    await user.click(within(dialog).getByRole('button', { name: /Registrar venta/ }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/nueva-venta'))
    expect(await screen.findByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText(/Número de celular/)).toHaveValue('3001112233')
    expect(screen.getByLabelText('Hotel o alojamiento del cliente')).toHaveValue('Hotel Sol')
  })

  it('«Cotizar» desde la ficha llena la cotización', async () => {
    window.location.hash = `#/admin/clientes/${ANA_ID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    const dialog = await screen.findByRole('dialog')
    await user.click(await within(dialog).findByRole('button', { name: /Cotizar/ }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/nueva-venta/cotizar'))
    expect(await screen.findByLabelText('Correo (opcional)')).toHaveValue('ana@correo.co')
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
  })
})

describe('búsqueda rápida (Ctrl K)', () => {
  it('encuentra al cliente y abre su ficha en el panel lateral, sin cambiar de pantalla', async () => {
    window.location.hash = '#/admin/potenciales'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Buscar (Ctrl K)' }))
    await user.type(screen.getByRole('combobox', { name: 'Buscar reserva, cotización, cliente o pantalla' }), 'ana')
    const opt = await screen.findByRole('option', { name: /^Ana María Pérez/ })
    expect(within(screen.getByRole('dialog', { name: 'Búsqueda rápida' })).getByText('Clientes')).toBeInTheDocument()
    await user.click(opt)
    // La ficha se abre en el panel lateral, sin salir de la pantalla en la que se estaba.
    expect(await screen.findByRole('dialog', { name: 'Ana María Pérez' })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/admin/potenciales')
  })
})

describe('datos de la ficha → formulario', () => {
  it('separa el nombre y deja el celular colombiano sin +57', () => {
    expect(customerFill(ANA)).toEqual({ first: 'Ana', last: 'María Pérez', phone: '3001112233', email: 'ana@correo.co', hotel: 'Hotel Sol', stayUntil: '' })
    expect(customerFill({ name: '', phone: '+15551234567', email: null, hotel: null })).toEqual({ first: '', last: '', phone: '+15551234567', email: '', hotel: '', stayUntil: '' })
  })
})

describe('ficha del cliente desde cualquier pantalla', () => {
  it('tocar el nombre en Cotizaciones abre su ficha en el panel lateral (buscada por el celular), sin cambiar de pantalla', async () => {
    window.location.hash = '#/admin/cotizaciones'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click((await screen.findAllByRole('button', { name: 'Ana María Pérez' }))[0]!)
    const ficha = await screen.findByRole('dialog', { name: 'Ana María Pérez' })
    // El celular se busca en el directorio (sus últimos 10 dígitos) y se abre la ficha completa, con su historial.
    expect(calls.some((c) => c.includes('/customers?') && c.includes('phone=3001112233'))).toBe(true)
    expect(await within(ficha).findByRole('region', { name: 'Reservas' })).toBeInTheDocument()
    expect(within(ficha).getByRole('button', { name: /Registrar venta/ })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/admin/cotizaciones')
    // Escape la cierra y se sigue en la misma pantalla.
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ana María Pérez' })).not.toBeInTheDocument())
  })
})

describe('eliminar un cliente', () => {
  it('el asesor no ve «Eliminar cliente»', async () => {
    window.location.hash = `#/admin/clientes/${ANA_ID}`
    render(<AdminApp />)
    const ficha = await screen.findByRole('dialog', { name: 'Ana María Pérez' })
    await within(ficha).findByRole('region', { name: 'Reservas' })
    expect(within(ficha).queryByRole('button', { name: /Eliminar cliente/ })).not.toBeInTheDocument()
  })

  it('el administrador lo elimina con motivo y escribiendo ELIMINAR', async () => {
    role = 'admin'
    window.location.hash = `#/admin/clientes/${ANA_ID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    const ficha = await screen.findByRole('dialog', { name: 'Ana María Pérez' })
    await user.click(await within(ficha).findByRole('button', { name: /Eliminar cliente/ }))
    const modal = await screen.findByRole('dialog', { name: 'Eliminar cliente' })
    const go = within(modal).getByRole('button', { name: 'Eliminar definitivamente' })
    expect(go).toBeDisabled()
    await user.type(within(modal).getByLabelText('Motivo'), 'Cliente de prueba')
    await user.type(within(modal).getByLabelText('Escribe ELIMINAR para confirmar'), 'ELIMINAR')
    await user.click(go)
    await waitFor(() => expect(posts.find((p) => p.url.endsWith('rpc/admin_delete_customer'))?.body).toEqual({ p_id: ANA_ID, p_reason: 'Cliente de prueba', p_confirm: 'ELIMINAR' }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/clientes'))
  })

  it('con ventas reales no se deja eliminar y lo explica', async () => {
    role = 'admin'
    deleteReply = { status: 400, body: { error: 'customer_has_sales' } }
    window.location.hash = `#/admin/clientes/${ANA_ID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    const ficha = await screen.findByRole('dialog', { name: 'Ana María Pérez' })
    await user.click(await within(ficha).findByRole('button', { name: /Eliminar cliente/ }))
    const modal = await screen.findByRole('dialog', { name: 'Eliminar cliente' })
    await user.type(within(modal).getByLabelText('Motivo'), 'Número equivocado')
    await user.type(within(modal).getByLabelText('Escribe ELIMINAR para confirmar'), 'ELIMINAR')
    await user.click(within(modal).getByRole('button', { name: 'Eliminar definitivamente' }))
    expect((await within(modal).findAllByText(/tiene ventas reales/)).length).toBeGreaterThan(0)
  })
})
