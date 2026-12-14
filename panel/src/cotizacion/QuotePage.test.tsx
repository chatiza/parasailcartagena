import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import QuotePage from './QuotePage'

/** La cotización del cliente (/q/<enlace>): ver, descargar el PDF, pagar en línea y volver de Bold. */

const TOKEN = 'K7P2QX9M'
const quote = (over: Record<string, unknown> = {}) => ({
  slug: TOKEN, code: 'COT-0007', created_at: '2026-11-13T15:00:00Z', valid_until: '2099-11-20', state: 'open', first_name: 'Ana', last_name: 'Cotiza', hotel: 'Hotel Sol',
  message: 'Incluye recogida', total_cop: 990000, deposit_cop: 300000, paid_cop: 0, seller: 'Laura', can_pay: true,
  items: [
    { name: 'Cabalgata', photo: '/photos/cabalgata-700.jpg', description: 'Al atardecer', date: '2099-11-21', start_time: '17:00', adults: 3, children: 0, infants: 1, per_person: true, unit_price_cop: 130000, discount_cop: 0, total_cop: 390000 },
    { name: 'Hotel Sol 2 noches', description: null, date: null, start_time: null, adults: 2, children: 0, infants: 0, per_person: false, unit_price_cop: 600000, discount_cop: 0, total_cop: 600000 },
  ],
  ...over,
})

let current: Record<string, unknown> | null
let posts: string[]
let assign: ReturnType<typeof vi.fn>

