// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { setAiClientForTests } from './_lib/aiAssist.js'
import { MAX_ITERATIONS, buildCrabySystem, crabyAsk, crabyBriefing, crabyStatus, extractCards, parseTurns, type CrabyCard } from './_lib/craby.js'
import { todayInColombia } from './_lib/validate.js'
import { addDaysISO } from '../src/lib/dates.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Copiloto (Etapa 1): el copiloto consulta el panel con herramientas (tool use) usando el ciclo REAL de la librería de Claude; aquí Claude
 * y Supabase son falsos (respuestas guionadas) para comprobar las herramientas, los límites y lo que queda anotado.
 */

const SB = 'https://x.supabase.co'
const BK = 'b0000000-0000-4000-8000-000000000001'
const CU = 'c0000000-0000-4000-8000-000000000001'
const advisor: Session = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const admin: Session = { token: 'jwt-admin', me: { id: 'u1', role: 'admin', full_name: 'Jaider Sánchez', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session

type Block = Record<string, unknown>
let sb: { url: string; method: string; body?: Record<string, unknown>; auth?: string }[]
let claude: Record<string, unknown>[]
let script: Block[][]
let claimFails: string | null
let stop: string | null
let slots: unknown
let opsStatus: number

const today = todayInColombia()
const tomorrow = addDaysISO(today, 1)

const toolUse = (name: string, input: Record<string, unknown>, id = `tu_${name}`): Block => ({ type: 'tool_use', id, name, input })
const text = (t: string): Block => ({ type: 'text', text: t })

beforeEach(() => {
  sb = []
  claude = []
  script = []
  claimFails = null
  stop = null
  opsStatus = 200
  slots = { [tomorrow]: { '05:30': 6, '16:00': 0 } }
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'sk-ant-test' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    const h = new Headers(init.headers)
    sb.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined, auth: h.get('authorization') ?? undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rpc/copilot_claim')) return claimFails ? ok({ message: claimFails }, 400) : ok({ id: 11, guide: 'Tuteamos. Cabalgata con hidratación.', used_today: 5, daily_limit: 40 })
    if (u.endsWith('/rpc/copilot_status')) return ok({ enabled: true, daily_limit: 40, used_today: 5 })
    if (u.endsWith('/rpc/copilot_finish')) return new Response(null, { status: 204 })
    if (u.endsWith('/rpc/public_availability')) return ok(slots)
    if (u.includes('/rest/v1/sale_products?')) return ok([{ name: 'Velero al amanecer', price_cop: 160000, duration_min: 180, times: ['05:30'], experience_id: 'velero' }, { name: 'Mojito', price_cop: 25000, duration_min: null, times: null, experience_id: null }])
    if (u.includes('/rest/v1/ops_bookings?')) {
      if (opsStatus !== 200) return ok({ message: 'forbidden', code: '42501' }, opsStatus)
      return new Response(JSON.stringify([
        { id: BK, date: tomorrow, start_time: '05:30', experience_id: 'velero', plan_name: 'Velero al amanecer', adults: 2, children: 1, infants: 0, holder_name: 'Ana Ruiz', holder_phone: '+573001112233', payable_cop: 480000, paid_cop: 100000, payment_status: 'partial', attendance_status: 'pending', booking_status: 'confirmed', advisor_name: 'Laura Asesora', pending_changes: 0 },
      ]), { status: 200, headers: { 'content-range': '0-0/1' } })
    }
    if (u.endsWith('/rpc/crm_today')) return ok({ counts: { total: 9, due: 4, late: 2, fresh: 1, hot: 1, expiring: 1, leads: 1 }, hot: [], expiring: [], due: [], fresh: [], leads: [] })
    return ok({}, 404)
  })
  // Claude falso: responde según el guion (una respuesta por vuelta) y guarda lo que recibe.
  setAiClientForTests(() => new Anthropic({
    apiKey: 'sk-ant-test',
    maxRetries: 0,
    fetch: (async (_url: string, init: { body?: string }) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      claude.push(body)
      const content = script.shift() ?? [toolUse('get_today_agenda', {}, `tu_loop_${claude.length}`)]
      const reason = stop ?? (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn')
      return new Response(JSON.stringify({ id: `msg_${claude.length}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: reason, stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch,
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const ask = (s: Session, q: string, extra: Record<string, unknown> = {}) => crabyAsk(s, { messages: [{ role: 'user', text: q }], ...extra }).then((r) => r.json() as Promise<{ reply: string; cards: CrabyCard[]; used_today: number; daily_limit: number }>)
/** Lo que Copiloto le devolvió a Claude como resultado de una herramienta (en la vuelta siguiente). */
const toolResult = (turn: number): string => {
  const msgs = claude[turn]!.messages as { role: string; content: unknown }[]
  const last = msgs[msgs.length - 1]!
  return (last.content as { type: string; content: unknown }[]).filter((b) => b.type === 'tool_result').map((b) => (typeof b.content === 'string' ? b.content : JSON.stringify(b.content))).join('\n')
}
const finishCall = () => sb.find((c) => c.url.endsWith('/rpc/copilot_finish'))?.body

describe('Copiloto: escenarios con herramientas', () => {
  it('«¿Hay cupo para 5 en el velero mañana?»: consulta los cupos reales y dice dónde caben', async () => {
    script = [[toolUse('check_availability', { product: 'velero', date_from: tomorrow, people: 5 })], [text('¡Sí! Mañana a las 5:30 hay 6 cupos libres: caben los 5. Ojo, el cupo no queda apartado hasta registrar la venta.')]]
    const r = await ask(advisor, '¿Hay cupo para 5 en el velero mañana?')
    expect(r.reply).toContain('6 cupos libres')
    const res = toolResult(1)
    expect(res).toContain('05:30 → 6 libres (caben)')
    expect(res).toContain('16:00 → AGOTADO (no caben)')
    expect(res).toContain('no tienen límite de cupos configurado')
    const avail = sb.find((c) => c.url.endsWith('/rpc/public_availability'))!
    expect(avail.body).toEqual({ p_experience: 'velero', p_from: tomorrow, p_to: tomorrow })
    // Queda anotado: tokens de las dos vueltas, costo y la herramienta usada (no la conversación).
    expect(finishCall()).toMatchObject({ p_id: 11, p_ok: true, p_input: 2000, p_output: 200, p_cache_read: 4000, p_tools: ['check_availability'] })
    expect(r).toMatchObject({ used_today: 5, daily_limit: 40, cards: [] })
  })

  it('un producto sin cupos configurados: dice que no tiene control de cupos (no inventa)', async () => {
    slots = {}
    script = [[toolUse('check_availability', { product: 'velero', date_from: tomorrow })], [text('El velero no tiene control de cupos en el panel.')]]
    await ask(advisor, '¿cupos velero mañana?')
    expect(toolResult(1)).toContain('no tiene cupos por horario configurados')
  })

  it('«¿Qué reservas de mañana tienen saldo?»: totales, saldos y tarjetas solo de lo que vino del panel', async () => {
    const fake = 'f0000000-0000-4000-8000-00000000000f'
    script = [[toolUse('get_reservations', { date_from: tomorrow, only_with_balance: true })], [text(`Mañana hay 1 reserva con saldo:\n[[ref:${BK}]]\n[[ref:${fake}]]\nAna debe $380.000.`)]]
    const r = await ask(advisor, '¿Qué reservas de mañana tienen saldo?')
    const res = toolResult(1)
    expect(res).toContain('1 reservas, 3 personas, total $480.000, pagado $100.000, saldo $380.000')
    expect(res).toContain('Por producto: Velero al amanecer: 1 reservas, 3 personas')
    expect(res).toContain(`id ${BK}`)
    // La consulta va con la sesión del asesor (ve solo lo suyo) y con el rango pedido.
    const q = sb.find((c) => c.url.includes('/rest/v1/ops_bookings?'))!
    expect(q.auth).toBe('Bearer jwt-asesor')
    expect(q.url).toContain(`date=gte.${tomorrow}`)
    expect(q.url).toContain(`date=lte.${tomorrow}`)
    // La tarjeta inventada no aparece; la real abre la reserva en la vista del asesor.
    expect(r.cards).toEqual([expect.objectContaining({ kind: 'reserva', id: BK, href: `#/admin/consulta/${BK}`, badge: 'Saldo $380.000', tone: 'warn' })])
    expect(r.reply).not.toContain('[[ref:')
    expect(r.reply).toContain('Ana debe $380.000.')
  })

  it('el administrador abre la reserva en su vista de Reservas', async () => {
    script = [[toolUse('get_reservations', { date_from: tomorrow })], [text(`[[ref:${BK}]]`)]]
    const r = await ask(admin, 'reservas de mañana')
    expect(r.cards[0]!.href).toBe(`#/admin/reservas/${BK}`)
  })

  it('no le cree al modelo: fechas mal escritas o rangos largos vuelven como error y Claude sigue', async () => {
    script = [
      [toolUse('get_reservations', { date_from: 'mañana' }, 'tu_1'), toolUse('get_reservations', { date_from: today, date_to: addDaysISO(today, 90) }, 'tu_2'), toolUse('get_client_profile', { client_id: 'Ana' }, 'tu_3')],
      [text('Necesito una fecha exacta.')],
    ]
    const r = await ask(advisor, 'reservas')
    const res = toolResult(1)
    expect(res).toContain('date_from debe ser una fecha AAAA-MM-DD')
    expect(res).toContain('El rango máximo es de 62 días')
    expect(res).toContain('client_id no es un id válido')
    expect(sb.some((c) => c.url.includes('/rest/v1/ops_bookings?'))).toBe(false)
    expect(r.reply).toBe('Necesito una fecha exacta.')
  })

  it('sin permiso en la base: lo dice (no inventa)', async () => {
    opsStatus = 403
    script = [[toolUse('get_reservations', { date_from: tomorrow })], [text('No tienes acceso a esas reservas.')]]
    await ask(advisor, 'reservas de mañana')
    expect(toolResult(1)).toContain('no tiene permiso')
  })

  it('una consulta repetida en la misma pregunta no se vuelve a ejecutar', async () => {
    script = [[toolUse('check_availability', { product: 'velero', date_from: tomorrow }, 'a')], [toolUse('check_availability', { product: 'velero', date_from: tomorrow }, 'b')], [text('Listo.')]]
    await ask(advisor, 'cupos')
    expect(sb.filter((c) => c.url.endsWith('/rpc/public_availability'))).toHaveLength(1)
    expect(finishCall()!.p_tools).toEqual(['check_availability', 'check_availability'])
  })

  it(`para a las ${MAX_ITERATIONS} vueltas y lo dice`, async () => {
    script = []
    const r = await ask(advisor, '¿qué tengo hoy?')
    expect(claude).toHaveLength(MAX_ITERATIONS)
    expect(r.reply).toContain('Me faltó tiempo')
    expect(finishCall()).toMatchObject({ p_ok: true })
  })

  it('manda las instrucciones en caché, sin forzar herramientas, con poco esfuerzo y con el contexto de la pantalla', async () => {
    script = [[text('Hola Laura 🪂')]]
    await ask(advisor, '¿Qué tengo pendiente hoy?', { context: { page: 'clientes', id: CU } })
    const body = claude[0]!
    expect(body.model).toBe('claude-opus-5-5')
    expect(body.output_config).toEqual({ effort: 'low' })
    expect(body.tool_choice).toBeUndefined()
    expect((body.system as { cache_control?: unknown }[])[0]!.cache_control).toEqual({ type: 'ephemeral' })
    expect((body.tools as { name: string }[]).map((t) => t.name)).toEqual(['search_clients', 'get_client_profile', 'get_reservations', 'get_reservation_details', 'get_sale_report', 'check_availability', 'get_today_agenda', 'get_sales_summary', 'get_whatsapp_conversation',
      // Radar de chats: sin responder, en visto, en Cartagena y por llegar.
      'get_chat_radar',
      // Del resto del panel, las que un asesor también ve (anuncios, pagos, embudo… son solo del administrador: ni se le ofrecen).
      'get_operations_summary', 'list_quotes', 'get_pending_changes', 'get_customer_segments',
      'prepare_followup', 'prepare_schedule_followup', 'prepare_take_prospect', 'prepare_mark_lost', 'prepare_quote_reminder', 'prepare_send_quote', 'get_whatsapp_templates', 'prepare_send_template',
      // Etapa 3: cambios en el panel (su catálogo según el rol) y las tareas.
      'prepare_change', 'get_tasks'])
    const user = (body.messages as { content: string }[])[0]!.content
    expect(user).toContain('Te escribe Laura Asesora, asesor comercial')
    expect(user).toContain(`tiene abierta en el panel la ficha del cliente con id ${CU}`)
    expect(user).toContain(`(${today})`)
    expect(user.endsWith('¿Qué tengo pendiente hoy?')).toBe(true)
  })
})

describe('Copiloto: límites y errores', () => {
  it('sin la llave de Claude no responde', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    await expect(ask(advisor, 'hola')).rejects.toMatchObject({ status: 503, code: 'ai_not_configured' })
  })

  it('el tope del día y el apagado vienen de la base', async () => {
    claimFails = 'copilot_limit'
    await expect(ask(advisor, 'hola')).rejects.toMatchObject({ code: 'copilot_limit' })
    claimFails = 'copilot_off'
    await expect(ask(advisor, 'hola')).rejects.toMatchObject({ code: 'copilot_off' })
  })

  it('si Claude declina, avisa y queda anotada como error', async () => {
    script = [[text('')]]
    stop = 'refusal'
    await expect(ask(advisor, 'hola')).rejects.toMatchObject({ status: 422, code: 'ai_refused' })
    expect(finishCall()).toMatchObject({ p_ok: false, p_error: 'ai_refused' })
  })

  it('solo administrador y asesores', async () => {
    const reception = { ...advisor, me: { ...advisor.me, role: 'reception' } } as Session
    await expect(ask(reception, 'hola')).rejects.toMatchObject({ status: 403 })
  })

  it('la conversación: alternada, termina en una pregunta y con largos razonables', () => {
    expect(parseTurns([{ role: 'assistant', text: '¡Hola!' }, { role: 'user', text: 'hola' }])).toEqual([{ role: 'user', text: 'hola' }])
    expect(() => parseTurns([])).toThrow()
    expect(() => parseTurns([{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }])).toThrow()
    expect(() => parseTurns([{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }])).toThrow()
    expect(() => parseTurns([{ role: 'user', text: 'x'.repeat(1501) }])).toThrow()
    expect(() => parseTurns([{ role: 'system', text: 'a' }])).toThrow()
    const long = Array.from({ length: 21 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }))
    expect(parseTurns(long)).toHaveLength(15)
  })

  it('las tarjetas: solo ids conocidos, sin repetir y hasta 6', () => {
    const known = new Map<string, CrabyCard>()
    const ids = Array.from({ length: 8 }, (_, i) => `a0000000-0000-4000-8000-00000000000${i}`)
    for (const id of ids) known.set(id, { kind: 'cliente', id, title: id, subtitle: '', href: `#/admin/clientes/${id}` })
    const r = extractCards(`Mira:\n${ids.map((id) => `[[ref:${id}]]`).join('\n')}\n[[ref:${ids[0]}]]\n\n\n\nFin`, known)
    expect(r.cards.map((c) => c.id)).toEqual(ids.slice(0, 6))
    expect(r.reply).toBe('Mira:\n\nFin')
  })

  it('las instrucciones: personalidad, reglas de datos, preparar (no hacer), mensajes listos y catálogo con ids de cupos', () => {
    const s = buildCrabySystem({ guide: 'Tuteamos.', catalog: [{ name: 'Velero', price_cop: 160000, duration_min: 180, times: ['05:30'], experience_id: 'velero' }] })
    expect(s).toContain('Eres Copiloto')
    expect(s).toContain('Nunca inventes reservas, cupos')
    expect(s).toContain('Preparar NO es hacer')
    expect(s).toContain('NUNCA digas «listo, ya lo hice»')
    expect(s).toContain('CAMBIAR EL PANEL con prepare_change')
    expect(s).toContain('El asesor no cambia una reserva directo')
    expect(s).toContain('usuarios, roles y contraseñas')
    expect(s).not.toContain('Todavía no puedes crear')
    expect(s).toContain('```mensaje')
    expect(s).toContain('[[ref:ID]]')
    expect(s).toContain('Tuteamos.')
    expect(s).toContain('- Velero: $160.000 por persona · 180 min · horarios 05:30 · id para reservas y cupos: velero')
  })
})

describe('Copiloto: estado y resumen al abrir (sin IA)', () => {
  it('el estado: encendido, la llave y cuántas lleva', async () => {
    expect(await (await crabyStatus(advisor)).json()).toEqual({ enabled: true, daily_limit: 40, used_today: 5, configured: true })
  })

  it('el resumen arma las alertas con los datos reales (sin llamar a Claude)', async () => {
    const r = await (await crabyBriefing(advisor)).json() as { name: string; pending: number; alerts: { id: string; text: string; ask?: string; go?: string }[]; tomorrow: { bookings: number; pax: number; owing: number } }
    expect(claude).toHaveLength(0)
    expect(r.name).toBe('Laura')
    expect(r.pending).toBe(9)
    expect(r.tomorrow).toMatchObject({ date: tomorrow, owing: 1 })
    expect(r.alerts.map((a) => a.id)).toEqual(['late', 'owing', 'hot', 'due', 'expiring', 'fresh'])
    expect(r.alerts[0]).toMatchObject({ text: '2 seguimientos atrasados', ask: '¿Qué seguimientos tengo atrasados y por cuál empiezo?' })
    expect(r.alerts[1]).toMatchObject({ text: '1 reserva de mañana tiene saldo pendiente' })
    expect(r.alerts[3]).toMatchObject({ text: '2 seguimientos para hoy' })
    expect(r.alerts.find((a) => a.id === 'fresh')).toMatchObject({ go: 'potenciales' })
  })
})
