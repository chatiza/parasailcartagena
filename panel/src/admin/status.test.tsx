import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import AdminApp from './AdminApp'
import { todayIso } from './format'
import { byStage, monthGrid, paySummary, shiftMonth, tripsByDay, type StatusCard, type StatusData } from './status/model'

/** Ventas → Estatus: tablero por etapa (con los tres tipos de confirmada) y calendario por día del viaje, mes a mes. */

const base = { quote_id: null, number: null, phone: '3001112222', owner_id: 'u1', owner_name: 'Ana', trip_end: null, created_date: '2026-11-20', event_date: '2026-11-20', paid_cop: 0, balance_cop: 0, bookings: 1, tag: null, reason: null } as const
const card = (o: Partial<StatusCard> & Pick<StatusCard, 'key' | 'stage' | 'name'>): StatusCard =>
  ({ ...base, kind: 'booking', id: o.key, trip_date: '2026-12-10', amount_cop: 100_000, plans: 'Velero', pay: 'unpaid', ...o }) as StatusCard

const CARDS: StatusCard[] = [
  card({ key: 'p1', kind: 'prospect', stage: 'quoted', name: 'Pedro Chat', amount_cop: 0, pax: 2 }),
  card({ key: 'q1', kind: 'quote', stage: 'preconfirmed', name: 'Laura PDF', number: 12, amount_cop: 500_000, views: 3 }),
  card({ key: 'b1', stage: 'confirmed', name: 'Sofía Completo', amount_cop: 400_000, paid_cop: 400_000, pay: 'paid' }),
  card({ key: 'b2', stage: 'confirmed', name: 'Mario Abono', amount_cop: 800_000, paid_cop: 160_000, balance_cop: 640_000, pay: 'deposit', trip_date: '2026-12-11' }),
  card({ key: 'b3', stage: 'confirmed', name: 'Juana Guía', amount_cop: 300_000, pay: 'onsite', trip_date: '2026-12-11' }),
  card({ key: 'b4', stage: 'reconfirmed', name: 'Asistió Ya', amount_cop: 200_000, paid_cop: 200_000, pay: 'paid', trip_date: '2026-12-02' }),
  card({ key: 'q2', kind: 'quote', stage: 'cancelled', name: 'Anulada X', tag: 'quote_cancelled', trip_date: '2026-12-22' }),
]

describe('modelo de Estatus', () => {
  it('separa las confirmadas por tipo de pago, con lo abonado y lo que falta', () => {
    const s = paySummary(CARDS)
    expect(s.paid).toEqual({ n: 1, amount: 400_000, paid: 400_000, balance: 0 })
    expect(s.deposit).toEqual({ n: 1, amount: 800_000, paid: 160_000, balance: 640_000 })
    expect(s.onsite.n).toBe(1)
    expect(byStage(CARDS).confirmed).toHaveLength(3)
  })
  it('meses y calendario de lunes a domingo', () => {
    expect(shiftMonth('2026-12-01', 1)).toBe('2027-01-01')
    expect(shiftMonth('2026-01-01', -1)).toBe('2025-12-01')
    const g = monthGrid('2026-12-01')
    expect(g[0]![0]!.iso).toBe('2026-11-30') // el 1 de diciembre de 2026 es martes
    expect(g.at(-1)!.at(-1)!.iso).toBe('2027-01-03')
    expect(tripsByDay(CARDS).get('2026-12-11')).toHaveLength(2)
    expect(tripsByDay(CARDS).has('2026-12-22')).toBe(false) // las canceladas no ocupan el calendario
  })
})

