import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickDate } from '../test/pickDate'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { agendaKey } from './pages/Prospects'
import { suggestRecontact } from '../lib/recontact'
import { dayInWords } from '../lib/campaigns'

/** «Potenciales»: agenda de seguimientos de los clientes que el equipo guarda en Superchat. */

const today = todayIso()
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const prospect = (over: Record<string, unknown> = {}) => ({
  id: P1, created_at: '2026-11-08T15:00:00Z', status: 'open', holder_name: 'Ana Pérez', holder_phone: '+573001112233', wa_username: null, plan: 'Cabalgata', pax: 4,
  plan_date: addDays(today, 20), notes: 'Viene con 2 niños', followup_date: today, note: null, followups: 0, last_contact_at: null, closed_at: null, booking_id: null, ...over,
})

let calls: { url: string; body?: Record<string, unknown> }[]
let linkFails: boolean
let extraProspect: Record<string, unknown>

const PRODUCTS = [
  { id: 'prod-cab', name: 'Cabalgata', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'cabalgata', active: true, sort: 10 },
  { id: 'prod-vel', name: 'Velero al amanecer', price_cop: 150000, duration_min: 180, times: ['05:00'], experience_id: 'velero', active: true, sort: 30 },
]

const TEMPLATE = {
  id: 'tn_pot', name: 'recontacto_potencial', status: 'approved', category: 'marketing', group: 'marketing', blocker: null, header: null, buttons: [],
  body: 'Hola {{1}}, ¿cómo vas con tu plan de {{2}} para el {{3}}?', positions: { body: 3, buttons: 0, total: 3 }, variables: [{ position: 1, display_name: 'Nombre' }, { position: 2 }, { position: 3 }],
}

