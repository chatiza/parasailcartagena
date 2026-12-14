import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { AnswerView } from './craby/CrabyPanel'

/** Copiloto (Etapa 1) en el panel: el botón, el resumen al abrir (sin IA), el chat con tarjetas y mensajes para copiar, y sus ajustes. */

const BK = 'b0000000-0000-4000-8000-000000000001'
const QID = 'd0000000-0000-4000-8000-000000000001'
const AFOLLOW = 'e0000000-0000-4000-8000-000000000001'
const QSEND = 'e0000000-0000-4000-8000-000000000002'
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString()
const ACTIONS_ANSWER = () => ({
  reply: 'Te dejé listas dos cosas. Confírmalas si están bien:',
  cards: [],
  actions: [
    { id: AFOLLOW, kind: 'prospect_followup', summary: 'Registrar seguimiento de Ana Ruiz y agendar el próximo para el vie 20 nov', details: ['Nota: «Le mandé precios»'], confirm: 'Confirmar', tone: 'normal', expires_at: inMinutes(15) },
    { id: QSEND, kind: 'quote_send', summary: 'Enviar por WhatsApp la COT-0012 a Luis Paz ($300.000)', details: ['Salen 4 mensajes: presentación con el enlace, PDF, pregunta de reserva y abono.'], confirm: 'Enviar por WhatsApp', tone: 'send', expires_at: inMinutes(15) },
  ],
  used_today: 6, daily_limit: 40,
})
const BRIEFING = {
  name: 'Laura', pending: 9,
  today: { date: '2026-11-19', bookings: 12, pax: 34, arriving: 5 },
  tomorrow: { date: '2026-11-20', bookings: 8, pax: 20, owing: 1 },
  alerts: [
    { id: 'late', tone: 'danger', text: '2 seguimientos atrasados', ask: '¿Qué seguimientos tengo atrasados y por cuál empiezo?' },
    { id: 'fresh', tone: 'info', text: '1 potencial sin tomar', go: 'potenciales' },
  ],
}
const ANSWER = {
  reply: 'Tienes **2 seguimientos atrasados**:\n- Ana Ruiz (velero)\n- Luis Paz\n\nTe dejo un mensaje para Ana:\n```mensaje\nHola Ana 🪂 ¿Seguimos con el velero del sábado?\n```\nSu reserva:',
  cards: [{ kind: 'reserva', id: BK, title: 'Ana Ruiz · Velero al amanecer', subtitle: 'sáb 21 nov 05:30 · 3 personas', badge: 'Saldo $380.000', tone: 'warn', href: `#/admin/consulta/${BK}` }],
  used_today: 6, daily_limit: 40,
}
const USAGE = {
  configured: true, model: 'claude-opus-5-5', month: '2026-11-01',
  settings: { enabled: true, daily_limit: 40, guide: '', updated_at: '2026-11-18T10:00:00Z', copilot_enabled: true, copilot_limit: 40 },
  totals: { requests: 30, errors: 1, cost_usd: '2.10000', today: 3, copilot: 18, copilot_cost_usd: '1.26000' },
  by_user: [{ user_id: 'u1', name: 'Laura Asesora', requests: 20, cost_usd: '1.40000', today: 2, copilot: 12 }],
  copilot_tools: { get_reservations: 9, check_availability: 4 },
}

