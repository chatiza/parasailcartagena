import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReportPage, { tokenOf } from './ReportPage'
import type { CustomData } from '../lib/customReport'

/* Reporte en vivo de un contacto (/r/<enlace>): pide sus datos con el enlace de la dirección, deja cambiar el día y nunca muestra más de
 * lo que el reporte tiene configurado. La API va simulada. */

const TOKEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1.firma-de-prueba'
const data = (over: Partial<CustomData> = {}): CustomData => ({
  report: { id: 'r1', name: 'Ventas de Parasail · Marine Parasail', products: ['parasail'], blocks: ['yesterday', 'month', 'by_day', 'upcoming', 'occupancy'], money: 'none', live_link: true },
  day: '2026-11-09', month_from: '2026-11-01', days_in_month: 30, day_n: 9,
  yesterday: { sales: 3, people: 7, value: null }, month: { sales: 27, people: 66, value: null },
  prev: { month_from: '2026-10-01', until: '2026-10-09', sales: 22, people: 55, value: null },
  by_day: [{ day: '2026-11-07', sales: 6, people: 15, value: null }, { day: '2026-11-08', sales: 2, people: 5, value: null }, { day: '2026-11-09', sales: 3, people: 7, value: null }],
  by_product: [{ product: 'parasail', sales: 27, people: 66, value: null }],
  upcoming: [
    { date: '2026-11-10', turn: '05:30', product: 'parasail', sales: 2, people: 5, partner_units: 3, capacity: 12, free: 4 },
    { date: '2026-11-11', turn: '05:30', product: 'parasail', sales: 4, people: 11, partner_units: 1, capacity: 12, free: 0 },
  ],
  value_missing: 0,
  ...over,
})

let reply: () => Response
let gets: string[]

beforeEach(() => {
  window.history.replaceState(null, '', `/r/${TOKEN}`)
  gets = []
  const payload = (d: CustomData) => new Response(JSON.stringify({ contact: 'Sara', today: '2026-11-10', yesterday: '2026-11-09', min: '2026-09-09', data: d }), { status: 200 })
  reply = () => payload(data())
  vi.stubGlobal('fetch', async (url: string) => {
    gets.push(String(url))
    const day = new URL(String(url), 'https://x').searchParams.get('day')
    return day ? payload(data({ day })) : reply()
  })
})
afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

