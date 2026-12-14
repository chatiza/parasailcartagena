import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import { daysFromToday, longDay, relativeDay } from './format'

/** La fecha escrita en palabras bajo cada campo de fecha de una reserva: un error de captura (un 16 en vez de un 9) salta a la vista. */
describe('fecha en palabras', () => {
  it('«2026-11-09» → «lunes 9 de noviembre de 2026» sin correrse por la zona horaria', () => {
    expect(longDay('2026-11-09')).toBe('lunes, 9 de noviembre de 2026')
    expect(longDay('2026-11-16')).toBe('lunes, 16 de noviembre de 2026')
    expect(longDay('')).toBe('')
    expect(longDay('xx')).toBe('')
  })

  it('cuántos días faltan desde hoy (Colombia): hoy, mañana, ayer, en N días, hace N días', () => {
    const hoy = '2026-11-07'
    expect(daysFromToday('2026-11-07', hoy)).toBe(0)
    expect(relativeDay('2026-11-07', hoy)).toBe('hoy')
    expect(relativeDay('2026-11-08', hoy)).toBe('mañana')
    expect(relativeDay('2026-11-06', hoy)).toBe('ayer')
    expect(relativeDay('2026-11-16', hoy)).toBe('en 9 días')
    expect(relativeDay('2026-10-30', hoy)).toBe('hace 8 días')
    // cruza fin de mes y de año
    expect(daysFromToday('2027-01-02', '2026-12-30')).toBe(3)
  })
})

describe('nueva venta: el día de la actividad se lee en palabras', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T15:00:00Z')) // 10:00 a. m. en Colombia
    window.location.hash = '#/admin/nueva-venta'
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role: 'advisor', full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: [{ id: 'p1', name: 'Cabalgata', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'cabalgata', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      if (u.endsWith('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [], hotels: [] } }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('al elegir la fecha de la actividad aparece «Lunes, 9 de noviembre de 2026 · en 2 días»; la fecha de la venta (hoy) también se lee', async () => {
    render(<AdminApp />)
    const fecha = await screen.findByLabelText('Fecha de la actividad')
    // la fecha de la venta empieza en hoy
    expect(screen.getByText(/sábado, 7 de noviembre de 2026 · hoy/i)).toBeInTheDocument()
    pickDate(fecha, '2026-11-09')
    expect(await screen.findByText(/lunes, 9 de noviembre de 2026 · en 2 días/i)).toBeInTheDocument()
    // un error de captura se nota: el 16 dice «en 9 días»
    pickDate(fecha, '2026-11-16')
    expect(await screen.findByText(/lunes, 16 de noviembre de 2026 · en 9 días/i)).toBeInTheDocument()
  })

  it('una fecha muy lejana (más de 90 días) avisa que se revise', async () => {
    render(<AdminApp />)
    pickDate(await screen.findByLabelText('Fecha de la actividad'), '2027-03-20')
    expect(await screen.findByText(/revisa que sea la fecha correcta/)).toBeInTheDocument()
  })
})

describe('botón «Actualizar» en las pantallas del asesor', () => {
  let summaryCalls: number
  beforeEach(() => {
    summaryCalls = 0
    window.location.hash = '#/admin/inicio'
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role: 'advisor', full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-summary')) {
        summaryCalls += 1
        return new Response(JSON.stringify({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] }), { status: 200 })
      }
      if (u.includes('ops-bookings') || u.includes('changes')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 20 }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
  })

  it('el Resumen trae «Actualizar» y al pulsarlo vuelve a pedir los datos (sin recargar la app)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const boton = await within(await screen.findByRole('region', { name: 'Bienvenida' })).findByRole('button', { name: 'Actualizar' })
    await screen.findByRole('heading', { name: 'Agenda' })
    const antes = summaryCalls
    await user.click(boton)
    await vi.waitFor(() => expect(summaryCalls).toBeGreaterThan(antes))
  })

  it.each([
    ['consulta', 'Reservas'],
    ['operacion', 'Operación'],
    ['novedades', 'Novedades'],
  ])('«%s» también tiene «Actualizar»', async (page, title) => {
    window.location.hash = `#/admin/${page}`
    render(<AdminApp />)
    await screen.findByRole('heading', { level: 1, name: title })
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument()
  })
})