let role: 'admin' | 'advisor' | 'reception'
let status: Record<string, unknown>
let askFails: string | null
let posts: { path: string; body: Record<string, unknown> }[]
let card: Record<string, unknown>
let answer: Record<string, unknown>
let confirmFails: string | null
let tgMe: Record<string, unknown>
let tgAdmin: Record<string, unknown>
let waMe: Record<string, unknown>
let waAdmin: Record<string, unknown>
beforeEach(() => {
  role = 'advisor'
  status = { enabled: true, configured: true, daily_limit: 40, used_today: 5 }
  askFails = null
  posts = []
  card = { enabled: false, old_fields: true, superchat: true, site: true, counts: { ok: 0, no_contact: 0, error: 0, last_synced_at: null } }
  sessionStorage.clear()
  answer = ANSWER
  confirmFails = null
  tgMe = { enabled: true, configured: true, bot_username: 'copilotoparasail_bot', linked: false, tg_name: null, linked_at: null, notify_morning: true, notify_evening: true, morning_at: '07:30', evening_at: '19:00', morning_on: true, evening_on: true }
  tgAdmin = {
    settings: { enabled: true, bot_username: 'copilotoparasail_bot', morning_on: true, morning_at: '07:30', evening_on: true, evening_at: '19:00', updated_at: '2026-11-19T10:00:00Z' },
    links: [
      { user_id: 'u2', name: 'Laura Asesora', role: 'advisor', tg_name: 'Laura (@laurita)', active: true, linked_at: '2026-11-18T15:00:00Z', last_seen_at: '2026-11-19T14:00:00Z', revoked_at: null, messages_7d: 12 },
      { user_id: 'u3', name: 'Pedro Asesor', role: 'advisor', tg_name: 'Pedro', active: false, linked_at: '2026-11-10T15:00:00Z', last_seen_at: null, revoked_at: '2026-11-12T15:00:00Z', messages_7d: 0 },
    ],
    notifications_7d: { sent: 9, failed: 1 }, actions_7d: 4, configured: true, site: true,
    webhook: { connected: false, pending: 0, last_error: 'Wrong response from the webhook: 500', last_error_at: '2026-11-19T13:00:00Z' },
  }
  waMe = { enabled: true, configured: true, display_phone: '+57 300 1112233', phone_digits: '573001112233', linked: false, wa_id: null, linked_at: null, notify_morning: true, notify_evening: true, morning_at: '07:30', evening_at: '19:00', morning_on: true, evening_on: true }
  // Por defecto sin las llaves de Meta (así las pruebas de Telegram no ven un segundo «Conectar»).
  waAdmin = {
    settings: { enabled: false, display_phone: null, phone_digits: null, verified_name: null, morning_on: true, morning_at: '07:30', evening_on: true, evening_at: '19:00', template_morning: null, template_evening: null, template_lang: 'es', updated_at: '2026-11-19T10:00:00Z' },
    links: [], notifications_7d: { sent: 0, failed: 0, template: 0 }, actions_7d: 0, configured: false,
    missing: ['WHATSAPP_CRABY_TOKEN', 'WHATSAPP_CRABY_PHONE_ID', 'WHATSAPP_CRABY_APP_SECRET'], auto: { app: false, waba: false }, site: true, webhook: null,
  }
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Laura Asesora', provider_id: null, provider_name: null } })
    const path = u.split('/api/admin/')[1]?.split('?')[0] ?? ''
    if (init.method === 'POST') posts.push({ path, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
    if (path === 'craby/status') return ok(status)
    if (path === 'craby/briefing') return ok(BRIEFING)
    if (path === 'craby/ask') return askFails ? new Response(JSON.stringify({ error: askFails }), { status: 400 }) : ok(answer)
    if (/^craby\/actions\/[^/]+\/confirm$/.test(path)) {
      if (confirmFails) return new Response(JSON.stringify({ error: confirmFails }), { status: 400 })
      return ok(path.includes(QSEND) ? { status: 'done', message: 'Envío iniciado: sigue su avance en la cotización.', handoff: { kind: 'quote_send', quote_id: QID } } : { status: 'done', message: 'Seguimiento registrado. El próximo quedó para el vie 20 nov.' })
    }
    if (/^craby\/actions\/[^/]+\/cancel$/.test(path)) return ok({ status: 'cancelled' })
    if (path === 'craby/actions') return ok({ counts: { done: 7, failed: 1, cancelled: 2, expired: 3, pending: 0 }, rows: [{ id: 'r1', kind: 'prospect_followup', summary: 'Registrar seguimiento de Ana Ruiz', status: 'done', error: null, user: 'Laura Asesora', created_at: '2026-11-19T15:00:00Z', finished_at: '2026-11-19T15:01:00Z' }, { id: 'r2', kind: 'prospect_template', summary: 'Enviar la plantilla «recordatorio» a Luis', status: 'failed', error: 'wa_not_sent', user: 'Pedro Asesor', created_at: '2026-11-19T14:00:00Z', finished_at: null }] })
    if (/^quotes\/[^/]+\/send$/.test(path)) return ok({ ok: true, confirmed: true })
    if (/^quotes\/[^/]+$/.test(path)) return ok({ quote: { id: QID, number: 12, status: 'open', first_name: 'Luis', last_name: 'Paz', phone: '3005000002', valid_until: '2026-12-01', total_cop: 300000, deposit_cop: 60000, items: [] }, items: [], bookings: [] })
    if (path === 'ai-usage') return ok(USAGE)
    if (path === 'ai-status') return ok({ enabled: true, configured: true, daily_limit: 40, used_today: 0 })
    if (path === 'sc-card') return ok(card)
    if (path === 'telegram/me') return ok(tgMe)
    if (path === 'telegram/code') return ok({ code: 'LAURA234', expires_at: inMinutes(10), bot_username: 'copilotoparasail_bot', link: 'https://t.me/copilotoparasail_bot?start=LAURA234' })
    if (path === 'telegram/unlink') return ok({ ok: true })
    if (path === 'telegram/connect') {
      tgAdmin = { ...tgAdmin, webhook: { connected: true, pending: 0, last_error: null, last_error_at: null } }
      return ok({ bot_username: 'copilotoparasail_bot', webhook: true, probe: 401, session_ok: true })
    }
    if (path === 'telegram') return ok(tgAdmin)
    if (path === 'whatsapp/me') return ok(waMe)
    if (path === 'whatsapp/code') return ok({ code: 'LAURA234', expires_at: inMinutes(10), phone_digits: '573001112233', display_phone: '+57 300 1112233', link: 'https://wa.me/573001112233?text=Copiloto%20LAURA234' })
    if (path === 'whatsapp/unlink') return ok({ ok: true })
    if (path === 'whatsapp/connect') {
      waAdmin = { ...waAdmin, settings: { ...(waAdmin.settings as object), phone_digits: '573001112233', display_phone: '+57 300 1112233', verified_name: 'Copiloto Parasail Cartagena' } }
      return ok({ display_phone: '+57 300 1112233', verified_name: 'Copiloto Parasail Cartagena', quality: 'GREEN', subscribed: 'ok', webhook: 'manual', errors: [], session_ok: true })
    }
    if (path === 'whatsapp') return ok(waAdmin)
    if (path === 'sc-card/remove-old-fields') {
      card = { ...card, old_fields: false }
      return ok({ ok: true, removed: 2 })
    }
    if (path === 'sc-card/test') return ok({ status: 'ok', error: null, contact_id: 'ct_ana', conversation_id: 'cv_crab', note: '🪂 Ficha Parasail Cartagena (se actualiza sola)\n• Cliente: 2 compras ($400.000)\nVer ficha completa: https://parasailcartagena.com/admin#/admin/clientes/1' })
    if (path.startsWith('rpc/')) return ok({ ok: true, result: null })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

const openCraby = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Abrir Copiloto, tu asistente' }))
  return screen.findByRole('dialog', { name: 'Copiloto, tu asistente' })
}

describe('Copiloto en el panel', () => {
  it('al abrir saluda con el resumen del día (sin IA) y sus alertas y accesos rápidos', async () => {
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    expect(await within(panel).findByText(/Laura! 🪂/)).toBeInTheDocument()
    expect(panel).toHaveTextContent('Hoy hay 12 reservas (34 personas) y mañana 8.')
    expect(panel).toHaveTextContent('Tienes 9 pendientes en «Hoy».')
    expect(within(panel).getByRole('region', { name: 'Alertas' })).toHaveTextContent('2 seguimientos atrasados')
    expect(within(panel).getByRole('button', { name: 'Mis ventas de la semana' })).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: '¿Cómo vamos hoy?' })).not.toBeInTheDocument()
    expect(panel).toHaveTextContent('35 de 40 preguntas hoy')
    // Nada se le preguntó a Claude solo por abrir.
    expect(posts.some((p) => p.path === 'craby/ask')).toBe(false)
  })

  it('una alerta se convierte en pregunta: la respuesta trae viñetas, el mensaje para copiar y la tarjeta que abre la reserva', async () => {
    window.location.hash = `#/admin/clientes/${'c0000000-0000-4000-8000-000000000001'}`
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    await user.click(await within(panel).findByRole('button', { name: /2 seguimientos atrasados/ }))
    expect(await within(panel).findByText('Ana Ruiz (velero)')).toBeInTheDocument()
    const ask = posts.find((p) => p.path === 'craby/ask')!.body
    expect(ask).toEqual({ messages: [{ role: 'user', text: '¿Qué seguimientos tengo atrasados y por cuál empiezo?' }], context: { page: 'clientes', id: 'c0000000-0000-4000-8000-000000000001' } })
    expect(within(panel).getByText('2 seguimientos atrasados', { selector: 'strong' })).toBeInTheDocument()
    expect(within(panel).getByText('Hola Ana 🪂 ¿Seguimos con el velero del sábado?')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: /Copiar/ })).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: /Ana Ruiz · Velero al amanecer/ })).toHaveAttribute('href', `#/admin/consulta/${BK}`)
    expect(panel).toHaveTextContent('34 de 40 preguntas hoy')
  })

  it('se escribe y se envía con Enter; la conversación sigue al cambiar de página y «Nueva conversación» la borra', async () => {
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    const { unmount } = render(<AdminApp />)
    let panel = await openCraby(user)
    await user.type(within(panel).getByLabelText('Escríbele a Copiloto'), '¿Hay cupo en el velero mañana?{Enter}')
    await within(panel).findByText('Ana Ruiz (velero)')
    unmount()
    render(<AdminApp />)
    panel = await openCraby(user)
    expect(within(panel).getByText('¿Hay cupo en el velero mañana?')).toBeInTheDocument()
    await user.type(within(panel).getByLabelText('Escríbele a Copiloto'), 'y pasado mañana{Enter}')
    await waitFor(() => expect(posts.filter((p) => p.path === 'craby/ask')).toHaveLength(2))
    expect((posts[posts.length - 1]!.body.messages as unknown[]).length).toBe(3)
    await user.click(within(panel).getByRole('button', { name: 'Nueva conversación' }))
    expect(await within(panel).findByRole('region', { name: 'Alertas' })).toBeInTheDocument()
  })

  it('si falla, lo dice en español y la pregunta vuelve al campo', async () => {
    askFails = 'copilot_limit'
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    await user.type(within(panel).getByLabelText('Escríbele a Copiloto'), 'reservas de hoy{Enter}')
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Llegaste al tope de preguntas a Copiloto de hoy')
    expect(within(panel).getByLabelText('Escríbele a Copiloto')).toHaveValue('reservas de hoy')
  })

  it('el administrador tiene «¿Cómo vamos hoy?»', async () => {
    role = 'admin'
    window.location.hash = '#/admin/clientes'
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    expect(await within(panel).findByRole('button', { name: '¿Cómo vamos hoy?' })).toBeInTheDocument()
  })

  it('no aparece si está apagado, sin la llave, o para otros roles', async () => {
    status = { ...status, enabled: false }
    window.location.hash = '#/admin/clientes'
    const { unmount } = render(<AdminApp />)
    await screen.findAllByText('Laura Asesora')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Abrir Copiloto, tu asistente' })).not.toBeInTheDocument())
    unmount()
    status = { ...status, enabled: true, configured: false }
    render(<AdminApp />)
    await screen.findAllByText('Laura Asesora')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Abrir Copiloto, tu asistente' })).not.toBeInTheDocument())
  })
})

