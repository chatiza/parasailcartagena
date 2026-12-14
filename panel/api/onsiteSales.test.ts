// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayBeforeReplyOf, handleDayBeforeReply, notifyPaymentReceived, runDayBeforeReminders, runDayBeforeUnanswered } from './_lib/onsiteSales.js'

/**
 * Venta rápida SIN ABONO, después de registrarla: el «pago recibido» que la cierra (al aprobarse el pago que deja el saldo en $0) y el
 * recordatorio del día anterior (de 6 a 9 p. m., uno por cliente, solo con la plantilla puesta).
 */

const PAY = 'p0000000-0000-4000-8000-000000000001'.replace('p', 'a')
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let closed: Record<string, unknown> | null
let tomorrow: Record<string, unknown>[]
let panel: Record<string, string>
let mananaStatus: string
/** La plantilla de reserva cerrada en Superchat: su estado y cuántas variables tiene (2 = sin botón). */
let cerrada: { status: string; vars: number }
/** Lo que responden record_day_before_reply y claim_day_before_unanswered. */
let replied: Record<string, unknown>[]
let unanswered: Record<string, unknown>[]

beforeEach(() => {
  calls = []
  closed = { booking_id: 'b1', holder_name: 'Annie Peña', holder_phone: '3002118586', plan_name: null, experience_id: 'cabalgata', date: '2026-12-01', amount: 104000, received_by: 'provider', total: 130000, source: 'manual' }
  tomorrow = []
  replied = []
  unanswered = []
  cerrada = { status: 'approved', vars: 3 }
  panel = { payment_received_template_id: 'tpl_pago', day_before_template_id: 'tpl_manana' }
  mananaStatus = 'approved'
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_x', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_equipo', SUPERCHAT_TPL_PENDING_ADVISOR: 'tpl_pendiente', ADVISOR_WHATSAPP: '+573153249802' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rpc/claim_payment_received')) return ok(closed)
    if (u.endsWith('/rpc/claim_day_before_reminders')) return ok(tomorrow)
    if (u.endsWith('/rpc/record_day_before_reply')) return ok(replied)
    if (u.endsWith('/rpc/claim_day_before_unanswered')) return ok(unanswered)
    // El asesor dueño de la venta (u-ase) y un administrador.
    if (u.includes('/rest/v1/staff?')) return ok([{ user_id: 'u-ase', role: 'advisor', whatsapp: '+573001234567' }, { user_id: 'u-admin', role: 'admin', whatsapp: '+573005554433' }])
    if (u.includes('/rest/v1/whatsapp_template_settings')) return ok([panel])
    // `pago_recibido` con imagen en el encabezado (como «Nos vemos pronto»): Superchat devuelve el archivo guardado en la plantilla.
    if (u.includes('/v1.0/templates/tpl_pago')) return ok({ id: 'tpl_pago', status: 'approved', content: { header: { type: 'image', file_id: 'fi_nosvemos' }, variables: [1, 2, 3].map((position) => ({ position })) } })
    if (u.includes('/v1.0/templates/tpl_cerrada')) return ok({ id: 'tpl_cerrada', status: cerrada.status, content: { variables: Array.from({ length: cerrada.vars }, (_, i) => ({ position: i + 1 })) } })
    if (u.includes('/v1.0/templates/tpl_manana')) return ok({ id: 'tpl_manana', status: mananaStatus, content: { variables: [1, 2, 3, 4].map((position) => ({ position })) } })
    if (u.includes('/v1.0/templates/')) return ok({ id: 'x', status: 'approved', content: { variables: [1, 2, 3, 4, 5].map((position) => ({ position })) } })
    if (u.endsWith('/v1.0/messages')) return ok({ id: 'mr_1', status: 'processing', conversation_id: 'cv_1' })
    if (u.includes('/v1.0/conversations/')) return ok({ id: 'cv_1', labels: [] })
    if (u.includes('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    return ok([])
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const sent = () => calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[]; file?: { id: string } } })
const vars = (m: { content: { variables: { value: string }[] } }) => m.content.variables.map((v) => v.value)

describe('pago recibido: la venta queda cerrada', () => {
  it('el pago que deja el saldo en $0: «pago recibido» al cliente y «reserva cerrada» al equipo', async () => {
    await notifyPaymentReceived(PAY)
    expect(calls.find((c) => c.url.endsWith('/rpc/claim_payment_received'))!.body).toEqual({ p_payment: PAY })
    const toClient = sent().find((m) => m.to[0]!.identifier === '+573002118586')
    const toTeam = sent().find((m) => m.to[0]!.identifier === '+573153249802')
    expect(toClient!.to).toEqual([{ identifier: '+573002118586' }])
    expect(toClient!.content.template_id).toBe('tpl_pago')
    expect(vars(toClient!)).toEqual(['Annie', '$104.000', expect.stringMatching(/^Cabalgata \(\S+ 1 dic\)$/)])
    // La plantilla tiene imagen en el encabezado: sale con la imagen que tiene guardada en Superchat.
    expect(toClient!.content.file).toEqual({ id: 'fi_nosvemos' })
    expect(toTeam!.to).toEqual([{ identifier: '+573153249802' }])
    // Sin la plantilla de reserva cerrada: el «Venta pagada» de siempre, encabezado por «Reserva cerrada».
    expect(toTeam!.content.template_id).toBe('tpl_equipo')
    expect(vars(toTeam!)[1]).toMatch(/^Reserva cerrada · Cabalgata · \S+ 1 dic · Pagó \$104\.000 cobrado por el guía · Total \$130\.000$/)
  })

  it('con abono antes: «reserva cerrada» al equipo con lo abonado, a quién se le pagó el saldo, el medio y quién lo registró', async () => {
    panel = { ...panel, closed_advisor_template_id: 'tpl_cerrada' }
    closed = { ...closed, amount: 78000, paid_before: 52000, method: 'efectivo', provider_name: 'Caballos Juan', reported_by_name: 'Pedro Guía' }
    await notifyPaymentReceived(PAY)
    const toTeam = sent().find((m) => m.to[0]!.identifier === '+573153249802')!
    expect(toTeam.content.template_id).toBe('tpl_cerrada')
    expect(vars(toTeam)).toEqual([
      'Annie Peña · 3002118586',
      expect.stringMatching(/^Cabalgata · \S+ 1 dic · Abonó \$52\.000 · Saldo \$78\.000 cobrado por el guía \(Caballos Juan\) en efectivo · Registró: Pedro Guía · Total \$130\.000$/),
      '573002118586',
    ])
    // El cliente recibe su «pago recibido» de siempre.
    expect(sent().find((m) => m.to[0]!.identifier === '+573002118586')!.content.template_id).toBe('tpl_pago')
  })

  it('plantilla de reserva cerrada SIN botón: se le mandan solo las 2 variables del cuerpo', async () => {
    panel = { ...panel, closed_advisor_template_id: 'tpl_cerrada' }
    cerrada = { status: 'approved', vars: 2 }
    await notifyPaymentReceived(PAY)
    const toTeam = sent().find((m) => m.to[0]!.identifier === '+573153249802')!
    expect(toTeam.content.template_id).toBe('tpl_cerrada')
    expect(vars(toTeam)).toHaveLength(2)
    expect(vars(toTeam)[0]).toBe('Annie Peña · 3002118586')
  })

  it('plantilla de reserva cerrada EN REVISIÓN: sale «Venta pagada» con el detalle del cierre (nunca sin aviso)', async () => {
    panel = { ...panel, closed_advisor_template_id: 'tpl_cerrada' }
    cerrada = { status: 'pending', vars: 2 }
    await notifyPaymentReceived(PAY)
    const toTeam = sent().find((m) => m.to[0]!.identifier === '+573153249802')!
    expect(toTeam.content.template_id).toBe('tpl_equipo')
    expect(vars(toTeam)[1]).toMatch(/^Reserva cerrada · Cabalgata/)
  })

  it('saldo recibido por nosotros: «recibido por Parasail Cartagena»', async () => {
    vi.stubEnv('SUPERCHAT_TPL_CLOSED_ADVISOR', 'tpl_cerrada')
    closed = { ...closed, received_by: 'us', amount: 78000, paid_before: 52000, method: 'transferencia' }
    await notifyPaymentReceived(PAY)
    const toTeam = sent().find((m) => m.to[0]!.identifier === '+573153249802')!
    expect(toTeam.content.template_id).toBe('tpl_cerrada')
    expect(vars(toTeam)[1]).toContain('Saldo $78.000 recibido por Parasail Cartagena en transferencia')
  })

  it('si el pago no la cierra (o ya se avisó), no sale nada', async () => {
    closed = null
    await notifyPaymentReceived(PAY)
    expect(sent()).toHaveLength(0)
  })

  it('velero, saldo recibido por la dueña: «recibido por Ecora (dueña del velero)»', async () => {
    vi.stubEnv('SUPERCHAT_TPL_CLOSED_ADVISOR', 'tpl_cerrada')
    closed = { ...closed, experience_id: 'velero', received_by: 'owner', amount: 120000, paid_before: 80000, method: 'nequi' }
    await notifyPaymentReceived(PAY)
    const toTeam = sent().find((m) => m.to[0]!.identifier === '+573153249802')!
    expect(vars(toTeam)[1]).toContain('Saldo $120.000 recibido por Ecora (dueña del velero) en Nequi')
  })

  it('el administrador dijo «No enviar»: al cliente no se le escribe; el equipo recibe su aviso igual', async () => {
    await notifyPaymentReceived(PAY, { customer: false })
    expect(calls.find((c) => c.url.endsWith('/rpc/claim_payment_received'))!.body).toEqual({ p_payment: PAY })
    expect(sent().map((m) => m.to[0]!.identifier)).toEqual(['+573153249802'])
  })

  it('el administrador dijo «Sí, enviar»: se cierra aunque la reserva sea vieja (p_any_date) y el cliente recibe el mensaje', async () => {
    await notifyPaymentReceived(PAY, { customer: true, anyDate: true })
    expect(calls.find((c) => c.url.endsWith('/rpc/claim_payment_received'))!.body).toEqual({ p_payment: PAY, p_any_date: true })
    expect(sent().map((m) => m.to[0]!.identifier)).toContain('+573002118586')
  })
})

describe('recordatorio del día anterior', () => {
  const at = (hhmm: string) => Date.parse(`2026-11-19T${hhmm}:00-05:00`)
  beforeEach(() => {
    tomorrow = [
      { id: 'r1', holder_name: 'Ana Ruiz', holder_phone: '3001110001', plan_name: null, experience_id: 'cabalgata', slot_id: 'manual', start_time: '17:00:00', date: '2026-11-20', total: 260000 },
      { id: 'r2', holder_name: 'Ana Ruiz', holder_phone: '+57 300 111 0001', plan_name: 'Velero al amanecer', experience_id: 'velero', slot_id: 'manual', start_time: '06:00:00', date: '2026-11-20', total: 160000 },
      { id: 'r3', holder_name: 'Beto Gil', holder_phone: '3001110002', plan_name: 'Tour Johnny Cay', experience_id: 'otro', slot_id: 'manual', start_time: null, date: '2026-11-20', total: 90000 },
    ]
  })

  it('antes de las 6 p. m. ni después de las 9 p. m. no hace nada', async () => {
    expect(await runDayBeforeReminders(at('17:59'))).toBe(0)
    expect(await runDayBeforeReminders(at('21:05'))).toBe(0)
    expect(calls.some((c) => c.url.endsWith('/rpc/claim_day_before_reminders'))).toBe(false)
  })

  it('sin la plantilla puesta no marca nada (sale cuando se configure)', async () => {
    panel = {}
    expect(await runDayBeforeReminders(at('19:00'))).toBe(0)
    expect(calls.some((c) => c.url.endsWith('/rpc/claim_day_before_reminders'))).toBe(false)
  })

  it('con la plantilla todavía en revisión (Meta no la ha aprobado) no marca nada: sale cuando la aprueben', async () => {
    mananaStatus = 'submitted'
    expect(await runDayBeforeReminders(at('19:00'))).toBe(0)
    expect(calls.some((c) => c.url.endsWith('/rpc/claim_day_before_reminders'))).toBe(false)
    expect(sent()).toHaveLength(0)
    mananaStatus = 'approved'
    expect(await runDayBeforeReminders(at('19:05'))).toBe(2)
  })

  it('a las 7 p. m.: las de mañana sin pago, UN mensaje por cliente (con todas sus reservas, la hora y el valor)', async () => {
    expect(await runDayBeforeReminders(at('19:00'))).toBe(2)
    expect(calls.find((c) => c.url.endsWith('/rpc/claim_day_before_reminders'))!.body).toEqual({ p_date: '2026-11-20', p_limit: 40 })
    const msgs = sent()
    expect(msgs).toHaveLength(2)
    const ana = msgs.find((m) => m.to[0]!.identifier === '+573001110001')!
    expect(ana.content.template_id).toBe('tpl_manana')
    expect(ana.content.file).toBeUndefined() // sin imagen en el encabezado, no se manda archivo
    expect(vars(ana).slice(0, 4)).toEqual(['Ana', 'Velero al amanecer y Cabalgata', 'a las 6:00 a. m. y 5:00 p. m.', '$420.000'])
    const beto = msgs.find((m) => m.to[0]!.identifier === '+573001110002')!
    expect(vars(beto).slice(0, 4)).toEqual(['Beto', 'Tour Johnny Cay', 'a la hora acordada', '$90.000'])
  })

  it('«mañana» sale de la hora que se le pasa, no del reloj: el 31 de diciembre a las 7 p. m. pide las del 1 de enero', async () => {
    await runDayBeforeReminders(Date.parse('2026-12-31T19:00:00-05:00'))
    expect(calls.find((c) => c.url.endsWith('/rpc/claim_day_before_reminders'))!.body).toEqual({ p_date: '2027-01-01', p_limit: 40 })
  })
})

describe('reconfirmación: respuesta al recordatorio del día anterior', () => {
  const at = (hhmm: string) => Date.parse(`2026-11-19T${hhmm}:00-05:00`)
  const ana = { id: 'r1', holder_name: 'Ana Ruiz', holder_phone: '3001110001', plan_name: 'Cabalgata', experience_id: 'cabalgata', slot_id: 'manual', start_time: '17:00:00', date: '2026-11-20', total: 390000, advisor_id: 'u-ase' }
  const texts = () => calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: { type: string; body?: string; template_id?: string; variables?: { value: string }[] } })

  it('reconoce los botones de la plantilla (y un «Sí» escrito); lo demás no', () => {
    expect(dayBeforeReplyOf('Sí, ahí estaré')).toBe('yes')
    expect(dayBeforeReplyOf('si')).toBe('yes')
    expect(dayBeforeReplyOf('Necesito cambiar la fecha')).toBe('change')
    expect(dayBeforeReplyOf('¿A qué hora me recogen?')).toBeNull()
    expect(dayBeforeReplyOf(undefined)).toBeNull()
  })

  it('«Sí, ahí estaré»: queda en la reserva y se le contesta (no se molesta al asesor)', async () => {
    replied = [ana]
    expect(await handleDayBeforeReply({ from: { identifier: '+573001110001' }, content: { body: 'Sí, ahí estaré' } }, at('19:10'))).toBe(true)
    expect(calls.find((c) => c.url.endsWith('/rpc/record_day_before_reply'))!.body).toEqual({ p_phone: '573001110001', p_reply: 'yes' })
    const out = texts()
    expect(out).toHaveLength(1)
    expect(out[0]!.to).toEqual([{ identifier: '+573001110001' }])
    expect(out[0]!.content.body).toBe('¡Perfecto, Ana! Quedó confirmada tu asistencia. Te esperamos. Si algo cambia, escríbenos por aquí.')
  })

  it('«Necesito cambiar la fecha»: se le contesta y le llega el aviso a SU asesor con el botón para abrir el chat', async () => {
    replied = [ana]
    expect(await handleDayBeforeReply({ from: { identifier: '+573001110001' }, content: { body: 'Necesito cambiar la fecha' } }, at('19:10'))).toBe(true)
    const out = texts()
    expect(out.find((m) => m.to[0]!.identifier === '+573001110001')!.content.body).toBe('Claro, Ana. Tu asesor te escribe en un momento para buscar otra fecha.')
    const alert = out.find((m) => m.to[0]!.identifier === '+573001234567')!
    expect(alert.content.template_id).toBe('tpl_pendiente')
    expect(alert.content.variables!.map((v) => v.value)).toEqual(['Ana Ruiz · 3001110001', 'Pidió cambiar la fecha de su reserva sin pago · escríbele ya · Cabalgata mañana 5:00 p. m. · Valor $390.000', '3001110001'])
    expect(out.some((m) => m.to[0]!.identifier === '+573005554433')).toBe(false)
  })

  it('un «sí» de alguien sin reserva recordada no hace nada (era para otra cosa)', async () => {
    replied = []
    expect(await handleDayBeforeReply({ from: { identifier: '+573009990000' }, content: { body: 'si' } })).toBe(false)
    expect(texts()).toHaveLength(0)
  })

  it('un mensaje cualquiera ni consulta la base', async () => {
    expect(await handleDayBeforeReply({ from: { identifier: '+573001110001' }, content: { body: 'hola, ¿llevo toalla?' } })).toBe(false)
    expect(calls.some((c) => c.url.endsWith('/rpc/record_day_before_reply'))).toBe(false)
  })
})

