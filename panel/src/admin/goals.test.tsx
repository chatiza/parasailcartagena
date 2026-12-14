import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { monthOptions, paceTone, progress, type TeamMonthData } from './pages/Goals'

/** Resumen → Metas: metas por asesor, avance, puesto, comisiones, cierre y pago (administrador) y «Tu mes» (asesor). */

const LAURA = 'b0000000-0000-4000-8000-000000000002'
const PEDRO = 'b0000000-0000-4000-8000-000000000003'
const PROD = 'p0000000-0000-4000-8000-000000000001'
const row = (over: Record<string, unknown> = {}) => ({
  advisor_id: LAURA, name: 'Laura Asesora', goal_cop: 1_000_000, sales_count: 2, sales_cop: 540_000, commission_cop: 48_800, projection_cop: 900_000, rank: 1, paid_at: null, ...over,
})
const sale = (over: Record<string, unknown> = {}) => ({ booking_id: 'bk1', sold_at: '2026-11-10T15:00:00Z', holder_name: 'Ana Ruiz', plan: 'Cabalgata', date: '2026-11-20', net: 260_000, percent: '8.00', commission: 20_800, ...over })
const ADMIN = (over: Partial<TeamMonthData> = {}): TeamMonthData => ({
  month: '2026-11-01', closed: false, days_elapsed: 18, days_total: 30, can_close: false, team_size: 2, me: null, sales: [],
  team: [row(), row({ advisor_id: PEDRO, name: 'Pedro Asesor', goal_cop: 500_000, sales_count: 1, sales_cop: 130_000, commission_cop: 10_400, projection_cop: 216_667, rank: 2 })] as never,
  settings: { default_percent: '5.00', rates: [{ advisor_id: null, advisor_name: null, product_id: PROD, product_name: 'Cabalgata', percent: '8.00' }] },
  ...over,
})