describe('Una respuesta de Copiloto', () => {
  it('sin HTML: lo que venga se muestra como texto', () => {
    render(<AnswerView turn={{ role: 'assistant', text: '<img src=x onerror=alert(1)> **ok**' }} onOpen={() => undefined} />)
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument()
    expect(document.querySelector('img')).toBeNull()
  })
})

describe('Ajustes → Asistente IA: Copiloto y la ficha en Superchat', () => {
  beforeEach(() => {
    role = 'admin'
  })

  it('Copiloto: encendido, tope propio, uso y lo que más consulta el equipo', async () => {
    window.location.hash = '#/admin/asistente-ia'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('18 preguntas este mes · US$ 1,26 (US$ 0,07 por pregunta)')).toBeInTheDocument()
    const usage = screen.getByRole('list', { name: 'Lo que más consulta el equipo' })
    expect(usage).toHaveTextContent('Reservas y saldos9')
    expect(usage).toHaveTextContent('Cupos4')
    const limit = screen.getByLabelText('Preguntas por persona al día')
    await user.clear(limit)
    await user.type(limit, '25')
    await user.click(screen.getByRole('checkbox', { name: /Copiloto encendido/ }))
    const form = limit.closest('form')!
    await user.click(within(form).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/save_copilot_settings')?.body).toEqual({ p_enabled: false, p_limit: 25 }))
  })

  it('la ficha en Superchat: quitar los campos viejos, probar con un cliente (ver la nota) y encender', async () => {
    window.location.hash = '#/admin/asistente-ia'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Quitar los campos viejos de Superchat' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Quitar los campos viejos de Superchat' })).not.toBeInTheDocument())
    expect(posts.some((p) => p.path === 'sc-card/remove-old-fields')).toBe(true)
    await user.type(screen.getByLabelText('Celular del cliente'), '300 111 2233')
    await user.click(screen.getByRole('button', { name: 'Probar' }))
    expect(await screen.findByText('✅ Nota escrita en su conversación de Superchat')).toBeInTheDocument()
    expect(screen.getByText(/🪂 Ficha Parasail Cartagena \(se actualiza sola\)/)).toHaveTextContent('• Cliente: 2 compras ($400.000)')
    expect(posts.find((p) => p.path === 'sc-card/test')!.body).toEqual({ phone: '300 111 2233' })
    await user.click(screen.getByRole('button', { name: 'Encender' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/save_sc_card_settings')?.body).toEqual({ p_enabled: true }))
  })
})

