import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { byDate, seatText, seatTone, shortName, turnClosed } from './availability/model'
import { contactToWa, waToContact } from './availability/ContactFields'

/* Panel «Control de disponibilidad» y pantallas nuevas del administrador, contra una API simulada. */

/*
 * Parasail Cartagena vende un solo producto (Parasail). Sus horarios de la web están PENDIENTES en el catálogo (slots: []), así que
 * aquí se simula uno con tres salidas: 5:30 a. m., 5:30 p. m. y 6:15 p. m. (esta recoge a las 5:30 p. m.).
 */
vi.mock('../config/experiences', async (importOriginal) => {
  const real = await importOriginal<typeof import('../config/experiences')>()
  const parasail = {
    ...real.experiences[0]!,
    slots: [
      { id: 'morning_0530' as const, startTime: '05:30' },
      { id: 'afternoon_1730' as const, startTime: '17:30' },
      { id: 'night' as const, startTime: '18:15', pickupTime: '17:30' },
    ],
  }
  return { ...real, experiences: [parasail], experienceById: (id: string) => (id === 'parasail' ? parasail : undefined) }
})

const today = todayIso()
const tomorrow = addDays(today, 1)
type Rpc = { name: string; body: Record<string, unknown> }
let rpcs: Rpc[]
let posts: { path: string; body: Record<string, unknown> }[]
let routes: Record<string, unknown>
let me: Record<string, unknown>

const OSCAR = { id: 'v1', role: 'availability', full_name: 'Oscar Guía', provider_id: null, provider_name: null }
const ADMIN = { id: 'a1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }

const profile = { full_name: 'Oscar Guía', email: 'oscar@x.co', created_at: '2026-11-01T10:00:00Z', products: [{ experience_id: 'parasail', turns: ['05:30', '17:30', '18:15'] }], last_update: null }
const ownBoard = (date: string) => ({
  from: date, to: date, role: 'availability', products: ['parasail'], unassigned: [],
  slots: [
    { experience_id: 'parasail', date, turn: '05:30', capacity: 20, company: 0, mine: 0, others: 0, available: 20 },
    { experience_id: 'parasail', date, turn: '17:30', capacity: 20, company: 8, mine: 5, others: 2, available: 5 },
    { experience_id: 'parasail', date, turn: '18:15', capacity: 12, company: 12, mine: 0, others: 0, available: 0 },
  ],
})
const booking = { id: 'b1', date: today, experience_id: 'parasail', slot_id: 'afternoon_1730', start_time: null, turn: '17:30', plan_name: null, holder_name: 'Ana Web', holder_phone: '+57 3001234567', adults: 2, children: 1, infants: 0, pax: 3, booking_status: 'confirmed', attendance_status: 'pending', payable_cop: 390000, paid_cop: 78000, balance_cop: 312000, created_at: '2026-11-01T10:00:00Z', lodging: 'Hotel Sol' }

/** Fija la hora de las pruebas a `hhmm` de HOY en Colombia (UTC−5): las salidas que ya cerraron dependen de la hora. */
const setBogotaTime = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  const [y, mo, d] = today.split('-').map(Number)
  vi.setSystemTime(Date.UTC(y!, mo! - 1, d!, h! + 5, m!))
}

