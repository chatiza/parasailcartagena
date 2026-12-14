import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { bucketSeries } from './pages/Dashboard'
import { SLOT_TIME } from './labels'

/** «Resumen» del administrador: el periodo se elige en la página, las cifras llevan a su pantalla, la gráfica responde y las barras filtran. */

const TODAY = todayIso()
const series = (n: number, from = addDays(TODAY, -(n - 1))) => Array.from({ length: n }, (_, i) => ({ day: addDays(from, i), sales_cop: (i + 1) * 100_000, received_cop: (i + 1) * 50_000 }))
const DASH = {
  commercial: { bookings_total: 42, bookings_new: 38, confirmed: 31, pending: 6, cancelled: 3, abandoned: 2, rescheduled: 4, passengers: 96, gross_sales_cop: 8_796_000, discounts_cop: 240_000, net_sales_cop: 8_556_000 },
  financial: { received_in_range_cop: 6_443_000, refunds_in_range_cop: 120_000, collected_on_these_bookings_cop: 6_417_000, balance_pending_cop: 1_368_000, unverified_n: 2, unverified_cop: 520_000, commission_generated_cop: 5_989_000, commission_paid_cop: 3_422_000, commission_in_settlement_cop: 855_000, commission_pending_cop: 1_711_000, expenses_cop: null, operating_result_cop: null, note: '' },
  // Un solo producto de la web (Parasail) y ventas manuales fuera del catálogo (hotel, otros planes), que no son filtro.
  by_experience: [{ experience_id: 'hotel', bookings: 13, passengers: 31, sales_cop: 2_566_000 }, { experience_id: 'parasail', bookings: 18, passengers: 40, sales_cop: 4_705_000 }, { experience_id: 'otro', bookings: 2, passengers: 4, sales_cop: 300_000 }],
  by_provider: [{ provider_id: 'p1', provider_name: 'Marine Parasail', bookings: 24, passengers: 60, sales_cop: 5_304_000, commission_cop: 3_850_000 }, { provider_id: null, provider_name: 'Sin proveedor', bookings: 2, passengers: 4, sales_cop: 684_000, commission_cop: 0 }],
  by_advisor: [{ advisor_id: 'a1', advisor_name: 'Jaider Sánchez', bookings: 11, sales_cop: 3_422_000 }],
  by_origin: [{ origin: 'facebook', bookings: 20, sales_cop: 5_133_000 }],
  series: series(3),
  alerts: {
    upcoming: [{ id: 'u1', date: TODAY, slot_id: 'morning_0530', experience_id: 'parasail', holder_name: 'Ricardo Jaramillo', pax: 2, provider_name: 'Marine Parasail', payment_status: 'partial', balance_due_cop: 208_000 }],
    pending_payment_links: 0, pending_changes: 1, pending_verification: 2, attendance_pending_past: 0, confirmed_without_provider: 0, provider_without_rule: 0, integration_errors: 0,
  },
}