describe('Copiloto: acciones con confirmación', () => {
  const askFor = async (user: ReturnType<typeof userEvent.setup>) => {
    window.location.hash = '#/admin/clientes'
    render(<AdminApp />)
    const panel = await openCraby(user)
    await user.type(within(panel).getByLabelText('Escríbele a Copiloto'), 'ya le escribí a Ana, y mándale la cotización a Luis{Enter}')
    await within(panel).findByText('Te dejé listas dos cosas. Confírmalas si están bien:')
    return panel
  }

  it('la acción preparada no se hace sola: aparece con «Confirmar»; al confirmar lo dice el panel, y Copiloto se entera', async () => {
    answer = ACTIONS_ANSWER()
    const user = userEvent.setup()
    const panel = await askFor(user)
    const card = within(panel).getByRole('region', { name: /Acción: Registrar seguimiento de Ana Ruiz/ })
    expect(card).toHaveTextContent('Preparada · falta tu confirmación')
    expect(card).toHaveTextContent('Nota: «Le mandé precios»')
    expect(card).toHaveTextContent(/Vence a las/)
    expect(posts.some((p) => p.path.includes('/confirm'))).toBe(false)
    await user.click(within(card).getByRole('button', { name: 'Confirmar' }))
    expect(await within(card).findByText('Seguimiento registrado. El próximo quedó para el vie 20 nov.')).toBeInTheDocument()
    expect(card).toHaveTextContent('Hecho')
    expect(posts.find((p) => p.path === `craby/actions/${AFOLLOW}/confirm`)).toBeTruthy()
    // La próxima pregunta lleva cómo salió cada acción (Copiloto no se queda con lo que dijo).
    await user.type(within(panel).getByLabelText('Escríbele a Copiloto'), '¿y ahora?{Enter}')
    await waitFor(() => expect(posts.filter((p) => p.path === 'craby/ask')).toHaveLength(2))
    const sent = (posts.filter((p) => p.path === 'craby/ask')[1]!.body.messages as { role: string; text: string }[])[1]!.text
    expect(sent).toContain('«Registrar seguimiento de Ana Ruiz y agendar el próximo para el vie 20 nov»: confirmada y hecha (el panel respondió: Seguimiento registrado.')
    expect(sent).toContain('«Enviar por WhatsApp la COT-0012 a Luis Paz ($300.000)»: todavía sin confirmar')
  })

  it('si el panel la rechaza, lo dice en español; y se puede cancelar', async () => {
    answer = ACTIONS_ANSWER()
    confirmFails = 'action_expired'
    const user = userEvent.setup()
    const panel = await askFor(user)
    const follow = within(panel).getByRole('region', { name: /Acción: Registrar seguimiento/ })
    await user.click(within(follow).getByRole('button', { name: 'Confirmar' }))
    expect(await within(follow).findByRole('alert')).toHaveTextContent('Esa acción venció')
    const send = within(panel).getByRole('region', { name: /Acción: Enviar por WhatsApp la COT-0012/ })
    await user.click(within(send).getByRole('button', { name: 'Cancelar' }))
    expect(await within(send).findByText('Cancelada')).toBeInTheDocument()
    expect(posts.find((p) => p.path === `craby/actions/${QSEND}/cancel`)).toBeTruthy()
  })

  it('una vencida ya no se puede confirmar', async () => {
    answer = { ...ACTIONS_ANSWER(), actions: [{ ...ACTIONS_ANSWER().actions[0]!, expires_at: inMinutes(-1) }] }
    const user = userEvent.setup()
    const panel = await askFor(user)
    const card = within(panel).getByRole('region', { name: /Acción: Registrar seguimiento/ })
    expect(card).toHaveTextContent('Venció')
    expect(within(card).queryByRole('button', { name: 'Confirmar' })).not.toBeInTheDocument()
  })

  it('enviar la cotización: arranca el envío de siempre y abre la cotización para ver su avance', async () => {
    answer = ACTIONS_ANSWER()
    const user = userEvent.setup()
    const panel = await askFor(user)
    const send = within(panel).getByRole('region', { name: /Acción: Enviar por WhatsApp la COT-0012/ })
    await user.click(within(send).getByRole('button', { name: /Enviar por WhatsApp/ }))
    await waitFor(() => expect(window.location.hash).toBe(`#/admin/cotizaciones/${QID}`))
    await waitFor(() => expect(posts.some((p) => p.path === `quotes/${QID}/send` && p.body.step === 1)).toBe(true))
  })

  it('el administrador ve en Ajustes lo que hizo Copiloto', async () => {
    role = 'admin'
    window.location.hash = '#/admin/asistente-ia'
    render(<AdminApp />)
    expect(await screen.findByText(/7 hechas/)).toBeInTheDocument()
    const log = screen.getByRole('list', { name: 'Últimas acciones de Copiloto' })
    expect(log).toHaveTextContent('HechaRegistrar seguimiento de Ana Ruiz')
    expect(log).toHaveTextContent('FallóEnviar la plantilla «recordatorio» a Luis')
    expect(log).toHaveTextContent('Pedro Asesor')
  })
})

