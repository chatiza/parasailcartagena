import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { departureMinutes, groupByDay } from './pages/Operation'
import { SLOT_TIME } from './labels'

/** «Operación»: las reservas van por día y por hora de salida, con la hora a la vista, el estado claro y el pago en un renglón. */

const TODAY = todayIso()
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', date: TODAY, slot_id: 'morning_0630', experience_id: 'parasail', pax: 2, adults: 2, children: 0, infants: 0, holder_name: 'Helena Santiago', holder_phone: '+57 3001234567',
  provider_name: 'Marine Parasail', payable_cop: 260_000, paid_cop: 260_000, balance_due_cop: 0, booking_status: 'confirmed', attendance_status: 'pending', notes: null,
  original_date: null, reschedule_count: 0, pending_changes: 0, sale_channel: 'web', plan_name: null, start_time: null, ...over,
})
const ROWS = [
  row({ booking_status: 'completed', attendance_status: 'attended' }),
  row({ id: 'r2', slot_id: 'morning_0530', holder_name: 'Ricardo Jaramillo', paid_cop: 52_000, balance_due_cop: 208_000 }),
  row({ id: 'r3', slot_id: 'manual', experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', start_time: '14:00', holder_name: 'Laura Mejía', pax: 3, sale_channel: 'whatsapp' }),
]

function open(rows: Record<string, unknown>[], role = 'admin', total = rows.length) {
  window.location.hash = '#/admin/operacion'
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'b1', role, full_name: 'Persona', provider_id: null, provider_name: role === 'provider' ? 'Marine Parasail' : null } }), { status: 200 })
    if (u.includes('ops-bookings')) return new Response(JSON.stringify({ rows, total, page: 1, size: 20 }), { status: 200 })
    return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 1 }), { status: 200 })
  })
  render(<AdminApp />)
}
const card = async (name: string) => (await screen.findByText(name)).closest('li')!

describe('Operación', () => {
  // Para no depender de los horarios reales de Parasail (SLOT_TIME.parasail): la prueba pone dos salidas y deja las reales al final.
  const real = SLOT_TIME.parasail!
  beforeEach(() => { SLOT_TIME.parasail = { morning_0530: '5:30 a. m.', morning_0630: '6:30 a. m.' } })
  afterEach(() => {
    vi.unstubAllGlobals()
    SLOT_TIME.parasail = real
  })

  it('ordena las salidas por hora y las junta por día', () => {
    expect(['5:30 a. m.', '12:15 p. m.', '6:15 p. m. (recogida 5:30 p. m.)', '12:05 a. m.', ''].map(departureMinutes)).toEqual([330, 735, 1095, 5, 1440])
    const tomorrow = addDays(TODAY, 1)
    const groups = groupByDay([row({ id: 'a' }), row({ id: 'b', date: tomorrow }), row({ id: 'c', slot_id: 'morning_0530' }), row({ id: 'd', slot_id: 'manual', start_time: null })])
    expect(groups.map((g) => [g.date, g.rows.map((r) => r.id)])).toEqual([[TODAY, ['c', 'a', 'd']], [tomorrow, ['b']]])
  })

  it('el día lleva su título con el total, y cada reserva su hora en la ficha, en orden', async () => {
    open(ROWS)
    const hoy = (await screen.findByRole('heading', { level: 2, name: /^Hoy ·/ })).closest('section')!
    expect(hoy).toHaveTextContent('3 reservas · 7 pasajeros')
    expect(within(hoy).getAllByLabelText(/^Hora:/).map((n) => n.getAttribute('aria-label'))).toEqual(['Hora: 5:30 a. m.', 'Hora: 6:30 a. m.', 'Hora: 2:00 p. m.'])
    expect(await card('Helena Santiago')).toHaveTextContent('Parasail · Mañana')
    // Parasail no tiene hospedaje ni recogida: la ficha no habla de hotel.
    expect(await card('Helena Santiago')).not.toHaveTextContent(/Recogida|hotel/i)
  })

  it('el resumen dice cuántas reservas y pasajeros hay, qué falta por marcar y cuánto falta por cobrar', async () => {
    open(ROWS)
    const resumen = within(await screen.findByLabelText('Resumen de esta vista'))
    expect(resumen.getByText('Reservas').nextElementSibling).toHaveTextContent('3')
    expect(resumen.getByText('Pasajeros').nextElementSibling).toHaveTextContent('7')
    expect(resumen.getByText('Asistencia').nextElementSibling).toHaveTextContent('Faltan 2 por marcar')
    expect(resumen.getByText('Por cobrar').nextElementSibling).toHaveTextContent(/208\.000/)
  })

  it('con varias páginas no hay resumen: diría menos de lo que hay', async () => {
    open(ROWS, 'admin', 45)
    await card('Helena Santiago')
    expect(screen.queryByLabelText('Resumen de esta vista')).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Paginación' })).toBeInTheDocument()
  })

  it('el pago va en un renglón: «Pagado» o cuánto falta y cuánto lleva abonado, con «Cobré el saldo» solo si debe', async () => {
    open(ROWS)
    const paga = await card('Helena Santiago')
    expect(paga).toHaveTextContent(/Pagado\s*\$\s?260\.000/)
    expect(within(paga).queryByRole('button', { name: 'Cobré el saldo' })).not.toBeInTheDocument()
    const debe = await card('Ricardo Jaramillo')
    expect(debe).toHaveTextContent(/Por cobrar\s*\$\s?208\.000/)
    expect(debe).toHaveTextContent(/Abonado\s*\$\s?52\.000\s*de\s*\$\s?260\.000/)
    expect(within(debe).getByRole('button', { name: 'Cobré el saldo' })).toBeInTheDocument()
  })

  it('el estado se entiende: la opción marcada queda señalada, lo pendiente dice qué falta y «Finalizada» no se repite', async () => {
    open(ROWS)
    const asistio = await card('Helena Santiago')
    expect(within(asistio).getByRole('button', { name: 'Asistió' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(asistio).getByRole('button', { name: 'No asistió' })).toHaveAttribute('aria-pressed', 'false')
    expect(asistio).not.toHaveTextContent('Finalizada')
    expect(asistio.className).toContain('border-l-emerald-500')
    const falta = await card('Ricardo Jaramillo')
    expect(falta).toHaveTextContent('Falta marcar asistencia')
    expect(falta).not.toHaveTextContent('Pendiente')
  })

  it('una reserva futura no se puede marcar todavía ni dice que falta', async () => {
    open([row({ date: addDays(TODAY, 2) })])
    const futura = await card('Helena Santiago')
    expect(futura).toHaveTextContent('La asistencia se marca desde el día de la actividad.')
    expect(futura).not.toHaveTextContent('Falta marcar asistencia')
    expect(within(futura).queryByRole('button', { name: 'Asistió' })).not.toBeInTheDocument()
  })

  it('el proveedor (la operación) ve el dinero de todas: el pago de cada reserva y «Por cobrar» en el resumen', async () => {
    open(ROWS, 'provider')
    const c = await card('Ricardo Jaramillo')
    expect(c).toHaveTextContent(/Por cobrar\s*\$\s?208\.000/)
    expect(within(c).getByRole('button', { name: 'Cobré el saldo' })).toBeInTheDocument()
    expect(within(screen.getByLabelText('Resumen de esta vista')).getByText('Por cobrar').nextElementSibling).toHaveTextContent(/208\.000/)
  })
})
