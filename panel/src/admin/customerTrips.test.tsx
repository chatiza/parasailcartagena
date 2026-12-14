import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { customerFill } from './customers/model'
import { pickDate } from '../test/pickDate'

/** Venta cruzada y recompra (parte A): grupos de clientes, campaña con un grupo, estadía en la ficha y «Se va de Cartagena» al vender. */

const today = todayIso()
const EVA_ID = 'eeeeeeee-2222-4222-8222-222222222222'
const EVA = {
  id: EVA_ID, name: 'Eva Ruiz', phone: '+573209998877', phone_key: '3209998877', email: null, hotel: 'Hostal Mar', first_seen_at: '2026-11-01T15:00:00Z', last_seen_at: '2026-11-17T15:00:00Z',
  purchases: 1, spent_cop: 130000, last_purchase_date: addDays(today, -1), last_plan_name: 'Cabalgata', last_experience_id: 'cabalgata', open_quotes: 0, open_prospects: 0,
  stay_from: addDays(today, -1), stay_until: addDays(today, 3), upcoming_purchases: 0, expired_quotes: 0, segments: ['en_isla', 'en_isla_sin_plan'],
}
const COUNTS = { en_isla_sin_plan: 1, en_isla: 2, llegan_sin_comprar: 3, cotizacion_vencida: 1, recompra: 4, sin_compra: 9 }

let calls: { url: string; body?: Record<string, unknown> }[]
let role: 'admin' | 'advisor'
beforeEach(() => {
  calls = []
  role = 'admin'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    const page = (rows: unknown[]) => ok({ rows, total: rows.length, page: 1, size: 25 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Equipo', provider_id: null, provider_name: null } })
    if (u.includes('/customer-segments')) return ok({ counts: COUNTS })
    if (u.includes(`/customers/${EVA_ID}`)) return ok({ customer: EVA, bookings: [], quotes: [], prospects: [], leads: [] })
    if (u.includes('/customers?')) return page([EVA])
    if (u.includes('/campaign-templates')) return ok({ templates: [] })
    if (u.includes('/campaign-contacts')) return ok({ rows: [], total: 0, page: 1, size: 50, facets: { total: 1, consent: { unknown: 1 }, optouts: 0, cities: [], types: [], statuses: [], tags: [{ label: 'Directorio', n: 1 }, { label: 'Ya compró', n: 1 }], imports: [], extra: ['Última experiencia', 'Hotel'] } })
    if (u.endsWith('/api/admin/campaigns')) {
      return ok({ campaigns: [], settings: { enabled: false, daily_cap: 300, monthly_cap: 10000, per_minute: 30, from_hour: 9, to_hour: 19, weekdays: [1, 2, 3, 4, 5, 6], min_days_between: 7 }, usage: { today: 0, month: 0, month_delivered: 0, day: today }, ready: { superchat: true, site: true, cron: true, hook: { connected: true, since: null } } })
    }
    if (u.includes('/sale-products')) return page([{ id: 'prod-cab', name: 'Cabalgata', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'cabalgata', active: true }])
    if (u.endsWith('rpc/create_manual_sale')) return ok({ ok: true, result: 'sale-1' })
    if (u.endsWith('rpc/sale_plan_names')) return ok({ ok: true, result: { plans: [], hotels: [] } })
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    return page([])
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('grupos de clientes', () => {
  it('muestra cuántos hay en cada grupo y filtra la lista al tocar uno', async () => {
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    const bar = await screen.findByRole('group', { name: 'Grupos de clientes' })
    const chip = await within(bar).findByRole('button', { name: /En Cartagena sin plan\s*1/ })
    expect(within(bar).getByRole('button', { name: /Nunca han comprado\s*9/ })).toBeInTheDocument()
    await user.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(calls.some((c) => c.url.includes('/customers?') && c.url.includes('segment=en_isla_sin_plan'))).toBe(true))
    expect(screen.getByText(/Están en Cartagena y no tienen otra actividad comprada/)).toBeInTheDocument()
    expect(screen.getAllByText(/se va el/).length).toBeGreaterThan(0)
  })

  it('el administrador arma una campaña con el grupo: llega a Campañas con los filtros y el nombre puestos', async () => {
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /En Cartagena sin plan/ }))
    await user.click(screen.getByRole('button', { name: /Crear campaña de WhatsApp con este grupo/ }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/campanas/nueva'))
    expect(await screen.findByText(/Grupo del directorio de clientes:/)).toHaveTextContent('En Cartagena sin plan')
    expect(screen.getByRole('radio', { name: 'Ya llegaron' })).toBeChecked()
    expect(screen.getByRole('button', { name: /Directorio/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('checkbox', { name: /No escribirle a quien ya tiene una actividad comprada/ })).toBeChecked()
  })

  it('el asesor ve los grupos pero no arma campañas', async () => {
    role = 'advisor'
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /En Cartagena sin plan/ }))
    expect(await screen.findByText(/Están en Cartagena y no tienen otra actividad comprada/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Crear campaña/ })).toBeNull()
  })
})

