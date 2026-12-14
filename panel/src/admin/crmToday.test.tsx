import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { ago, quotePlan, type TodayData } from './pages/Today'

/** CRM · Paso 5 — Resumen → Hoy, el dueño del potencial («Tomar», «Cambiar», «Míos»), el recordatorio de vencimiento y el WhatsApp del asesor. */

const today = todayIso()
const ME = 'u1'
const LAURA = 'b0000000-0000-4000-8000-000000000002'
const Q1 = '11111111-1111-4111-8111-111111111111'
const Q2 = '22222222-2222-4222-8222-222222222222'
const P1 = '33333333-3333-4333-8333-333333333333'
const P2 = '44444444-4444-4444-8444-444444444444'
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

const prospect = (over: Record<string, unknown> = {}) => ({
  id: P1, created_at: '2026-11-08T15:00:00Z', status: 'open', holder_name: 'Ana Pérez', holder_phone: '+573001112233', wa_username: null, plan: 'Cabalgata', pax: 2,
  plan_date: addDays(today, 20), notes: null, followup_date: addDays(today, -1), note: null, followups: 1, last_contact_at: null, closed_at: null, booking_id: null,
  owner_id: ME, owner_name: 'Asesor Uno', quotes: [], ...over,
})
const quote = (over: Record<string, unknown> = {}) => ({
  id: Q1, number: 12, first_name: 'Rita', last_name: 'Paz', phone: '+573112000001', total_cop: 260000, valid_until: addDays(today, 5), sent_at: minsAgo(120),
  first_viewed_at: minsAgo(12), last_viewed_at: minsAgo(12), views: 3, remind_expiry: false, expiry_reminded_at: null, created_by: ME, owner_name: 'Asesor Uno', prospect_id: null,
  items: [{ name: 'Cabalgata', date: addDays(today, 6), adults: 2, children: 0 }, { name: 'Traslado', date: null, adults: 1, children: 0 }],
  ...over,
})

const DATA = (): TodayData => ({
  user: ME, today, whatsapp: '+573001112233',
  hot: [quote()] as never,
  expiring: [quote({ id: Q2, number: 7, first_name: 'Tom', last_name: '', valid_until: addDays(today, 1), first_viewed_at: null, last_viewed_at: null, views: 0 })] as never,
  due: [prospect()] as never,
  fresh: [prospect({ id: P2, holder_name: 'Leo Gil', owner_id: null, owner_name: null, followup_date: today, followups: 0 })] as never,
  leads: [{ id: 'l1', created_at: minsAgo(30), holder_name: 'Eva Web', holder_phone: '+573209990001', summary: 'Velero', total_cop: 150000, activity_date: addDays(today, 3) }],
  counts: { hot: 1, expiring: 1, due: 1, late: 1, fresh: 1, leads: 1, total: 5 },
})