describe('Copiloto en Telegram', () => {
  it('«Mi Telegram»: pide un código de un solo uso con el enlace al bot y muestra cuando quedó vinculado', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    await user.click(within(panel).getByRole('button', { name: 'Copiloto en Telegram y WhatsApp' }))
    expect(await within(panel).findByText(/El mismo Copiloto en tu celular/)).toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Vincular mi Telegram' }))
    expect(await within(panel).findByText('LAURA234')).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: /Abrir Telegram y vincular/ })).toHaveAttribute('href', 'https://t.me/copilotoparasail_bot?start=LAURA234')
    expect(panel).toHaveTextContent(/vence en (9|10):\d\d/)
    // Ya vinculado: los resúmenes que recibe y desvincular.
    tgMe = { ...tgMe, linked: true, tg_name: 'Laura (@laurita)', linked_at: '2026-11-18T15:00:00Z' }
    expect(await within(panel).findByText(/Vinculado con Laura \(@laurita\)/, {}, { timeout: 6000 })).toBeInTheDocument()
    await user.click(within(panel).getByRole('checkbox', { name: /Cierre del día/ }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/telegram_set_my_notifications')?.body).toEqual({ p_morning: true, p_evening: false }))
    vi.stubGlobal('confirm', () => true)
    await user.click(within(panel).getByRole('button', { name: /Desvincular/ }))
    await waitFor(() => expect(posts.some((p) => p.path === 'telegram/unlink')).toBe(true))
    // Volver al chat.
    await user.click(within(panel).getByRole('button', { name: 'Volver al chat' }))
    expect(within(panel).getByLabelText('Escríbele a Copiloto')).toBeInTheDocument()
  }, 15_000)

  it('si no está encendido, el asesor lo sabe y no puede pedir códigos', async () => {
    tgMe = { ...tgMe, enabled: false }
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    await user.click(within(panel).getByRole('button', { name: 'Copiloto en Telegram y WhatsApp' }))
    expect(await within(panel).findByText(/el administrador lo conecta en el panel/)).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Vincular mi Telegram' })).not.toBeInTheDocument()
  })

  it('Ajustes: conectar el bot, encendido y horarios, actividad, errores y revocar a una persona', async () => {
    role = 'admin'
    window.location.hash = '#/admin/asistente-ia'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/9 resúmenes enviados · 1 fallaron · 4 acciones preparadas desde Telegram · 1 persona vinculada/)).toBeInTheDocument()
    expect(screen.getByText(/Wrong response from the webhook: 500/)).toBeInTheDocument()
    const people = screen.getByRole('list', { name: 'Personas vinculadas a Copiloto por Telegram' })
    expect(people).toHaveTextContent('ActivoLaura Asesora · asesor')
    expect(people).toHaveTextContent('12 preguntas en 7 días')
    expect(people).toHaveTextContent('RevocadoPedro Asesor')
    await user.click(screen.getByRole('button', { name: 'Conectar' }))
    expect(await screen.findByText(/La prueba de sesión funcionó/)).toBeInTheDocument()
    expect(await screen.findByText('Conectado')).toBeInTheDocument()
    const morning = screen.getByLabelText('Hora del resumen de la mañana')
    await user.clear(morning)
    await user.type(morning, '06:45')
    const form = morning.closest('form')!
    await user.click(within(form).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/save_telegram_settings')?.body).toEqual({ p_enabled: true, p_morning_on: true, p_morning_at: '06:45', p_evening_on: true, p_evening_at: '19:00' }))
    vi.stubGlobal('confirm', () => true)
    await user.click(within(people).getByRole('button', { name: 'Revocar a Laura Asesora' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'telegram/unlink')?.body).toEqual({ user_id: 'u2' }))
  })

  it('sin la llave del bot: dice cómo crearla y dónde guardarla (nunca pide pegarla aquí)', async () => {
    role = 'admin'
    tgAdmin = { ...tgAdmin, configured: false, webhook: null }
    window.location.hash = '#/admin/asistente-ia'
    render(<AdminApp />)
    expect(await screen.findByText(/TELEGRAM_BOT_TOKEN/)).toBeInTheDocument()
    expect(screen.getByText(/No la pegues aquí ni en el chat/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Conectar' })).not.toBeInTheDocument()
  })
})

