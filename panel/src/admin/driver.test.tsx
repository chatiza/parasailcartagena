import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { business } from '../config/business'
import { addDays, todayIso } from './format'
import { MAX_WAYPOINTS, destinationFor, dueKind, fillMessage, templateFor, onWayMessage, pickupMessage, pickupOf, routeLinks, routeStops, suggestedPickup, type DriverBooking } from './driver/model'

/* Panel del CONDUCTOR (ruta de recogidas) y su pantalla en el administrador, contra una API simulada. */

// Los horarios del parasail están PENDIENTES (slots: []): para probar la hora de recogida que trae la web, el catálogo de prueba le da un
// horario con su recogida propia (6:15 p. m. → recoge 5:30 p. m.).
vi.mock('../config/experiences', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../config/experiences')>()
  const experiences = mod.experiences.map((e) => (e.id === 'parasail' ? { ...e, slots: [{ id: 'sunset' as const, startTime: '18:15', pickupTime: '17:30' }] } : e))
  return { ...mod, experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

const today = todayIso()
let rpcs: { name: string; body: Record<string, unknown> }[]
let posts: { path: string; body: Record<string, unknown> }[]
let routes: Record<string, unknown>
let me: Record<string, unknown>
let bookings: DriverBooking[]

const JUAN = { id: 'd1', role: 'driver', full_name: 'Juan Carlos Pérez Gómez', provider_id: null, provider_name: null }
const ADMIN = { id: 'a1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
const profile = { full_name: 'Juan Carlos Pérez Gómez', email: 'juan@x.co', created_at: '2026-11-01T10:00:00Z', phone: null, vehicle: 'Van blanca', plate: 'ABC123', products: [{ experience_id: 'parasail', turns: ['05:30'] }] }

const bk = (over: Partial<DriverBooking>): DriverBooking => ({
  id: 'b1', date: today, experience_id: 'parasail', slot_id: 'manual', start_time: '05:30', turn: '05:30', plan_name: null,
  holder_name: 'Ana María López', holder_phone: '+57 3001234567', lodging: 'Hotel Sol', adults: 2, children: 1, infants: 0, pax: 3,
  booking_status: 'confirmed', pickup_status: 'pending', pickup_time: null, pickup_status_at: null, messaged_at: null, onway_at: null, ...over,
})

beforeEach(() => {
  rpcs = []
  posts = []
  routes = {}
  me = JUAN
  bookings = [
    bk({ id: 'b1' }),
    bk({ id: 'b2', holder_name: 'Beto Ruiz', holder_phone: '3009998888', lodging: 'Hotel Caribe', pax: 2, adults: 2, children: 0, pickup_time: '04:50' }),
    bk({ id: 'b3', holder_name: 'Carla Díaz', lodging: null, pax: 1, adults: 1, children: 0, pickup_status: 'picked_up', pickup_status_at: `${today}T10:02:00Z` }),
  ]
  window.location.hash = '#/admin'
  vi.stubGlobal('open', vi.fn())
  vi.stubGlobal('fetch', async (input: string, init: { method?: string; body?: string } = {}) => {
    const url = new URL(String(input), 'https://parasailcartagena.com')
    const route = url.pathname.replace('/api/admin/', '')
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (route === 'auth/me') return ok({ me })
    if (route.startsWith('rpc/')) {
      const name = route.slice(4)
      rpcs.push({ name, body })
      if (name === 'driver_set_pickup') bookings = bookings.map((b) => (b.id === body.p_id ? { ...b, pickup_status: body.p_status as DriverBooking['pickup_status'], pickup_status_at: body.p_status === 'pending' ? null : new Date().toISOString() } : b))
      if (name === 'driver_mark_messaged') bookings = bookings.map((b) => (b.id === body.p_id ? { ...b, [body.p_kind === 'onway' ? 'onway_at' : 'messaged_at']: new Date().toISOString() } : b))
      return ok({ ok: true, result: null })
    }
    if (init.method === 'POST') {
      posts.push({ path: route, body })
      return ok({ ok: true })
    }
    if (route === 'driver-profile') return ok(profile)
    if (route === 'driver-bookings') {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      const rows = bookings.filter((b) => (!from || b.date >= from) && (!to || b.date <= to))
      return ok({ rows, total: rows.length, page: 1, size: 100 })
    }
    if (route in routes) return ok(routes[route])
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('reglas del conductor', () => {
  it('hora de recogida: la asignada, la de la web (si el horario la trae) o 30 minutos antes de la salida', () => {
    expect(suggestedPickup('parasail', '05:30')).toBe('05:00')
    expect(suggestedPickup('otro', '09:00')).toBe('08:30')
    // El horario de la web con su propia hora de recogida (catálogo de prueba).
    expect(suggestedPickup('parasail', '18:15')).toBe('17:30')
    expect(suggestedPickup('parasail', null)).toBeNull()
    expect(pickupOf(bk({ pickup_time: '04:45' }))).toBe('04:45')
    expect(pickupOf(bk({}))).toBe('05:00')
  })

  it('«Confirmar recogida» (la noche anterior): corto, con hora, hotel, vehículo y puntualidad', () => {
    const msg = pickupMessage(bk({ date: addDays(today, 1) }), { full_name: 'Juan Carlos Pérez Gómez', vehicle: 'Van blanca', plate: 'ABC123' }, today)
    expect(msg).toBe([
      'Hola Ana 👋 Soy Juan Pérez, tu conductor para la experiencia de *Parasail* 🚐',
      '',
      'Te recojo *mañana a las 5:00 a. m.* en *Hotel Sol* (3 personas).',
      '🚘 Van blanca · placa ABC123',
      '⏰ Por favor estar listos en la entrada 5 minutos antes: salimos puntuales.',
    ].join('\n'))
    // Otro día: con el día y la fecha.
    expect(pickupMessage(bk({ date: addDays(today, 3) }), { full_name: 'Juan', vehicle: null, plate: null }, today)).toMatch(/Te recojo \*el [a-záéíóú]+ \d+ de [a-z]+ a las 5:00 a\. m\.\*/)
    // Sin hotel: le pide confirmar dónde recogerlo.
    expect(pickupMessage(bk({ lodging: null }), { full_name: 'Juan', vehicle: null, plate: null }, today)).toContain('¿En qué hotel o dirección te recojo?')
  })

  it('mensajes editables: el texto del administrador reemplaza al ejemplo y pone los datos del cliente', () => {
    const driver = { full_name: 'Jhon Ramírez', vehicle: null, plate: null, templates: { 'parasail|night': 'Buenas {nombre}, soy {conductor} ({experiencia}).\nPaso {cuando} por {hotel} · {personas}\n🚘 {carro}\nGracias' } }
    expect(pickupMessage(bk({ experience_id: 'parasail', date: addDays(today, 1) }), driver, today)).toBe('Buenas Ana, soy Jhon Ramírez (Parasail).\nPaso mañana a las 5:00 a. m. por Hotel Sol · 3 personas\nGracias')
    // El texto editado es solo de ese producto y ese aviso: los demás siguen con su ejemplo.
    expect(templateFor('otro', 'night', driver.templates)).toContain('Te recojo *{cuando}*')
    expect(templateFor('parasail', 'onway', driver.templates)).toContain('en unos minutos')
    // Vacío = el ejemplo; marcas desconocidas quedan tal cual; con vehículo la línea {carro} sí sale.
    expect(templateFor('parasail', 'night', { 'parasail|night': '   ' })).toContain('Te recojo')
    expect(fillMessage('Hola {nombre} {otra}\n\n\n🚘 {carro}', { nombre: 'Ana', carro: 'Van' })).toBe('Hola Ana {otra}\n\n🚘 Van')
  })

  it('2 avisos: el de la noche antes del día y «voy en camino» el mismo día', () => {
    expect(dueKind({ date: addDays(today, 1) }, today)).toBe('night')
    expect(dueKind({ date: today }, today)).toBe('onway')
    const msg = onWayMessage(bk({}), { full_name: 'Juan Carlos Pérez Gómez', vehicle: 'Van blanca', plate: 'ABC123' })
    // Sin hora: «en unos minutos».
    expect(msg).toContain('Ya voy en camino a *Hotel Sol*: te recojo *en unos minutos*.')
    expect(msg).not.toMatch(/a\. m\.|p\. m\./)
    expect(msg).toContain('ya estar listos en la entrada (3 personas)')
    expect(msg).toContain('🚘 Busca: Van blanca · placa ABC123')
  })

  it('ventas de proveedores en la ruta: marca «Venta de Sara» y, si el contacto es un @usuario, se ve (sin enlace de WhatsApp)', async () => {
    bookings = [bk({ id: 'mv1', source: 'proveedor', seller: 'Sara Gómez', holder_name: 'Belen Vasquez', holder_phone: '', contact: '@belen.v', experience_id: 'parasail', plan_name: null })]
    render(<AdminApp />)
    const card = (await screen.findByRole('button', { name: 'Ver detalle de Belen Vasquez' })).closest('li')!
    expect(within(card).getByText('Venta de Sara')).toBeInTheDocument()
    expect(within(card).getByText('@belen.v')).toBeInTheDocument()
    expect(within(card).queryByRole('link', { name: /por WhatsApp/ })).not.toBeInTheDocument()
    expect(pickupMessage(bookings[0]!, { full_name: 'Jhon', vehicle: null, plate: null }, today)).toContain('tu conductor para la experiencia de *Parasail*')
  })

  it('ruta: solo pendientes con hotel, un hotel es una parada, en orden de hora y termina en el punto de encuentro', () => {
    const { stops, withoutHotel } = routeStops([
      bk({ id: 'x1', lodging: 'Hotel Sol', pickup_time: '05:00' }),
      bk({ id: 'x2', lodging: 'hotel  sol', pickup_time: '05:05', pax: 2 }),
      bk({ id: 'x3', lodging: 'Decameron', pickup_time: '04:40' }),
      bk({ id: 'x4', lodging: null }),
      bk({ id: 'x5', lodging: 'Ya subió', pickup_status: 'picked_up' }),
    ])
    expect(stops.map((s) => s.place)).toEqual(['Decameron', 'Hotel Sol'])
    expect(stops[1]!.pax).toBe(5)
    expect(withoutHotel.map((b) => b.id)).toEqual(['x4'])
    const [link] = routeLinks(stops, { name: 'el muelle', query: '10.4236,-75.5506' })
    const u = new URL(link!.url)
    expect(u.searchParams.get('destination')).toBe('10.4236,-75.5506')
    expect(u.searchParams.get('waypoints')).toBe('Decameron, Cartagena de Indias, Colombia|Hotel Sol, Cartagena de Indias, Colombia')
    expect(u.searchParams.has('origin')).toBe(false)
    // Sin destino: termina en el punto de encuentro del negocio.
    const [def] = routeLinks(stops)
    expect(new URL(def!.url).searchParams.get('destination')).toBe(business.driverMeetingPoint.query)
  })

  it('ruta larga: se parte en tramos que se encadenan y el último llega al punto de encuentro', () => {
    const many = Array.from({ length: MAX_WAYPOINTS + 3 }, (_, i) => ({ place: `Hotel ${i + 1}`, time: null, bookings: [], pax: 1 }))
    const links = routeLinks(many, { name: 'el punto de encuentro', query: 'OFI' })
    expect(links).toHaveLength(2)
    const a = new URL(links[0]!.url)
    const b = new URL(links[1]!.url)
    expect(a.searchParams.get('waypoints')!.split('|')).toHaveLength(MAX_WAYPOINTS)
    expect(a.searchParams.get('destination')).toBe('Hotel 10, Cartagena de Indias, Colombia')
    expect(b.searchParams.get('origin')).toBe('Hotel 10, Cartagena de Indias, Colombia')
    expect(b.searchParams.get('destination')).toBe('OFI')
    // Justo 10 paradas: el segundo tramo va de la última parada al punto de encuentro.
    const ten = routeLinks(many.slice(0, MAX_WAYPOINTS + 1), { name: 'el punto de encuentro', query: 'OFI' })
    expect(ten).toHaveLength(2)
    expect(new URL(ten[1]!.url).searchParams.get('destination')).toBe('OFI')
  })
})

describe('panel del conductor', () => {
  it('ve su ruta con el avance, sin dinero ni opciones de venta', async () => {
    render(<AdminApp />)
    expect(await screen.findByText('Ana María López')).toBeInTheDocument()
    expect(screen.getAllByText('Beto Ruiz').length).toBeGreaterThan(0)
    // Carla ya subió: no está en «Faltan».
    expect(screen.queryByText('Carla Díaz')).not.toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Recogidos' })).toHaveAttribute('aria-valuenow', '1')
    expect(screen.getByRole('button', { name: /Faltan \(2\)/ })).toBeInTheDocument()
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Nueva venta|Registrar/)).not.toBeInTheDocument()
    // Ordenados por hora de recogida: Beto (4:50) antes que Ana (5:00).
    const names = screen.getAllByRole('button', { name: /Ver detalle de/ }).map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Ver detalle de Beto Ruiz', 'Ver detalle de Ana María López'])
  })

  it('«Lo que sigue» (hoy): el próximo cliente en grande con 3 pasos; «Ya lo recogí» pasa al siguiente y se puede deshacer', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const next = await screen.findByRole('region', { name: 'Lo que sigue' })
    // El primero por hora de recogida: Beto (4:50 a. m.).
    expect(within(next).getByText('Beto Ruiz')).toBeInTheDocument()
    expect(within(next).getByText('4:50 a. m.')).toBeInTheDocument()
    expect(within(next).getByRole('link', { name: /Avisar: voy en camino/ })).toHaveAttribute('href', expect.stringContaining('https://wa.me/573009998888'))
    expect(within(next).getByRole('link', { name: /Cómo llegar/ })).toHaveAttribute('href', expect.stringContaining('google.com/maps/dir'))
    await user.click(within(next).getByRole('button', { name: /Ya lo recogí/ }))
    expect(rpcs).toContainEqual({ name: 'driver_set_pickup', body: { p_id: 'b2', p_status: 'picked_up' } })
    // Aviso con «Deshacer» y ya muestra a la siguiente: Ana.
    expect(await screen.findByText(/Listo: Beto Ruiz va a bordo/)).toBeInTheDocument()
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Lo que sigue' })).getByText('Ana María López')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(rpcs).toContainEqual({ name: 'driver_set_pickup', body: { p_id: 'b2', p_status: 'pending' } })
  })

  it('todos recogidos ANTES de la salida: «¡Todos a bordo!» y botón para ir al punto de encuentro', async () => {
    const [y, mo, d] = today.split('-').map(Number)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(y!, mo! - 1, d!, 5 + 5, 10))
    bookings = bookings.map((b) => ({ ...b, pickup_status: 'picked_up' as const, pickup_status_at: new Date().toISOString() }))
    render(<AdminApp />)
    const next = await screen.findByRole('region', { name: 'Lo que sigue' })
    await waitFor(() => expect(within(next).getByText('¡Todos a bordo!')).toBeInTheDocument())
    // El parasail no tiene un punto propio: va al punto de encuentro del negocio.
    expect(destinationFor('parasail')).toEqual(business.driverMeetingPoint)
    expect(within(next).getByRole('link', { name: /Ir a.*punto de encuentro/ })).toHaveAttribute('href', expect.stringContaining(`destination=${encodeURIComponent(business.driverMeetingPoint.query)}`))
    vi.useRealTimers()
  })

  it('cuando ya pasó la salida: «Día cerrado» con el resumen y el botón para avisar a los clientes de mañana', async () => {
    const [y, mo, d] = today.split('-').map(Number)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(y!, mo! - 1, d!, 20 + 5, 0))
    bookings = [
      ...bookings.map((b) => ({ ...b, pickup_status: (b.id === 'b2' ? 'no_show' : 'picked_up') as DriverBooking['pickup_status'], pickup_status_at: new Date().toISOString() })),
      bk({ id: 'm1', date: addDays(today, 1), holder_name: 'Mario Mañana' }),
    ]
    const user = userEvent.setup()
    render(<AdminApp />)
    const next = await screen.findByRole('region', { name: 'Lo que sigue' })
    await waitFor(() => expect(within(next).getByText('Día cerrado')).toBeInTheDocument())
    expect(within(next).queryByRole('link', { name: /Ir a.*punto de encuentro/ })).not.toBeInTheDocument()
    // Resumen: 3 clientes, 4 pasajeros llevados (Ana 3 + Carla 1), 1 no salió (Beto).
    expect(within(next).getByText('Pasajeros llevados').nextSibling).toHaveTextContent('4')
    expect(within(next).getByText('No salieron').nextSibling).toHaveTextContent('1')
    // No repite el recordatorio de arriba: el botón ya está en la tarjeta.
    expect(screen.queryByText(/Es hora de avisar a tus clientes de mañana/)).not.toBeInTheDocument()
    expect(within(next).getByText('Mañana: 1 cliente sin aviso.')).toBeInTheDocument()
    await user.click(within(next).getByRole('button', { name: /Avisar a los de mañana/ }))
    expect(await screen.findByRole('link', { name: /Confirmar recogida → Mario Mañana/ })).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('marca recogido al instante y lo puede deshacer', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByRole('button', { name: 'Ver detalle de Ana María López' })).closest('li')!
    await user.click(within(card).getByRole('button', { name: 'Recogido' }))
    expect(rpcs).toContainEqual({ name: 'driver_set_pickup', body: { p_id: 'b1', p_status: 'picked_up' } })
    await waitFor(() => expect(screen.queryByText('Ana María López')).not.toBeInTheDocument())
    expect(screen.getByRole('progressbar', { name: 'Recogidos' })).toHaveAttribute('aria-valuenow', '2')
    await user.click(screen.getByRole('button', { name: /Listos/ }))
    const done = (await screen.findByRole('button', { name: 'Ver detalle de Ana María López' })).closest('li')!
    await user.click(within(done).getByRole('button', { name: /Recogido .*Deshacer/ }))
    expect(rpcs).toContainEqual({ name: 'driver_set_pickup', body: { p_id: 'b1', p_status: 'pending' } })
  })

  it('el mismo día, el botón de WhatsApp manda «voy en camino» y deja constancia', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const link = await screen.findByRole('link', { name: 'Voy en camino por WhatsApp a Ana María López' })
    const href = link.getAttribute('href')!
    expect(href.startsWith('https://wa.me/573001234567?text=')).toBe(true)
    const text = decodeURIComponent(href.split('?text=')[1]!)
    expect(text).toContain('Soy Juan Pérez, tu conductor para la experiencia de *Parasail*')
    expect(text).not.toContain('Parasail Cartagena')
    expect(text).toContain('Ya voy en camino')
    expect(text).toContain('en unos minutos')
    link.addEventListener('click', (e) => e.preventDefault())
    await user.click(link)
    expect(rpcs).toContainEqual({ name: 'driver_mark_messaged', body: { p_id: 'b1', p_kind: 'onway' } })
    expect(await screen.findAllByText(/^Enviado /)).not.toHaveLength(0)
  })

  it('la noche anterior (reservas de mañana) manda el aviso de la noche', async () => {
    bookings = [bk({ id: 'm1', date: addDays(today, 1) })]
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /MAÑANA/ }))
    const link = await screen.findByRole('link', { name: 'Confirmar recogida por WhatsApp a Ana María López' })
    expect(decodeURIComponent(link.getAttribute('href')!)).toContain('Te recojo *mañana a las 5:00 a. m.*')
    link.addEventListener('click', (e) => e.preventDefault())
    await user.click(link)
    expect(rpcs).toContainEqual({ name: 'driver_mark_messaged', body: { p_id: 'm1', p_kind: 'night' } })
  })

  it('en el detalle se elige cuál de los 2 avisos enviar', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Ver detalle de Ana María López' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /1\. Confirmar recogida/ }))
    const send = within(dialog).getByRole('link', { name: 'WhatsApp' })
    expect(decodeURIComponent(send.getAttribute('href')!)).toContain('salimos puntuales')
  })

  it('«Lo que sigue» (mañana): avisar a los clientes uno por uno, con las instrucciones; se puede saltar', async () => {
    bookings = [bk({ id: 'm1', date: addDays(today, 1), holder_name: 'Mario Mañana', pickup_time: '04:40' }), bk({ id: 'm2', date: addDays(today, 1), holder_name: 'Nora Noche' })]
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /MAÑANA/ }))
    const next = await screen.findByRole('region', { name: 'Lo que sigue' })
    expect(await within(next).findByText('Avisa a tus clientes')).toBeInTheDocument()
    expect(within(next).getByRole('list').textContent).toMatch(/En WhatsApp toca Enviar/)
    const first = within(next).getByRole('link', { name: 'Confirmar recogida → Mario Mañana' })
    first.addEventListener('click', (e) => e.preventDefault())
    await user.click(first)
    expect(rpcs).toContainEqual({ name: 'driver_mark_messaged', body: { p_id: 'm1', p_kind: 'night' } })
    expect(await within(next).findByRole('link', { name: 'Confirmar recogida → Nora Noche' })).toBeInTheDocument()
    await user.click(within(next).getByRole('button', { name: 'Saltar este cliente' }))
    expect(await within(next).findByRole('button', { name: 'Volver a los que salté' })).toBeInTheDocument()
  })

  it('cuando todos los de mañana tienen el aviso, se lo dice claro', async () => {
    bookings = [bk({ id: 'm1', date: addDays(today, 1), messaged_at: new Date().toISOString() })]
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /MAÑANA/ }))
    expect(await screen.findByText('Todos tus clientes ya tienen el aviso')).toBeInTheDocument()
  })

  it('recordatorio en el panel: a las 8 p. m. pide avisar a los clientes de mañana y lleva a ese día', async () => {
    const [y, mo, d] = today.split('-').map(Number)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(y!, mo! - 1, d!, 20 + 5, 0))
    bookings = [...bookings, bk({ id: 'm1', date: addDays(today, 1), holder_name: 'Mario Mañana' })]
    const user = userEvent.setup()
    render(<AdminApp />)
    const banner = await screen.findByText(/Es hora de avisar a tus clientes de mañana/)
    expect(banner).toHaveTextContent('faltan 1')
    await user.click(within(banner.closest('[role="status"]') as HTMLElement).getByRole('button', { name: 'Ir' }))
    expect(await screen.findByRole('link', { name: /Confirmar recogida → Mario Mañana/ })).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('recordatorio: si está viendo otro día cuando ya casi sale, le avisa que hoy recoge y lo lleva a HOY', async () => {
    const [y, mo, d] = today.split('-').map(Number)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(y!, mo! - 1, d!, 4 + 5, 0))
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /MAÑANA/ }))
    const banner = await screen.findByText(/Hoy recoges desde las 4:50 a\. m\./)
    expect(banner).toHaveTextContent('faltan 2')
    await user.click(within(banner.closest('[role="status"]') as HTMLElement).getByRole('button', { name: 'Ir' }))
    expect(await screen.findByText(/^Hoy, /)).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('la ruta aproximada lista las paradas y abre Google Maps', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Ruta aproximada · 2 paradas/ }))
    expect(screen.getByRole('link', { name: /Abrir la ruta en Google Maps/ })).toHaveAttribute('href', expect.stringContaining('https://www.google.com/maps/dir/?api=1'))
    expect(screen.getByText('El punto de encuentro')).toBeInTheDocument()
    // La dirección del punto de encuentro es solo el destino interno del mapa: no se muestra en la pantalla.
    expect(screen.queryByText(business.driverMeetingPoint.query)).not.toBeInTheDocument()
    expect(new URL(screen.getByRole('link', { name: /Abrir la ruta en Google Maps/ }).getAttribute('href')!).searchParams.get('destination')).toBe(business.driverMeetingPoint.query)
  })

  it('en el detalle cambia la hora de recogida', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Ver detalle de Ana María López' }))
    const dialog = screen.getByRole('dialog')
    const input = within(dialog).getByLabelText('Hora de recogida')
    await user.clear(input)
    await user.type(input, '04:40')
    await user.click(within(dialog).getByRole('button', { name: /Guardar hora/ }))
    expect(rpcs).toContainEqual({ name: 'driver_set_pickup_time', body: { p_id: 'b1', p_time: '04:40' } })
  })

  it('guarda su vehículo y placa en Mi perfil', async () => {
    const user = userEvent.setup()
    window.location.hash = '#/admin/perfil'
    render(<AdminApp />)
    const plate = await screen.findByLabelText('Placa')
    await user.clear(plate)
    await user.type(plate, 'xyz987')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(rpcs).toContainEqual({ name: 'driver_save_profile', body: { p_phone: '', p_vehicle: 'Van blanca', p_plate: 'XYZ987' } })
  })
})

