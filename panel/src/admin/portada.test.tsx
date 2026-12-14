import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { bogotaMinutes, clockText, greetingFor, minutesOf, progressOf, stopsOf, untilText, type Item } from './home/model'
import { SLOT_TIME } from './labels'

// Los horarios de la web de Parasail están PENDIENTES (SLOT_TIME.parasail vacío): las pruebas ponen una lista y dejan la real al final.
const REAL_SLOTS = SLOT_TIME.parasail!
beforeEach(() => {
  SLOT_TIME.parasail = { morning_0530: '5:30 a. m.', afternoon_1600: '4:00 p. m.', afternoon_1730: '5:30 p. m.', night: '6:15 p. m. (recogida 5:30 p. m.)' }
})
afterEach(() => { SLOT_TIME.parasail = REAL_SLOTS })

const item = (id: string, name: string, over: Partial<Item> = {}): Item => ({
  id, holder_name: name, holder_phone: '+57 300 123 4567', experience_id: 'parasail', slot_id: 'afternoon_1600', date: todayIso(), pax: 2, attendance_status: 'pending', provider_name: 'Marine Parasail',
  payment_status: 'partial', payable_cop: 260000, paid_cop: 52000, balance_due_cop: 208000, ...over,
})

describe('el día del asesor en números (modelo de la portada)', () => {
  it('la hora sale del horario de la web o de la hora escrita en la venta manual; sin ninguna, no hay hora', () => {
    expect(minutesOf({ experience_id: 'parasail', slot_id: 'morning_0530' })).toBe(5 * 60 + 30)
    expect(minutesOf({ experience_id: 'parasail', slot_id: 'afternoon_1730' })).toBe(17 * 60 + 30)
    expect(minutesOf({ experience_id: 'parasail', slot_id: 'night' })).toBe(18 * 60 + 15) // la hora de salida, no la de recogida
    expect(minutesOf({ experience_id: 'parasail', slot_id: 'manual', start_time: '09:30' })).toBe(9 * 60 + 30)
    expect(minutesOf({ experience_id: 'parasail', slot_id: 'custom', start_time: null })).toBeNull()
    expect(clockText(17 * 60 + 30)).toBe('5:30 p. m.')
    expect(clockText(0)).toBe('12:00 a. m.')
  })

  it('las actividades se ordenan por hora y las que no tienen hora van al final', () => {
    const order = stopsOf([
      item('d', 'Sin hora', { slot_id: 'custom' }),
      item('c', 'Tarde', { slot_id: 'afternoon_1600' }),
      item('b', 'Manual', { slot_id: 'manual', start_time: '09:00' }),
      item('a', 'Madrugada', { slot_id: 'morning_0530' }),
    ]).map((s) => s.it.id)
    expect(order).toEqual(['a', 'b', 'c', 'd'])
  })

  it('el progreso cuenta la asistencia anotada (de cualquier tipo), los pasajeros que asistieron y lo cobrado de hoy', () => {
    const p = progressOf([
      item('a', 'A', { attendance_status: 'attended', pax: 3, paid_cop: 260000, payable_cop: 260000 }),
      item('b', 'B', { attendance_status: 'no_show', pax: 2 }),
      item('c', 'C', { pax: 4 }),
    ])
    expect(p).toMatchObject({ total: 3, marked: 2, pax: 9, paxDone: 3, payable: 780000, paid: 364000, complete: false })
    expect(progressOf([item('a', 'A', { attendance_status: 'attended' })]).complete).toBe(true)
    expect(progressOf([]).complete).toBe(false)
  })

  it('saludo y cuenta regresiva en palabras', () => {
    expect(greetingFor(9 * 60)).toBe('¡Buenos días')
    expect(greetingFor(15 * 60)).toBe('¡Buenas tardes')
    expect(greetingFor(20 * 60)).toBe('¡Buenas noches')
    // Colombia: desde las 6:00 p. m. ya es de noche; a las 5:59 p. m. todavía tarde; de madrugada (antes de las 5) noche; a las 5 a. m. día.
    expect(greetingFor(17 * 60 + 59)).toBe('¡Buenas tardes')
    expect(greetingFor(18 * 60)).toBe('¡Buenas noches')
    expect(greetingFor(3 * 60)).toBe('¡Buenas noches')
    expect(greetingFor(5 * 60)).toBe('¡Buenos días')
    // La hora es la de Colombia (UTC−5), sin importar la zona del celular: 23:55 UTC = 6:55 p. m. en Bogotá.
    expect(bogotaMinutes(Date.UTC(2026, 10, 9, 23, 55))).toBe(18 * 60 + 55)
    expect(untilText(25)).toBe('en 25 min')
    expect(untilText(80)).toBe('en 1 h 20 min')
    expect(untilText(120)).toBe('en 2 h')
    expect(untilText(0)).toBe('ya empezó')
    // 15:00 UTC son las 10:00 en Colombia
    expect(bogotaMinutes(Date.parse('2026-11-07T15:00:00Z'))).toBe(10 * 60)
  })
})