let calls: string[]
let extra: StatusCard[] = []
beforeEach(() => {
  calls = []
  window.location.hash = '#/admin/estatus'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url)
    calls.push(u)
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role: 'admin', full_name: 'Equipo', provider_id: null, provider_name: null } })
    const today = todayIso()
    // Las de mañana (11 de diciembre) pasan a hoy; las que caían justo hoy por su fecha fija se apartan a otro mes, para que hoy tenga
    // solo esas dos (si no, el día en que se corre la prueba coincide con una fecha fija y el conteo cambia).
    const cards = [...CARDS, ...extra].map((c) => (c.trip_date === '2026-12-11' ? { ...c, trip_date: today } : c.trip_date === today ? { ...c, trip_date: '2000-01-01' } : c))
    if (u.includes('/status-board')) return ok({ month: `${today.slice(0, 7)}-01`, basis: 'trip', today, cards } satisfies StatusData)
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  extra = []
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('Estatus', () => {
  it('tablero: una columna por etapa y, en Confirmada, pago completo, abono y paga al guía', async () => {
    render(<AdminApp />)
    const confirmed = await screen.findByRole('region', { name: 'Confirmada' })
    expect(within(confirmed).getByText('Abonó $ 160.000')).toBeInTheDocument()
    expect(within(confirmed).getByText('Falta $ 640.000')).toBeInTheDocument()
    expect(within(confirmed).getAllByText('Pago completo').length).toBeGreaterThan(0)
    const pay = within(confirmed).getByRole('group', { name: 'Tipo de pago' })
    fireEvent.click(within(pay).getByRole('button', { name: /Paga al guía/ }))
    expect(within(confirmed).getByText('Juana Guía')).toBeInTheDocument()
    expect(within(confirmed).queryByText('Mario Abono')).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Cotizada' })).getByText('Pedro Chat')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Cancelada' })).getByText('Cotización anulada')).toBeInTheDocument()
    expect(calls.some((c) => c.includes('/status-board?') && c.includes('basis=trip') && /month=\d{4}-\d{2}-01/.test(c))).toBe(true)
  })

  it('por fecha de venta y meses anteriores', async () => {
    render(<AdminApp />)
    await screen.findByRole('region', { name: 'Confirmada' })
    fireEvent.click(screen.getByRole('button', { name: 'Por fecha de venta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mes anterior' }))
    await vi.waitFor(() => expect(calls.some((c) => c.includes('basis=sale'))).toBe(true))
  })

  it('calendario por día del viaje; la tarjeta abre el detalle', async () => {
    render(<AdminApp />)
    await screen.findByRole('region', { name: 'Confirmada' })
    fireEvent.click(screen.getByRole('button', { name: 'Calendario' }))
    // El calendario abre en el mes de hoy: los viajes de prueba se mueven a hoy.
    expect(await screen.findByRole('button', { name: '2 viajes' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Juana Guía/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Paga al guía / destino')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Abrir reserva/ })).toBeInTheDocument()
  })

  it('cada columna muestra todas sus tarjetas y se recorre con scroll adentro (la página no se alarga, sin «Ver más»)', async () => {
    extra = Array.from({ length: 6 }, (_, i) => card({ key: `x${i}`, stage: 'reconfirmed', name: `Cliente ${i}`, pay: 'paid' }))
    render(<AdminApp />)
    const col = await screen.findByRole('region', { name: 'Reconfirmada' })
    const list = within(col).getByRole('list', { name: 'Tarjetas de Reconfirmada' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(7)
    expect(list.className).toContain('overflow-y-auto')
    expect(col.className).toMatch(/max-h-/)
    expect(within(col).queryByRole('button', { name: /Ver .* más/ })).not.toBeInTheDocument()
  })

  it('en el celular: una etapa a la vez, elegida con pestañas', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }))
    render(<AdminApp />)
    const tabs = await screen.findByRole('group', { name: 'Etapa' })
    expect(screen.getAllByRole('region').filter((r) => STAGE_NAMES.includes(r.getAttribute('aria-label') ?? ''))).toHaveLength(1)
    fireEvent.click(within(tabs).getByRole('button', { name: /Cotizada/ }))
    expect(within(screen.getByRole('region', { name: 'Cotizada' })).getByText('Pedro Chat')).toBeInTheDocument()
  })
})

const STAGE_NAMES = ['Cotizada', 'Preconfirmada', 'Confirmada', 'Reconfirmada', 'Cancelada']
