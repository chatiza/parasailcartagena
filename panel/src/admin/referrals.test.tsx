import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import { NAV } from './Shell'
import { CustomerReferral } from './referrals/CustomerReferral'
import { normCode, referralDiscount } from './referrals/ReferralField'
import { prizeMessage, type ReferralsBoard } from './pages/Referrals'
import { percentText, referralInvite, referralMessage, referralOffer, referralShareUrl } from '../lib/referrals'

/** Referidos (Paso 8): el código al cotizar y al vender, la ficha del cliente y Postventa → Referidos (administrador). */

const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const R1 = 'r0000000-0000-4000-8000-000000000001'
const C1 = 'c0000000-0000-4000-8000-000000000001'
const ANA_CODE = { code: 'ANA7KX', name: 'Ana Ruiz', phone: '+573005000001', active: true, percent: '10.0', reward_cop: 20000 }
const PRODUCTS = [{ id: 'p-par', name: 'Parasail', price_cop: 150000, duration_min: 60, times: ['09:00'], experience_id: 'parasail', active: true }]
const BOARD = (over: Partial<ReferralsBoard> = {}): ReferralsBoard => ({
  settings: { enabled: true, friend_percent: '10.0', reward_cop: 20000 },
  totals: { codes: 3, codes_review: 2, friends: 2, sold_cop: 714000, pending: 1, to_pay: 1, to_pay_cop: 20000, paid_cop: 0, open_quotes: 1 },
  codes: [{ id: C1, code: 'ANA7KX', name: 'Ana Ruiz', phone: '+573005000001', source: 'review', active: true, created_at: '2026-11-10T15:00:00Z', friends: 1, sold_cop: 450000, to_pay_cop: 20000, paid_cop: 0 }],
  referrals: [
    { id: R1, code: 'ANA7KX', referrer: 'Ana Ruiz', referrer_phone: '+573005000001', friend: 'Pepe Amigo', created_at: '2026-11-11T15:00:00Z', plans: 'Parasail', first_date: '2026-11-15', sold_cop: 450000, discount_cop: 50000, reward_cop: 20000, status: 'earned', paid_at: null },
    { id: 'r2', code: 'LUISEWS', referrer: 'Luis Paz', referrer_phone: '3005000002', friend: 'Sara Gil', created_at: '2026-11-12T15:00:00Z', plans: 'Parasail', first_date: '2026-11-25', sold_cop: 264000, discount_cop: 36000, reward_cop: 20000, status: 'pending', paid_at: null },
  ],
  ...over,
})

const QUOTE = {
  quote: {
    id: QID, number: 9, slug: 'K7P2QX9M', status: 'open', channel: 'whatsapp', first_name: 'Pepe', last_name: '', phone: '3005000010', document: null, email: null,
    message: null, notes: null, valid_until: '2099-01-10', total_cop: 135000, deposit_cop: 135000, created_by: 'u1', created_by_name: 'Equipo', created_at: '2026-11-13T15:00:00Z',
    sent_at: null, first_viewed_at: null, last_viewed_at: null, views: 0, sold_at: null, cancel_reason: null, group_id: null, online_paid_cop: null, convert_error: null, referral_code: 'ANA7KX',
  },
  items: [{ id: 'i1', position: 1, product_id: 'p-par', experience_id: 'parasail', name: 'Parasail', description: null, date: '2099-01-05', start_time: '09:00', adults: 1, children: 0, infants: 0, per_person: true, unit_price_cop: 150000, discount_cop: 15000, total_cop: 135000, booking_id: null }],
  bookings: [], url: 'https://parasail.test/cot/K7P2QX9M', pdf: '/cot/K7P2QX9M.pdf',
}