describe('reporte en vivo', () => {
  it('el enlace personal es lo que va después de /r/ en la dirección', () => {
    expect(tokenOf(`/r/${TOKEN}`)).toBe(TOKEN)
    expect(tokenOf('/r/abc/otra-cosa')).toBe('abc')
    expect(tokenOf('/reporte.html')).toBe('')
  })

  it('saluda al contacto y muestra su reporte: el día, el mes frente al anterior y las próximas salidas con su ocupación', async () => {
    render(<ReportPage />)
    expect(await screen.findByRole('heading', { name: 'Ventas de Parasail · Marine Parasail', level: 1 })).toBeInTheDocument()
    expect(screen.getByText(/Hola, Sara/)).toBeInTheDocument()
    expect(gets[0]).toBe(`/api/report-view?t=${encodeURIComponent(TOKEN)}`)

    const dia = within(screen.getByRole('heading', { name: 'Ayer, 9 de noviembre' }).closest('section')!)
    expect(dia.getByText('Ventas').parentElement).toHaveTextContent('3')
    expect(dia.getByText('Pasajeros').parentElement).toHaveTextContent('7')
    const mes = within(screen.getByRole('heading', { name: 'Noviembre, del 1 al 9' }).closest('section')!)
    expect(mes.getByText('Frente a octubre').parentElement).toHaveTextContent(/\+20 %.*55 pasajeros al mismo día/)

    const salidas = within(screen.getByRole('heading', { name: 'Próximas salidas' }).closest('section')!)
    expect(salidas.getByText(/martes, 10 de noviembre/i)).toBeInTheDocument()
    expect(salidas.getByText('3 de aliados')).toBeInTheDocument()
    expect(salidas.getByText('4 libres')).toBeInTheDocument()
    expect(salidas.getByText('Lleno')).toBeInTheDocument()
    expect(salidas.getByText(/Total: 2 salidas · 16 pasajeros de Parasail Cartagena · 4 de aliados/)).toBeInTheDocument()
    expect(screen.getByText(/Solo las ventas hechas por Parasail Cartagena \(web y asesores\) de parasail/)).toBeInTheDocument()
  })

  it('sin valores no aparece plata por ningún lado; con valores, llevan el título de lo que son', async () => {
    const { unmount } = render(<ReportPage />)
    await screen.findByRole('heading', { name: 'Ayer, 9 de noviembre' })
    expect(document.body.textContent).not.toMatch(/\$/)
    unmount()
    reply = () => new Response(JSON.stringify({ contact: 'Sara', today: '2026-11-10', yesterday: '2026-11-09', min: '2026-09-09', data: data({ report: { ...data().report, money: 'payout' }, yesterday: { sales: 3, people: 7, value: 595_000 }, month: { sales: 27, people: 66, value: 5_610_000 } }) }), { status: 200 })
    render(<ReportPage />)
    const dia = within((await screen.findByRole('heading', { name: 'Ayer, 9 de noviembre' })).closest('section')!)
    expect(dia.getByText('Valor a pagar').parentElement).toHaveTextContent(/595\.000/)
    expect(screen.getByText(/lo que corresponde al proveedor según la tarifa acordada/)).toBeInTheDocument()
  })

  it('solo muestra los bloques que el reporte tiene encendidos', async () => {
    reply = () => new Response(JSON.stringify({ contact: 'Sara', today: '2026-11-10', yesterday: '2026-11-09', min: '2026-09-09', data: data({ report: { ...data().report, blocks: ['month'] } }) }), { status: 200 })
    render(<ReportPage />)
    expect(await screen.findByRole('heading', { name: 'Noviembre, del 1 al 9' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /^Ayer/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Próximas salidas' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Pasajeros por día' })).not.toBeInTheDocument()
  })

  it('«Hoy» y el calendario piden ese día; el día a la vista queda marcado', async () => {
    const user = userEvent.setup()
    render(<ReportPage />)
    await screen.findByRole('heading', { name: 'Ayer, 9 de noviembre' })
    expect(screen.getByRole('button', { name: 'Ayer' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Hoy' }))
    await waitFor(() => expect(gets.at(-1)).toBe(`/api/report-view?t=${encodeURIComponent(TOKEN)}&day=2026-11-10`))
    expect(await screen.findByRole('heading', { name: 'Hoy, 10 de noviembre' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hoy' })).toHaveAttribute('aria-pressed', 'true')
    const picker = screen.getByLabelText('Otro día')
    expect(picker).toHaveAttribute('min', '2026-09-09')
    expect(picker).toHaveAttribute('max', '2026-11-10')
  })

  it('tocar una barra dice cuántos pasajeros y ventas hubo ese día', async () => {
    const user = userEvent.setup()
    render(<ReportPage />)
    const bars = within(await screen.findByRole('group', { name: 'Pasajeros por día' }))
    await user.click(bars.getByRole('button', { name: '7 de noviembre: 15 pasajeros' }))
    expect(screen.getByText(/Sábado, 7 de noviembre: 15 pasajeros en 6 ventas/)).toBeInTheDocument()
  })

  it('un enlace que ya no está activo lo dice sin dar detalles, y no muestra ningún dato', async () => {
    reply = () => new Response(JSON.stringify({ error: 'link_not_active' }), { status: 404 })
    render(<ReportPage />)
    expect(await screen.findByText('Este enlace ya no está activo')).toBeInTheDocument()
    expect(screen.queryByText(/Hola,/)).not.toBeInTheDocument()
  })

  it('si falla la red ofrece reintentar, y al volver muestra el reporte', async () => {
    reply = () => new Response('{}', { status: 502 })
    const user = userEvent.setup()
    render(<ReportPage />)
    expect(await screen.findByText('No pudimos cargar el reporte')).toBeInTheDocument()
    reply = () => new Response(JSON.stringify({ contact: 'Sara', today: '2026-11-10', yesterday: '2026-11-09', min: '2026-09-09', data: data() }), { status: 200 })
    await user.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText(/Hola, Sara/)).toBeInTheDocument()
  })
})