beforeEach(() => {
  current = quote()
  posts = []
  window.history.replaceState(null, '', `/cot/${TOKEN}`)
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, pathname: `/cot/${TOKEN}`, search: '', assign })
  vi.stubGlobal('fetch', async (url: string, init: { method?: string } = {}) => {
    if (init.method === 'POST') {
      posts.push(url)
      return new Response(JSON.stringify({ url: 'https://checkout.bold.co/payment/LNK_1' }), { status: 200 })
    }
    return current ? new Response(JSON.stringify(current), { status: 200 }) : new Response('{"error":"link_not_active"}', { status: 404 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('cotización del cliente', () => {
  it('muestra el saludo, los productos, el total y lo que paga para confirmar', async () => {
    render(<QuotePage />)
    expect(await screen.findByText('Hola, Ana 👋')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Cabalgata' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Hotel Sol 2 noches' })).toBeInTheDocument()
    expect(screen.getByText('Fecha por definir')).toBeInTheDocument()
    expect(screen.getByText('3 adultos · 1 infante')).toBeInTheDocument()
    expect(screen.getByText(/^\$\s990\.000$/)).toBeInTheDocument()
    expect(screen.getByText('Para reservar pagas').nextElementSibling).toHaveTextContent(/\$\s300\.000/)
    expect(screen.getByText('Incluye recogida')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Descargar PDF/ })).toHaveAttribute('href', `/cot/${TOKEN.toLowerCase()}.pdf`)
  })

  it('cada producto del catálogo muestra su foto; el libre, no', async () => {
    render(<QuotePage />)
    expect(await screen.findByRole('img', { name: 'Cabalgata' })).toHaveAttribute('src', '/photos/cabalgata-700.jpg')
    expect(screen.queryByRole('img', { name: 'Hotel Sol 2 noches' })).not.toBeInTheDocument()
  })

  it('«Pagar abono» pide el link de Bold y lleva al cliente a pagar', async () => {
    const user = userEvent.setup()
    render(<QuotePage />)
    await user.click(await screen.findByRole('button', { name: /Pagar abono de \$\s300\.000/ }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.bold.co/payment/LNK_1'))
    expect(posts).toEqual([`/api/quote?t=${TOKEN}&action=pay`])
  })

  it('si paga el total, el botón lo dice', async () => {
    current = quote({ deposit_cop: 990000 })
    render(<QuotePage />)
    expect(await screen.findByRole('button', { name: /Pagar \$\s990\.000 y confirmar/ })).toBeInTheDocument()
  })

  it('vencida: lo dice y no ofrece pagar', async () => {
    current = quote({ state: 'expired', can_pay: false })
    render(<QuotePage />)
    expect(await screen.findByText('Esta cotización venció')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pagar/ })).not.toBeInTheDocument()
  })

  it('vencida: «Pedir que me la renueven» avisa a su asesor y lo confirma', async () => {
    current = quote({ state: 'expired', can_pay: false })
    const user = userEvent.setup()
    render(<QuotePage />)
    await user.click(await screen.findByRole('button', { name: 'Pedir que me la renueven' }))
    expect(await screen.findByText(/Listo: Laura ya tiene tu pedido y te escribe por WhatsApp/)).toBeInTheDocument()
    expect(posts).toEqual([`/api/quote?t=${TOKEN}&action=renew`])
    expect(screen.queryByRole('button', { name: 'Pedir que me la renueven' })).not.toBeInTheDocument()
  })

  it('vencida y ya lo pidió: no vuelve a ofrecer el botón', async () => {
    current = quote({ state: 'expired', can_pay: false, renew_requested: true })
    render(<QuotePage />)
    expect(await screen.findByText(/Listo: Laura ya tiene tu pedido/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pedir que me la renueven' })).not.toBeInTheDocument()
  })

  it('vencida, vista por el equipo («Ver como cliente»): sin el botón (no se avisa a sí mismo)', async () => {
    current = quote({ state: 'expired', can_pay: false })
    vi.stubGlobal('location', { ...window.location, pathname: `/cot/${TOKEN}`, search: '?vista=equipo', assign })
    render(<QuotePage />)
    expect(await screen.findByText('Esta cotización venció')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pedir que me la renueven' })).not.toBeInTheDocument()
  })

  it('vendida con abono: muestra lo abonado y el saldo pendiente (no «para confirmar»)', async () => {
    current = quote({ state: 'sold', can_pay: false, deposit_cop: 300000, paid_cop: 160000, balance_cop: 830000 })
    render(<QuotePage />)
    expect((await screen.findByText('Abonado')).nextElementSibling).toHaveTextContent(/160\.000/)
    expect(screen.getByText('Saldo pendiente · al guía el día de la actividad').nextElementSibling).toHaveTextContent(/830\.000/)
    expect(screen.queryByText('Para reservar pagas')).not.toBeInTheDocument()
  })

  it('vendida: el título y el saludo hablan de la reserva, no de una propuesta', async () => {
    current = quote({ state: 'sold', can_pay: false, paid_cop: 160000, balance_cop: 830000 })
    render(<QuotePage />)
    expect(await screen.findByRole('heading', { name: 'Tu reserva' })).toBeInTheDocument()
    expect(screen.getByText(/Este es el resumen de tu reserva/)).toBeInTheDocument()
    expect(screen.queryByText(/Esta es tu propuesta/)).not.toBeInTheDocument()
    // Ya es su reserva: el código sale como «N.º 0007», nunca «COT-0007».
    expect(screen.getAllByText(/N\.º 0007/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/COT-0007/)).not.toBeInTheDocument()
  })

  it('vendida y pagada completa', async () => {
    current = quote({ state: 'sold', can_pay: false, paid_cop: 990000, balance_cop: 0 })
    render(<QuotePage />)
    expect(await screen.findByText('¡Pagado completo!')).toBeInTheDocument()
  })

  it('vendida: confirmación', async () => {
    current = quote({ state: 'sold', can_pay: false })
    render(<QuotePage />)
    expect(await screen.findByText('¡Tu reserva está confirmada!')).toBeInTheDocument()
  })

  it('«Todo en la actividad»: hoy no paga, no hay botón de pago y confirma su asistencia en dos pasos', async () => {
    current = quote({ pay_plan: 'onsite', deposit_cop: 0, can_pay: false, can_confirm: true })
    const user = userEvent.setup()
    render(<QuotePage />)
    expect(await screen.findByText('Hoy pagas')).toBeInTheDocument()
    expect(screen.getByText('Al guía, el día de la actividad').nextElementSibling).toHaveTextContent(/\$\s990\.000/)
    expect(screen.queryByRole('button', { name: /Pagar/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirmo mi asistencia' }))
    // Primero lee a qué se compromete; nada se envía hasta «Sí, confirmo».
    expect(screen.getByText('¿Confirmas que vas a asistir?')).toBeInTheDocument()
    expect(posts).toEqual([])
    current = quote({ pay_plan: 'onsite', deposit_cop: 0, can_pay: false, can_confirm: false, state: 'sold', paid_cop: 0, balance_cop: 990000 })
    await user.click(screen.getByRole('button', { name: 'Sí, confirmo' }))
    await waitFor(() => expect(posts).toEqual([`/api/quote?t=${TOKEN}&action=confirm`]))
    expect(await screen.findByText('¡Tus cupos están separados!')).toBeInTheDocument()
    expect(screen.getByText('Pagas al guía el día de la actividad').nextElementSibling).toHaveTextContent(/\$\s990\.000/)
    expect(screen.queryByText('Abonado')).not.toBeInTheDocument()
  })

  it('«Solo comisión»: paga solo la reserva y el resto al guía', async () => {
    current = quote({ pay_plan: 'commission', deposit_cop: 150000 })
    render(<QuotePage />)
    expect((await screen.findByText('Para reservar pagas')).nextElementSibling).toHaveTextContent(/\$\s150\.000/)
    expect(screen.getByText('El resto, al guía el día de la actividad').nextElementSibling).toHaveTextContent(/\$\s840\.000/)
  })

  it('un enlace que no existe', async () => {
    current = null
    render(<QuotePage />)
    expect(await screen.findByText('No encontramos esta cotización')).toBeInTheDocument()
  })
})

describe('visitas del cliente (lo que ve el asesor como «la abrió N veces»)', () => {
  let gets: string[]
  beforeEach(() => {
    gets = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string } = {}) => {
      if (init.method !== 'POST') gets.push(url)
      return base(url, init)
    })
  })

  it('la primera carga cuenta como visita', async () => {
    render(<QuotePage />)
    expect(await screen.findByText('Hola, Ana 👋')).toBeInTheDocument()
    expect(gets).toEqual([`/api/quote?t=${TOKEN}`])
  })

  it('«Ver como cliente» desde el panel (?vista=equipo) no cuenta como que el cliente la abrió', async () => {
    vi.stubGlobal('location', { ...window.location, pathname: `/cot/${TOKEN}`, search: '?vista=equipo', assign })
    render(<QuotePage />)
    expect(await screen.findByText('Hola, Ana 👋')).toBeInTheDocument()
    expect(gets).toEqual([`/api/quote?t=${TOKEN}&track=0`])
  })

  it('al volver de pagar, las recargas mientras se confirma el pago no suman visitas', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      vi.stubGlobal('location', { ...window.location, pathname: `/cot/${TOKEN}`, search: '?pago=1', assign })
      render(<QuotePage />)
      expect(await screen.findByText('Confirmando tu pago…')).toBeInTheDocument()
      await vi.advanceTimersByTimeAsync(4100)
      await waitFor(() => expect(gets.length).toBeGreaterThanOrEqual(2))
      expect(gets[0]).toBe(`/api/quote?t=${TOKEN}`)
      expect(gets.slice(1).every((u) => u.endsWith('&track=0'))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