describe('Copiloto en WhatsApp', () => {
  it('«Mi WhatsApp»: el código abre el chat con Copiloto ya escrito; vinculado, muestra el número enmascarado, los resúmenes y desvincular', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const panel = await openCraby(user)
    await user.click(within(panel).getByRole('button', { name: 'Copiloto en Telegram y WhatsApp' }))
    expect(await within(panel).findByText(/por un número solo para el equipo/)).toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Vincular mi WhatsApp' }))
    expect(await within(panel).findByText('LAURA234')).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: /Abrir WhatsApp y vincular/ })).toHaveAttribute('href', 'https://wa.me/573001112233?text=Copiloto%20LAURA234')
    waMe = { ...waMe, linked: true, wa_id: '573005556677', linked_at: '2026-11-18T15:00:00Z' }
    expect(await within(panel).findByText(/Vinculado con \+57 300 •••• 677/, {}, { timeout: 6000 })).toBeInTheDocument()
    expect(panel).toHaveTextContent('el resumen te llega corto, con un botón «Ver detalle»')
    const wa = within(panel).getByRole('region', { name: 'Copiloto en WhatsApp' })
    await user.click(within(wa).getByRole('checkbox', { name: /Resumen de la mañana/ }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/craby_wa_set_my_notifications')?.body).toEqual({ p_morning: false, p_evening: true }))
    vi.stubGlobal('confirm', () => true)
    await user.click(within(wa).getByRole('button', { name: /Desvincular WhatsApp/ }))
    await waitFor(() => expect(posts.some((p) => p.path === 'whatsapp/unlink')).toBe(true))
    expect(posts.some((p) => p.path === 'telegram/unlink')).toBe(false)
  }, 15_000)

  it('Ajustes: conectar el número (con los pasos a mano), plantillas de los resúmenes, actividad y revocar', async () => {
    role = 'admin'
    waAdmin = {
      ...waAdmin, configured: true, missing: [],
      webhook: { url: 'https://parasail.test/api/admin/whatsapp/webhook', verify_token: 'clave-de-ejemplo' },
      notifications_7d: { sent: 5, failed: 2, template: 3 }, actions_7d: 6,
      links: [{ user_id: 'u2', name: 'Laura Asesora', role: 'advisor', wa_id: '573005556677', wa_name: 'Lau', active: true, linked_at: '2026-11-18T15:00:00Z', last_seen_at: '2026-11-19T14:00:00Z', revoked_at: null, messages_7d: 7 }],
    }
    window.location.hash = '#/admin/asistente-ia'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/5 resúmenes enviados \(3 con plantilla\) · 2 no salieron · 6 acciones preparadas desde WhatsApp · 1 persona vinculada/)).toBeInTheDocument()
    // Sin el id de la app, los datos para registrar el aviso a mano en Meta.
    expect(screen.getByText('https://parasail.test/api/admin/whatsapp/webhook')).toBeInTheDocument()
    expect(screen.getByText('clave-de-ejemplo')).toBeInTheDocument()
    const people = screen.getByRole('list', { name: 'Personas vinculadas a Copiloto por WhatsApp' })
    expect(people).toHaveTextContent('+57 300 •••• 677 (Lau)')
    expect(people).not.toHaveTextContent('5556677')
    const tgConnect = screen.getAllByRole('button', { name: 'Conectar' })
    // El primero es el de WhatsApp (va antes que Telegram en la página).
    await user.click(tgConnect[0]!)
    expect(await screen.findByText(/verificado con Meta · calidad GREEN/)).toBeInTheDocument()
    expect(screen.getByText(/Aviso registrado: ✋ hazlo a mano en Meta/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Plantilla (fuera de las 24 horas)', { selector: '#wa-tpl-morning' }), 'craby_resumen_manana')
    const form = screen.getByLabelText('Hora del resumen de la mañana por WhatsApp').closest('form')!
    await user.click(within(form).getByRole('checkbox', { name: /Copiloto en WhatsApp encendido/ }))
    await user.click(within(form).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/save_craby_wa_settings')?.body).toEqual({
      p_enabled: true, p_morning_on: true, p_morning_at: '07:30', p_evening_on: true, p_evening_at: '19:00',
      p_template_morning: 'craby_resumen_manana', p_template_evening: null, p_template_lang: 'es',
    }))
    vi.stubGlobal('confirm', () => true)
    await user.click(within(people).getByRole('button', { name: 'Revocar WhatsApp de Laura Asesora' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'whatsapp/unlink')?.body).toEqual({ user_id: 'u2' }))
  }, 15_000)

  it('sin las llaves de Meta: dice cuáles faltan y dónde guardarlas (nunca pide pegarlas aquí)', async () => {
    role = 'admin'
    window.location.hash = '#/admin/asistente-ia'
    render(<AdminApp />)
    expect(await screen.findByText('WHATSAPP_CRABY_PHONE_ID')).toBeInTheDocument()
    expect(screen.getByText(/No las pegues aquí ni en el chat/)).toBeInTheDocument()
  })
})