let role: 'admin' | 'advisor'
let board: ReferralsBoard
let checkError: string | null
let applyError: string | null
let rpcs: { name: string; body: Record<string, unknown> }[]
beforeEach(() => {
  role = 'advisor'
  board = BOARD()
  checkError = null
  applyError = null
  rpcs = []
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    const fail = (code: string) => new Response(JSON.stringify({ error: code }), { status: 400 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Equipo', provider_id: null, provider_name: null } })
    if (u.includes('/admin/referrals')) return ok(board)
    if (u.includes(`/quotes/${QID}`)) return ok(QUOTE)
    if (u.includes('sale-products')) return ok({ rows: PRODUCTS, total: 1, page: 1, size: 100 })
    if (u.includes('/rpc/')) {
      const name = u.split('/rpc/')[1]!.split('?')[0]!
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      rpcs.push({ name, body })
      if (name === 'referral_check') return checkError ? fail(checkError) : ok({ ok: true, result: ANA_CODE })
      if (name === 'apply_booking_referral') return applyError ? fail(applyError) : ok({ ok: true, result: ANA_CODE })
      if (name === 'save_quote') return ok({ ok: true, result: QID })
      if (name === 'create_manual_sale') return ok({ ok: true, result: 'sale-1' })
      if (name === 'sale_plan_names') return ok({ ok: true, result: { plans: [] } })
      return ok({ ok: true, result: null })
    }
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('el código al cotizar', () => {
  it('lo revisa con el celular del cliente, pone el descuento en los productos y lo guarda con la cotización', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Pepe')
    await user.type(screen.getByLabelText(/Número de celular/), '3005000010')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Parasail/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-par')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    await user.click(screen.getByRole('button', { name: /¿Viene recomendado\?/ }))
    await user.type(screen.getByLabelText('Código de referido'), 'ana-7kx')
    await user.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(await screen.findByRole('status', { name: 'Código de referido' })).toHaveTextContent('ANA7KX · lo recomendó Ana Ruiz')
    expect(rpcs.find((r) => r.name === 'referral_check')?.body).toEqual({ p_code: 'ANA7KX', p_phone: '3005000010' })
    expect(screen.getByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('135.000') // 150.000 − 10 %
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_referral')?.body).toEqual({ p_quote: QID, p_code: 'ANA7KX' }))
    expect((rpcs.find((r) => r.name === 'save_quote')!.body.p_data as { items: { discount_cop: number }[] }).items[0]!.discount_cop).toBe(15000)
    // La ficha de la cotización dice que viene referida.
    expect(await screen.findByText(/Referido · código/)).toHaveTextContent('Referido · código ANA7KX')
  })

  it('un código que no sirve muestra por qué; quitarlo devuelve el descuento', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    checkError = 'not_new_customer'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Luis')
    await user.type(screen.getByLabelText(/Número de celular/), '3005000002')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Parasail/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-par')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    await user.click(screen.getByRole('button', { name: /¿Viene recomendado\?/ }))
    await user.type(screen.getByLabelText('Código de referido'), 'ANA7KX')
    await user.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(await screen.findByText(/es para clientes nuevos/)).toBeInTheDocument()
    checkError = null
    await user.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(await screen.findByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('135.000')
    await user.click(screen.getByRole('button', { name: 'Quitar el código de referido' }))
    expect(screen.getByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('150.000')
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.some((r) => r.name === 'save_quote')).toBe(true))
    expect(rpcs.some((r) => r.name === 'set_quote_referral')).toBe(false)
  })
})

describe('el código al registrar una venta', () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText('Nombre'), 'Sara')
    await user.type(screen.getByLabelText('Apellido'), 'Gil')
    await user.type(screen.getByLabelText(/Número de celular/), '3005000011')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), '__other')
    await user.type(screen.getByLabelText('Producto: escribe el nombre'), 'Paseo en lancha')
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-02-01')
    await user.type(screen.getByLabelText(/Precio por persona/), '300000')
    await user.click(screen.getByRole('button', { name: /¿Viene recomendado\?/ }))
    await user.type(screen.getByLabelText('Código de referido'), 'ANA7KX')
    await user.click(screen.getByRole('button', { name: 'Aplicar' }))
    await screen.findByRole('status', { name: 'Código de referido' })
  }

  it('pone el descuento y, guardada la venta, la deja como del amigo referido', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    expect(screen.getByLabelText('Descuento (COP, opcional)')).toHaveValue('30.000')
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(rpcs.find((r) => r.name === 'create_manual_sale')?.body).toMatchObject({ p_total: 300000, p_discount: 30000 })
    expect(rpcs.find((r) => r.name === 'apply_booking_referral')?.body).toEqual({ p_booking: 'sale-1', p_code: 'ANA7KX' })
    expect(screen.getByText(/Venta referida por/)).toHaveTextContent('Venta referida por Ana Ruiz (código ANA7KX)')
  })

  it('si el código ya no se puede aplicar, la venta queda guardada y lo avisa', async () => {
    window.location.hash = '#/admin/nueva-venta'
    applyError = 'already_referred'
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(screen.getByText(/no se aplicó/)).toHaveTextContent('Esa venta ya tiene un código de referido')
  })
})