beforeEach(() => {
  // Solo el reloj (no los temporizadores): por defecto las 5:00 a. m., cuando ninguna salida de hoy ha cerrado.
  vi.useFakeTimers({ toFake: ['Date'] })
  setBogotaTime('05:00')
  rpcs = []
  posts = []
  routes = {}
  me = OSCAR
  window.location.hash = '#/admin'
  vi.stubGlobal('fetch', async (input: string, init: { method?: string; body?: string } = {}) => {
    const url = new URL(String(input), 'https://parasailcartagena.com')
    const route = url.pathname.replace('/api/admin/', '')
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (route === 'auth/me') return ok({ me })
    if (route.startsWith('rpc/')) {
      rpcs.push({ name: route.slice(4), body })
      const r = routes[`rpc:${route.slice(4)}`]
      return ok({ ok: true, result: typeof r === 'function' ? r(body) : (r ?? null) })
    }
    if (init.method === 'POST') {
      posts.push({ path: route, body })
      return ok({ ok: true })
    }
    if (route === 'availability-board') {
      const from = url.searchParams.get('from') ?? today
      return ok(routes.board ?? ownBoard(from))
    }
    if (route in routes) return ok(routes[route])
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('reglas de presentación del inventario', () => {
  it('colores y textos de los cupos', () => {
    expect(seatText(0, 20)).toBe('Agotado')
    expect(seatText(5, 20)).toBe('5 libres')
    expect(seatText(1, 20)).toBe('1 libre')
    expect(seatText(null, null)).toBe('Sin límite')
    expect(seatTone(0, 20)).toBe('danger')
    expect(seatTone(3, 20)).toBe('warning')
    expect(seatTone(15, 20)).toBe('success')
    expect(seatTone(null, null)).toBe('neutral')
  })
  it('agrupa por fecha y por producto, con las salidas en orden de hora', () => {
    const g = byDate([
      { date: tomorrow, experience_id: 'parasail', turn: '18:15' },
      { date: today, experience_id: 'parasail', turn: '18:15' },
      { date: today, experience_id: 'parasail', turn: '17:30' },
      { date: today, experience_id: 'parasail', turn: '05:30' },
    ])
    expect(g.map((d) => d.date)).toEqual([today, tomorrow])
    expect(g[0]!.products.map((p) => [p.id, p.slots.map((s) => s.turn)])).toEqual([['parasail', ['05:30', '17:30', '18:15']]])
    expect(g[1]!.products.map((p) => [p.id, p.slots.map((s) => s.turn)])).toEqual([['parasail', ['18:15']]])
  })
})

describe('panel «Control de disponibilidad»', () => {
  beforeEach(() => {
    routes['availability-profile'] = profile
    routes['availability-bookings'] = { rows: [booking], total: 1, page: 1, size: 100 }
  })

  it('es un panel aparte: sus 6 secciones y nada del panel de asesores ni del administrador', async () => {
    render(<AdminApp />)
    // Computador: 5 pestañas centradas, con «Registrar» al centro como en el celular; «Mi perfil» va arriba con el nombre, junto a «Salir».
    const tabs = await screen.findByRole('navigation', { name: 'Secciones' })
    expect(within(tabs).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Inicio', 'Cupos', 'Registrar', 'Reservas', 'Historial'])
    expect(within(screen.getAllByRole('banner')[0]!).getByRole('button', { name: /Oscar Guía/ })).toBeInTheDocument()
    expect(within(screen.getAllByRole('banner')[0]!).getByRole('button', { name: 'Salir' })).toBeInTheDocument()
    // El catálogo de hoteles es interno del buscador: no hay botón ni pantalla «Hoteles» en este panel.
    expect(screen.queryByRole('button', { name: /Hoteles/ })).not.toBeInTheDocument()
    // Celular: abajo 5, con «Registrar» justo al centro; «Mi perfil» va arriba, junto a cerrar sesión.
    const menu = screen.getByRole('navigation', { name: 'Menú' })
    expect(within(menu).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Inicio', 'Disponibilidad', 'Registrar unidades vendidas', 'Reservas', 'Historial de movimientos',
    ])
    const header = screen.getAllByRole('banner')[0]!
    expect(within(header).getByRole('button', { name: 'Mi perfil' })).toBeInTheDocument()
    expect(within(header).getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Principal' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Nueva venta|Pagos|Comisiones|Ingresos/)).not.toBeInTheDocument()
    await waitFor(() => expect(window.location.hash).toBe('#/admin/inicio'))
  })

  it('inicio: saludo, productos autorizados, cupos de hoy y reservas de hoy (sin botón grande de registrar)', async () => {
    render(<AdminApp />)
    expect(await screen.findByText(/Oscar!/)).toBeInTheDocument()
    // Sus productos autorizados (Parasail Cartagena vende uno solo: Parasail).
    const products = await screen.findByLabelText('Productos autorizados')
    expect(products.textContent).toBe('Parasail')
    // Cupos de hoy: una casilla por salida con los libres en grande («5 libres de 20»; agotado en rojo).
    expect(await screen.findByRole('button', { name: 'Parasail, 5:30 p. m.: 5 libres de 20' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Parasail, 6:15 p. m.: Agotado de 12' })).toBeInTheDocument()
    expect(screen.getByText('Ana Web')).toBeInTheDocument()
    expect(screen.getByText('Recogida: Hotel Sol')).toBeInTheDocument()
    // Sin botón grande de registrar en la portada: ya está en el menú («Registrar», al centro en el celular).
    expect(within(screen.getByRole('main')).queryByRole('button', { name: /Registrar unidades vendidas/ })).not.toBeInTheDocument()
    // Sin métricas, ingresos ni comisiones en la portada.
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
  })

  it('reservas de la empresa: datos y dinero solo de consulta; solo cambia la asistencia', async () => {
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Web')).closest('li')!
    expect(within(card).getByRole('link', { name: 'Llamar a Ana Web: +57 3001234567' })).toHaveAttribute('href', 'tel:+573001234567')
    const money = within(card).getByLabelText('Valores (solo consulta)')
    expect(money.textContent).toMatch(/390\.000/)
    expect(money.textContent).toMatch(/78\.000/)
    expect(money.textContent).toMatch(/312\.000/)
    expect(within(card).queryByRole('textbox')).not.toBeInTheDocument() // nada editable de dinero
    await userEvent.setup().click(within(card).getByRole('button', { name: /Asistió/ }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'availability_set_attendance', body: { p_id: 'b1', p_status: 'attended' } }))
    // Nada de dinero se edita: solo la asistencia (más la consulta de pagos por verificar).
    expect(rpcs.map((r) => r.name).filter((n) => n !== 'availability_pending_payments')).toEqual(['availability_set_attendance'])
  })

  it('registrar el pago del saldo: valor, medio y quién lo recibió; queda por verificar', async () => {
    routes['rpc:availability_report_payment'] = 'p1'
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const user = userEvent.setup()
    const card = (await screen.findByText('Ana Web')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /Registrar pago/ }))
    const dialog = await screen.findByRole('dialog', { name: /Registrar pago/ })
    expect(within(dialog).getByText(/El administrador lo confirma después/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Valor que recibiste')).toHaveValue('312000')
    await user.selectOptions(within(dialog).getByLabelText('Medio'), 'nequi')
    await user.click(within(dialog).getByRole('radio', { name: 'Parasail Cartagena' }))
    await user.clear(within(dialog).getByLabelText('Valor que recibiste'))
    await user.type(within(dialog).getByLabelText('Valor que recibiste'), '400000')
    expect(within(dialog).getByText(/No puede ser más que el saldo/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Registrar pago' })).toBeDisabled()
    await user.clear(within(dialog).getByLabelText('Valor que recibiste'))
    await user.type(within(dialog).getByLabelText('Valor que recibiste'), '312000')
    await user.click(within(dialog).getByRole('button', { name: 'Registrar pago' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'availability_report_payment')?.body).toMatchObject({ p_booking: 'b1', p_amount: 312000, p_method: 'nequi', p_received_by: 'us' }))
  })

  it('con un pago por verificar, la reserva lo muestra y solo deja registrar lo que falta', async () => {
    routes['rpc:availability_pending_payments'] = [{ booking_id: 'b1', amount: 312000, method: 'efectivo', received_by: 'provider', mine: true, created_at: '2026-11-09T10:00:00Z' }]
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Web')).closest('li')!
    expect(await within(card).findByText(/Pago por verificar: \$\s?312\.000/)).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /Registrar pago/ })).not.toBeInTheDocument()
  })

  it('reservas: las de Parasail Cartagena completas y las propias (solo nombre del cliente y cupos), juntas por día y salida', async () => {
    routes['my-movements'] = {
      rows: [
        { id: 'own1', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: today, turn: '05:30', units: 3, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'Familia Ruiz' },
        { id: 'own0', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: today, turn: '05:30', units: 1, kind: 'sale', corrects_id: null, note: null, net_units: 0, customer_name: 'Cancelada' },
      ],
      total: 2, page: 1, size: 100,
    }
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const own = (await screen.findByText('Familia Ruiz')).closest('li')!
    expect(within(own).getByText('Tu venta')).toBeInTheDocument()
    expect(own.textContent).toMatch(/Parasail · 5:30 a\. m\. · 2 cupos/)
    // Lo propio no lleva teléfono ni dinero; la reserva de Parasail Cartagena sí lo trae todo.
    expect(within(own).queryByRole('link')).not.toBeInTheDocument()
    expect(within(own).queryByLabelText('Valores (solo consulta)')).not.toBeInTheDocument()
    // Sus botones: si el cliente salió o no se presentó (es de hoy) y «Eliminar» (para una venta repetida); no hay cobros.
    expect(within(own).getAllByRole('button').map((x) => x.textContent?.trim())).toEqual(['Sin marcar', 'Salió', 'No se presentó', 'Editar cupos', 'Eliminar'])
    expect(within((await screen.findByText('Ana Web')).closest('li')!).getByLabelText('Valores (solo consulta)')).toBeInTheDocument()
    // La salida de 5:30 a. m. va antes que la de 5:30 p. m.; una venta corregida a 0 no aparece.
    const names = screen.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)
    expect(names.indexOf('Familia Ruiz')).toBeLessThan(names.indexOf('Ana Web'))
    expect(screen.queryByText('Cancelada')).not.toBeInTheDocument()
    expect(screen.getByText(/1 de Parasail Cartagena · 3 personas · 1 tuya · 2 cupos/)).toBeInTheDocument()
  })

  it('reservas: por día; las que ya asistieron (o no) bajan a «Ya atendidas», plegadas y en filas cortas', async () => {
    routes['availability-bookings'] = {
      rows: [booking, { ...booking, id: 'b2', holder_name: 'Beto Listo', attendance_status: 'attended' }, { ...booking, id: 'b3', date: tomorrow, holder_name: 'Carla Mañana' }],
      total: 3, page: 1, size: 100,
    }
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const user = userEvent.setup()
    // Una sección por día (hoy y mañana).
    await screen.findByText('Ana Web')
    expect(screen.getAllByRole('region')).toHaveLength(2)
    expect(screen.getByText('Ana Web')).toBeInTheDocument()
    expect(screen.getByText('Carla Mañana')).toBeInTheDocument()
    // La que ya asistió no está entre las pendientes: está plegada en «Ya atendidas».
    expect(screen.queryByText('Beto Listo')).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: /Ya atendidas \(1\)/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    const row = screen.getByText('Beto Listo').closest('li')!
    expect(within(row).getByText('Asistió')).toBeInTheDocument()
    // Se abre para corregir la asistencia.
    await user.click(within(row).getByRole('button', { expanded: false }))
    expect(within(row).getByRole('group', { name: /Asistencia de Beto Listo/ })).toBeInTheDocument()
  })

  it('reservas: por defecto «Próximas» trae todo lo que viene (no solo 7 días) y «Pasadas» los últimos 30', async () => {
    const asked: string[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (String(input).includes('availability-bookings')) asked.push(new URL(String(input), 'https://x.co').searchParams.toString())
      return base(input, init as never)
    })
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const dates = await screen.findByRole('group', { name: 'Fechas' })
    expect(within(dates).getByRole('button', { name: 'Próximas' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(asked.at(-1)).toContain(`from=${today}&to=${addDays(today, 365)}`))
    await userEvent.setup().click(within(dates).getByRole('button', { name: 'Pasadas' }))
    await waitFor(() => expect(asked.at(-1)).toContain(`from=${addDays(today, -30)}&to=${addDays(today, -1)}`))
  })

  it('después de las 6:00 a. m. la salida de las 5:30 a. m. de hoy se ve «Ya salió» y no deja registrar; las de la tarde siguen', async () => {
    setBogotaTime('06:00')
    render(<AdminApp />)
    const closed = await screen.findByRole('button', { name: 'Parasail, 5:30 a. m.: ya salió sin ventas' })
    expect(screen.getByRole('button', { name: 'Parasail, 5:30 p. m.: 5 libres de 20' })).toBeInTheDocument()
    await userEvent.setup().click(closed)
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText(/Esta salida ya salió/)).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /Registrar venta/ })).not.toBeInTheDocument()
  })

  it('una salida que ya pasó dice con cuántos cupos salió: «sin ventas» solo si de verdad no vendió', async () => {
    setBogotaTime('06:00')
    // La de las 5:30 a. m. salió con 4 cupos: 2 reservas de Parasail Cartagena y 2 que registró el aliado.
    const base = ownBoard(today)
    routes.board = { ...base, slots: base.slots.map((s) => (s.turn === '05:30' ? { ...s, company: 2, mine: 2, available: 16 } : s)) }
    render(<AdminApp />)
    const closed = await screen.findByRole('button', { name: 'Parasail, 5:30 a. m.: ya salió con 4 cupos vendidos' })
    expect(closed).not.toHaveTextContent('sin ventas')
    expect(closed).toHaveTextContent(/4 cupos/)
  })

  it('una salida que ya pasó cuenta lo vendido y, aparte, cuántos no se presentaron (siguen contando como vendidos)', async () => {
    setBogotaTime('06:00')
    const base = ownBoard(today)
    routes.board = { ...base, slots: base.slots.map((s) => (s.turn === '05:30' ? { ...s, company: 2, mine: 2, available: 16 } : s)) }
    routes['availability-no-shows'] = { rows: [{ experience_id: 'parasail', date: today, turn: '05:30', units: 2 }] }
    render(<AdminApp />)
    const closed = await screen.findByRole('button', { name: 'Parasail, 5:30 a. m.: ya salió con 4 cupos vendidos · 2 no se presentaron' })
    expect(closed).toHaveTextContent(/4 cupos/)
    // Uno solo, en singular; y nunca más de lo vendido.
    routes['availability-no-shows'] = { rows: [{ experience_id: 'parasail', date: today, turn: '05:30', units: 1 }] }
  })

  it('una venta propia de hoy se marca «No se presentó»: queda anotada en las reservas del día y pasa a «Ya atendidas»', async () => {
    routes['my-movements'] = { rows: [{ id: '11111111-1111-4111-8111-111111111111', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: today, turn: '05:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'Belén Vásquez' }], total: 1, page: 1, size: 100 }
    routes['availability-bookings'] = { rows: [], total: 0, page: 1, size: 100 }
    window.location.hash = '#/admin/reservas'
    const user = userEvent.setup()
    render(<AdminApp />)
    const own = (await screen.findByText('Belén Vásquez')).closest('li')!
    const grupo = within(own).getByRole('group', { name: '¿Salió Belén Vásquez?' })
    expect(within(grupo).getByRole('button', { name: 'Sin marcar' })).toHaveAttribute('aria-pressed', 'true')
    // Al marcarla, la base ya la devuelve marcada.
    routes['sale-attendance'] = { rows: [{ movement_id: '11111111-1111-4111-8111-111111111111', status: 'no_show' }], total: 1, page: 1, size: 100 }
    await user.click(within(grupo).getByRole('button', { name: 'No se presentó' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'availability_set_sale_attendance', body: { p_id: '11111111-1111-4111-8111-111111111111', p_status: 'no_show' } }))
    // Pasa a «Ya atendidas», con su marca; se puede abrir para corregirla.
    await user.click(await screen.findByRole('button', { name: /Ya atendidas \(1\)/ }))
    const fila = (await screen.findByText('Belén Vásquez')).closest('li')!
    expect(within(fila).getByText('No se presentó')).toBeInTheDocument()
    await user.click(within(fila).getByRole('button', { name: /Belén Vásquez/ }))
    const abierta = within(fila).getByRole('group', { name: '¿Salió Belén Vásquez?' })
    expect(within(abierta).getByRole('button', { name: 'No se presentó' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(fila).getByText(/Sigue contando como vendida/)).toBeInTheDocument()
  })

  it('mientras la base no tenga dónde guardar la marca (falta aplicar el SQL), no se ofrecen los botones: la venta se ve como siempre', async () => {
    routes['my-movements'] = { rows: [{ id: '44444444-4444-4444-8444-444444444444', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: today, turn: '05:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'Sin Tabla' }], total: 1, page: 1, size: 100 }
    routes['availability-bookings'] = { rows: [], total: 0, page: 1, size: 100 }
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: { method?: string; body?: string }) =>
      String(input).includes('sale-attendance') ? new Response(JSON.stringify({ error: 'migration_pending' }), { status: 503 }) : base(input, init as never))
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const card = (await screen.findByText('Sin Tabla')).closest('li')!
    await waitFor(() => expect(within(card).queryByRole('group', { name: /¿Salió/ })).not.toBeInTheDocument())
    expect(within(card).getByRole('button', { name: 'Eliminar' })).toBeInTheDocument()
  })

  it('una venta propia de mañana todavía no se puede marcar; y el inicio muestra la marca de las de hoy', async () => {
    routes['my-movements'] = { rows: [{ id: '22222222-2222-4222-8222-222222222222', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: addDays(today, 1), turn: '05:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'De Mañana' }], total: 1, page: 1, size: 100 }
    routes['availability-bookings'] = { rows: [], total: 0, page: 1, size: 100 }
    window.location.hash = '#/admin/reservas'
    const first = render(<AdminApp />)
    const card = (await screen.findByText('De Mañana')).closest('li')!
    expect(within(card).queryByRole('group', { name: /¿Salió/ })).not.toBeInTheDocument()
    first.unmount()
    routes['my-movements'] = { rows: [{ id: '33333333-3333-4333-8333-333333333333', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: today, turn: '05:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'De Hoy' }], total: 1, page: 1, size: 100 }
    routes['sale-attendance'] = { rows: [{ movement_id: '33333333-3333-4333-8333-333333333333', status: 'attended' }], total: 1, page: 1, size: 100 }
    window.location.hash = '#/admin/inicio'
    render(<AdminApp />)
    const fila = (await screen.findByText('De Hoy')).closest('li')!
    expect(await within(fila).findByText('Salió')).toBeInTheDocument()
    expect(within(fila).getByText('Tu venta')).toBeInTheDocument()
  })

  it('el inicio muestra también las reservas propias de hoy', async () => {
    routes['my-movements'] = { rows: [{ id: 'own1', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: today, turn: '18:15', units: 4, kind: 'sale', corrects_id: null, note: null, net_units: 4, customer_name: 'Grupo Bogotá' }], total: 1, page: 1, size: 100 }
    render(<AdminApp />)
    const own = (await screen.findByText('Grupo Bogotá')).closest('li')!
    expect(own.textContent).toMatch(/Parasail · 4 cupos/)
    expect(within(own).getByText('Tu venta')).toBeInTheDocument()
  })

  it('cada reserva muestra el hotel de recogida con su enlace al mapa (y la hora de recogida de la salida que la tiene)', async () => {
    routes['availability-bookings'] = {
      rows: [booking, { ...booking, id: 'b2', slot_id: 'night', turn: '18:15', holder_name: 'Luis Noche', lodging: 'Hotel Las Américas' }, { ...booking, id: 'b3', holder_name: 'Sin Hotel', lodging: null }],
      total: 3, page: 1, size: 100,
    }
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const card = (name: string) => within(screen.getByText(name).closest('li')!).getByLabelText('Recogida')
    await screen.findByText('Ana Web')
    expect(card('Ana Web').textContent).toContain('Hotel Sol')
    expect(within(card('Ana Web')).getByRole('link', { name: 'Mapa' })).toHaveAttribute('href', expect.stringContaining('Hotel%20Sol'))
    // La salida de las 6:15 p. m. recoge a las 5:30 p. m. (la hora del catálogo de la web); la de las 5:30 p. m. no tiene recogida aparte.
    expect(card('Luis Noche').textContent).toMatch(/Recogida · 5:30 p\. m\..*Hotel Las Américas/)
    expect(card('Ana Web').textContent).not.toMatch(/Recogida · \d/)
    expect(card('Sin Hotel').textContent).toContain('Sin hotel registrado')
    expect(within(card('Sin Hotel')).queryByRole('link')).not.toBeInTheDocument()
  })

  it('la asistencia no se marca antes del día de la actividad', async () => {
    routes['availability-bookings'] = { rows: [{ ...booking, date: tomorrow }], total: 1, page: 1, size: 100 }
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Web')).closest('li')!
    // Antes del día no hay botones de asistencia (no ocupan lugar en la tarjeta).
    expect(within(card).queryByRole('button', { name: /Asistió/ })).not.toBeInTheDocument()
    expect(within(card).queryByRole('group', { name: /Asistencia/ })).not.toBeInTheDocument()
  })

  it('disponibilidad: la semana de un producto; el detalle explica el número y lleva a registrar con todo elegido', async () => {
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    const user = userEvent.setup()
    // Un solo producto: la semana va con su nombre y sin pestañas de producto.
    expect(await screen.findByRole('heading', { name: 'Parasail' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Producto' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.: 5 libres de 20$/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Parasail · 5:30 p. m.' })
    expect(within(sheet).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Capacidad de la salida20', 'Reservas de Parasail Cartagena8', 'Tus unidades5', 'Otros canales (en total)2', 'Libres5'])
    await user.click(within(sheet).getByRole('button', { name: /Registrar venta/ }))
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/registrar/parasail_${today}_1730`))
    expect(await screen.findByText('Quedan 5 de 20 cupos.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Parasail', pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /5:30 p\. m\.\s*5 libres/, pressed: true })).toBeInTheDocument()
  })

  it('una salida agotada no ofrece registrar', async () => {
    window.location.hash = '#/admin/inicio'
    render(<AdminApp />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Parasail, 6:15 p. m.: Agotado de 12' }))
    const sheet = await screen.findByRole('dialog', { name: 'Parasail · 6:15 p. m.' })
    expect(within(sheet).getByText('Agotado')).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /Registrar/ })).not.toBeInTheDocument()
  })

  it('registrar unidades vendidas: producto, fecha, horario con sus cupos, nombre del cliente y cupos reservados', async () => {
    routes['rpc:record_inventory_units'] = { id: 'm1', turn: '17:30', available: 2 }
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Parasail' }))
    // El horario agotado no se puede elegir; cada horario muestra sus cupos.
    expect(await screen.findByRole('button', { name: /6:15 p\. m\.\s*Agotado/ })).toBeDisabled()
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.\s*5 libres/ }))
    expect(screen.getByText('Quedan 5 de 20 cupos.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Una más' }))
    await user.click(screen.getByRole('button', { name: 'Una más' }))
    // Solo el nombre del cliente y los cupos (sin observación). Sin nombre no deja registrar.
    expect(screen.queryByLabelText(/Observación/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar 3 cupos' })).toBeDisabled()
    await user.type(screen.getByLabelText(/Nombre del cliente/), 'María Gómez')
    await user.click(screen.getByRole('button', { name: 'Registrar 3 cupos' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'record_inventory_units', body: { p_experience: 'parasail', p_date: today, p_turn: '17:30', p_units: 3, p_note: null, p_customer: 'María Gómez' } }))
    expect(await screen.findByText('Registraste 3 cupos')).toBeInTheDocument()
    expect(screen.getByText('Cliente: María Gómez')).toBeInTheDocument()
    expect(screen.getByText('Quedan 2 cupos en ese horario.')).toBeInTheDocument()
  })

  it('registrar con hotel (de la lista) y WhatsApp (+57 por defecto): se guardan aparte con la venta registrada', async () => {
    routes['rpc:record_inventory_units'] = { id: 'm9', turn: '17:30', available: 4 }
    routes['rpc:availability_hotel_names'] = ['Hotel Tower', 'Hotel Caribe Plaza']
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Parasail' }))
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.\s*5 libres/ }))
    await user.type(screen.getByLabelText(/Nombre del cliente/), 'Laura Melo')
    // Hotel: un buscador. Sin escribir no despliega nada; al escribir salen solo los que coinciden.
    const hotel = screen.getByRole('combobox', { name: 'Hotel del cliente (opcional)' })
    await user.click(hotel)
    expect(screen.queryByRole('listbox', { name: 'Hoteles' })).not.toBeInTheDocument()
    await user.type(hotel, 'tow')
    const list = await screen.findByRole('listbox', { name: 'Hoteles' })
    expect(within(list).getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['Hotel Tower', 'Crear «tow»'])
    await user.click(within(list).getByRole('option', { name: 'Hotel Tower' }))
    expect(hotel).toHaveValue('Hotel Tower')
    // WhatsApp: el país ya es Colombia (+57); solo se escribe el número. Sin texto de ayuda de Instagram/Facebook.
    expect(screen.getByRole('button', { name: /País del indicativo: .* \+57/ })).toBeInTheDocument()
    expect(screen.queryByText(/Instagram|Facebook/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('WhatsApp del cliente (opcional)'), '300 123 4567')
    await user.click(screen.getByRole('button', { name: 'Registrar 1 cupo' }))
    // Elegir un hotel que ya está en la lista no lo vuelve a agregar al catálogo.
    await waitFor(() => expect(rpcs.map((r) => r.name).filter((n) => n !== 'availability_hotel_names')).toEqual(['record_inventory_units', 'set_sale_contact']))
    expect(rpcs.find((r) => r.name === 'set_sale_contact')!.body).toEqual({ p_id: 'm9', p_lodging: 'Hotel Tower', p_contact: '+57 3001234567' })
    expect(await screen.findByText('Registraste 1 cupo')).toBeInTheDocument()
  })

  it('hotel que no está en la lista: «Crear» lo deja escrito, se guarda y queda en el catálogo para todos', async () => {
    routes['rpc:record_inventory_units'] = { id: 'm9', turn: '17:30', available: 4 }
    routes['rpc:availability_hotel_names'] = ['Hotel Tower']
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Parasail' }))
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.\s*5 libres/ }))
    await user.type(screen.getByLabelText(/Nombre del cliente/), 'Laura Melo')
    await user.type(screen.getByRole('combobox', { name: 'Hotel del cliente (opcional)' }), 'Posada Nueva')
    const list = await screen.findByRole('listbox', { name: 'Hoteles' })
    expect(within(list).getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['Crear «Posada Nueva»'])
    await user.click(within(list).getByRole('option'))
    await user.click(screen.getByRole('button', { name: 'Registrar 1 cupo' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_sale_contact')?.body).toEqual({ p_id: 'm9', p_lodging: 'Posada Nueva', p_contact: null }))
    expect(rpcs.find((r) => r.name === 'add_lodging')?.body).toEqual({ p_name: 'Posada Nueva' })
  })

  it('WhatsApp: un número mal escrito no deja registrar; también se puede poner un usuario', async () => {
    routes['rpc:record_inventory_units'] = { id: 'm9', turn: '17:30', available: 4 }
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Parasail' }))
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.\s*5 libres/ }))
    await user.type(screen.getByLabelText(/Nombre del cliente/), 'Laura Melo')
    await user.type(screen.getByLabelText('WhatsApp del cliente (opcional)'), '12345')
    expect(screen.getByText('El celular en Colombia tiene 10 dígitos y empieza por 3.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar 1 cupo' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Usuario' }))
    await user.type(screen.getByLabelText('WhatsApp del cliente (opcional)'), 'lauramelo')
    await user.click(screen.getByRole('button', { name: 'Registrar 1 cupo' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_sale_contact')?.body).toEqual({ p_id: 'm9', p_lodging: null, p_contact: '@lauramelo' }))
  })

  it('sin hotel ni contacto no se llama a set_sale_contact', async () => {
    routes['rpc:record_inventory_units'] = { id: 'm9', turn: '17:30', available: 4 }
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Parasail' }))
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.\s*5 libres/ }))
    await user.type(screen.getByLabelText(/Nombre del cliente/), 'Laura Melo')
    await user.click(screen.getByRole('button', { name: 'Registrar 1 cupo' }))
    expect(await screen.findByText('Registraste 1 cupo')).toBeInTheDocument()
    expect(rpcs.map((r) => r.name).filter((n) => n !== 'availability_hotel_names')).toEqual(['record_inventory_units'])
  })

  it('si todas las salidas de hoy ya cerraron, el formulario pasa solo a mañana (sin aviso)', async () => {
    setBogotaTime('18:45') // 5:30 a. m., 5:30 p. m. y 6:15 p. m. ya cerraron
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Parasail' }))
    // El calendario de la web: ya muestra mañana, y hoy no se puede elegir.
    const user = userEvent.setup()
    const date = screen.getByRole('button', { name: /Fecha de la experiencia/ })
    const [y, , d] = addDays(today, 1).split('-').map(Number)
    expect(date).toHaveTextContent(new RegExp(`${d} \\S+ ${y}`))
    expect(screen.queryByText(/ya cerró|Elige otra fecha/)).not.toBeInTheDocument()
    await user.click(date)
    const cal = screen.getByRole('dialog')
    const [ty, tm, td] = today.split('-').map(Number)
    const label = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ty!, tm! - 1, td!))
    // (El calendario abre en el mes de mañana: el último día del mes, hoy queda en el mes anterior y no se ve.)
    if (today.slice(0, 7) === addDays(today, 1).slice(0, 7)) expect(within(cal).getByRole('button', { name: new RegExp(label, 'i') })).toHaveAttribute('aria-disabled', 'true')
  })

  it('no deja registrar más unidades que los cupos libres', async () => {
    window.location.hash = '#/admin/registrar'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Parasail' }))
    await user.click(await screen.findByRole('button', { name: /5:30 p\. m\.\s*5 libres/ }))
    const qty = screen.getByLabelText('Cantidad')
    await user.clear(qty)
    await user.type(qty, '6')
    expect(screen.getByText('Solo quedan 5 cupos en ese horario.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar 6 cupos' })).toBeDisabled()
  })

  it('historial: corrige un reporte con un ajuste trazable (cantidad correcta + motivo)', async () => {
    routes['my-movements'] = {
      rows: [
        { id: 'adj1', created_at: '2026-11-08T12:00:00Z', experience_id: 'parasail', activity_date: tomorrow, turn: '17:30', units: -1, kind: 'adjustment', corrects_id: 'm1', note: 'Se canceló uno', net_units: null },
        { id: 'm1', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: tomorrow, turn: '17:30', units: 5, kind: 'sale', corrects_id: null, note: null, net_units: 4, customer_name: 'Familia Ruiz' },
      ],
      total: 2, page: 1, size: 100,
    }
    window.location.hash = '#/admin/historial'
    render(<AdminApp />)
    expect(await screen.findByText('4 cupos · Parasail')).toBeInTheDocument()
    expect(screen.getByText('Familia Ruiz')).toBeInTheDocument() // el nombre del cliente que anotó, arriba
    expect(screen.getByText('Reportado al inicio: 5')).toBeInTheDocument()
    expect(screen.getByText(/Ajuste -1 .* Se canceló uno/)).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Editar cupos/ }))
    const qty = screen.getByLabelText('Cantidad correcta')
    await user.clear(qty)
    await user.type(qty, '3')
    const motivo = screen.getByLabelText('Motivo de la corrección')
    expect(motivo).toHaveValue('El cliente quitó personas') // sugerido según el cambio; se puede reemplazar
    await user.clear(motivo)
    await user.type(motivo, 'Otro cliente canceló')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'correct_inventory_movement', body: { p_id: 'm1', p_new_units: 3, p_reason: 'Otro cliente canceló' } }))
  })

  it('reservas: «Editar cupos» en la tarjeta de una venta propia (el cliente agregó una persona)', async () => {
    routes['my-movements'] = {
      rows: [{ id: 'own1', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: tomorrow, turn: '17:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'Familia Ruiz' }],
      total: 1, page: 1, size: 100,
    }
    window.location.hash = '#/admin/reservas'
    render(<AdminApp />)
    const own = (await screen.findByText('Familia Ruiz')).closest('li')!
    const user = userEvent.setup()
    await user.click(within(own).getByRole('button', { name: /Editar cupos/ }))
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled() // sin cambio no hay nada que guardar
    await user.click(screen.getByRole('button', { name: 'Una más' }))
    expect(screen.getByLabelText('Cantidad correcta')).toHaveValue('3')
    expect(screen.getByText(/Se suman 1 cupo/)).toBeInTheDocument()
    expect(screen.getByLabelText('Motivo de la corrección')).toHaveValue('El cliente agregó personas')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'correct_inventory_movement', body: { p_id: 'own1', p_new_units: 3, p_reason: 'El cliente agregó personas' } }))
  })

  it('historial: elimina una venta repetida (la deja en 0 con motivo) y marca la posible duplicada', async () => {
    routes['my-movements'] = {
      rows: [
        { id: 'm2', created_at: '2026-11-08T10:01:00Z', experience_id: 'parasail', activity_date: tomorrow, turn: '05:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'Ana Gómez' },
        { id: 'm1', created_at: '2026-11-08T10:00:00Z', experience_id: 'parasail', activity_date: tomorrow, turn: '05:30', units: 2, kind: 'sale', corrects_id: null, note: null, net_units: 2, customer_name: 'Ana Gómez' },
        { id: 'm0', created_at: '2026-11-07T10:00:00Z', experience_id: 'parasail', activity_date: tomorrow, turn: '05:30', units: 1, kind: 'sale', corrects_id: null, note: null, net_units: 0, customer_name: 'Luis Díaz' },
      ],
      total: 3, page: 1, size: 100,
    }
    routes['availability-profile'] = { ...(routes['availability-profile'] as object), products: [{ experience_id: 'parasail', turns: ['05:30'] }] }
    window.location.hash = '#/admin/historial'
    render(<AdminApp />)
    expect(await screen.findAllByText('¿Repetida? Hay otra igual')).toHaveLength(2)
    expect(screen.getByText('Eliminada · Parasail')).toBeInTheDocument() // la ya eliminada no ofrece «Eliminar»
    const buttons = screen.getAllByRole('button', { name: /^Eliminar$/ })
    expect(buttons).toHaveLength(2)
    const user = userEvent.setup()
    await user.click(buttons[0]!)
    expect(screen.getByText(/Se liberan los 2 cupos/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Eliminar venta/ }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'correct_inventory_movement', body: { p_id: 'm2', p_new_units: 0, p_reason: 'Venta registrada dos veces' } }))
  })

  it('historial: buscar por el nombre del cliente pide sus ventas con ese nombre', async () => {
    const asked: string[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (String(input).includes('my-movements')) asked.push(String(input).split('?')[1] ?? '')
      return base(input, init as never)
    })
    window.location.hash = '#/admin/historial'
    render(<AdminApp />)
    await userEvent.setup().type(await screen.findByPlaceholderText('Buscar por nombre del cliente'), 'Ruiz')
    await waitFor(() => expect(asked.at(-1)).toBe('q=Ruiz&size=100'))
    expect(await screen.findByText('Ningún cliente con ese nombre')).toBeInTheDocument()
  })

  it('mi perfil: sus datos, productos con horarios y cerrar sesión', async () => {
    window.location.hash = '#/admin/perfil'
    render(<AdminApp />)
    expect(await screen.findByText('oscar@x.co')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByText('Control de disponibilidad')).toBeInTheDocument()
    expect(screen.getByText('5:30 a. m. · 5:30 p. m. · 6:15 p. m.')).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument()
  })
})

describe('administrador', () => {
  beforeEach(() => {
    me = ADMIN
  })

  it('Operación → Disponibilidad: capacidad, reservas de la empresa, proveedores (en total) y disponibles', async () => {
    routes.board = {
      from: today, to: addDays(today, 6), role: 'admin', products: ['parasail'], unassigned: [{ experience_id: 'parasail', date: today, pax: 2, bookings: 1 }],
      slots: [{ experience_id: 'parasail', date: today, turn: '17:30', capacity: 20, overridden: false, override_reason: null, company: 8, company_n: 3, held: 0, providers: 7, available: 5, over: 0 }],
    }
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    // La semana como cuadrícula: el número grande son los cupos libres. Un solo producto (Parasail): sin pestañas de producto.
    const cell = await screen.findByRole('button', { name: /5:30 p\. m\.: 5 libres de 20$/ })
    expect(screen.queryByRole('group', { name: 'Producto' })).not.toBeInTheDocument()
    expect(cell.textContent).toBe('5 libresde 20') // una sola salida en los datos: casilla ancha
    expect(screen.getByText('20 cupos por salida')).toBeInTheDocument()
    expect(screen.getByText(/Reservas sin hora de salida/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Configurar capacidad/ })).toBeInTheDocument()
    // Al tocarla: de dónde sale el número (proveedores solo en TOTAL, nunca uno por uno).
    await userEvent.setup().click(cell)
    const sheet = await screen.findByRole('dialog', { name: 'Parasail · 5:30 p. m.' })
    const rows = within(sheet).getAllByRole('listitem').map((li) => li.textContent)
    expect(rows).toEqual(['Capacidad de la salida20', 'Reservas de Parasail Cartagena (3 reservas)8', 'Pagando ahora en la web0', 'Vendidas por proveedores (en total)7', 'Libres5'])
    expect(within(sheet).queryByRole('button', { name: /Registrar/ })).not.toBeInTheDocument()
  })

  it('el detalle de una salida muestra sus reservas: las de otra hora no; las del operador alternativo, aparte', async () => {
    const slot = (turn: string, company: number, n: number) => ({ experience_id: 'parasail', date: today, turn, capacity: 20, overridden: false, override_reason: null, company, company_n: n, held: 0, providers: 0, available: 20 - company, over: 0 })
    routes.board = { from: today, to: addDays(today, 6), role: 'admin', products: ['parasail'], unassigned: [], slots: [slot('05:30', 2, 1), slot('17:30', 5, 2)] }
    // Los horarios de la web de Parasail están PENDIENTES: cada reserva lleva su hora escrita y con ella se reparte en su salida (como en la base).
    const bk = (o: Record<string, unknown>) => ({ date: today, experience_id: 'parasail', slot_id: 'manual', holder_phone: '+57 3001234567', lodging: null, infants: 0, booking_status: 'confirmed', attendance_status: 'pending', advisor_name: 'Marcela Ruiz', plan_name: null, notes: null, fulfillment: 'regular', operator_name: null, ...o })
    routes['slot-bookings'] = {
      total: 4, page: 1, size: 100,
      rows: [
        bk({ id: 'b1', start_time: '17:30', holder_name: 'Ana Ruiz', pax: 3, adults: 2, children: 1, lodging: 'Hotel Sol', payable_cop: 390000, net_paid_cop: 78000 }),
        bk({ id: 'b2', start_time: '17:30', holder_name: 'Luis Manual', pax: 2, adults: 2, children: 0, payable_cop: 200000, net_paid_cop: 200000, attendance_status: 'attended' }),
        bk({ id: 'b3', start_time: '05:30', holder_name: 'Pedro Mañana', pax: 2, adults: 2, children: 0, payable_cop: 200000, net_paid_cop: 0 }),
        bk({ id: 'b4', start_time: '17:30', holder_name: 'Sofía Otro', pax: 4, adults: 4, children: 0, payable_cop: 400000, net_paid_cop: 400000, fulfillment: 'alternative', operator_name: 'Vuelos del Sur' }),
      ],
    }
    const asked: string[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (String(input).includes('slot-bookings')) asked.push(String(input).split('?')[1] ?? '')
      return base(input, init as never)
    })
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    await userEvent.setup().click(await screen.findByRole('button', { name: /5:30 p\. m\.: 15 libres de 20$/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Parasail · 5:30 p. m.' })
    const list = within(sheet).getByRole('region', { name: 'Reservas de esta salida' })
    expect(await within(list).findByRole('link', { name: 'Ana Ruiz' })).toHaveAttribute('href', '#/admin/reservas/b1')
    expect(asked[0]).toBe(`date=${today}&experience=parasail&size=100`)
    expect(within(list).getByRole('link', { name: 'Luis Manual' })).toBeInTheDocument()
    expect(within(list).queryByText('Pedro Mañana')).not.toBeInTheDocument()
    // El resumen cuenta solo las que ocupan cupo (las mismas de «Reservas de Parasail Cartagena»).
    expect(within(list).getByText('2 reservas · 5 personas')).toBeInTheDocument()
    expect(within(list).getByText('Hotel Sol')).toBeInTheDocument()
    expect(within(list).getByText(/^Por cobrar/).textContent).toMatch(/312\.000/)
    expect(within(list).getAllByText('Pagado')).toHaveLength(2)
    expect(within(list).getByText('Asistió')).toBeInTheDocument()
    expect(within(list).getAllByText('Vendió Marcela Ruiz')).toHaveLength(3)
    expect(within(list).getByText('Con operador alternativo · no ocupan cupo')).toBeInTheDocument()
    expect(within(list).getByText('Opera: Vuelos del Sur')).toBeInTheDocument()
  })

  it('el asesor ve en el detalle de la salida solo sus reservas', async () => {
    me = { id: 'a2', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
    routes.board = {
      from: today, to: addDays(today, 6), role: 'advisor', products: ['parasail'], unassigned: [],
      slots: [{ experience_id: 'parasail', date: today, turn: '05:30', capacity: 11, overridden: false, override_reason: null, company: 6, company_n: 3, held: 0, providers: 0, available: 5, over: 0 }],
    }
    routes['ops-bookings'] = {
      total: 1, page: 1, size: 100,
      rows: [{ id: 'b9', date: today, experience_id: 'parasail', slot_id: 'manual', start_time: '05:00', holder_name: 'Carla Mía', holder_phone: '+57 3001234567', lodging: 'Decameron', pax: 2, adults: 2, children: 0, infants: 0, booking_status: 'confirmed', attendance_status: 'pending', payable_cop: 500000, paid_cop: 500000 }],
    }
    const asked: string[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (String(input).includes('ops-bookings')) asked.push(String(input).split('?')[1] ?? '')
      return base(input, init as never)
    })
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    await userEvent.setup().click(await screen.findByRole('button', { name: /5:30 a\. m\.: 5 libres de 11$/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Parasail · 5:30 a. m.' })
    const list = within(sheet).getByRole('region', { name: 'Tus reservas en esta salida' })
    // Ese día sale una sola vez: la venta escrita a las 5:00 cuenta en la salida de las 5:30, como en la base.
    expect(await within(list).findByRole('link', { name: 'Carla Mía' })).toHaveAttribute('href', '#/admin/consulta/b9')
    expect(asked).toContain(`from=${today}&to=${today}&experience=parasail&size=100&sort=name.asc`)
    expect(within(list).getByText(/Solo ves las que vendiste tú/)).toBeInTheDocument()
    expect(within(list).queryByText(/Vendió/)).not.toBeInTheDocument()
  })

  it('cambiar de semana pide el tablero de esa semana (del único producto, Parasail)', async () => {
    routes.board = { from: today, to: addDays(today, 6), role: 'admin', products: [], unassigned: [], slots: [] }
    const asked: string[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (String(input).includes('availability-board')) asked.push(String(input).split('?')[1] ?? '')
      return base(input, init as never)
    })
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    const user = userEvent.setup()
    await waitFor(() => expect(asked.at(-1)).toBe(`from=${today}&to=${addDays(today, 6)}&experience=parasail`))
    expect(screen.queryByRole('group', { name: 'Producto' })).not.toBeInTheDocument() // un solo producto: sin pestañas
    await user.click(screen.getByRole('button', { name: 'Semana siguiente' }))
    await waitFor(() => expect(asked.at(-1)).toBe(`from=${addDays(today, 7)}&to=${addDays(today, 13)}&experience=parasail`))
    expect(screen.getByRole('button', { name: 'Semana anterior' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Volver a hoy' }))
    await waitFor(() => expect(asked.at(-1)).toBe(`from=${today}&to=${addDays(today, 6)}&experience=parasail`))
    expect(screen.getByRole('button', { name: 'Semana anterior' })).toBeDisabled()
  })

  it('el asesor ve el mismo tablero pero no configura la capacidad', async () => {
    me = { id: 'a2', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
    routes.board = { from: today, to: today, role: 'advisor', products: [], unassigned: [], slots: [] }
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Disponibilidad' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Configurar capacidad/ })).not.toBeInTheDocument()
  })

  it('configurar capacidad: guarda el cupo base de un horario', async () => {
    routes['inventory-config'] = { turns: [{ experience_id: 'parasail', turn: '17:30', capacity: null, active: true }], overrides: [] }
    routes.board = { from: today, to: today, role: 'admin', products: [], unassigned: [], slots: [] }
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Configurar capacidad/ }))
    await user.type(await screen.findByLabelText('Capacidad de Parasail a las 5:30 p. m.'), '20')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'admin_save_inventory_turn', body: { p_experience: 'parasail', p_turn: '17:30', p_capacity: 20, p_active: true } }))
  })

  it('configurar capacidad: los horarios de Parasail, sus cupos por fechas y un horario nuevo van todos a Parasail', async () => {
    routes['inventory-config'] = {
      turns: [
        { experience_id: 'parasail', turn: '05:30', capacity: null, active: true },
        { experience_id: 'parasail', turn: '17:30', capacity: 20, active: true },
        { experience_id: 'parasail', turn: '18:15', capacity: 12, active: true },
      ],
      overrides: [{ experience_id: 'parasail', date: tomorrow, turn: '05:30', capacity: 6, reason: 'Mantenimiento' }],
    }
    routes.board = { from: today, to: today, role: 'admin', products: [], unassigned: [], slots: [] }
    window.location.hash = '#/admin/disponibilidad'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Configurar capacidad/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Configurar capacidad' })
    // Un solo producto: ni pestañas ni selector de producto; sus horarios con su cupo y sus cupos por fechas.
    expect(within(dialog).queryByRole('group', { name: 'Producto' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('combobox', { name: 'Producto' })).not.toBeInTheDocument()
    expect(await within(dialog).findByLabelText('Capacidad de Parasail a las 6:15 p. m.')).toHaveValue('12')
    expect(within(dialog).getByText(/Mantenimiento/)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Capacidad de Parasail a las 5:30 a. m.'), '10')
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'admin_save_inventory_turn', body: { p_experience: 'parasail', p_turn: '05:30', p_capacity: 10, p_active: true } }))
    // Cupos por fechas.
    await user.selectOptions(within(dialog).getByLabelText('Horario'), '05:30')
    await user.type(within(dialog).getByLabelText('Cupos ese día'), '0')
    await user.click(within(dialog).getByRole('button', { name: 'Aplicar' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'admin_set_inventory_override', body: { p_experience: 'parasail', p_from: today, p_to: today, p_turn: '05:30', p_capacity: 0, p_reason: null } }))
    // Agregar un horario.
    await user.type(within(dialog).getByLabelText('Hora'), '19:00')
    await user.click(within(dialog).getByRole('button', { name: /Agregar/ }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'admin_save_inventory_turn', body: { p_experience: 'parasail', p_turn: '19:00', p_capacity: null, p_active: true } }))
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('dialog', { name: 'Configurar capacidad' })).not.toBeInTheDocument()
  })

  it('Usuarios de disponibilidad: productos uno por uno, activar/desactivar y última actualización (sin qué ni cuánto vendió)', async () => {
    routes['availability-users'] = {
      rows: [
        { user_id: 'v1', email: 'oscar@x.co', full_name: 'Oscar', active: true, created_at: '2026-11-01T10:00:00Z', products: ['parasail'], last_update: '2026-11-09T15:00:00Z' },
        { user_id: 'v2', email: 'nuevo@x.co', full_name: 'Guía Nuevo', active: true, created_at: '2026-11-02T10:00:00Z', products: [], last_update: null },
      ],
    }
    window.location.hash = '#/admin/usuarios-disponibilidad'
    render(<AdminApp />)
    expect(await screen.findByRole('switch', { name: 'Parasail para Oscar: autorizado' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: 'Parasail para Guía Nuevo: no autorizado' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getAllByText(/Última actualización de disponibilidad/).length).toBeGreaterThan(0)
    const user = userEvent.setup()
    await user.click(screen.getByRole('switch', { name: 'Parasail para Guía Nuevo: no autorizado' }))
    await waitFor(() => expect(rpcs).toContainEqual({ name: 'admin_set_staff_products', body: { p_user: 'v2', p_products: ['parasail'] } }))
    await user.click(screen.getByRole('switch', { name: 'Desactivar a Oscar' }))
    await waitFor(() => expect(posts).toContainEqual({ path: 'users/v1', body: { role: 'availability', full_name: 'Oscar', active: false, provider_id: null } }))
  })

  it('nuevo usuario de disponibilidad con sus productos y credenciales', async () => {
    routes['availability-users'] = { rows: [] }
    window.location.hash = '#/admin/usuarios-disponibilidad'
    render(<AdminApp />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Nuevo usuario/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Nombre'), 'Guía Parasail')
    await user.type(within(dialog).getByLabelText('Correo de acceso'), 'guia@x.co')
    await user.type(within(dialog).getByLabelText('Contraseña inicial'), 'una-clave-larga')
    await user.click(within(dialog).getByRole('checkbox', { name: 'Parasail para Guía Parasail' }))
    await user.click(within(dialog).getByRole('button', { name: 'Crear usuario' }))
    await waitFor(() => expect(posts).toContainEqual({ path: 'users', body: { role: 'availability', full_name: 'Guía Parasail', email: 'guia@x.co', password: 'una-clave-larga', products: ['parasail'] } }))
  })

  it('Notificaciones: matriz persona × producto (Parasail y «Otros productos»); cada interruptor se guarda por separado', async () => {
    routes['sales-recipients'] = {
      managed: true, legacy: [], ready: {},
      rows: [
        { id: 'r1', name: 'Oscar', phone: '+573001112201', active: true, notify_paid: true, notify_pending: true },
        { id: 'r2', name: 'Ventas de planes', phone: '+573001112202', active: true, notify_paid: true, notify_pending: true },
        { id: 'r3', name: 'Asesor 1', phone: '+573001112203', active: true, notify_paid: true, notify_pending: true },
      ],
    }
    routes['recipient-products'] = { rows: [{ recipient_id: 'r1', experience_id: 'otro', enabled: false }, { recipient_id: 'r2', experience_id: 'parasail', enabled: false }] }
    window.location.hash = '#/admin/notificaciones'
    render(<AdminApp />)
    const sw = (name: string) => screen.findByRole('switch', { name: new RegExp(`^${name}:`) })
    // Oscar: Parasail ON · Otros productos OFF
    expect(await sw('Parasail para Oscar')).toHaveAttribute('aria-checked', 'true')
    expect(await sw('Otros productos para Oscar')).toHaveAttribute('aria-checked', 'false')
    // Ventas de planes: solo «Otros productos» · Asesor 1: todo ON (sin configurar = encendido)
    expect(await sw('Otros productos para Ventas de planes')).toHaveAttribute('aria-checked', 'true')
    expect(await sw('Parasail para Ventas de planes')).toHaveAttribute('aria-checked', 'false')
    expect(await sw('Otros productos para Asesor 1')).toHaveAttribute('aria-checked', 'true')
    const user = userEvent.setup()
    await user.click(await sw('Parasail para Asesor 1'))
    // (La lectura de operadores para «Es de…» no cuenta: solo lo que se guarda.)
    await waitFor(() => expect(rpcs.filter((r) => r.name !== 'fulfillment_options')).toEqual([{ name: 'admin_set_recipient_product', body: { p_recipient: 'r3', p_experience: 'parasail', p_enabled: false } }]))
    expect(await sw('Parasail para Asesor 1')).toHaveAttribute('aria-checked', 'false')
    expect(await sw('Parasail para Oscar')).toHaveAttribute('aria-checked', 'true') // no afecta a nadie más
  })
})

describe('shortName: «nombre apellido» cuando hay dos nombres y dos apellidos', () => {
  it.each([
    ['Ana María Pérez Gómez', 'Ana Pérez'],
    ['Geraldine Paola Santofimio Rodríguez', 'Geraldine Santofimio'],
    ['  juan   carlos  ruiz  díaz ', 'juan ruiz'],
    ['Ana María Pérez de los Santos Villalobos', 'Ana Pérez'],
    ['Juan Carlos de la Cruz Rojas', 'Juan de la Cruz'],
    ['Mariana Ramírez Castañeda', 'Mariana Ramírez Castañeda'], // 3 palabras: no se sabe, queda igual
    ['Vanessa Gomez', 'Vanessa Gomez'],
    ['Juan', 'Juan'],
    ['', ''],
  ])('%s → %s', (full, short) => expect(shortName(full)).toBe(short))
})

describe('turnClosed: cada salida cierra 30 minutos después de su hora (hora de Colombia)', () => {
  // 2026-11-10 06:00 en Colombia = 11:00 UTC.
  const at = (iso: string) => Date.parse(iso)
  it('la de 5:30 a. m. sigue abierta a las 5:59 a. m. y cierra a las 6:00 a. m.', () => {
    expect(turnClosed('2026-11-10', '05:30', at('2026-11-10T10:59:00Z'))).toBe(false)
    expect(turnClosed('2026-11-10', '05:30', at('2026-11-10T11:00:00Z'))).toBe(true)
  })
  it('las de la tarde siguen abiertas en la mañana', () => {
    expect(turnClosed('2026-11-10', '17:30', at('2026-11-10T11:00:00Z'))).toBe(false)
    expect(turnClosed('2026-11-10', '17:30', at('2026-11-10T23:00:00Z'))).toBe(true)
  })
  it('un día futuro está abierto y uno pasado, cerrado', () => {
    expect(turnClosed('2026-11-11', '05:30', at('2026-11-10T23:00:00Z'))).toBe(false)
    expect(turnClosed('2026-11-09', '17:30', at('2026-11-10T11:00:00Z'))).toBe(true)
  })
})

describe('contacto de WhatsApp: lo que se guarda y cómo se vuelve a editar', () => {
  it('número con país → «+57 3001234567»; usuario → «@ana»; vacío → nada', () => {
    expect(waToContact({ mode: 'number', country: 'CO', number: '300 123 4567', user: '' })).toBe('+57 3001234567')
    expect(waToContact({ mode: 'number', country: 'MX', number: '55 1234 5678', user: '' })).toBe('+52 5512345678')
    expect(waToContact({ mode: 'user', country: 'CO', number: '', user: '@ana' })).toBe('@ana')
    expect(waToContact({ mode: 'number', country: 'CO', number: '', user: '' })).toBeNull()
  })
  it('al editar se reconoce el país del número guardado', () => {
    expect(contactToWa('+57 3001234567')).toMatchObject({ mode: 'number', country: 'CO', number: '3001234567' })
    expect(contactToWa('+52 5512345678')).toMatchObject({ mode: 'number', country: 'MX', number: '5512345678' })
    expect(contactToWa('@ana')).toMatchObject({ mode: 'user', user: 'ana' })
    expect(contactToWa(null)).toMatchObject({ mode: 'number', country: 'CO', number: '' })
  })
})