let role: 'admin' | 'advisor'
let data: TodayData
let monthData: Record<string, unknown>
let payData: { rows: { amount_cop: number }[]; total: number; page: number; size: number }
let changesN: number
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let marks: { kind: string; item_id: string; sig: string; marked_at: string }[]
beforeEach(() => {
  marks = []
  role = 'advisor'
  data = DATA()
  monthData = { rows: [], total: 0 } // sin datos del mes: la cifra lo dice y Pendientes sigue igual
  payData = { rows: [], total: 0, page: 1, size: 100 }
  changesN = 0
  calls = []
  window.location.hash = '#/admin/hoy'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: ME, role, full_name: 'Asesor Uno', provider_id: null, provider_name: null } })
    if (u.includes('/admin/today')) return ok(data)
    if (u.includes('/admin/team-month')) return ok(monthData)
    if (u.includes('/admin/payments')) return ok(payData)
    if (u.includes('/admin/changes')) return ok({ rows: [], total: changesN, page: 1, size: 1 })
    if (u.includes('/admin/team')) return ok({ rows: [{ id: ME, name: 'Asesor Uno', role }, { id: LAURA, name: 'Laura', role: 'advisor' }] })
    if (u.includes('/chat-send')) return ok({ ok: false, reason: 'window_closed' })
    // «Ya lo atendí»: las marcas viven en la base (aquí, en memoria).
    if (u.includes('/admin/pending-marks')) return ok({ rows: marks, total: marks.length, page: 1, size: 100 })
    if (u.endsWith('rpc/pending_mark') || u.endsWith('rpc/pending_unmark')) {
      const b = JSON.parse(init.body ?? '{}') as { p_kind: string; p_id: string; p_sig?: string }
      marks = marks.filter((r) => !(r.kind === b.p_kind && r.item_id === b.p_id))
      if (u.endsWith('rpc/pending_mark')) marks.push({ kind: b.p_kind, item_id: b.p_id, sig: b.p_sig ?? '', marked_at: today })
      return ok({ ok: true, result: null })
    }
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    if (u.includes('/prospects') && u.includes('due=1')) return ok({ rows: [], total: 0, page: 1, size: 1 })
    if (u.includes('/prospects')) return ok({ rows: [prospect({ owner_id: LAURA, owner_name: undefined, followup_date: today })], total: 1, page: 1, size: 100 })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('Resumen → Hoy', () => {
  it('lo que no puede esperar, con sus contadores y el de la bandeja (Mi jornada ya no va en el menú)', async () => {
    render(<AdminApp />)
    const summary = await screen.findByRole('list', { name: 'Resumen de hoy' })
    expect(within(summary).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '1Abrieron su cotización', '1Vencen pronto', '1Seguimientos · 1 atrasado', '1Por tomar', '1Web sin pagar',
    ])
    for (const name of ['Abrieron su cotización', 'Cotizaciones que vencen hoy o mañana', 'Tus seguimientos para hoy', 'Potenciales nuevos por tomar', '«Sin pagar» de la web']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument()
    }
    expect(await screen.findByRole('button', { name: /^Pendientes: \d+$/ })).toBeInTheDocument()
    expect(within(screen.getAllByRole('navigation', { name: 'Principal' })[0]!).queryByRole('button', { name: /^Mi jornada/ })).not.toBeInTheDocument()
  })

  it('cotización abierta: cuándo y cuántas veces, y el WhatsApp con un saludo listo', async () => {
    render(<AdminApp />)
    const row = (await screen.findByText('Rita Paz')).closest('li')!
    expect(row).toHaveTextContent('COT-0012 · $ 260.000 · Cabalgata y 1 más')
    expect(row).toHaveTextContent('🔥 La abrió hace 12 min · 3 veces')
    // El saludo sale directo por Superchat; si la conversación lleva más de 24 h cerrada, lo dice y ofrece abrir su chat.
    const user = userEvent.setup()
    await user.click(within(row).getByRole('button', { name: 'Escribirle a Rita Paz: enviar por WhatsApp' }))
    const dialog = await screen.findByRole('dialog')
    expect((within(dialog).getByLabelText(/Mensaje/) as HTMLTextAreaElement).value).toContain('vi que revisaste la cotización')
    await user.click(within(dialog).getByRole('button', { name: /^Enviar$/ }))
    await waitFor(() => expect(calls.find((c) => c.url.includes('/chat-send'))?.body).toEqual({ kind: 'quote', id: Q1, text: expect.stringContaining('vi que revisaste la cotización') }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('La conversación está cerrada')
    expect(within(dialog).getByRole('link', { name: /Abrir conversación/ })).toHaveAttribute('href', 'https://app.superchat.de/inbox/find/?wa=573112000001&firstname=Rita&lastname=Paz')
  })

  it('cotización de quien solo dejó su usuario de WhatsApp: sale su usuario y no hay botón de WhatsApp (se le escribe por Superchat)', async () => {
    data = { ...DATA(), hot: [quote({ phone: '', wa_username: 'rita.sai' })] as never }
    render(<AdminApp />)
    const row = (await screen.findByText('Rita Paz')).closest('li')!
    expect(row).toHaveTextContent('@rita.sai')
    expect(within(row).queryByRole('link', { name: /WhatsApp/ })).toBeNull()
  })

  it('por vencer: «Recordarle» activa el recordatorio al cliente', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const row = (await screen.findByText('Tom')).closest('li')!
    expect(row).toHaveTextContent('Enviada, sin abrir · vence mañana')
    await user.click(within(row).getByRole('button', { name: 'Recordarle' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_quote_expiry_reminder'))?.body).toEqual({ p_id: Q2, p_on: true }))
  })

  it('los potenciales: el suyo dice «Lo atiendes tú»; el nuevo, «Por tomar» con «Tomar»', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const mine = (await screen.findByText('Ana Pérez')).closest('li')!
    expect(within(mine).getByText(/Lo atiendes tú/)).toBeInTheDocument()
    const fresh = screen.getByText('Leo Gil').closest('li')!
    expect(within(fresh).getByText('Por tomar')).toBeInTheDocument()
    expect(within(fresh).queryByRole('button', { name: /Cambiar/ })).toBeNull() // reasignar es del administrador
    await user.click(within(fresh).getByRole('button', { name: 'Tomar' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/take_prospect'))?.body).toEqual({ p_id: P2 }))
  })

  it('sin WhatsApp guardado se lo pide, para que le llegue el aviso', async () => {
    data = { ...DATA(), whatsapp: null }
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Tu WhatsApp'), '300 111 2233')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_staff_whatsapp'))?.body).toEqual({ p_user: ME, p_phone: '300 111 2233' }))
  })

  it('«Ya lo atendí»: la cotización baja al final, deja de contar aquí y en la bandeja, y se puede desmarcar', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const hot = await screen.findByRole('region', { name: 'Abrieron su cotización' })
    // Del asesor: cotización abierta, por vencer, seguimiento atrasado y potencial por tomar.
    expect(await screen.findByRole('button', { name: 'Pendientes: 4' })).toBeInTheDocument()
    await user.click(within(hot).getByRole('button', { name: 'Ya atendí a Rita Paz' }))
    expect(within(hot).getByText('Atendida')).toBeInTheDocument()
    expect(within(hot).getByText('· 0')).toBeInTheDocument()
    // La bandeja del encabezado ya no la cuenta.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pendientes: 3' })).toBeInTheDocument())
    await user.click(within(hot).getByRole('button', { name: 'Desmarcar Rita Paz' }))
    expect(within(hot).queryByText('Atendida')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pendientes: 4' })).toBeInTheDocument())
    // Quedó guardado en la base (marcar y luego desmarcar).
    expect(calls.filter((c) => c.url.includes('rpc/pending_')).map((c) => c.url.split('rpc/')[1])).toEqual(['pending_mark', 'pending_unmark'])
  })

  it('todo al día', async () => {
    data = { ...DATA(), hot: [], expiring: [], due: [], fresh: [], leads: [], counts: { hot: 0, expiring: 0, due: 0, late: 0, fresh: 0, leads: 0, total: 0 } }
    render(<AdminApp />)
    expect(await screen.findByText('Todo al día 🎉')).toBeInTheDocument()
  })

  it('el administrador ve todo el equipo (con el dueño de cada cotización) o elige a una persona', async () => {
    role = 'admin'
    const user = userEvent.setup()
    render(<AdminApp />)
    const row = (await screen.findByText('Rita Paz')).closest('li')!
    expect(row).toHaveTextContent('de Asesor Uno')
    expect(calls.some((c) => c.url.includes('/admin/today') && !c.url.includes('user='))).toBe(true)
    await user.selectOptions(await screen.findByRole('combobox', { name: 'De quién' }), 'Laura')
    await waitFor(() => expect(calls.some((c) => c.url.includes(`/admin/today?user=${LAURA}`))).toBe(true))
  })
})

describe('Potenciales: dueño', () => {
  it('muestra quién lo atiende; el filtro «de quién» es del administrador (el asesor solo ve los suyos)', async () => {
    window.location.hash = '#/admin/potenciales'
    const { unmount } = render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    expect(await within(card).findByText(/Lo atiende Laura/)).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'De quién' })).not.toBeInTheDocument()
    unmount()
    role = 'admin'
    window.location.hash = '#/admin/potenciales'
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Ana Pérez')
    await user.selectOptions(screen.getByRole('combobox', { name: 'De quién' }), 'Míos')
    await waitFor(() => expect(calls.some((c) => c.url.includes('/admin/prospects') && c.url.includes('owner=me'))).toBe(true))
  })

  it('el administrador lo cambia de dueño o lo deja por tomar', async () => {
    role = 'admin'
    window.location.hash = '#/admin/potenciales'
    const user = userEvent.setup()
    render(<AdminApp />)
    const card = (await screen.findByText('Ana Pérez')).closest('li')!
    await user.click(within(card).getByRole('button', { name: 'Cambiar quién atiende a Ana Pérez' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'Laura' })).toBeInTheDocument())
    await user.selectOptions(within(dialog).getByRole('combobox'), 'Nadie: queda por tomar')
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/assign_prospect'))?.body).toEqual({ p_id: P1, p_owner: null }))
  })
})