describe('ficha del cliente', () => {
  it('con código: sus amigos, su premio y «Enviarle su código» por WhatsApp', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: true, result: {
      enabled: true, percent: '10.0', reward_cop: 20000, referred_by: null,
      code: { ...ANA_CODE, friends: 2, traveled: 1, earned_cop: 20000, paid_cop: 0 },
    } }), { status: 200 }))
    render(<CustomerReferral phone="+573005000001" name="Ana Ruiz" />)
    expect(await screen.findByText('ANA7KX')).toBeInTheDocument()
    expect(screen.getByText(/2 amigos compraron con su código · 1 ya viajaron · premio ganado/)).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /Enviarle su código/ })
    expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/573005000001\?text=/)
    expect(decodeURIComponent(link.getAttribute('href')!.split('?text=')[1]!)).toContain('Hola Ana 🪂')
  })

  it('sin código: «Crear su código»; lo recomendó alguien: lo dice', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url))
      return new Response(JSON.stringify({ ok: true, result: { enabled: true, percent: '10.0', reward_cop: 20000, code: null, referred_by: { code: 'LUISEWS', name: 'Luis Paz' } } }), { status: 200 })
    })
    const user = userEvent.setup()
    render(<CustomerReferral phone="3005000011" name="Sara Gil" />)
    expect(await screen.findByText(/Lo recomendó/)).toHaveTextContent('Lo recomendó Luis Paz (código LUISEWS).')
    await user.click(screen.getByRole('button', { name: /Crear su código/ }))
    await waitFor(() => expect(calls.some((c) => c.endsWith('rpc/create_referral_code'))).toBe(true))
  })

  it('programa apagado y sin nada que mostrar: no ocupa espacio', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: true, result: { enabled: false, percent: '10.0', reward_cop: 0, code: null, referred_by: null } }), { status: 200 }))
    const { container } = render(<CustomerReferral phone="3005000011" name="Sara Gil" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Postventa → Referidos (administrador)', () => {
  it('cifras, amigos referidos y «Marcar pagado»', async () => {
    role = 'admin'
    window.location.hash = '#/admin/referidos'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Referidos' })).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Secciones' })).getByRole('button', { name: /Referidos/ })).toHaveAttribute('aria-current', 'page')
    expect((await screen.findByText('Premios por pagar')).closest('div')!.parentElement).toHaveTextContent(/\$\s20\.000/)
    const pepe = (await screen.findAllByText('Pepe Amigo'))[0]!.closest('tr')!
    expect(pepe).toHaveTextContent('Por pagar')
    expect(within(pepe).getByRole('link', { name: /Avisarle/ }).getAttribute('href')).toBe('https://app.superchat.de/inbox/find/?wa=573005000001')
    await user.click(within(pepe).getByRole('button', { name: 'Marcar pagado' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'mark_referral_paid')?.body).toEqual({ p_id: R1, p_paid: true }))
    expect((await screen.findAllByText('Sara Gil'))[0]!.closest('tr')).toHaveTextContent('Aún no viaja')
  })

  it('ajustes: encender, descuento con coma y premio', async () => {
    role = 'admin'
    board = BOARD({ settings: { enabled: false, friend_percent: '10.0', reward_cop: 20000 } })
    window.location.hash = '#/admin/referidos'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/El programa está/)).toHaveTextContent('apagado')
    await user.click(screen.getByLabelText(/Programa de referidos encendido/))
    const pct = screen.getByLabelText('Descuento para el amigo (%)')
    await user.clear(pct)
    await user.type(pct, '12,5')
    const prize = screen.getByLabelText('Premio por cada amigo que viaja (COP)')
    await user.clear(prize)
    await user.type(prize, '30000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_referral_settings')?.body).toEqual({ p_enabled: true, p_percent: 12.5, p_reward: 30000 }))
  })

  it('desactivar un código', async () => {
    role = 'admin'
    window.location.hash = '#/admin/referidos'
    const user = userEvent.setup()
    render(<AdminApp />)
    const row = (await screen.findAllByText('+573005000001'))[0]!.closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Desactivar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_referral_code_active')?.body).toEqual({ p_id: C1, p_active: false }))
  })

  it('la página es solo del administrador (junto a Postventa, en Marketing)', () => {
    expect(NAV.find((n) => n.page === 'referidos')).toMatchObject({ roles: ['admin'], group: 'marketing' })
  })
})

describe('mensajes y cuentas', () => {
  it('el descuento, el código y lo que se le manda a cada uno', () => {
    expect(normCode(' ana-7kx ')).toBe('ANA7KX')
    expect(referralDiscount(150000, '10.0')).toBe(15000)
    expect(referralDiscount(99999, 12.5)).toBe(12500)
    expect(percentText('12.5')).toBe('12,5 %')
    expect(percentText(10)).toBe('10 %')
    expect(referralOffer(10, 20000)).toBe('tu amigo tiene 10 % de descuento en su primera reserva y tú ganas $20.000 cuando viaje')
    expect(referralOffer(10, 0, 'staff')).toBe('el amigo tiene 10 % de descuento en su primera reserva')
    const msg = referralMessage('ANA7KX', 10, '573001112233')
    expect(msg).toContain('*ANA7KX*')
    expect(msg).toContain('https://wa.me/573001112233?text=')
    expect(decodeURIComponent(msg.split('?text=')[1]!)).toBe('Hola 🪂 Vengo recomendado, mi código es ANA7KX')
    expect(referralShareUrl('hola y adiós')).toBe('https://wa.me/?text=hola%20y%20adi%C3%B3s')
    expect(referralInvite('Ana', 'ANA7KX', 10, 20000, null)).toMatch(/^Hola Ana 🪂 .*\*ANA7KX\*\nTu amigo tiene 10 % de descuento en su primera reserva y tú ganas \$20\.000 cuando viaje\./)
    expect(prizeMessage({ referrer: 'Ana Ruiz', friend: 'Pepe Amigo', reward_cop: 20000 })).toMatch(/^Hola Ana 🪂 .*Pepe ya viajó con Parasail Cartagena y ganaste \$\s20\.000/)
  })
})