describe('portada del asesor: bienvenida, progreso, línea de tiempo, búsqueda rápida y celebraciones', () => {
  let summary: Record<string, unknown>
  let calls: { url: string; body: Record<string, unknown> | null }[]
  let bookingsQuery: string[]
  let role: 'advisor' | 'provider' | 'admin'

  const setSummary = (today: Item[]) => {
    summary = {
      today_n: today.length, today_pax: today.reduce((s, i) => s + i.pax, 0), next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0,
      to_collect_n: 1, to_collect_cop: 208000, today_to_collect_cop: 208000, today, upcoming: [item('u1', 'Camila Torres', { date: addDays(todayIso(), 1) })], to_collect: [],
    }
  }

  beforeEach(() => {
    // Solo la fecha es falsa (las 10:00 en Colombia); los temporizadores siguen reales para no estorbar a la prueba.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T15:00:00Z'))
    role = 'advisor'
    calls = []
    bookingsQuery = []
    setSummary([
      item('t1', 'Annie Peña', { slot_id: 'morning_0530', attendance_status: 'attended', paid_cop: 260000, balance_due_cop: 0, payment_status: 'paid' }),
      item('t2', 'Mariana Ramirez', { slot_id: 'manual', start_time: '09:30' }),
      item('t3', 'Alvaro Rodriguez', { slot_id: 'afternoon_1600' }),
    ])
    window.location.hash = '#/admin/inicio'
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = String(url)
      if (init.method === 'POST') {
        const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null
        calls.push({ url: u, body })
        if (u.endsWith('rpc/set_attendance') && body) {
          const t = (summary.today as Item[]).find((i) => i.id === body.p_id)
          if (t) t.attendance_status = String(body.p_status)
        }
        return new Response(JSON.stringify({ ok: true, result: 'p1' }), { status: 200 })
      }
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role, full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-summary')) return new Response(JSON.stringify(summary), { status: 200 })
      if (u.includes('ops-bookings')) {
        bookingsQuery.push(u)
        const rows = [{ id: 'b-alv', holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', experience_id: 'parasail', date: todayIso(), pax: 2, balance_due_cop: 208000 }]
        return new Response(JSON.stringify({ rows, total: 1, page: 1, size: 6 }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('saluda por la hora y por el nombre, y resume el día', async () => {
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { level: 1, name: '¡Buenos días, Marcela!' })).toBeInTheDocument()
    expect(await screen.findByText('Hoy tienes 3 actividades · 6 pasajeros')).toBeInTheDocument()
    // Sin atajos repetidos: Nueva venta, Operación y Buscar ya están en el menú y en el encabezado; solo queda «Actualizar».
    const bienvenida = within(screen.getByRole('region', { name: 'Bienvenida' }))
    expect(bienvenida.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Actualizar'])
  })

  it('el progreso dice cuántas faltan por marcar y cuántos pasajeros ya asistieron', async () => {
    render(<AdminApp />)
    const card = (await screen.findByRole('heading', { name: 'Progreso del día' })).closest('section')!
    expect(within(card).getByText('Faltan 2 por marcar')).toBeInTheDocument()
    expect(within(card).getByRole('progressbar', { name: 'Pasajeros atendidos' })).toHaveAttribute('aria-valuenow', '33')
    expect(within(card).getByRole('progressbar', { name: 'Cobrado de hoy' })).toHaveAttribute('aria-valuenow', String(Math.round(((260000 + 52000 + 52000) / 780000) * 100)))
  })

  it('la línea de tiempo ordena el día por hora, incluida la hora escrita en una venta manual, y avisa lo que falta por marcar', async () => {
    render(<AdminApp />)
    const rail = await screen.findByRole('list', { name: 'Actividades de hoy por hora' })
    const stops = within(rail).getAllByRole('listitem').filter((li) => li.hasAttribute('data-stop'))
    expect(stops.map((li) => li.querySelector('p')?.textContent)).toEqual(['5:30 a. m.', '9:30 a. m.', '4:00 p. m.'])
    expect(within(stops[0]!).getByText('Asistió ✓')).toBeInTheDocument()
    // 9:30 ya pasó y no tiene asistencia: se le avisa; las 4:00 p. m. son lo siguiente
    expect(within(stops[1]!).getByText('Sin marcar')).toBeInTheDocument()
    expect(screen.getByText('Te falta marcar la asistencia de 1 actividad.')).toBeInTheDocument()
    expect(screen.getByText('Sigue Alvaro · Parasail · en 6 h')).toBeInTheDocument()
    expect(within(rail).getByText('Ahora')).toBeInTheDocument()
  })

  it('sin actividades hoy la línea de tiempo dice «Día libre» y muestra lo próximo', async () => {
    setSummary([])
    render(<AdminApp />)
    expect(await screen.findByText('Día libre')).toBeInTheDocument()
    expect(screen.getByText(/Lo próximo: Camila Torres/)).toBeInTheDocument()
    expect(screen.getByText('Hoy no hay actividades para marcar.')).toBeInTheDocument()
  })

  it('el proveedor no ve dinero en el progreso ni en la línea de tiempo', async () => {
    role = 'provider'
    summary = { ...summary, to_collect_n: null, to_collect_cop: null, today_to_collect_cop: null, to_collect: null, today: (summary.today as Item[]).map((i) => ({ ...i, payable_cop: null, paid_cop: null, balance_due_cop: null })) }
    render(<AdminApp />)
    const card = (await screen.findByRole('heading', { name: 'Progreso del día' })).closest('section')!
    expect(within(card).queryByRole('progressbar', { name: 'Cobrado de hoy' })).not.toBeInTheDocument()
    const rail = screen.getByRole('list', { name: 'Actividades de hoy por hora' })
    expect(rail).not.toHaveTextContent(/Debe|\$/)
    expect(screen.getByRole('button', { name: 'Buscar (Ctrl K)' })).toBeInTheDocument()
  })

  it('al tocar una actividad de la línea de tiempo se abre la misma hoja de acciones', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const rail = await screen.findByRole('list', { name: 'Actividades de hoy por hora' })
    await user.click(within(rail).getByRole('button', { name: /Alvaro Rodriguez/ }))
    expect(await screen.findByRole('dialog', { name: 'Alvaro Rodriguez' })).toBeInTheDocument()
  })

  it('marcar «Asistió» celebra con un aviso; cerrar la asistencia del día completo celebra el día', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const rail = await screen.findByRole('list', { name: 'Actividades de hoy por hora' })
    await user.click(within(rail).getByRole('button', { name: /Mariana Ramirez/ }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Mariana Ramirez' })).getByRole('button', { name: 'Asistió' }))
    expect(await screen.findByText('¡Asistencia marcada!')).toBeInTheDocument()
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('rpc/set_attendance'))).toBe(true))
  })

  it('al marcar la última asistencia pendiente del día, la fiesta es la del día completo', async () => {
    setSummary([item('t1', 'Annie Peña', { attendance_status: 'attended' }), item('t3', 'Alvaro Rodriguez')])
    const user = userEvent.setup()
    render(<AdminApp />)
    const rail = await screen.findByRole('list', { name: 'Actividades de hoy por hora' })
    await user.click(within(rail).getByRole('button', { name: /Alvaro Rodriguez/ }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Alvaro Rodriguez' })).getByRole('button', { name: 'Asistió' }))
    expect(await screen.findByText('¡Día completo!')).toBeInTheDocument()
  })

  it('Ctrl + K abre la búsqueda: encuentra la reserva por nombre y la abre en la consulta del asesor', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByRole('heading', { level: 1 })
    await user.keyboard('{Control>}k{/Control}')
    const box = await screen.findByRole('dialog', { name: 'Búsqueda rápida' })
    await user.type(within(box).getByRole('combobox'), 'alvaro')
    const hit = await within(box).findByRole('option', { name: /Alvaro Rodriguez/ })
    expect(hit).toHaveTextContent('Debe')
    expect(bookingsQuery.at(-1)).toContain('q=alvaro')
    await user.click(hit)
    expect(window.location.hash).toBe('#/admin/consulta/b-alv')
    expect(screen.queryByRole('dialog', { name: 'Búsqueda rápida' })).not.toBeInTheDocument()
  })

  it('la búsqueda también salta a una pantalla (sin tildes) y se maneja con el teclado', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByRole('heading', { level: 1 })
    await user.click(screen.getByRole('button', { name: 'Buscar (Ctrl K)' }))
    const box = await screen.findByRole('dialog', { name: 'Búsqueda rápida' })
    await user.type(within(box).getByRole('combobox'), 'operacion')
    expect(within(box).getAllByRole('option')).toHaveLength(1)
    await user.keyboard('{Enter}')
    expect(window.location.hash).toBe('#/admin/operacion')
  })

  it('Escape cierra la búsqueda; el proveedor solo salta a pantallas (no busca clientes)', async () => {
    role = 'provider'
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByRole('heading', { level: 1 })
    await user.keyboard('{Control>}k{/Control}')
    const box = await screen.findByRole('dialog', { name: 'Búsqueda rápida' })
    expect(within(box).getByRole('combobox')).toHaveAttribute('placeholder', 'Ir a una pantalla…')
    await user.type(within(box).getByRole('combobox'), 'alvaro')
    // La portada pide «Más adelante» a la lista (sin texto de búsqueda); lo que NO debe pasar es que la búsqueda pida clientes por nombre.
    expect(bookingsQuery.filter((u) => u.includes('q='))).toHaveLength(0)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Búsqueda rápida' })).not.toBeInTheDocument()
  })
})