let asked: URLSearchParams[]
let bookingsAsked: URLSearchParams[]
let dash: typeof DASH
// Los horarios de la web de Parasail están PENDIENTES (SLOT_TIME.parasail vacío): la prueba pone el de «Próximas 48 horas».
const REAL_SLOTS = SLOT_TIME.parasail!
beforeEach(() => {
  SLOT_TIME.parasail = { morning_0530: '5:30 a. m.' }
  asked = []
  bookingsAsked = []
  dash = DASH
  window.location.hash = '#/admin/resumen'
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(String(input), 'https://parasailcartagena.com')
    const route = url.pathname.replace('/api/admin/', '')
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (route === 'auth/me') return ok({ me: { id: 'u1', role: 'admin', full_name: 'Persona Prueba', provider_id: null, provider_name: null } })
    if (route === 'dashboard') {
      asked.push(url.searchParams)
      return ok(dash)
    }
    if (route === 'providers') return ok({ rows: [{ id: 'p1', name: 'Marine Parasail' }], total: 1, page: 1, size: 50 })
    if (route === 'bookings') {
      bookingsAsked.push(url.searchParams)
      return ok({ rows: [
        { id: 'nv1', date: '2026-11-03', holder_name: 'Valentina Cove', experience_id: 'parasail', plan_name: 'Parasail *por pareja', pax: 2, provider_id: 'p1', provider_name: 'Marine Parasail', booking_status: 'completed' },
        { id: 'nv2', date: '2026-11-04', holder_name: 'Sin Proveedor', experience_id: 'parasail', plan_name: null, pax: 2, provider_id: null, provider_name: null, booking_status: 'confirmed' },
      ], total: 2, page: 1, size: 50 })
    }
    return ok({ rows: [], total: 0, page: 1, size: 1 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  SLOT_TIME.parasail = REAL_SLOTS
})

const open = async () => {
  render(<AdminApp />)
  return within(await screen.findByRole('region', { name: 'Cifras principales' }))
}
const last = () => asked.at(-1)!

describe('Resumen del administrador', () => {
  it('lo principal arriba: valor de las reservas, lo recibido, lo que falta por cobrar y cuánto de lo vendido ya se cobró', async () => {
    const hero = await open()
    expect(hero.getByText('Valor de las reservas').nextElementSibling).toHaveTextContent(/8\.556\.000/)
    expect(hero.getByRole('link', { name: /Dinero recibido/ })).toHaveAttribute('href', '#/admin/pagos')
    expect(hero.getByRole('link', { name: /Dinero recibido/ })).toHaveTextContent(/6\.323\.000/) // recibido menos reembolsos
    expect(hero.getByRole('link', { name: /Por cobrar/ })).toHaveTextContent(/1\.368\.000/)
    expect(hero.getByRole('img', { name: '75 % cobrado' })).toBeInTheDocument()
    expect(hero.getByText('Todo el negocio')).toBeInTheDocument()
  })

  it('el periodo se elige en la página (un toque) y cambia lo que se pide; el encabezado no lo repite', async () => {
    const user = userEvent.setup()
    await open()
    const periodo = within(screen.getByRole('region', { name: 'Periodo' }))
    expect(periodo.getByRole('button', { name: 'Este mes' })).toHaveAttribute('aria-pressed', 'true')
    expect(last().get('basis')).toBe('created')
    expect(screen.getAllByRole('region', { name: 'Periodo' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /Este mes ·/ })).not.toBeInTheDocument() // el selector de periodo del encabezado
    await user.click(periodo.getByRole('button', { name: 'Hoy' }))
    await waitFor(() => expect([last().get('from'), last().get('to')]).toEqual([TODAY, TODAY]))
    await user.click(periodo.getByRole('button', { name: '7 días' }))
    await waitFor(() => expect(last().get('from')).toBe(addDays(TODAY, -6)))
    await user.click(periodo.getByRole('button', { name: 'Día de la actividad' }))
    await waitFor(() => expect(last().get('basis')).toBe('activity'))
    expect(periodo.getByText(/cuenta el día en que se hace la actividad/)).toBeInTheDocument()
  })

  it('la experiencia se filtra con un toque, arriba o en su barra; «Limpiar filtros» lo deshace', async () => {
    const user = userEvent.setup()
    await open()
    expect(last().get('experience')).toBeFalsy()
    await user.click(within(screen.getByRole('group', { name: 'Experiencia' })).getByRole('button', { name: 'Parasail' }))
    await waitFor(() => expect(last().get('experience')).toBe('parasail'))
    expect(screen.getByText('Con los filtros puestos')).toBeInTheDocument()
    // La barra de «Ventas por experiencia» queda señalada y hace lo mismo: volver a tocarla quita el filtro; otro toque lo pone.
    const porExp = within(screen.getByRole('heading', { name: 'Ventas por experiencia' }).closest('section')!)
    expect(porExp.getByRole('button', { name: /Parasail/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(porExp.getByRole('button', { name: /Parasail/ }))
    await waitFor(() => expect(last().get('experience')).toBeFalsy())
    expect(porExp.getByRole('button', { name: /Parasail/ })).toHaveAttribute('aria-pressed', 'false')
    await user.click(porExp.getByRole('button', { name: /Parasail/ }))
    await waitFor(() => expect(last().get('experience')).toBe('parasail'))
    expect(porExp.getByRole('button', { name: /Parasail/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    await waitFor(() => expect(last().get('experience')).toBeFalsy())
    expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument()
  })

  it('las barras van de mayor a menor con su parte del total; lo que no se puede filtrar no es un botón', async () => {
    const user = userEvent.setup()
    await open()
    const porExp = within(screen.getByRole('heading', { name: 'Ventas por experiencia' }).closest('section')!)
    expect(porExp.getAllByRole('img').map((n) => n.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Parasail: .*62 % del total$/), expect.stringMatching(/^Hotel: .*34 % del total$/), expect.stringMatching(/^Otros planes \(venta manual\): .*4 % del total$/)])
    expect(porExp.getAllByRole('button')).toHaveLength(1) // las ventas manuales («hotel», «otro») no son un filtro de la lista
    expect(porExp.getByRole('button', { name: /Parasail/ })).toBeInTheDocument()
    const porProv = within(screen.getByRole('heading', { name: 'Ventas por proveedor' }).closest('section')!)
    expect(porProv.getAllByRole('button')).toHaveLength(1) // «Sin proveedor» no se puede filtrar
    expect(porProv.getByRole('button', { name: /Marine Parasail/ })).toHaveAttribute('aria-pressed', 'false')
    await user.click(porProv.getByRole('button', { name: /Marine Parasail/ }))
    await waitFor(() => expect(last().get('provider')).toBe('p1'))
    expect(screen.getByLabelText('Proveedor')).toHaveValue('p1')
    expect(within(screen.getByRole('heading', { name: 'Ventas por asesor' }).closest('section')!).queryByRole('button')).not.toBeInTheDocument()
  })

  it('la gráfica dice lo de cada día al tocarlo y deja ocultar una serie (nunca las dos)', async () => {
    const user = userEvent.setup()
    await open()
    const chart = within(screen.getByRole('heading', { name: 'Ventas y recaudo' }).closest('section')!)
    const bars = within(chart.getByRole('group', { name: 'Ventas y recaudo por día' })).getAllByRole('button')
    expect(bars).toHaveLength(3)
    expect(chart.getByRole('status')).toHaveTextContent(/Mejor día: .* con \$\s?300\.000/)
    await user.click(bars[0]!)
    expect(chart.getByRole('status')).toHaveTextContent(/vendido \$\s?100\.000 · recibido \$\s?50\.000/)
    const vendido = chart.getByRole('button', { name: /^Vendido/ })
    expect(vendido).toHaveTextContent(/600\.000/) // total de la serie
    await user.click(vendido)
    expect(vendido).toHaveAttribute('aria-pressed', 'false')
    await user.click(bars[0]!)
    expect(chart.getByRole('status')).toHaveTextContent(/recibido \$\s?50\.000/)
    expect(chart.getByRole('status')).not.toHaveTextContent(/vendido/)
    expect(chart.getByRole('button', { name: /^Recibido/ })).toBeDisabled()
  })

  it('un periodo largo se junta por semana o por mes para que las barras se puedan tocar', () => {
    expect(bucketSeries(series(30)).unit).toBe('día')
    const semanas = bucketSeries(series(70))
    expect([semanas.unit, semanas.buckets.length]).toEqual(['semana', 10])
    expect(semanas.buckets[0]!.sales).toBe((1 + 2 + 3 + 4 + 5 + 6 + 7) * 100_000)
    const meses = bucketSeries(series(365, '2026-01-01'))
    expect([meses.unit, meses.buckets.length]).toEqual(['mes', 12])
    expect(meses.buckets[0]).toMatchObject({ from: '2026-01-01', to: '2026-01-31' })
    expect(meses.buckets.reduce((n, b) => n + b.received, 0)).toBe(series(365).reduce((n, s) => n + s.received_cop, 0))
  })

  it('«Requiere atención» solo lista lo que hay y cada aviso lleva a su pantalla', async () => {
    const user = userEvent.setup()
    await open()
    const alertas = within(screen.getByRole('region', { name: 'Alertas' }))
    expect(alertas.getAllByRole('button').map((b) => b.textContent)).toEqual(['2pagos por verificar', '1novedades por aprobar'])
    await user.click(alertas.getByRole('button', { name: /pagos por verificar/ }))
    expect(window.location.hash).toBe('#/admin/pagos')
  })

  it('«reservas con proveedor sin valor neto» no manda a otra pantalla: despliega cuáles son y cada una abre su ficha', async () => {
    dash = { ...DASH, alerts: { ...DASH.alerts, provider_without_rule: 1 } }
    const user = userEvent.setup()
    await open()
    const alertas = within(screen.getByRole('region', { name: 'Alertas' }))
    const aviso = alertas.getByRole('button', { name: /reservas con proveedor sin valor neto definido/ })
    expect(aviso).toHaveAttribute('aria-expanded', 'false')
    expect(bookingsAsked).toHaveLength(0) // no se busca hasta que se pide
    await user.click(aviso)
    expect(window.location.hash).toBe('#/admin/resumen')
    expect(aviso).toHaveAttribute('aria-expanded', 'true')
    const fila = await alertas.findByRole('button', { name: /Valentina Cove/ })
    expect(bookingsAsked.at(-1)!.get('commissionStatus')).toBe('none')
    expect(fila).toHaveTextContent(/Parasail \*por pareja · 2 pax/)
    expect(fila).toHaveTextContent('Marine Parasail')
    expect(alertas.queryByText('Sin Proveedor')).not.toBeInTheDocument() // sin proveedor no hay a quién pagarle: es otro aviso
    expect(alertas.getByText(/Abre cada una y usa «Poner el valor a pagar»/)).toBeInTheDocument()
    await user.click(fila)
    expect(window.location.hash).toBe('#/admin/reservas/nv1')
  })

  it('las cifras que tienen pantalla propia llevan a ella, y «Próximas 48 horas» abre la reserva', async () => {
    const user = userEvent.setup()
    await open()
    expect(screen.getByRole('link', { name: /Pendientes.*Ver las que están sin pagar/ })).toHaveAttribute('href', '#/admin/seguimiento')
    expect(screen.getByRole('link', { name: /Pagos por verificar.*Ir a verificar pagos/ })).toHaveAttribute('href', '#/admin/pagos')
    expect(screen.getByRole('link', { name: /Por liquidar.*Ir a proveedores/ })).toHaveAttribute('href', '#/admin/proveedores')
    const proximas = within(screen.getByRole('heading', { name: 'Próximas 48 horas' }).closest('section')!)
    const fila = proximas.getByRole('button', { name: /Ricardo Jaramillo/ })
    expect(fila).toHaveTextContent(/Hoy5:30 a\. m\./i)
    expect(fila).toHaveTextContent(/Saldo \$\s?208\.000/)
    await user.click(fila)
    expect(window.location.hash).toBe('#/admin/reservas/u1')
  })
})