describe('Usuarios: WhatsApp para los avisos', () => {
  it('el administrador guarda el WhatsApp de un asesor', async () => {
    role = 'admin'
    window.location.hash = '#/admin/usuarios'
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (String(url).endsWith('/admin/users')) {
        calls.push({ url: String(url), method: init.method ?? 'GET' })
        return new Response(JSON.stringify({ rows: [{ user_id: LAURA, email: 'laura@x.co', role: 'advisor', full_name: 'Laura', provider_id: null, provider_name: null, active: true, created_at: '2026-11-01T10:00:00Z', whatsapp: null }] }), { status: 200 })
      }
      return base(url, init)
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Laura/ }))
    await user.type(await screen.findByLabelText(/WhatsApp para avisos/), '3001112233')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_staff_whatsapp'))?.body).toEqual({ p_user: LAURA, p_phone: '3001112233' }))
    expect(calls.some((c) => c.url.endsWith(`/admin/users/${LAURA}`) && c.method === 'POST')).toBe(true)
  })
})

describe('formatos', () => {
  it('hace cuánto', () => {
    const now = Date.parse('2026-11-18T15:00:00Z')
    expect(ago('2026-11-18T14:59:40Z', now)).toBe('hace un momento')
    expect(ago('2026-11-18T14:48:00Z', now)).toBe('hace 12 min')
    expect(ago('2026-11-18T12:00:00Z', now)).toBe('hace 3 h')
    expect(ago('2026-11-17T12:00:00Z', now)).toBe('ayer')
    expect(ago('2026-11-14T12:00:00Z', now)).toBe('hace 4 días')
    expect(ago(null)).toBe('—')
  })
  it('el plan de la cotización', () => {
    expect(quotePlan([])).toBe('Cotización')
    expect(quotePlan([{ name: 'Velero', date: null, adults: 1, children: 0 }])).toBe('Velero')
  })
})