beforeEach(() => {
  calls = []
  linkFails = false
  extraProspect = {}
  window.location.hash = '#/admin/potenciales'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role: 'advisor', full_name: 'Asesor Uno', provider_id: null, provider_name: null } })
    if (u.includes('/sale-products')) return ok({ rows: PRODUCTS, total: PRODUCTS.length, page: 1, size: 100 })
    if (u.endsWith('rpc/create_manual_sale')) return ok({ ok: true, result: 'sale-1' })
    if (u.endsWith('rpc/save_quote')) return ok({ ok: true, result: 'quote-1' })
    if (u.endsWith('rpc/link_prospect') && linkFails) return new Response(JSON.stringify({ error: 'server_error' }), { status: 500 })
    // Al guardar una cotización se abre su ficha: aquí no importa su contenido.
    if (u.includes('/quotes/')) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    if (u.includes('/prospect-templates')) return ok({ templates: [TEMPLATE, { ...TEMPLATE, id: 'tn_otra', name: 'promo_velero', body: 'Promo {{1}}', positions: { body: 1, buttons: 0, total: 1 }, variables: [] }], suggested: 'tn_pot' })
    if (u.includes(`/prospects/${P1}/send`)) return ok({ ok: true, reason: null, detail: null, text: 'Hola Ana, ¿cómo vas con tu plan?' })
    if (u.includes('/prospects') && u.includes('due=1')) return ok({ rows: [], total: 2, page: 1, size: 1 })
    if (u.includes('/prospects')) return ok({ rows: [prospect(extraProspect), prospect({ id: P2, holder_name: 'Luis Gómez', plan: 'Velero', followup_date: addDays(today, -2) })], total: 2, page: 1, size: 100 })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('potenciales de Superchat', () => {
  it('agrupa por día del seguimiento: atrasados primero, luego hoy', async () => {
    render(<AdminApp />)
    const late = await screen.findByRole('region', { name: 'Atrasados' })
    expect(within(late).getByText('Luis Gómez')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Hoy' })).getByText('Ana Pérez')).toBeInTheDocument()
    // El contador del menú avisa cuántos seguimientos tocan hoy o están atrasados.
    expect((await screen.findAllByLabelText('2 pendientes')).length).toBeGreaterThan(0)
  })

  it('«Ya le escribí» registra el seguimiento y agenda el próximo', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /Escribí/ }))
    await user.click(within(card).getByRole('button', { name: 'En 3 días' }))
    await user.type(within(card).getByPlaceholderText(/Qué te dijo/), 'Le mandé fotos')
    await user.click(within(card).getByRole('button', { name: /Guardar seguimiento/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/prospect_followup'))?.body).toEqual({ p_id: P1, p_next: addDays(today, 3), p_note: 'Le mandé fotos' }))
  })

  it('«Recordar el día»: el asesor elige la fecha (antes del viaje) y que la plantilla salga sola ese día', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Recordar$/ }))
    // El cliente viaja en 20 días: no se puede elegir un recordatorio después del viaje.
    // (Calendario de la marca: el día siguiente al viaje sale deshabilitado.)
    const reminder = within(card).getByRole('button', { name: /Día del recordatorio/ })
    // Si el viaje cae el último día del mes, el día siguiente ni siquiera se alcanza: la flecha de «Mes siguiente» queda apagada.
    const after = addDays(today, 21)
    if (after.slice(0, 7) === addDays(today, 20).slice(0, 7)) expect(pickDate(reminder, after)).toHaveAttribute('aria-disabled', 'true')
    else expect(() => pickDate(reminder, after)).toThrow(/queda fuera del calendario/)
    expect(pickDate(reminder, addDays(today, 20))).not.toHaveAttribute('aria-disabled')
    await user.click(within(card).getByRole('button', { name: 'El día antes' }))
    expect(within(card).getByRole('checkbox', { name: /Enviarle la plantilla por WhatsApp ese día/ })).toBeChecked()
    await user.click(within(card).getByRole('button', { name: /Programar recordatorio/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_prospect_reminder'))?.body).toEqual({ p_id: P1, p_date: addDays(today, 19), p_auto: true }))
  })

  it('«Recordar el día» sin marcar el envío solo agenda (no manda plantilla)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Recordar$/ }))
    await user.click(within(card).getByRole('button', { name: '1 semana antes' }))
    await user.click(within(card).getByRole('checkbox', { name: /Enviarle la plantilla por WhatsApp ese día/ }))
    await user.click(within(card).getByRole('button', { name: /Programar recordatorio/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_prospect_reminder'))?.body).toEqual({ p_id: P1, p_date: addDays(today, 13), p_auto: false }))
  })

  it('«Vender» → «solo marcar como vendido» cierra el potencial (la venta ya estaba registrada)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Luis Gómez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Vender$/ }))
    await user.click(within(card).getByRole('button', { name: /solo marcar como vendido/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_prospect_status'))?.body).toEqual({ p_id: P2, p_status: 'won' }))
  })

  it('«Perdido» pide el motivo (para el Embudo); «Otro» exige decir cuál', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Luis Gómez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /Perdido/ }))
    const save = within(card).getByRole('button', { name: /Marcar perdido/ })
    expect(save).toBeDisabled()
    await user.click(within(card).getByRole('button', { name: 'Otro' }))
    expect(save).toBeDisabled()
    await user.click(within(card).getByRole('button', { name: 'Precio' }))
    await user.type(within(card).getByPlaceholderText('Lo que te dijo'), 'Le pareció caro')
    await user.click(save)
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/mark_prospect_lost'))?.body).toEqual({ p_id: P2, p_reason: 'precio', p_note: 'Le pareció caro' }))
    expect(calls.some((c) => c.url.endsWith('rpc/set_prospect_status'))).toBe(false)
  })

  it('«Vender» → «Registrar venta»: el formulario llega lleno, la llegada se sugiere y la venta queda enlazada al potencial', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Vender$/ }))
    await user.click(within(card).getByRole('button', { name: /Registrar venta/ }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/nueva-venta'))

    expect(await screen.findByRole('status', { name: 'Cliente potencial' })).toHaveTextContent('Venta para el potencial Ana Pérez')
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText('Apellido')).toHaveValue('Pérez')
    expect(screen.getByLabelText(/Número de celular/)).toHaveValue('3001112233')
    await waitFor(() => expect(screen.getByLabelText(/^Producto$/)).toHaveValue('prod-cab'))
    expect(screen.getByText(/4 personas ×/)).toBeInTheDocument()
    // La fecha de la actividad no se llena sola (el cliente dijo cuándo LLEGA): se ofrece con un clic.
    await user.click(screen.getByRole('button', { name: /usar ese día/ }))
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))

    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(calls.find((c) => c.url.endsWith('rpc/create_manual_sale'))?.body).toMatchObject({
      p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001112233', p_product: 'prod-cab', p_date: addDays(today, 20), p_pax: 4, p_adults: 4, p_total: 520000,
    })
    expect(calls.find((c) => c.url.endsWith('rpc/link_prospect'))?.body).toEqual({ p_id: P1, p_booking: 'sale-1' })
    expect(screen.getByText(/pasó a/)).toHaveTextContent('El potencial Ana Pérez pasó a Vendidos con esta venta.')
    await user.click(screen.getByRole('button', { name: 'Volver a Potenciales' }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/potenciales'))
  })

  it('si el enlace con el potencial falla, la venta igual queda guardada y se avisa', async () => {
    linkFails = true
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Vender$/ }))
    await user.click(within(card).getByRole('button', { name: /Registrar venta/ }))
    await waitFor(() => expect(screen.getByLabelText(/^Producto$/)).toHaveValue('prod-cab'))
    await user.click(screen.getByRole('button', { name: /usar ese día/ }))
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(screen.getByText(/no se pudo pasar a Vendidos/)).toBeInTheDocument()
    expect(calls.filter((c) => c.url.endsWith('rpc/create_manual_sale'))).toHaveLength(1)
  })

  it('«Vender» → «Cotizar»: la cotización llega llena y al guardarla queda enlazada al potencial', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Vender$/ }))
    await user.click(within(card).getByRole('button', { name: /^Cotizar$/ }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/nueva-venta/cotizar'))

    expect(await screen.findByRole('status', { name: 'Cliente potencial' })).toHaveTextContent('Cotización para el potencial Ana Pérez')
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText('Apellido (opcional)')).toHaveValue('Pérez')
    expect(screen.getByLabelText(/Número de celular/)).toHaveValue('3001112233')
    await user.click(within(screen.getByRole('region', { name: 'Producto 1' })).getByRole('button', { name: 'Por definir' }))
    // Arranca en «Solo comisión» y aquí no hay neto cargado: con «Abono» (20 %) se puede guardar.
    await user.click(screen.getByRole('radio', { name: 'Abono' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/link_prospect'))?.body).toEqual({ p_id: P1, p_quote: 'quote-1' }))
    const data = calls.find((c) => c.url.endsWith('rpc/save_quote'))?.body?.p_data as { first_name: string; items: Record<string, unknown>[] }
    expect(data.first_name).toBe('Ana')
    expect(data.items).toEqual([expect.objectContaining({ product_id: 'prod-cab', name: 'Cabalgata', adults: 4, unit_price_cop: 130000, per_person: true })])
    // El potencial no viaja dentro de la cotización: solo se enlaza.
    expect(data).not.toHaveProperty('prospect')
  })

  it('la tarjeta muestra la cotización hecha desde el potencial y la abre', async () => {
    const Q = '33333333-3333-4333-8333-333333333333'
    extraProspect = { quotes: [{ id: Q, number: 7, status: 'open', created_at: '2026-11-10T15:00:00Z', sent_at: '2026-11-10T15:01:00Z', first_viewed_at: null, views: 0, valid_until: addDays(today, 5), online_paid_cop: null }] }
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /COT-0007 · enviada, sin abrir/ }))
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/cotizaciones/${Q}`))
  })

  it('no hay botón para abrir WhatsApp aparte: todo sale por la plantilla de Superchat', async () => {
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    expect(within(card).queryByRole('link', { name: /Escribir/ })).toBeNull()
    expect(within(card).getByRole('button', { name: /^Enviar$/ })).toBeInTheDocument()
  })

  it('agrupa por día', () => {
    expect(agendaKey('2026-11-07', '2026-11-08')).toBe('late')
    expect(agendaKey('2026-11-09', '2026-11-08')).toBe('tomorrow')
    expect(agendaKey('2026-11-12', '2026-11-08')).toBe('2026-11-12')
    expect(agendaKey('2026-11-20', '2026-11-08')).toBe('later')
  })

  it('«Enviar plantilla»: llena las variables desde la ficha y la envía por Superchat sin abrir WhatsApp', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: /^Enviar$/ }))
    const arrival = dayInWords(addDays(today, 20), false)
    // La sugerida (recordatorio) queda elegida y el mensaje se ve tal como le llega al cliente.
    expect(await within(card).findByLabelText('Vista previa del mensaje')).toHaveTextContent(`Hola Ana, ¿cómo vas con tu plan de Cabalgata para el ${arrival}?`)
    await user.click(within(card).getByRole('button', { name: /Enviar ahora/ }))
    await waitFor(() => expect(calls.find((c) => c.url.includes(`/prospects/${P1}/send`))?.body).toEqual({ template_id: 'tn_pot', variables: ['Ana', 'Cabalgata', arrival] }))
    // Enviado: queda a la vista y pide el próximo recontacto.
    expect(await within(card).findByText(/Mensaje enviado por WhatsApp/)).toBeInTheDocument()
    expect(within(card).getByText('¿Cuándo le vuelves a escribir?')).toBeInTheDocument()
  })

  it('la fecha sugerida sale de la LLEGADA y se aplica con un clic', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    const sug = suggestRecontact(addDays(today, 20), today)
    expect(within(card).getByText(/llega el/)).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Usar esa fecha' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/update_prospect'))?.body).toEqual({ p_id: P1, p_patch: { followup_date: sug.date } }))
  })

  it('la ficha es editable: solo se envía lo que cambió', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Editar la ficha de Ana Pérez' }))
    const dialog = await screen.findByRole('dialog')
    const plan = within(dialog).getByLabelText('Experiencia')
    await user.clear(plan)
    await user.type(plan, 'Velero')
    await user.click(within(dialog).getByRole('button', { name: /Guardar ficha/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/update_prospect'))?.body).toEqual({ p_id: P1, p_patch: { plan: 'Velero' } }))
  })
})
