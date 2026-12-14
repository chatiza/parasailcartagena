import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import type { Item } from './home/model'

/** Resumen (portada y agenda del asesor): el nombre del producto de una venta manual, no el id interno «otro». */

const manual = (id: string, name: string, over: Partial<Item> = {}): Item => ({
  id, holder_name: name, holder_phone: '+57 300 123 4567', experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', hotel_name: null, slot_id: 'manual', start_time: '15:00',
  date: todayIso(), pax: 2, attendance_status: 'pending', provider_name: null, payment_status: 'partial', payable_cop: 400000, paid_cop: 100000, balance_due_cop: 300000, ...over,
})
const web = (id: string, name: string, over: Partial<Item> = {}): Item => ({
  id, holder_name: name, holder_phone: '+57 300 123 4567', experience_id: 'parasail', slot_id: 'afternoon', date: todayIso(), pax: 2, attendance_status: 'pending', provider_name: 'Marine Parasail',
  payment_status: 'paid', payable_cop: 260000, paid_cop: 260000, balance_due_cop: 0, ...over,
})

describe('Resumen: producto de las ventas manuales', () => {
  let summary: Record<string, unknown>

  const setSummary = (today: Item[], upcoming: Item[]) => {
    summary = {
      today_n: today.length, today_pax: today.reduce((s, i) => s + i.pax, 0), next7_n: upcoming.length, next7_pax: upcoming.reduce((s, i) => s + i.pax, 0),
      attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today, upcoming, to_collect: [],
    }
  }

  beforeEach(() => {
    // Solo la fecha es falsa (las 10:00 en Colombia); los temporizadores siguen reales.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T15:00:00Z'))
    window.location.hash = '#/admin/inicio'
    setSummary(
      [manual('t1', 'Mariana Ramirez'), web('t2', 'Alvaro Rodriguez', { slot_id: 'afternoon_1600' })],
      [manual('u1', 'Camila Torres', { date: addDays(todayIso(), 1), start_time: '08:30' }), web('u2', 'Pedro Palomino', { date: addDays(todayIso(), 2) })],
    )
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role: 'advisor', full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-summary')) return new Response(JSON.stringify(summary), { status: 200 })
      if (u.includes('ops-bookings')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 6 }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('la portada: la tarjeta de la actividad y «Sigue…» dicen el producto, no «otro»', async () => {
    render(<AdminApp />)
    const rail = await screen.findByRole('list', { name: 'Actividades de hoy por hora' })
    expect(within(rail).getByText('Tour Cabo de la Vela · 2 pax')).toBeInTheDocument()
    expect(within(rail).getByText('Parasail · 2 pax')).toBeInTheDocument() // la reserva de la web se ve como siempre
    expect(screen.getByText('Sigue Mariana · Tour Cabo de la Vela · en 5 h')).toBeInTheDocument()
  })

  it('la agenda: el producto y, en la reserva de la web, la experiencia y el horario de siempre', async () => {
    render(<AdminApp />)
    const agenda = (await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!
    expect(within(agenda).getAllByText('Tour Cabo de la Vela · 2 pax').length).toBeGreaterThan(0)
    expect(within(agenda).getAllByText('Parasail · Tarde · 2 pax')).toHaveLength(2) // las dos reservas de la web, como siempre
  })

  it('en ninguna parte del Resumen aparece el id interno «otro»', async () => {
    render(<AdminApp />)
    await screen.findByRole('heading', { name: 'Agenda' })
    expect(document.body.textContent).not.toMatch(/(^|[^a-záéíóúñ])otro([^a-záéíóúñ]|$)/i)
  })

  it('si el SQL todavía no se aplicó (sin nombre del producto), dice «Otros planes (venta manual)», no «otro»', async () => {
    setSummary([manual('t1', 'Mariana Ramirez', { plan_name: undefined })], [manual('u1', 'Camila Torres', { date: addDays(todayIso(), 1), plan_name: undefined })])
    render(<AdminApp />)
    const rail = await screen.findByRole('list', { name: 'Actividades de hoy por hora' })
    expect(within(rail).getByText('Otros planes (venta manual) · 2 pax')).toBeInTheDocument()
    expect(screen.getByText('Sigue Mariana · Otros planes (venta manual) · en 5 h')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/(^|[^a-záéíóúñ])otro([^a-záéíóúñ]|$)/i)
  })
})