describe('estadía en Cartagena', () => {
  it('la ficha muestra la estadía y los grupos, y se corrige ahí mismo', async () => {
    window.location.hash = `#/admin/clientes/${EVA_ID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText(/Llega el .* · se va el/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Grupos del cliente')).toHaveTextContent('En Cartagena sin plan')
    await user.click(within(dialog).getByRole('button', { name: 'Cambiar' }))
    pickDate(within(dialog).getByLabelText('Se va'), addDays(today, 5))
    await user.click(within(dialog).getByRole('button', { name: /Guardar estadía/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_customer_stay'))?.body).toEqual({ p_phone: '+573209998877', p_from: addDays(today, -1), p_until: addDays(today, 5) }))
  })

  it('«Se va de Cartagena» al vender: va a la ficha del cliente después de guardar', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Eva')
    await user.type(screen.getByLabelText('Apellido'), 'Ruiz')
    await user.type(screen.getByLabelText(/Número de celular/), '3209998877')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), 'prod-cab')
    // La salida primero y después una actividad más tarde: avisa y no deja guardar hasta corregirla.
    pickDate(screen.getByLabelText('Se va de Cartagena (opcional)'), addDays(today, 3))
    pickDate(screen.getByLabelText('Fecha de la actividad'), addDays(today, 5))
    expect(screen.getByRole('alert')).toHaveTextContent('Se va antes de la actividad')
    expect(screen.getByRole('button', { name: /^Guardar venta/ })).toBeDisabled()
    pickDate(screen.getByLabelText('Se va de Cartagena (opcional)'), addDays(today, 6))
    expect(screen.queryByText(/Se va antes de la actividad/)).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    const order = calls.map((c) => c.url).filter((u) => u.includes('/rpc/create_manual_sale') || u.includes('/rpc/set_customer_stay'))
    expect(order).toEqual([expect.stringContaining('create_manual_sale'), expect.stringContaining('set_customer_stay')])
    expect(calls.find((c) => c.url.endsWith('rpc/set_customer_stay'))?.body).toEqual({ p_phone: '3209998877', p_until: addDays(today, 6) })
  })

  it('sin «Se va de Cartagena» no se llama nada extra', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Eva')
    await user.type(screen.getByLabelText('Apellido'), 'Ruiz')
    await user.type(screen.getByLabelText(/Número de celular/), '3209998877')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), 'prod-cab')
    pickDate(screen.getByLabelText('Fecha de la actividad'), addDays(today, 2))
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(calls.some((c) => c.url.endsWith('rpc/set_customer_stay'))).toBe(false)
  })

  it('de la ficha al formulario: la salida solo si aún no pasó', () => {
    expect(customerFill({ ...EVA }).stayUntil).toBe(addDays(today, 3))
    expect(customerFill({ ...EVA, stay_until: addDays(today, -2) }).stayUntil).toBe('')
  })
})