let role: 'admin' | 'advisor'
let data: TeamMonthData
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
beforeEach(() => {
  role = 'admin'
  data = ADMIN()
  calls = []
  window.location.hash = '#/admin/metas'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: role === 'admin' ? 'a1' : LAURA, role, full_name: 'Equipo', provider_id: null, provider_name: null } })
    if (u.includes('/admin/team-month') && u.includes('user=')) return ok({ ...data, sales: [sale(), sale({ booking_id: 'bk2', holder_name: 'Luis Paz', plan: 'Velero', net: 280_000, percent: '10.00', commission: 28_000 })] })
    if (u.includes('/admin/team-month')) return ok(data)
    if (u.includes('/admin/team')) return ok({ rows: [{ id: LAURA, name: 'Laura Asesora', role: 'advisor' }, { id: PEDRO, name: 'Pedro Asesor', role: 'advisor' }] })
    if (u.includes('/sale-products')) return ok({ rows: [{ id: PROD, name: 'Cabalgata', price_cop: 130000, active: true }], total: 1, page: 1, size: 100 })
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('Metas (administrador)', () => {
  it('el equipo: meta, vendido, avance, ritmo, comisión y puesto', async () => {
    render(<AdminApp />)
    const laura = (await screen.findAllByText('Laura Asesora'))[0]!.closest('tr')!
    expect(laura).toHaveTextContent('🥇 1')
    expect(laura).toHaveTextContent('54 %')
    expect(laura).toHaveTextContent('$ 48.800')
    expect(screen.getByText('Meta del equipo').closest('div')!.parentElement).toHaveTextContent('$ 1.500.000')
    expect(calls.some((c) => c.url.includes('/admin/team-month?month=') && /month=\d{4}-\d{2}-01/.test(c.url))).toBe(true)
  })

  it('«Ver ventas»: las ventas de esa persona con su comisión', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const laura = (await screen.findAllByText('Laura Asesora'))[0]!.closest('tr')!
    await user.click(within(laura).getByRole('button', { name: 'Ver ventas' }))
    expect(await screen.findByText('Ventas de Laura Asesora')).toBeInTheDocument()
    expect(calls.some((c) => c.url.includes(`user=${LAURA}`))).toBe(true)
    expect((await screen.findAllByText('Luis Paz'))[0]!.closest('tr')).toHaveTextContent('10 %')
  })

  it('metas: las edita y las guarda (vacía = sin meta)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Editar metas' }))
    const dialog = await screen.findByRole('dialog')
    const pedro = within(dialog).getByLabelText('Pedro Asesor')
    await user.clear(pedro)
    await user.type(pedro, '700000')
    await user.clear(within(dialog).getByLabelText('Laura Asesora'))
    await user.click(within(dialog).getByRole('button', { name: 'Guardar metas' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/save_advisor_goals'))?.body).toEqual({
      p_month: '2026-11-01', p_goals: [{ advisor_id: LAURA, goal_cop: '0' }, { advisor_id: PEDRO, goal_cop: '700000' }],
    }))
  })

  it('porcentajes: el general y las excepciones', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const general = await screen.findByLabelText(/Porcentaje general/)
    expect(general).toHaveValue('5')
    await user.click(screen.getByRole('button', { name: /Agregar excepción/ }))
    const advisors = screen.getAllByRole('combobox', { name: 'Asesor' })
    await waitFor(() => expect(within(advisors[1]!).getByRole('option', { name: 'Laura Asesora' })).toBeInTheDocument())
    await user.selectOptions(advisors[1]!, 'Laura Asesora')
    await user.type(screen.getAllByRole('textbox', { name: 'Porcentaje' })[1]!, '7,5')
    await user.click(screen.getByRole('button', { name: 'Guardar porcentajes' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/save_commission_rates'))?.body).toEqual({
      p_default: 5, p_rates: [{ advisor_id: null, product_id: PROD, percent: '8' }, { advisor_id: LAURA, product_id: null, percent: '7.5' }],
    }))
  })

  it('mes terminado: cerrar comisiones (con confirmación); cerrado: marcar pagos', async () => {
    data = ADMIN({ month: '2026-10-01', can_close: true, days_elapsed: 31, days_total: 31 })
    const user = userEvent.setup()
    const first = render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Cerrar comisiones/ }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar el mes' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/close_commissions'))?.body).toEqual({ p_month: '2026-10-01' }))
    first.unmount()
    data = ADMIN({ month: '2026-10-01', closed: true })
    render(<AdminApp />)
    const pedro = (await screen.findAllByText('Pedro Asesor'))[0]!.closest('tr')!
    await user.click(within(pedro).getByRole('button', { name: 'Marcar pagada' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/mark_commission_paid'))?.body).toEqual({ p_month: '2026-10-01', p_advisor: PEDRO, p_paid: true }))
    expect(screen.getByRole('button', { name: /Reabrir/ })).toBeInTheDocument()
  })
})

describe('Metas (asesor)', () => {
  it('«Tu mes»: cuánto lleva contra su meta, su puesto, el ritmo y su comisión; y sus ventas', async () => {
    role = 'advisor'
    data = { month: '2026-11-01', closed: false, days_elapsed: 18, days_total: 30, can_close: false, team_size: 4, me: row() as never, sales: [sale()] as never }
    render(<AdminApp />)
    expect(await screen.findByText('Mis metas y comisiones')).toBeInTheDocument()
    expect(await screen.findByText(/54 % de tu meta · te faltan \$\s460\.000/)).toBeInTheDocument()
    expect(screen.getByText('de 4 en el equipo')).toBeInTheDocument()
    expect(screen.getByText('Comisión estimada').closest('div')!.parentElement).toHaveTextContent('$ 48.800')
    expect(screen.getByText('Tus ventas del mes')).toBeInTheDocument()
    expect(screen.queryByText('Porcentajes de comisión')).toBeNull()
  })
})

describe('formatos', () => {
  it('avance y meses', () => {
    expect(progress(540_000, 1_000_000)).toBe(54)
    expect(progress(1, null)).toBeNull()
    // Al ritmo actual: llega (verde), se queda cerca (amarillo) o corto (rojo).
    expect([paceTone(13_100_000, 12_000_000), paceTone(10_500_000, 12_000_000), paceTone(6_000_000, 12_000_000), paceTone(1, null)]).toEqual(['good', 'close', 'behind', null])
    expect(monthOptions('2026-11-18').slice(0, 3)).toEqual(['2026-12-01', '2026-11-01', '2026-10-01'])
    expect(monthOptions('2026-11-18')).toHaveLength(13)
  })
})