describe('Pendientes: la cifra del mes arriba', () => {
  const row = (over: Record<string, unknown> = {}) => ({ advisor_id: ME, name: 'Asesor Uno', goal_cop: 10_000_000, sales_count: 14, sales_cop: 6_800_000, commission_cop: 340_000, projection_cop: 9_500_000, rank: 2, paid_at: null, ...over })
  const MONTH = (over: Record<string, unknown> = {}) => ({ month: `${today.slice(0, 8)}01`, closed: false, days_elapsed: 20, days_total: 30, can_close: false, team_size: 3, me: row(), sales: [], ...over })

  it('asesor: lo vendido en grande contra su meta, su comisión, el ritmo y los dos botones', async () => {
    monthData = MONTH()
    const user = userEvent.setup()
    render(<AdminApp />)
    const hero = await screen.findByRole('region', { name: 'Tu mes' })
    expect(await within(hero).findByText(/^\$\s?6\.800\.000$/)).toBeInTheDocument()
    expect(hero).toHaveTextContent(/68 % de tu meta · te faltan \$\s?3\.200\.000/)
    expect(within(hero).getByRole('progressbar', { name: 'Avance de tu meta' })).toHaveAttribute('aria-valuenow', '68')
    expect(hero).toHaveTextContent(/Comisión estimada\$\s?340\.000/)
    expect(hero).toHaveTextContent(/Al ritmo que vas\$\s?9\.500\.000/)
    expect(within(hero).queryByText('Pagos por verificar')).toBeNull() // eso es del administrador
    expect(calls.some((c) => c.url.includes('/admin/payments'))).toBe(false)
    await user.click(within(hero).getByRole('button', { name: 'Cotizar' }))
    expect(window.location.hash).toBe('#/admin/nueva-venta/cotizar')
  })

  it('asesor sin ventas ni meta: lo dice sin números inventados', async () => {
    monthData = MONTH({ me: null })
    render(<AdminApp />)
    const hero = await screen.findByRole('region', { name: 'Tu mes' })
    expect(await within(hero).findByText('Aún no tienes ventas ni meta este mes.')).toBeInTheDocument()
    expect(within(hero).queryByRole('progressbar')).toBeNull()
    expect(within(hero).getByRole('button', { name: 'Nueva venta' })).toBeInTheDocument()
  })

  it('administrador: el equipo contra su meta y lo que solo él aprueba, con un toque para ir', async () => {
    role = 'admin'
    monthData = MONTH({ me: null, team: [row(), row({ advisor_id: LAURA, name: 'Laura', goal_cop: 5_000_000, sales_cop: 4_200_000, projection_cop: 6_000_000 })] })
    payData = { rows: [{ amount_cop: 100_000 }, { amount_cop: 52_000 }], total: 2, page: 1, size: 100 }
    changesN = 1
    const user = userEvent.setup()
    render(<AdminApp />)
    const hero = await screen.findByRole('region', { name: 'El equipo este mes' })
    expect(await within(hero).findByText(/^\$\s?11\.000\.000$/)).toBeInTheDocument()
    expect(hero).toHaveTextContent(/73 % de la meta del equipo \(\$\s?15\.000\.000\)/)
    const pays = await within(hero).findByRole('button', { name: /Pagos por verificar/ })
    await waitFor(() => expect(pays).toHaveTextContent(/Pagos por verificar2\$\s?152\.000 por revisar/))
    expect(within(hero).getByRole('button', { name: /Novedades por aprobar/ })).toHaveTextContent(/1Cambios y reprogramaciones/)
    await user.click(pays)
    expect(window.location.hash).toBe('#/admin/pagos')
  })

  it('si el mes no carga, Pendientes sigue funcionando y los botones también', async () => {
    render(<AdminApp />)
    const hero = await screen.findByRole('region', { name: 'Tu mes' })
    expect(await within(hero).findByText(/No se pudo cargar el mes/)).toBeInTheDocument()
    expect(await screen.findByRole('list', { name: 'Resumen de hoy' })).toBeInTheDocument()
    await userEvent.setup().click(within(hero).getByRole('button', { name: 'Nueva venta' }))
    expect(window.location.hash).toBe('#/admin/nueva-venta')
  })
})
