import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import { SEND_GAP, resetSendsForTests } from './quotes/send'
import { setQuotePrefill } from './quotes/model'
import { addDays, todayIso } from './format'

vi.mock('./photo', () => ({ toJpeg: vi.fn(async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' })) }))

/** Cotizaciones en el panel: armar en «Nueva venta → Cotizar», enviarla y convertirla en venta cuando el cliente paga. */

const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
/** Una fecha dentro del calendario (de aquí a 20 días). */
const SOON = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10)
const TODAY = todayIso()
const TOKEN = 'K7P2QX9M'
const PRODUCTS = [
  { id: 'p-par', name: 'Parasail', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'parasail', active: true },
  // Un producto propio del panel (no es de la web): sin experiencia.
  { id: 'p-isl', name: 'Tour Islas del Rosario', price_cop: 150000, duration_min: 180, times: ['05:00'], experience_id: null, active: true, photo_url: '/photos/islas-700.jpg' },
]

const detail = (over: Record<string, unknown> = {}, items?: Record<string, unknown>[]) => ({
  quote: {
    id: QID, number: 7, slug: TOKEN, status: 'open', channel: 'whatsapp', first_name: 'Ana', last_name: 'Cotiza', phone: '+573001112233', document: null, email: null,
    message: null, notes: null, valid_until: '2099-01-10', total_cop: 990000, deposit_cop: 300000, created_by: 'b1', created_by_name: 'Asesora', created_at: '2026-11-13T15:00:00Z',
    sent_at: null, first_viewed_at: null, last_viewed_at: null, views: 0, sold_at: null, cancel_reason: null, group_id: null, online_paid_cop: null, convert_error: null, ...over,
  },
  items: items ?? [
    { id: 'i1', position: 1, product_id: 'p-par', experience_id: 'parasail', name: 'Parasail', description: null, date: '2099-01-05', start_time: '17:00', adults: 3, children: 0, infants: 0, per_person: true, unit_price_cop: 130000, discount_cop: 0, total_cop: 390000, booking_id: null },
    { id: 'i2', position: 2, product_id: null, experience_id: null, name: 'Fotos y video del vuelo', description: 'Con GoPro', date: '2099-01-05', start_time: null, adults: 2, children: 0, infants: 0, per_person: false, unit_price_cop: 600000, discount_cop: 0, total_cop: 600000, booking_id: null },
  ],
  bookings: [],
  url: `https://parasail.test/cot/${TOKEN}`,
  pdf: `/cot/${TOKEN}.pdf`,
})

let rpcs: { name: string; body: Record<string, unknown> }[]
let current: ReturnType<typeof detail>
let role: 'advisor' | 'admin'
/** Pasos del envío por WhatsApp que pidió el panel (POST /api/admin/quotes/:id/send { run, step }). */
let sends: { run: string; step: number }[]
/** Un paso que el servidor responde como fallido (y por qué). */
let failStep: { step: number; reason: string } | null
/** Si está, el servidor no responde el paso 1 hasta que se resuelva (para ver el progreso mientras sale). */
let hold: Promise<void> | null
/** Reenvíos del PDF actualizado de una vendida (POST /api/admin/quotes/:id/send-pdf). */
let pdfSends: number
/** Lo que responde /api/admin/sale-duplicates (¿el cliente ya pagó por la web?). */
let twins: Record<string, unknown>[]
/** Lo que mandó «Eliminar (prueba)» (POST /api/admin/quotes/:id/delete-test). */
let testDeletes: Record<string, unknown>[] = []
/** Veces que el panel pidió reactivar el chat con la plantilla (POST /api/admin/quotes/:id/reopen). */
/** Operadores para «¿Quién opera?»: el parasail lo opera Marine Parasail; Vuelo Caribe es otro operador. */
const ALTERNO = '11111111-0000-0000-0000-000000000003'
const FOPTS = {
  providers: [{ id: 'prov-mp', name: 'Marine Parasail', contact_name: null, phone: null }, { id: ALTERNO, name: 'Vuelo Caribe', contact_name: 'Pedro', phone: '+573009998877' }],
  regular: { parasail: { provider_id: 'prov-mp', provider_name: 'Marine Parasail', operator_id: 'prov-mp', operator_name: 'Marine Parasail' } },
  recipients: [],
}
const ALT_ITEM = { id: 'ip', position: 1, product_id: 'p-par', experience_id: 'parasail', name: 'Parasail', description: null, date: '2099-01-06', start_time: '05:00', adults: 2, children: 0, infants: 0, per_person: true, unit_price_cop: 495000, discount_cop: 0, total_cop: 990000, booking_id: null }

let reopens: number
/** Avisos de reserva cancelada pedidos (POST /api/admin/quotes/:id/cancel-notice). */
let cancelNotices: number
/** Recordatorios de confirmación pedidos (POST /api/admin/quotes/:id/confirm-reminder). */
let confirmReminders: number
/** Envíos con plantilla (POST /api/admin/quotes/:id/send-template). */
let templateSends: number
/** Lo que responde quote_net_estimate (la comisión de Parasail Cartagena en los productos). null = la base aún no tiene la migración. */
let netEstimate: Record<string, unknown> | null
/** Lo que responde onsite_check (historial de «No llegó» y límites de los productos). null = sin la migración. */
let onsiteCheck: Record<string, unknown> | null

beforeEach(() => {
  rpcs = []
  sends = []
  pdfSends = 0
  failStep = null
  hold = null
  SEND_GAP.ms = 0
  resetSendsForTests()
  twins = []
  reopens = 0
  cancelNotices = 0
  confirmReminders = 0
  templateSends = 0
  netEstimate = null
  onsiteCheck = null
  role = 'advisor'
  current = detail()
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'b1', role, full_name: 'Asesora', provider_id: null, provider_name: null } }), { status: 200 })
    if (u.includes(`/quotes/${QID}/send-pdf`)) {
      pdfSends++
      return new Response(JSON.stringify({ ok: true, confirmed: true }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}/send-template`)) {
      templateSends++
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}/confirm-reminder`)) {
      confirmReminders++
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}/cancel-notice`)) {
      cancelNotices++
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}/delete-test`)) {
      testDeletes.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
      return new Response(JSON.stringify({ deleted_bookings: ['bk-1'], sheets: { status: 'removed', removed: 1 } }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}/reopen`)) {
      reopens++
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}/send`)) {
      const b = JSON.parse(init.body ?? '{}') as { run: string; step: number }
      sends.push(b)
      if (b.step === 1 && hold) await hold
      if (failStep?.step === b.step) {
        const reply = { ok: false, step: b.step, reason: failStep.reason }
        failStep = null
        return new Response(JSON.stringify(reply), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, step: b.step, confirmed: true, done: b.step === 4 }), { status: 200 })
    }
    if (u.includes('sale-duplicates')) return new Response(JSON.stringify({ rows: twins }), { status: 200 })
    if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: PRODUCTS, total: 2, page: 1, size: 100 }), { status: 200 })
    if (u.includes('quote-photos')) return new Response(JSON.stringify({ ok: true, photo_url: '/fotos/q-0a1b2c3d4e5f.jpg' }), { status: 200 })
    if (u.includes('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [] } }), { status: 200 })
    if (u.includes('/rpc/')) {
      const name = u.split('/rpc/')[1]!.split('?')[0]!
      rpcs.push({ name, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, result: name === 'save_quote' ? QID : name === 'fulfillment_options' ? FOPTS : name === 'quote_net_estimate' ? netEstimate : name === 'onsite_check' ? onsiteCheck : null }), { status: 200 })
    }
    if (u.includes(`/quotes/${QID}`)) return new Response(JSON.stringify(current), { status: 200 })
    if (u.includes('/api/admin/quotes')) return new Response(JSON.stringify({ rows: [{ ...current.quote, items: current.items.map((i) => ({ name: i.name, date: i.date, position: i.position })) }], total: 1, page: 1, size: 25 }), { status: 200 })
    return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25 }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('Nueva venta → Cotizar', () => {
  it('la opción «Cotizar» está en Nueva venta y abre el armador de cotizaciones', async () => {
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('radio', { name: /Cotizar/ }))
    expect(window.location.hash).toBe('#/admin/nueva-venta/cotizar')
    expect(await screen.findByRole('heading', { name: 'Nueva cotización' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar y enviar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument()
  })

  it('arma una cotización con un producto del catálogo y uno LIBRE (precio fijo), abono para confirmar, y la guarda', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')

    // Producto 1: parasail del catálogo (toma el precio por persona), 3 adultos, con fecha y hora.
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-par')
    // Nombre, foto y «qué incluye» van plegados en «Personalizar» (opcionales).
    await user.click(within(p1).getByRole('button', { name: /Personalizar/ }))
    expect(within(p1).getByLabelText('Nombre en la cotización')).toHaveValue('Parasail')
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    pickDate(within(p1).getByLabelText('Fecha de la actividad'), SOON)
    await user.selectOptions(within(p1).getByLabelText('Horario'), '17:00')

    // Producto 2: libre (fotos y video), precio fijo.
    await user.click(screen.getByRole('button', { name: /Agregar otro producto/ }))
    const p2 = screen.getByRole('region', { name: 'Producto 2' })
    await user.selectOptions(within(p2).getByLabelText(/^Producto$/), '__other')
    await user.type(within(p2).getByLabelText('Nombre en la cotización'), 'Fotos y video del vuelo')
    await user.click(within(p2).getByRole('button', { name: 'Por definir' }))
    await user.click(within(p2).getByRole('button', { name: /Personalizar/ }))
    await user.type(within(p2).getByLabelText(/Qué incluye/), 'Con GoPro')
    await user.click(within(p2).getByRole('radio', { name: 'Precio fijo' }))
    await user.type(within(p2).getByLabelText(/Precio del plan/), '600000')

    expect(screen.getByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('990.000') // 3 × 130.000 + 600.000
    // Arranca en «Solo comisión»: aquí se elige «Abono» y el porcentaje.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: '20%' }))
    await user.click(screen.getByRole('button', { name: '30%' }))
    expect(screen.getByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('297.000')

    // Un solo clic: la guarda y la envía al WhatsApp del cliente por la API (Superchat).
    await user.click(screen.getByRole('button', { name: 'Guardar y enviar' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    const data = rpcs.find((r) => r.name === 'save_quote')!.body
    expect(data.p_id).toBeNull()
    expect(data.p_data).toMatchObject({
      channel: 'whatsapp', first_name: 'Ana', phone: '3001112233', deposit_cop: 297000,
      items: [
        { product_id: 'p-par', name: 'Parasail', date: SOON, start_time: '17:00', adults: 3, children: 0, per_person: true, unit_price_cop: 130000 },
        { product_id: null, name: 'Fotos y video del vuelo', description: 'Con GoPro', date: null, per_person: false, unit_price_cop: 600000 },
      ],
    })
    // Sin alojamiento: la cotización no lleva hotel.
    expect(data.p_data).not.toHaveProperty('hotel')
    // Abre la ficha y ahí se ve el envío: los 4 mensajes, en orden, de un mismo envío.
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/cotizaciones/${QID}`))
    expect(await screen.findByText('Envío completado')).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1, 2, 3, 4])
    expect(new Set(sends.map((x) => x.run)).size).toBe(1)
  }, 15_000) // muchos pasos de interfaz: con la máquina cargada pasa de los 5 s por defecto

  /** Cliente y un parasail de 3 adultos con fecha: $390.000. */
  async function parasailQuote(user: ReturnType<typeof userEvent.setup>) {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /^Parasail ·/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-par')
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    pickDate(within(p1).getByLabelText('Fecha de la actividad'), SOON)
    expect(screen.getByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('390.000')
  }

  it('forma de pago «Solo comisión»: paga lo de Parasail Cartagena (precio − neto del operador) y el resto al guía', async () => {
    netEstimate = { commission_cop: 90000, net_cop: 300000, priced_cop: 390000, missing: [] }
    const user = userEvent.setup()
    await parasailQuote(user)
    await user.click(screen.getByRole('radio', { name: 'Solo comisión' }))
    await waitFor(() => expect(screen.getByLabelText(/Paga a Parasail Cartagena para reservar/)).toHaveValue('90.000'))
    expect(rpcs.find((r) => r.name === 'quote_net_estimate')!.body.p_items).toEqual([{ product_id: 'p-par', date: SOON, adults: 3, children: 0, total_cop: 390000, name: 'Parasail' }])
    // El asesor ve el mensaje exacto que recibe el cliente.
    expect(screen.getByText(/El cliente recibe/).parentElement).toHaveTextContent('Para confirmar tu reserva solo pagas $90.000 🌴 El resto, $300.000, lo pagas al guía el día de la actividad.')
    expect(screen.getByText(/Y después, los botones/)).toHaveTextContent('Y después, los botones «En línea» y «Transferencia».')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ deposit_cop: 90000 })
    expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')!.body).toEqual({ p_quote: QID, p_plan: 'commission' })
  })

  it('«Solo comisión» sin neto cargado: lo avisa y la comisión se escribe a mano', async () => {
    netEstimate = { commission_cop: 0, net_cop: 0, priced_cop: 0, missing: ['Parasail'] }
    const user = userEvent.setup()
    await parasailQuote(user)
    await user.click(screen.getByRole('radio', { name: 'Solo comisión' }))
    expect(await screen.findByText(/Sin neto cargado: Parasail/)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Paga a Parasail Cartagena para reservar/), '80000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ deposit_cop: 80000 })
  })

  it('un abono que no cubre la comisión de Parasail Cartagena se avisa (el guía cobraría plata de Parasail Cartagena)', async () => {
    netEstimate = { commission_cop: 90000, net_cop: 300000, priced_cop: 390000, missing: [] }
    const user = userEvent.setup()
    await parasailQuote(user)
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: '10%' }))
    expect(await screen.findByText(/Este abono no cubre la comisión de Parasail Cartagena/)).toHaveTextContent(/el guía del operador cobraría \$\s?51\.000/)
    await user.click(screen.getByRole('button', { name: '30%' }))
    expect(screen.queryByText(/Este abono no cubre la comisión/)).not.toBeInTheDocument()
    expect(screen.getByText(/El cliente recibe/).parentElement).toHaveTextContent('Para separar tus cupos solo necesitas un abono de $117.000 🌴 El resto, $273.000, lo pagas al guía el día de la actividad.')
  })

  it('forma de pago «Todo en la actividad»: no paga nada hoy y los cupos se bloquean cuando el cliente confirma', async () => {
    const user = userEvent.setup()
    await parasailQuote(user)
    await user.click(screen.getByRole('radio', { name: 'En la actividad' }))
    expect(screen.getByText(/Los cupos NO quedan bloqueados al enviar/)).toBeInTheDocument()
    expect(screen.getByText(/El cliente recibe/).parentElement).toHaveTextContent('No tienes que pagar nada por adelantado 🙌 Solo confirma tu asistencia con el botón de tu propuesta y el día de la actividad le pagas $390.000 al guía.')
    expect(screen.getByText(/El cliente recibe/).parentElement).not.toHaveTextContent('Transferencia')
    expect(screen.queryByRole('button', { name: '20%' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')).toBeDefined())
    // save_quote pide un abono de al menos $1: se guarda con el total y la base lo deja en $0 al poner la forma de pago.
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ deposit_cop: 390000 })
    expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')!.body).toEqual({ p_quote: QID, p_plan: 'onsite' })
  })

  it('«En la actividad» a un cliente que no llegó antes: el asesor no la puede guardar así (le pide abono)', async () => {
    onsiteCheck = { ok: false, no_shows: 1, last_no_show: '2026-10-12', blocked: [{ name: 'Parasail', reason: 'max_pax', max_pax: 2 }] }
    const user = userEvent.setup()
    await parasailQuote(user)
    await user.click(screen.getByRole('radio', { name: 'En la actividad' }))
    const notice = await screen.findByText(/No se puede reservar sin pagar/)
    expect(notice).toHaveTextContent('El cliente no llegó a una reserva')
    expect(notice).toHaveTextContent('Parasail: sin pagar, máximo 2 personas.')
    expect(rpcs.find((r) => r.name === 'onsite_check')!.body).toEqual({ p_phone: '3001112233', p_items: [{ product_id: 'p-par', name: 'Parasail', adults: 3, children: 0 }] })
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(rpcs.some((r) => r.name === 'save_quote')).toBe(false)
    // Con «Abono» sí se guarda: aunque venga de «En la actividad», arranca en el 20% (no queda en $0).
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    expect(screen.getByRole('button', { name: '20%' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')?.body).toEqual({ p_quote: QID, p_plan: 'deposit' }))
  })

  it('el administrador ve el aviso, pero puede dejar «En la actividad» igual', async () => {
    role = 'admin'
    onsiteCheck = { ok: false, no_shows: 1, last_no_show: '2026-10-12', blocked: [] }
    const user = userEvent.setup()
    await parasailQuote(user)
    await user.click(screen.getByRole('radio', { name: 'En la actividad' }))
    expect(await screen.findByText(/Como administrador puedes dejarlo igual/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_pay_plan')?.body).toEqual({ p_quote: QID, p_plan: 'onsite' }))
  })

  it('al editar una cotización «Todo en la actividad», vuelve con esa forma de pago', async () => {
    current = detail({ deposit_cop: 0, pay_plan: 'onsite' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/En la actividad · paga hoy|Todo en la actividad · paga hoy/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Editar/ }))
    expect(await screen.findByRole('radio', { name: 'En la actividad' })).toHaveAttribute('aria-checked', 'true')
  })

  it('«Guardar» la guarda sin enviarla', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/cotizaciones/${QID}`))
    expect(rpcs.some((r) => r.name === 'save_quote')).toBe(true)
    expect(sends).toEqual([])
  })

  it('«Guardar y enviar solo el PDF» (cliente con quien ya se conversa): la guarda y manda solo el PDF, sin los 4 mensajes', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar y enviar solo el PDF' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/cotizaciones/${QID}`))
    expect(await screen.findByText(/PDF enviado\. Escríbele al cliente/)).toBeInTheDocument()
    expect(pdfSends).toBe(1)
    expect(sends).toEqual([])
  })

  it('sin celular: con su usuario de WhatsApp (escribe sin mostrar su número)', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.click(screen.getByRole('button', { name: /No muestra su número/ }))
    expect(screen.queryByLabelText(/Número de celular/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Usuario de WhatsApp'), '@ana.sai')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.some((r) => r.name === 'save_quote')).toBe(true))
    const data = rpcs.find((r) => r.name === 'save_quote')!.body.p_data as Record<string, unknown>
    expect(data).toMatchObject({ phone: '', wa_username: '@ana.sai', wa_handle_id: null })
  })

  it('desde un potencial sin número: abre con su usuario y guarda su chat de Superchat', async () => {
    setQuotePrefill({ first: 'Ana', phone: '', waUsername: 'ana.sai', waHandleId: 'ch_AnaSai01' })
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByLabelText('Usuario de WhatsApp')).toHaveValue('ana.sai')
    expect(screen.getByText(/se le envía por su chat de Superchat/)).toBeInTheDocument()
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.some((r) => r.name === 'save_quote')).toBe(true))
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01' })
  })

  it('si WhatsApp no la entrega (sin conversación abierta), la cotización queda guardada y la ficha explica qué hacer', async () => {
    failStep = { step: 1, reason: 'window_closed' }
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar y enviar' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/cotizaciones/${QID}`))
    expect(await screen.findByText(/no ha escrito en las últimas 24 h/)).toBeInTheDocument()
    expect(screen.getByText('No salió la propuesta')).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1])
    // La conversación está cerrada: se ofrece mandarle la plantilla de reactivación.
    await userEvent.setup().click(screen.getByRole('button', { name: /Reactivar chat con plantilla/ }))
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText(/Plantilla enviada/)).toBeInTheDocument()
    expect(reopens).toBe(1)
    // Cuando el cliente escriba: «Completar envío» retoma ese mismo envío desde el mensaje que faltó.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Completar envío' }))
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('Envío completado')).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1, 1, 2, 3, 4])
    expect(new Set(sends.map((x) => x.run)).size).toBe(1)
  })

  it('los productos son un acordeón: al agregar uno, el anterior queda como una línea de resumen y se abre al tocarlo', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    const p1 = await screen.findByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ }) // el catálogo ya cargó
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(screen.getByRole('button', { name: /Agregar otro producto/ }))
    // El 1 se cierra: sin campos, con su resumen; el 2 queda abierto.
    expect(within(p1).queryByLabelText(/^Producto$/)).not.toBeInTheDocument()
    // Sin fecha (ni «Por definir»): el resumen lo avisa.
    expect(within(p1).getByText(/Falta la fecha · 1 adulto/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Producto 2' })).getByLabelText(/^Producto$/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Producto 2' })).getByRole('button', { name: /Cerrar producto 2/ })).toHaveAttribute('aria-expanded', 'true')
    // Tocar el 1 lo abre y cierra el 2.
    await user.click(within(p1).getByRole('button', { name: /Editar producto 1/ }))
    expect(within(p1).getByLabelText(/^Producto$/)).toHaveValue('p-isl')
    expect(within(screen.getByRole('region', { name: 'Producto 2' })).getByText('Falta elegir el producto')).toBeInTheDocument()
    // «Listo» lo cierra.
    await user.click(within(p1).getByRole('button', { name: 'Listo' }))
    expect(within(p1).queryByLabelText(/^Producto$/)).not.toBeInTheDocument()
  })

  it('fotos: un producto libre lleva la suya; uno del catálogo usa la del catálogo o una propia solo para esta cotización', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    await user.click(within(p1).getByRole('button', { name: /Personalizar/ }))
    expect(within(p1).getByRole('img', { name: 'Foto del producto 1' })).toHaveAttribute('src', '/photos/islas-700.jpg')
    expect(within(p1).getByText(/La del catálogo/)).toBeInTheDocument()
    // Producto libre con su foto.
    await user.click(screen.getByRole('button', { name: /Agregar otro producto/ }))
    const p2 = screen.getByRole('region', { name: 'Producto 2' })
    await user.selectOptions(within(p2).getByLabelText(/^Producto$/), '__other')
    await user.type(within(p2).getByLabelText('Nombre en la cotización'), 'Video del vuelo')
    await user.click(within(p2).getByRole('button', { name: 'Por definir' }))
    await user.type(within(p2).getByLabelText(/Precio por persona/), '300000')
    await user.click(within(p2).getByRole('button', { name: /Personalizar/ }))
    await user.upload(within(p2).getByLabelText('Foto del producto 2'), new File(['x'], 'video.png', { type: 'image/png' }))
    expect(await within(p2).findByRole('img', { name: 'Foto del producto 2' })).toHaveAttribute('src', '/fotos/q-0a1b2c3d4e5f.jpg')
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    const items = (rpcs.find((r) => r.name === 'save_quote')!.body.p_data as { items: { photo_url: string | null }[] }).items
    expect(items.map((i) => i.photo_url)).toEqual([null, '/fotos/q-0a1b2c3d4e5f.jpg'])
  })

  it('el abono del 20 % se recalcula solo al cambiar personas o productos (y una cifra escrita a mano queda fija)', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /^Parasail ·/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-par')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    // Una cotización nueva arranca en «Solo comisión»; al pasar a «Abono» sale el 20 %, el de la web.
    expect(screen.getByRole('radio', { name: 'Solo comisión' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    const dep = () => screen.getByLabelText(/Abono para reservar/)
    expect(screen.getByRole('button', { name: '20%' })).toHaveAttribute('aria-pressed', 'true')
    expect(dep()).toHaveValue('26.000') // 20 % de 130.000
    // Más personas: el abono sigue siendo el 20 % del total nuevo, sin tocarlo.
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    expect(dep()).toHaveValue('78.000') // 20 % de 390.000
    // Otro producto: también.
    await user.click(screen.getByRole('button', { name: /Agregar otro producto/ }))
    await user.selectOptions(within(screen.getByRole('region', { name: 'Producto 2' })).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(screen.getByRole('region', { name: 'Producto 2' })).getByRole('button', { name: 'Por definir' }))
    expect(dep()).toHaveValue('108.000') // 20 % de 540.000
    expect(screen.getByRole('status', { name: 'Total de la cotización' })).toHaveTextContent('108.000')
    // Una cifra escrita a mano ya no se recalcula.
    await user.clear(dep())
    await user.type(dep(), '100000')
    expect(screen.getByRole('button', { name: '20%' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(within(screen.getByRole('region', { name: 'Producto 2' })).getByRole('button', { name: 'Más adultos' }))
    expect(dep()).toHaveValue('100.000')
    // Volver al 20 %: de nuevo automático; se guarda el valor del momento.
    await user.click(screen.getByRole('button', { name: '20%' }))
    expect(dep()).toHaveValue('138.000') // 20 % de 690.000
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ deposit_cop: 138000 })
  })

  it('la fecha de la actividad no se puede olvidar: «Antes de enviar» la pide y se elige con un toque (o «Por definir»)', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /^Parasail ·/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-par')
    await user.click(screen.getByRole('radio', { name: 'Abono' })) // 20 % (sin neto cargado, «Solo comisión» también faltaría)
    // Sin fecha: no deja guardar y lo dice (en la lista y en la barra del total).
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
    const list = screen.getByRole('region', { name: 'Antes de enviar' })
    expect(within(list).getByText('Falta la fecha')).toBeInTheDocument()
    expect(within(screen.getByRole('status', { name: 'Total de la cotización' })).getByRole('button', { name: 'Falta la fecha' })).toBeInTheDocument()
    // Hoy, con un toque en la tira de 7 días: el mensaje del pago dice que el resto se le paga hoy al guía.
    const strip = () => within(within(p1).getByRole('group', { name: 'Próximos 7 días' })).getAllByRole('button')
    const preview = () => screen.getByText(/El cliente recibe/).parentElement
    await user.click(strip()[0]!)
    expect(preview()).toHaveTextContent('Para separar tus cupos solo necesitas un abono de $26.000 🌴 El resto, $104.000, lo pagas hoy al guía, en la actividad.')
    // Mañana (también a un toque): «mañana»; y el horario.
    await user.click(strip()[1]!)
    expect(preview()).toHaveTextContent('Para separar tus cupos solo necesitas un abono de $26.000 🌴 El resto, $104.000, lo pagas mañana al guía, en la actividad.')
    await user.selectOptions(within(p1).getByLabelText('Horario'), '17:00')
    expect(within(list).queryByText('Falta la fecha')).not.toBeInTheDocument()
    expect(within(list).getByText(/5:00 p\. m\. · 1 adulto/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled()
    // La vigencia automática vence hoy (el día en que se envía): antes de la actividad.
    expect(within(list).getByText(/Vence .* · hoy/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ valid_until: TODAY, items: [{ date: addDays(TODAY, 1), start_time: '17:00' }] })
  })

  it('vigencia: automática, vence hoy (el día en que se envía); si se elige una después de la actividad avisa y la deja igualar con un toque', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await within(p1).findByRole('option', { name: /Islas del Rosario/ })
    await user.selectOptions(within(p1).getByLabelText(/^Producto$/), 'p-isl')
    await user.click(within(p1).getByRole('button', { name: 'Por definir' }))
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    expect(screen.getByRole('button', { name: 'Hoy' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'En 3 días' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('automática')).toBeInTheDocument()
    expect(screen.getByText(/Automática: vence hoy, el mismo día en que se envía\./)).toBeInTheDocument()
    // La actividad en 2 días y la vigencia a 1 semana: avisa; «Que venza ese día» la iguala.
    await user.click(within(within(p1).getByRole('group', { name: 'Próximos 7 días' })).getAllByRole('button')[2]!)
    await user.click(screen.getByRole('button', { name: 'En 1 semana' }))
    expect(screen.queryByText('automática')).not.toBeInTheDocument()
    expect(screen.getByText(/Vence después de la actividad/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Antes de enviar' })).getByText(/después de la actividad/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Que venza ese día' }))
    expect(screen.queryByText(/Vence después de la actividad/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ valid_until: addDays(TODAY, 2) })
  })

  it('al editar una cotización con la vigencia vencida, la pide renovar antes de guardar', async () => {
    current = detail({ valid_until: '2020-01-10' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    expect(await screen.findByText(/La vigencia ya pasó/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Antes de enviar' })).getByText('Ya venció: elige otra fecha')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'En 3 días' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ valid_until: addDays(TODAY, 3) })
  })

  it('al editar una cotización guardada con el 20 %, agregar personas o productos recalcula el abono', async () => {
    current = detail({ total_cop: 990000, deposit_cop: 198000 }) // 20 % de 990.000
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    expect(await screen.findByRole('button', { name: '20%' })).toHaveAttribute('aria-pressed', 'true')
    const p1 = screen.getByRole('region', { name: 'Producto 1' })
    await user.click(within(p1).getByRole('button', { name: /Editar producto 1/ }))
    await within(p1).findByRole('option', { name: /Islas del Rosario/ }) // el catálogo ya cargó
    await user.click(within(p1).getByRole('button', { name: 'Más adultos' }))
    expect(screen.getByLabelText(/Abono para reservar/)).toHaveValue('224.000') // 20 % de 1.120.000
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'save_quote')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'save_quote')!.body.p_data).toMatchObject({ deposit_cop: 224000 })
  })

  it('al editar una cotización con un abono a mano (no es un porcentaje), la cifra se respeta', async () => {
    current = detail({ total_cop: 990000, deposit_cop: 300000 })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    expect(await screen.findByLabelText(/Abono para reservar/)).toHaveValue('300.000')
    expect(screen.getByRole('button', { name: '20%' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('no deja guardar si un producto no está elegido o el abono supera el total', async () => {
    window.location.hash = '#/admin/nueva-venta/cotizar'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText(/Número de celular/), '3001112233')
    const main = () => screen.getByRole('button', { name: 'Guardar y enviar' })
    expect(main()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: 'Abono' })) // 20 % (sin neto cargado, «Solo comisión» pide la cifra a mano)
    await user.selectOptions(within(screen.getByRole('region', { name: 'Producto 1' })).getByLabelText(/^Producto$/), 'p-isl')
    expect(main()).toBeDisabled() // falta decidir la fecha
    await user.click(within(screen.getByRole('region', { name: 'Producto 1' })).getByRole('button', { name: 'Por definir' }))
    expect(main()).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '20%' }))
    const dep = screen.getByLabelText(/Abono para reservar/)
    await user.clear(dep)
    await user.type(dep, '999999')
    expect(main()).toBeDisabled()
  })
})

describe('Reservas → Cotizaciones', () => {
  it('la pestaña existe para el asesor y lista las cotizaciones', async () => {
    window.location.hash = '#/admin/cotizaciones'
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotizaciones' })).toBeInTheDocument()
    expect((await screen.findAllByText('COT-0007')).length).toBeGreaterThan(0)
    // Cada producto con la fecha del tour debajo (la fecha que importa para venderla), aparte de cuándo vence la cotización.
    expect(screen.getAllByText('Tour y fecha').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/5 de ene/).length).toBeGreaterThanOrEqual(2)
  })

  it('la ficha muestra el enlace del cliente, el PDF y el único WhatsApp es el de la API (Superchat)', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    expect(screen.getByLabelText('Enlace de la cotización')).toHaveTextContent(`parasail.test/cot/${TOKEN}`)
    expect(screen.getByRole('link', { name: /PDF/ })).toHaveAttribute('href', `/cot/${TOKEN}.pdf`)
    // «Vista previa» no cuenta como que el cliente la abrió.
    expect(screen.getByRole('link', { name: /Vista previa/ })).toHaveAttribute('href', `https://parasail.test/cot/${TOKEN}?vista=equipo`)
    // Nada de abrir el chat de WhatsApp a mano: el botón envía por la API.
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).not.toBeInTheDocument()
    expect(document.querySelector('a[href*="wa.me"]')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Enviar cotización' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('Envío completado')).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1, 2, 3, 4])
    expect(screen.getByText('Fotos y video del vuelo')).toBeInTheDocument()
  })

  it('mientras sale muestra qué mensaje se está enviando, y los demás en espera', async () => {
    let release = () => {}
    hold = new Promise<void>((r) => { release = r })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Enviar cotización' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    const box = await screen.findByRole('status', { name: 'Progreso del envío' })
    expect(box).toHaveTextContent('Enviando propuesta…')
    for (const label of ['Propuesta', 'PDF', 'Valor', 'Forma de pago']) expect(within(box).getByText(label)).toBeInTheDocument()
    // Un segundo clic mientras sale no manda nada más.
    expect(screen.getByRole('button', { name: /Enviando…/ })).toBeDisabled()
    release()
    expect(await screen.findByText('Envío completado')).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1, 2, 3, 4])
  })

  it('si falla un mensaje dice cuál; «Completar envío» manda solo los que faltan (sin repetir)', async () => {
    failStep = { step: 3, reason: 'not_delivered' }
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Enviar cotización' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('No salió el valor')).toBeInTheDocument()
    expect(screen.getByText(/WhatsApp no lo entregó/)).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1, 2, 3])
    await user.click(screen.getByRole('button', { name: 'Completar envío' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('Envío completado')).toBeInTheDocument()
    expect(sends.map((x) => x.step)).toEqual([1, 2, 3, 3, 4])
    expect(new Set(sends.map((x) => x.run)).size).toBe(1)
  })

  it('un envío que quedó a medias (de antes) se ve al abrir la ficha y se completa desde donde quedó', async () => {
    const RUN = '11111111-2222-4333-8444-555555555555'
    current = {
      ...detail(),
      last_send: { id: RUN, started_at: new Date(Date.now() - 600_000).toISOString(), steps: { 1: { id: 'mr_1', ok_at: new Date().toISOString() } }, failed_step: 2, failed_reason: 'upload_failed', done_at: null },
    } as ReturnType<typeof detail>
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('No salió el PDF')).toBeInTheDocument()
    expect(screen.getByText(/No se pudo subir el PDF/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Completar envío' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('Envío completado')).toBeInTheDocument()
    expect(sends).toEqual([{ run: RUN, step: 2 }, { run: RUN, step: 3 }, { run: RUN, step: 4 }])
  })

  it('ya enviada: muestra cuándo y ofrece reenviar', async () => {
    current = detail({ wa_sent_at: '2026-11-15T15:00:00Z', wa_sends: 2, sent_at: '2026-11-15T15:00:00Z' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    render(<AdminApp />)
    expect(await screen.findByRole('button', { name: 'Enviar cotización' })).toBeInTheDocument()
    expect(screen.getByText(/Enviada 2×/)).toBeInTheDocument()
  })

  it('reconfirmación: antes de enviar dice a quién y qué; «Cancelar» no envía nada', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Enviar cotización' }))
    const dialog = await screen.findByRole('dialog', { name: /¿Enviar a Ana/ })
    expect(dialog).toHaveTextContent('3001112233')
    expect(dialog).toHaveTextContent('Cotización completa')
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    await user.click(screen.getByRole('button', { name: 'Enviar solo el PDF' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(sends).toEqual([])
    expect(pdfSends).toBe(0)
  })

  it('«Enviar solo el PDF»: sin presentación, pregunta ni abono; el asesor escribe el mensaje a mano', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Enviar solo el PDF' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText(/PDF enviado\. Escríbele al cliente lo que quieras decirle\./)).toBeInTheDocument()
    expect(pdfSends).toBe(1)
    expect(sends).toEqual([])
  })

  it('vencida: no deja enviarla hasta renovar el link de pago (el botón está en la ficha)', async () => {
    current = detail({ valid_until: '2020-01-01' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    render(<AdminApp />)
    expect(await screen.findByRole('button', { name: 'Enviar cotización' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Enviar solo el PDF' })).toBeDisabled()
    expect(screen.getByText(/El link de pago venció el/)).toBeInTheDocument()
  })

  it('si el cliente ya pagó por la web lo mismo, avisa y deja eliminar la cotización (con motivo)', async () => {
    twins = [{ ref: 'ABCDEF12', channel: 'web', paid: true, pax: 3, time: null }]
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/Ya pagó Parasail por la web/)).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: /^Eliminar$/ })[0]!)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/Motivo/)).toHaveValue('El cliente pagó por la web')
    await user.click(within(dialog).getByRole('button', { name: /Eliminar/ }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'delete_quote')?.body).toEqual({ p_id: QID, p_reason: 'El cliente pagó por la web' }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/cotizaciones'))
  })

  it('una compra web en curso (sin pagar) o de otro canal no se confunde con «ya pagó por la web»', async () => {
    twins = [{ ref: 'ABCDEF12', channel: 'web', paid: false, pax: 3, time: null }, { ref: 'XYZ', channel: 'whatsapp', paid: true, pax: 3, time: null }]
    window.location.hash = `#/admin/cotizaciones/${QID}`
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/Ya pagó .* por la web/)).not.toBeInTheDocument())
  })

  it('eliminar: solo el administrador o el asesor que la creó; nunca una vendida', async () => {
    current = detail({ created_by: 'otro-asesor' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const { unmount } = render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Eliminar$/ })).not.toBeInTheDocument()
    unmount()
    role = 'admin'
    render(<AdminApp />)
    expect(await screen.findByRole('button', { name: /^Eliminar$/ })).toBeInTheDocument()
  })

  it('vendida de prueba: solo el administrador la elimina con sus reservas, con motivo y escribiendo ELIMINAR', async () => {
    testDeletes = []
    current = { ...detail({ status: 'sold', sold_at: '2026-11-13T17:00:00Z' }), bookings: [{ id: 'bk-1', plan_name: 'Parasail', date: '2099-01-05', booking_status: 'confirmed', payment_status: 'partial', payable_cop: 390000, paid_cop: 100000 }] } as never
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const first = render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    // El asesor no la ve (ni el «Eliminar» normal: es una venta).
    expect(screen.queryByRole('button', { name: /^Eliminar/ })).not.toBeInTheDocument()
    first.unmount()
    role = 'admin'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Eliminar (prueba)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar COT-0007 (prueba)' })
    expect(within(within(dialog).getByRole('list', { name: 'Reservas que se borran' })).getAllByRole('listitem')).toHaveLength(1)
    const go = within(dialog).getByRole('button', { name: /Eliminar todo/ })
    expect(go).toBeDisabled()
    await user.type(within(dialog).getByLabelText('Escribe ELIMINAR para confirmar'), 'ELIMINAR')
    await user.click(go)
    await waitFor(() => expect(testDeletes).toEqual([{ reason: 'Venta de prueba', confirm: 'ELIMINAR' }]))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/cotizaciones'))
  })

  it('«Recordarle al cliente un día antes de que venza»: quien la hizo lo activa; ya enviado, dice cuándo; otro asesor no lo ve', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    const first = render(<AdminApp />)
    const box = await screen.findByRole('checkbox', { name: /Recordarle al cliente un día antes de que venza/ })
    expect(box).not.toBeChecked()
    await user.click(box)
    await waitFor(() => expect(rpcs.find((r) => r.name === 'set_quote_expiry_reminder')?.body).toEqual({ p_id: QID, p_on: true }))
    first.unmount()
    current = detail({ remind_expiry: true, expiry_reminded_at: '2026-11-17T14:00:00Z' })
    const second = render(<AdminApp />)
    expect(await screen.findByText(/Se le recordó por WhatsApp/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Recordarle al cliente/ })).toBeChecked()
    second.unmount()
    current = detail({ created_by: 'otro-asesor' })
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Recordarle al cliente/ })).not.toBeInTheDocument()
  })

  it('sin celular: la ficha muestra su usuario de WhatsApp, no busca compras por celular y avisa al vender', async () => {
    current = detail({ phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('ana.sai')).toBeInTheDocument()
    expect(screen.getByText('(usuario de WhatsApp)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Confirmar venta/ }))
    expect(await screen.findByText(/la reserva queda sin celular/)).toBeInTheDocument()
  })

  it('solo usuario y sin chat conocido: «Conecta su chat» pega el enlace de Superchat, explica un error y al conectar desaparece', async () => {
    current = detail({ phone: '', wa_username: 'ana.sai', wa_handle_id: null })
    const links: string[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (String(url).includes(`/quotes/${QID}/chat`)) {
        const link = (JSON.parse(init.body ?? '{}') as { link: string }).link
        links.push(link)
        if (link.includes('instagram')) return new Response(JSON.stringify({ ok: false, reason: 'chat_other_channel' }), { status: 200 })
        current = detail({ phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01' })
        return new Response(JSON.stringify({ ok: true, username: 'ana.sai', phone: false }), { status: 200 })
      }
      return base(url, init as RequestInit)
    })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: /Conecta su chat de Superchat \(@ana\.sai\)/ })).toBeInTheDocument()
    const input = screen.getByLabelText('Enlace de su chat en Superchat')
    await user.type(input, 'https://app.superchat.com/instagram/cv_Ig1')
    await user.click(screen.getByRole('button', { name: 'Conectar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/no es del WhatsApp de Parasail Cartagena/)
    await user.clear(input)
    await user.type(input, '  https://app.superchat.com/inbox/cv_Abc123  ')
    await user.click(screen.getByRole('button', { name: 'Conectar' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Conecta su chat/ })).not.toBeInTheDocument())
    expect(links).toEqual(['https://app.superchat.com/instagram/cv_Ig1', 'https://app.superchat.com/inbox/cv_Abc123'])
  })

  it('con celular o con su chat ya conocido no pide conectar nada', async () => {
    current = detail({ phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const { unmount } = render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Conecta su chat/ })).not.toBeInTheDocument()
    unmount()
    current = detail()
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Cotización COT-0007' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Conecta su chat/ })).not.toBeInTheDocument()
  })

  it('pagó en línea con la cotización anulada: lo explica en palabras del equipo', async () => {
    current = detail({ online_paid_cop: 300000, online_paid_at: '2026-11-15T15:00:00Z', convert_error: 'quote_cancelled', cancel_reason: 'Cambió de fecha' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    render(<AdminApp />)
    expect(await screen.findByText(/la habían anulado mientras el cliente pagaba/)).toBeInTheDocument()
    // Pagada: ni se reenvía ni se elimina.
    expect(screen.queryByRole('button', { name: 'Enviar cotización' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Eliminar$/ })).not.toBeInTheDocument()
  })

  it('«El cliente pagó»: convierte en venta con el pago registrado (asesor: queda por verificar)', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Confirmar venta' }))
    const dialog = screen.getByRole('dialog', { name: 'Confirmar venta' })
    expect(within(dialog).getByLabelText(/Cuánto pagó/)).toHaveValue('300.000') // propone lo que confirma
    expect(within(dialog).getByText(/por verificar/)).toBeInTheDocument()
    await user.selectOptions(within(dialog).getByLabelText('Medio de pago'), 'nequi')
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar venta' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'convert_quote')).toBeDefined())
    expect(rpcs.find((r) => r.name === 'convert_quote')!.body).toMatchObject({ p_id: QID, p_amount: 300000, p_method: 'nequi', p_received_by: 'us' })
  })

  it('«Operador alternativo»: el parasail nace con otro operador, que pasa a ser «el proveedor» en «¿Quién lo recibió?», y sin convert_quote', async () => {
    current = detail({}, [ALT_ITEM])
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Confirmar venta' }))
    const dialog = screen.getByRole('dialog', { name: 'Confirmar venta' })
    // Lo de siempre: Marine Parasail; el abono lo recibimos nosotros o el proveedor (no hay un dueño aparte).
    expect(await within(dialog).findByRole('radio', { name: 'Capacidad habitual (Marine Parasail)' })).toHaveAttribute('aria-checked', 'true')
    const options = (el: HTMLElement) => within(el).getAllByRole('option').map((o) => o.textContent)
    expect(options(within(dialog).getByLabelText('¿Quién lo recibió?'))).toEqual(['Nosotros', 'El proveedor'])
    await user.click(within(dialog).getByRole('radio', { name: 'Operador alternativo' }))
    // Marine Parasail es el habitual: no se ofrece como alternativo.
    const op = within(dialog).getByLabelText('Operador que presta el servicio')
    expect(within(op).queryByRole('option', { name: 'Marine Parasail' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Confirmar venta' })).toBeDisabled()
    await user.selectOptions(op, ALTERNO)
    await user.type(within(dialog).getByLabelText('Valor a pagar al operador (COP)'), '600000')
    // «El proveedor» que pudo recibir el abono es el operador alterno.
    expect(options(within(dialog).getByLabelText('¿Quién lo recibió?'))).toEqual(['Nosotros', 'Proveedor · Vuelo Caribe'])
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar venta' }))
    expect(await screen.findByText(/a su contacto no le llegó el aviso/)).toBeInTheDocument()
    expect(rpcs.find((r) => r.name === 'convert_quote')).toBeUndefined()
    expect(rpcs.find((r) => r.name === 'convert_quote_alternative')!.body).toEqual({
      p_id: QID, p_amount: 300000, p_method: 'transferencia', p_received_by: 'us', p_sale_date: TODAY, p_item: 'ip',
      p_data: { mode: 'alternative', cost_cop: 600000, reason: 'Operador habitual sin disponibilidad de cupos', provider_id: ALTERNO },
    })
  })

  it('«Operador alternativo» con varios productos: se elige cuál (el primer parasail de una vez); el producto libre no se ofrece', async () => {
    current = detail({}, [...detail().items, { ...ALT_ITEM, position: 3 }])
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Confirmar venta' }))
    const dialog = screen.getByRole('dialog', { name: 'Confirmar venta' })
    await user.click(await within(dialog).findByRole('radio', { name: 'Operador alternativo' }))
    const which = within(dialog).getByLabelText('¿Qué producto va con otro operador?')
    expect(which).toHaveValue('i1')
    expect(within(which).getAllByRole('option').map((o) => [o.getAttribute('value'), o.textContent])).toEqual([['i1', expect.stringMatching(/^Parasail/)], ['ip', expect.stringMatching(/^Parasail/)]])
    await user.selectOptions(which, 'ip')
    await user.selectOptions(within(dialog).getByLabelText('Operador que presta el servicio'), ALTERNO)
    await user.type(within(dialog).getByLabelText('Valor a pagar al operador (COP)'), '0')
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar venta' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'convert_quote_alternative')?.body).toMatchObject({ p_item: 'ip', p_data: { provider_id: ALTERNO, cost_cop: 0 } }))
  })

  it('pagó en línea pero no se convirtió: aviso urgente y la conversión usa ese pago', async () => {
    current = detail({ online_paid_cop: 300000, online_paid_at: '2026-11-13T16:00:00Z', convert_error: 'sold_out' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/ya no había cupo/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Anular' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirmar venta' }))
    const dialog = screen.getByRole('dialog', { name: 'Confirmar venta' })
    expect(within(dialog).queryByLabelText(/Cuánto pagó/)).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar venta' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'convert_quote')?.body).toMatchObject({ p_amount: 300000, p_method: null }))
  })

  it('sin fecha en un producto no deja convertir', async () => {
    current = detail({}, [{ ...detail().items[0]!, date: null }])
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Confirmar venta' }))
    const dialog = screen.getByRole('dialog', { name: 'Confirmar venta' })
    expect(within(dialog).getByText(/sin fecha/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Confirmar venta' })).toBeDisabled()
  })

  it('cliente sin escribir en 24 h: «Enviar con plantilla (PDF)» con reconfirmación, sin los 4 mensajes', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /No te ha escrito en 24 h\? Enviar con plantilla/ }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('Cotización enviada con plantilla.')).toBeInTheDocument()
    expect(templateSends).toBe(1)
    expect(sends).toEqual([])
  })

  it('«Recordar confirmación»: pide reconfirmar y envía el recordatorio con el botón para pagar', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Recordar confirmación' }))
    const dialog = await screen.findByRole('dialog', { name: /¿Enviar a Ana/ })
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(confirmReminders).toBe(0)
    await user.click(screen.getByRole('button', { name: 'Recordar confirmación' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('Recordatorio enviado.')).toBeInTheDocument()
    expect(confirmReminders).toBe(1)
  })

  it('anular pide motivo', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Anular' }))
    const dialog = screen.getByRole('dialog', { name: 'Anular cotización' })
    expect(within(dialog).getByRole('button', { name: 'Anular' })).toBeDisabled()
    await user.type(within(dialog).getByLabelText('Motivo'), 'Eligió otra fecha')
    await user.click(within(dialog).getByRole('button', { name: 'Anular' }))
    await waitFor(() => expect(rpcs.find((r) => r.name === 'cancel_quote')?.body).toEqual({ p_id: QID, p_reason: 'Eligió otra fecha' }))
    // La casilla viene marcada: al anular, le avisa al cliente que su reserva fue cancelada.
    expect(await screen.findByText('Le avisamos a Ana por WhatsApp.')).toBeInTheDocument()
    expect(cancelNotices).toBe(1)
  })

  it('anular sin avisar: se desmarca la casilla y no sale el mensaje', async () => {
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Anular' }))
    const dialog = screen.getByRole('dialog', { name: 'Anular cotización' })
    await user.click(within(dialog).getByRole('checkbox', { name: /Avisarle a Ana por WhatsApp/ }))
    await user.type(within(dialog).getByLabelText('Motivo'), 'Se hizo por error')
    await user.click(within(dialog).getByRole('button', { name: 'Anular' }))
    await waitFor(() => expect(rpcs.some((r) => r.name === 'cancel_quote')).toBe(true))
    expect(cancelNotices).toBe(0)
  })

  it('«Nueva cotización» abre Cotizar con sus datos', async () => {
    current = detail({ status: 'sold', sold_at: '2026-11-13T17:00:00Z' })
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Nueva cotización' }))
    expect(await screen.findByRole('heading', { name: 'Nueva cotización' })).toBeInTheDocument()
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText(/Número de celular/)).toHaveValue('+573001112233')
  })

  it('vendida: muestra lo abonado y el saldo (de sus reservas), sin vigencia, y deja reenviar el PDF actualizado (opcional)', async () => {
    current = {
      ...detail({ status: 'sold', sold_at: '2026-11-13T17:00:00Z' }, [
        { id: 'i1', position: 1, product_id: 'p-par', experience_id: 'parasail', name: 'Parasail', description: null, date: '2099-01-05', start_time: '17:30', adults: 2, children: 0, infants: 0, per_person: true, unit_price_cop: 130000, discount_cop: 0, total_cop: 260000, booking_id: 'bk1' },
      ]),
      bookings: [{ id: 'bk1', plan_name: 'Parasail', date: '2099-01-05', booking_status: 'confirmed', payment_status: 'partial', payable_cop: 260000, paid_cop: 52000 }],
    } as ReturnType<typeof detail>
    window.location.hash = `#/admin/cotizaciones/${QID}`
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('Abonado')).toBeInTheDocument()
    expect(screen.getByText(/Saldo \$\s?208\.000/)).toBeInTheDocument()
    expect(screen.queryByText('Paga para confirmar')).not.toBeInTheDocument()
    expect(screen.queryByText(/Vigente hasta/)).not.toBeInTheDocument()
    // Al pie: «Enviar PDF» (solo si el asesor quiere) y «PDF»; nada de enviar la cotización otra vez.
    expect(screen.getByRole('link', { name: /PDF/ })).toHaveAttribute('href', `/cot/${TOKEN}.pdf`)
    expect(screen.queryByRole('button', { name: 'Enviar cotización' })).not.toBeInTheDocument()
    expect(pdfSends).toBe(0)
    await user.click(screen.getByRole('button', { name: 'Enviar PDF' }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText('PDF actualizado enviado por WhatsApp.')).toBeInTheDocument()
    expect(pdfSends).toBe(1)
    expect(sends).toEqual([])
  })
})