describe('administrador → Transporte', () => {
  it('crea un conductor con sus productos', async () => {
    me = ADMIN
    routes['driver-users'] = { rows: [] }
    window.location.hash = '#/admin/conductores'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Nuevo conductor/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Nombre'), 'Juan Conductor')
    await user.type(within(dialog).getByLabelText('Correo de acceso'), 'juan@x.co')
    await user.type(within(dialog).getByLabelText(/Contraseña inicial/), 'clave-segura-123')
    await user.click(within(dialog).getByLabelText(/Parasail para/))
    await user.click(within(dialog).getByRole('button', { name: 'Crear usuario' }))
    expect(posts).toContainEqual({ path: 'users', body: { role: 'driver', full_name: 'Juan Conductor', email: 'juan@x.co', password: 'clave-segura-123', products: ['parasail'] } })
  })

  it('edita los mensajes de WhatsApp por producto: trae el ejemplo, se ve la vista previa y se guarda', async () => {
    me = ADMIN
    routes['driver-users'] = { rows: [] }
    window.location.hash = '#/admin/avisos/conductores'
    const user = userEvent.setup()
    render(<AdminApp />)
    const box = await screen.findByLabelText(/Texto de «Confirmar recogida» para Parasail/)
    // El ejemplo trae la hora, el hotel y la puntualidad.
    expect((box as HTMLTextAreaElement).value).toContain('Te recojo *{cuando}* en *{hotel}*')
    expect((box as HTMLTextAreaElement).value).toContain('salimos puntuales')
    expect(screen.getAllByText('Ejemplo').length).toBeGreaterThan(0)
    await user.clear(box)
    await user.type(box, 'Hola {{nombre}, te recojo {{cuando}')
    expect(screen.getByText(/Hola Ana, te recojo mañana a las 5:00 a\. m\./)).toBeInTheDocument()
    const section = box.closest('section')!
    await user.click(within(section).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'admin_save_driver_message', body: { p_experience: 'parasail', p_kind: 'night', p_body: 'Hola {nombre}, te recojo {cuando}' } }))
  })
})