describe('reconfirmación: no respondió el recordatorio', () => {
  const at = (hhmm: string) => Date.parse(`2026-11-19T${hhmm}:00-05:00`)
  const row = (over: Record<string, unknown>) => ({ id: 'r1', holder_name: 'Ana Ruiz', holder_phone: '3001110001', plan_name: 'Cabalgata', experience_id: 'cabalgata', slot_id: 'manual', start_time: '17:00:00', date: '2026-11-20', total: 390000, advisor_id: 'u-ase', ...over })

  it('de noche no avisa (espera a las 7 a. m.)', async () => {
    expect(await runDayBeforeUnanswered(at('23:10'))).toBe(0)
    expect(await runDayBeforeUnanswered(at('06:30'))).toBe(0)
    expect(calls.some((c) => c.url.endsWith('/rpc/claim_day_before_unanswered'))).toBe(false)
  })

  it('un aviso por cliente a su asesor (o a los administradores si la venta no tiene asesor con WhatsApp)', async () => {
    unanswered = [row({}), row({ id: 'r2', plan_name: 'Velero al amanecer', start_time: '06:00:00', total: 160000 }), row({ id: 'r3', holder_name: 'Beto Gil', holder_phone: '3001110002', advisor_id: null, total: 90000 })]
    expect(await runDayBeforeUnanswered(at('21:00'))).toBe(2)
    const msgs = calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: { variables: { value: string }[] } })
    const toAdvisor = msgs.find((m) => m.to[0]!.identifier === '+573001234567')!
    expect(toAdvisor.content.variables[1]!.value).toBe('NO confirmó su asistencia (reserva sin pago) · llámalo o libera el cupo · Cabalgata mañana 5:00 p. m. + Velero al amanecer mañana 6:00 a. m. · Valor $550.000')
    const toAdmin = msgs.find((m) => m.to[0]!.identifier === '+573005554433')!
    expect(toAdmin.content.variables[0]!.value).toBe('Beto Gil · 3001110002')
  })
})
