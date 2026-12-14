import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { NAV } from './Shell'
import { AV_PAGES } from './availability/AvailabilityApp'
import { DRIVER_PAGES } from './driver/DriverApp'
import { guessKind, lodgingKey, lodgingMapUrl, parseLocation, type Lodging } from './lodgings/model'

/* Catálogo de hoteles y alojamientos de Cartagena, contra una API simulada. */

let rpcs: { name: string; body: Record<string, unknown> }[]
let me: Record<string, unknown>
let catalog: Lodging[]

const L = (name: string, over: Partial<Lodging> = {}): Lodging => ({ id: `id-${lodgingKey(name)}`, name, kind: 'hotel', sector: 'Bocagrande', address: null, lat: 10.4, lng: -75.55, phone: null, source: 'osm', active: true, created_at: '2026-11-09T10:00:00Z', ...over })
const ROLE = (role: string) => ({ id: 'u1', role, full_name: 'Persona Prueba', provider_id: null, provider_name: null })

beforeEach(() => {
  rpcs = []
  me = ROLE('advisor')
  catalog = [L('Royal Decameron Barú', { sector: 'Barú' }), L('Decameron Cartagena', { sector: 'El Laguito' }), L('Posada Getsemaní', { kind: 'posada', sector: 'Getsemaní', lat: null, lng: null })]
  window.location.hash = '#/admin/hoteles'
  vi.stubGlobal('fetch', async (input: string, init: { method?: string; body?: string } = {}) => {
    const url = new URL(String(input), 'https://parasailcartagena.com')
    const route = url.pathname.replace('/api/admin/', '')
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (route === 'auth/me') return ok({ me })
    if (route.startsWith('rpc/')) {
      const name = route.slice(4)
      rpcs.push({ name, body })
      if (name === 'search_lodgings') {
        const k = lodgingKey(String(body.p_q ?? ''))
        return ok({ ok: true, result: catalog.filter((l) => lodgingKey(`${l.name} ${l.sector ?? ''}`).includes(k)) })
      }
      if (name === 'add_lodging') {
        const found = catalog.find((l) => lodgingKey(l.name) === lodgingKey(String(body.p_name)))
        if (found) return ok({ ok: true, result: { existing: true, lodging: found } })
        const l = L(String(body.p_name), { kind: body.p_kind as Lodging['kind'], lat: (body.p_lat as number) ?? null, lng: (body.p_lng as number) ?? null, source: 'team' })
        catalog.push(l)
        return ok({ ok: true, result: { existing: false, lodging: l } })
      }
      if (name === 'sale_plan_names') return ok({ ok: true, result: { plans: [], hotels: [] } })
      return ok({ ok: true, result: [] })
    }
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('reglas del catálogo', () => {
  it('compara nombres sin tildes, mayúsculas ni «Hotel» al inicio (igual que la base)', () => {
    expect(lodgingKey('Hotel Décameron  Barú!')).toBe('decameron baru')
    expect(lodgingKey('Posada Nativa Miss Trinie')).toBe('miss trinie')
    expect(lodgingKey('GHL Relax Hotel Sunrise')).toBe('ghl relax hotel sunrise')
  })
  it('sugiere el tipo por el nombre', () => {
    expect(guessKind('Posada Nativa Miss Trinie')).toBe('posada')
    expect(guessKind('Hostal El Viajero')).toBe('hostal')
    expect(guessKind('Casa de Mamá Juana')).toBe('casa')
    expect(guessKind('Apartahotel Las Américas')).toBe('apartamento')
    expect(guessKind('Royal Decameron')).toBe('hotel')
  })
  it('reconoce la ubicación pegada: coordenadas o enlaces de Google Maps, solo dentro de Cartagena', () => {
    expect(parseLocation('10.4236, -75.5506')).toEqual({ lat: 10.4236, lng: -75.5506 })
    expect(parseLocation('https://www.google.com/maps/place/Hotel/@10.4236123,-75.5506456,17z/data')).toEqual({ lat: 10.423612, lng: -75.550646 })
    expect(parseLocation('https://maps.google.com/?q=10.42,-75.55')).toEqual({ lat: 10.42, lng: -75.55 })
    expect(parseLocation('https://www.google.com/maps/place/X/data=!3d10.3997!4d-75.5514')).toEqual({ lat: 10.3997, lng: -75.5514 })
    expect(parseLocation('4.65, -74.05')).toBeNull() // Bogotá
    expect(parseLocation('12.5808, -81.6880')).toBeNull() // San Andrés: fuera de Cartagena
    expect(parseLocation('https://maps.app.goo.gl/abc')).toBeNull()
    expect(lodgingMapUrl({ name: 'X', lat: 10.42, lng: -75.55 })).toContain('query=10.42%2C-75.55')
    expect(lodgingMapUrl({ name: 'Posada', lat: null, lng: null })).toContain('Posada%2C%20Cartagena%20de%20Indias%2C%20Colombia')
  })
})

describe('Hoteles: buscar y agregar', () => {
  it('el administrador busca por nombre o sector', async () => {
    me = ROLE('admin')
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByPlaceholderText('Buscar hotel, posada o sector'), 'laguito')
    expect(await screen.findByText('Decameron Cartagena', {}, { timeout: 4000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Royal Decameron Barú')).not.toBeInTheDocument())
  })

  it('si no está, lo agrega con su ubicación y queda para todos', async () => {
    me = ROLE('admin')
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByPlaceholderText('Buscar hotel, posada o sector'), 'Posada Nativa Miss Trinie')
    await user.click(await screen.findByRole('button', { name: /¿No está\? Agregar «Posada Nativa Miss Trinie»/ }, { timeout: 4000 }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Nombre')).toHaveValue('Posada Nativa Miss Trinie')
    expect(within(dialog).getByLabelText('Tipo')).toHaveValue('posada')
    await user.type(within(dialog).getByPlaceholderText('10.3997, -75.5514'), '10.4236, -75.5506')
    await user.click(within(dialog).getByRole('button', { name: 'Usar' }))
    await user.click(within(dialog).getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'add_lodging', body: { p_name: 'Posada Nativa Miss Trinie', p_kind: 'posada', p_sector: null, p_address: null, p_lat: 10.4236, p_lng: -75.5506, p_phone: null } }))
    expect(await screen.findByText(/Agregado: Posada Nativa Miss Trinie/, {}, { timeout: 4000 })).toBeInTheDocument()
  })

  it('la pantalla «Hoteles» es solo del administrador: el catálogo es interno de los buscadores', () => {
    expect(NAV.filter((n) => n.page === 'hoteles').flatMap((n) => n.roles)).toEqual(['admin'])
    expect(AV_PAGES.map((p) => p.page)).not.toContain('hoteles')
    expect(DRIVER_PAGES.map((p) => p.page)).not.toContain('hoteles')
  })

  it('la lista no se alarga: 6 por página en el celular y 6 y 6 (dos columnas) en el computador', async () => {
    me = ROLE('admin')
    catalog = Array.from({ length: 14 }, (_, i) => L(`Alojamiento ${String(i + 1).padStart(2, '0')}`))
    const user = userEvent.setup()
    const names = () => screen.getAllByText(/^Alojamiento \d\d$/).map((n) => n.textContent?.trim())
    const first = render(<AdminApp />)
    await screen.findByText('Alojamiento 01')
    expect(names()).toEqual(['01', '02', '03', '04', '05', '06'].map((n) => `Alojamiento ${n}`))
    expect(screen.getByText('1–6 de 14')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Página siguiente' }))
    expect(names()).toEqual(['07', '08', '09', '10', '11', '12'].map((n) => `Alojamiento ${n}`))
    // Al buscar vuelve a la primera página, y con una sola página no hay paginación.
    await user.type(screen.getByPlaceholderText('Buscar hotel, posada o sector'), '14')
    await waitFor(() => expect(names()).toEqual(['Alojamiento 14']), { timeout: 4000 })
    expect(screen.queryByRole('navigation', { name: 'Paginación' })).not.toBeInTheDocument()
    first.unmount()

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(min-width: 1024px)', media: query, addEventListener: () => undefined, removeEventListener: () => undefined }))
    render(<AdminApp />)
    await screen.findByText('Alojamiento 01')
    expect(names()).toHaveLength(12)
    expect(screen.getByText('1–12 de 14')).toBeInTheDocument()
    // Se lee hacia abajo: la primera columna trae del 1 al 6 y la segunda del 7 al 12.
    const list = screen.getByText('Alojamiento 01').closest('ul')!
    expect(list).toHaveClass('grid-flow-col', 'grid-cols-2')
    expect(list.style.gridTemplateRows).toBe('repeat(6, auto)')
    await user.click(screen.getByRole('button', { name: 'Página siguiente' }))
    expect(names()).toEqual(['Alojamiento 13', 'Alojamiento 14'])
    expect(screen.getByText('Alojamiento 13').closest('ul')!.style.gridTemplateRows).toBe('repeat(1, auto)')
  })

  it('en Configuración la pestaña es «Aliados»; la búsqueda rápida la distingue de los cupos de Operación por su nombre completo', async () => {
    me = ROLE('admin')
    const user = userEvent.setup()
    render(<AdminApp />)
    const tabs = within(await screen.findByRole('navigation', { name: 'Secciones' }))
    expect(tabs.getByRole('button', { name: 'Aliados' })).toBeInTheDocument()
    expect(tabs.queryByRole('button', { name: /Usuarios aliados/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Buscar (Ctrl K)' }))
    const box = await screen.findByRole('dialog', { name: 'Búsqueda rápida' })
    await user.type(within(box).getByRole('combobox'), 'disponibilidad')
    expect(within(box).getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['Cupos y disponibilidad', 'Usuarios aliados (panel de disponibilidad)'])
    await user.click(within(box).getByRole('option', { name: 'Usuarios aliados (panel de disponibilidad)' }))
    expect(window.location.hash).toBe('#/admin/usuarios-disponibilidad')
  })

  it('el administrador puede corregir', async () => {
    me = ROLE('admin')
    render(<AdminApp />)
    expect(await screen.findByRole('button', { name: 'Corregir Royal Decameron Barú' })).toBeInTheDocument()
  })
})

describe('Nueva venta: el hotel se busca en el catálogo', () => {
  it('sugiere al escribir y, si no está, lo agrega sin salir', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    const input = await screen.findByLabelText(/Hotel o alojamiento del cliente/)
    await user.type(input, 'royal')
    await user.click(await screen.findByRole('button', { name: /Royal Decameron Barú/ }, { timeout: 4000 }))
    expect(input).toHaveValue('Royal Decameron Barú')
    await user.clear(input)
    await user.type(input, 'Casa de Mamá Juana')
    await user.click(await screen.findByRole('button', { name: /Agregar «Casa de Mamá Juana» a la lista/ }, { timeout: 4000 }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Agregar' }))
    expect(rpcs.some((r) => r.name === 'add_lodging' && r.body.p_name === 'Casa de Mamá Juana')).toBe(true)
    await waitFor(() => expect(input).toHaveValue('Casa de Mamá Juana'))
  })
})
