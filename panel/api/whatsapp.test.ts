import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as expireHandler } from './expire-bookings.js'
import { claimAbandonedBookings, type BookingRow } from './_lib/store.js'
import { sendTemplate, toE164 } from './_lib/superchat.js'
import { buildManualSaleMessages, buildPaidMessages, buildPendingMessages, EXPECTED_VARIABLES, manualPhoneE164, sendMessages } from './_lib/whatsapp-notify.js'

// La web aún no tiene horarios del parasail (datos pendientes): un catálogo de prueba con la salida de las 5:30 a. m. para ver la hora en los avisos.
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: 130000, child: 130000, group: null } }],
      slots: [{ id: 'morning_0530', startTime: '05:30', closesHoursBefore: 9.5 }],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

const booking = (over: Partial<BookingRow> = {}): BookingRow =>
  ({
    id: '53c198b6-2d03-4295-8fbe-5aedd31cd361',
    created_at: '2026-10-28T18:30:00Z',
    status: 'pending_payment',
    experience_id: 'parasail',
    date: '2026-10-30',
    slot_id: 'morning_0530',
    duration_id: 'vuelo',
    adults: 2,
    children: 1,
    total_cop: 390000,
    amount_due_cop: 78000,
    lang: 'es',
    holder_name: 'Ana María Pérez',
    holder_email: 'ana@correo.com',
    holder_phone: '+57 3001234567',
    lodging: '',
    bold_link_id: 'LNK_ABC123',
    bold_payment_url: null,
    bold_payment_id: null,
    paid_at: null,
    ...over,
  }) as BookingRow

beforeEach(() => {
  vi.stubEnv('SUPERCHAT_API_KEY', 'sk_test')
  vi.stubEnv('SUPERCHAT_CHANNEL_ID', 'mc_wa_1')
  vi.stubEnv('ADVISOR_WHATSAPP', '+57 310 111 2233, 573209998877')
  vi.stubEnv('SUPERCHAT_TPL_PAID_CUSTOMER', 'tpl_pc')
  vi.stubEnv('SUPERCHAT_TPL_PENDING_CUSTOMER', 'tpl_xc')
  vi.stubEnv('SUPERCHAT_TPL_PAID_ADVISOR', 'tpl_pa')
  vi.stubEnv('SUPERCHAT_TPL_PENDING_ADVISOR', 'tpl_xa')
  // Buzón web y etiquetas de Superchat: ya no vienen escritas en el código, salen de las variables de entorno.
  vi.stubEnv('SUPERCHAT_WEB_INBOX_ID', 'ib_web')
  vi.stubEnv('SUPERCHAT_LABEL_CONFIRMED', 'la_confirmada')
  vi.stubEnv('SUPERCHAT_LABEL_QUOTE_SENT', 'la_cotizacion')
  vi.stubEnv('SUPERCHAT_LABEL_PENDING_PAYMENT', 'la_pago_pendiente')
  vi.stubEnv('SUPERCHAT_LABEL_PROSPECT', 'la_potencial')
  vi.stubEnv('SUPERCHAT_LABEL_PARASAIL', 'la_parasail')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('plantillas de WhatsApp: variables', () => {
  it('el cliente que paga recibe la confirmación y cada asesor el aviso de venta pagada', () => {
    const msgs = buildPaidMessages(booking({ status: 'paid' }))
    expect(msgs.map((m) => [m.kind, m.to])).toEqual([
      ['paidCustomer', '+573001234567'],
      ['paidAdvisor', '+573101112233'],
      ['paidAdvisor', '+573209998877'],
    ])
    const customer = msgs[0]!
    expect(customer.variables).toEqual(['Ana', 'Parasail en Cartagena', expect.stringMatching(/^viernes, 30 de octubre de 2026 · Mañana.*5:30/), '2 adultos · 1 niño', '$78.000', '$312.000'])
    const advisor = msgs[1]!
    expect(advisor.variables).toEqual([
      'Ana María Pérez · +57 3001234567',
      'Parasail · vie 30 oct · 5:30 a. m. · 2 adultos · 1 niño · Pagó $78.000 · Resta $312.000 · Correo: ana@correo.com',
      '573001234567', // variable del botón "Abrir chat con el cliente": solo dígitos
    ])
  })
  it('el pago pendiente lleva el código del link en el botón y avisa al asesor', () => {
    const msgs = buildPendingMessages(booking())
    expect(msgs.map((m) => m.kind)).toEqual(['pendingCustomer', 'pendingAdvisor', 'pendingAdvisor'])
    expect(msgs[0]!.variables).toEqual(['Ana', 'Parasail en Cartagena', 'viernes, 30 de octubre de 2026', '$78.000', 'LNK_ABC123'])
    expect(msgs[1]!.variables).toEqual([
      'Ana María Pérez · +57 3001234567',
      // Pago pendiente: TODO lo de la reserva y los datos del cliente.
      'Reserva web sin pagar · Parasail · vie 30 oct · 5:30 a. m. · 2 adultos · 1 niño · Total $390.000 · Anticipo sin pagar $78.000 · Correo: ana@correo.com',
      '573001234567',
    ])
  })
  it('cada mensaje envía exactamente las variables que espera su plantilla', () => {
    for (const m of [...buildPaidMessages(booking()), ...buildPendingMessages(booking())]) {
      const e = EXPECTED_VARIABLES[m.kind]
      expect(m.variables).toHaveLength(e.body + e.buttons)
    }
  })
  it('sin link de Bold no hay recordatorio al cliente, pero el asesor sí recibe el aviso', () => {
    expect(buildPendingMessages(booking({ bold_link_id: null })).map((m) => m.kind)).toEqual(['pendingAdvisor', 'pendingAdvisor'])
  })
  it('un WhatsApp inválido omite el mensaje al cliente y ninguna variable queda vacía ni con saltos de línea', () => {
    const msgs = buildPaidMessages(booking({ holder_phone: 'abc', holder_name: 'Ana María\nPérez' }))
    expect(msgs.every((m) => m.kind !== 'paidCustomer')).toBe(true)
    for (const v of msgs.flatMap((m) => m.variables)) {
      expect(v).not.toBe('')
      expect(v).not.toMatch(/[\r\n\t]/)
    }
  })
  it('sin ADVISOR_WHATSAPP solo se escribe al cliente; los números inválidos se descartan', () => {
    vi.stubEnv('ADVISOR_WHATSAPP', 'no-es-numero, 123')
    expect(buildPaidMessages(booking()).map((m) => m.kind)).toEqual(['paidCustomer'])
  })
  it('toE164 normaliza teléfonos', () => {
    expect(toE164('+57 300 123 4567')).toBe('+573001234567')
    expect(toE164('12')).toBeNull()
  })
})

describe('envío con Superchat', () => {
  it('hace POST /messages con la llave, el canal, la plantilla y las variables por posición', async () => {
    let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string>; body: string }) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) }
      return new Response('{}', { status: 200 })
    })
    const r = await sendTemplate({ to: '+573001234567', templateId: 'tpl_pa', variables: ['a', 'b', 'c'] })
    expect(r.ok).toBe(true)
    expect(seen!.url).toBe('https://api.superchat.com/v1.0/messages')
    expect(seen!.headers['X-API-KEY']).toBe('sk_test')
    expect(seen!.body).toEqual({
      to: [{ identifier: '+573001234567' }],
      from: { channel_id: 'mc_wa_1' },
      content: { type: 'whats_app_template', template_id: 'tpl_pa', variables: [{ position: 1, value: 'a' }, { position: 2, value: 'b' }, { position: 3, value: 'c' }] },
    })
  })
  it('sin configuración o sin ID de plantilla no llama a Superchat', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => (calls.push(url), new Response('{}')))
    delete process.env.SUPERCHAT_API_KEY
    expect(await sendTemplate({ to: '+57300', templateId: 'x', variables: [] })).toEqual({ ok: false, reason: 'superchat_not_configured' })
    vi.stubEnv('SUPERCHAT_API_KEY', 'k')
    expect(await sendTemplate({ to: '+57300', templateId: undefined, variables: [] })).toEqual({ ok: false, reason: 'template_not_configured' })
    expect(calls).toHaveLength(0)
  })
  it('si Superchat responde 200 pero el mensaje ya falló («sending_failed»), cuenta como NO enviado', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"id":"ms_1","status":"sending_failed","conversation_id":"cv_1"}', { status: 200 }))
    const r = await sendTemplate({ to: '+573001234567', templateId: 't', variables: ['a'] })
    expect(r).toMatchObject({ ok: false, reason: 'sending_failed', status: 200, conversationId: 'cv_1', messageId: 'ms_1' })
    vi.stubGlobal('fetch', async () => new Response('{"id":"ms_2","status":"sent","conversation_id":"cv_2"}', { status: 200 }))
    expect(await sendTemplate({ to: '+573001234567', templateId: 't', variables: ['a'] })).toMatchObject({ ok: true, conversationId: 'cv_2' })
  })
  it('un error de Superchat o de red no lanza excepción', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"errors":[{"title":"x"}]}', { status: 400 }))
    expect(await sendTemplate({ to: '+57300', templateId: 't', variables: [] })).toMatchObject({ ok: false, reason: 'http_400', status: 400 })
    vi.stubGlobal('fetch', async () => {
      throw new Error('sin red')
    })
    expect(await sendTemplate({ to: '+57300', templateId: 't', variables: [] })).toEqual({ ok: false, reason: 'network_error' })
  })
})

describe('ventas web: buzón web y etiquetas «Confirmada» + tour en Superchat', () => {
  type Call = { url: string; method: string; body?: Record<string, unknown> }
  const stub = (existingLabels: string[] = []) => {
    const calls: Call[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined })
      if (url.endsWith('/messages')) {
        const to = (JSON.parse(init.body ?? '{}') as { to: { identifier: string }[] }).to[0]!.identifier
        return new Response(JSON.stringify({ id: 'msg_1', conversation_id: `cv_${to.slice(-4)}` }), { status: 200 })
      }
      if (url.includes('/conversations/') && method === 'GET') return new Response(JSON.stringify({ id: 'cv', labels: existingLabels.map((id) => ({ id })) }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
    return calls
  }

  it('al pagar: la conversación del cliente pasa al buzón web con «Confirmada» y la etiqueta del tour (sin quitar las demás)', async () => {
    const calls = stub(['la_previa'])
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    const patches = calls.filter((c) => c.method === 'PATCH')
    expect(patches).toHaveLength(1) // solo la del cliente; los avisos al asesor no se mueven
    expect(patches[0]!.url).toBe('https://api.superchat.com/v1.0/conversations/cv_4567')
    expect(patches[0]!.body).toEqual({ inbox_id: 'ib_web', labels: ['la_previa', 'la_confirmada', 'la_parasail'] })
  })
  it('al comprar se le QUITAN «Cotizacion», «Pago pendiente» y «Potencial»: queda «Confirmada» con el tour que compró', async () => {
    const calls = stub(['la_previa', 'la_cotizacion', 'la_pago_pendiente', 'la_potencial', 'la_parasail'])
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    const patches = calls.filter((c) => c.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0]!.body).toEqual({ inbox_id: 'ib_web', labels: ['la_previa', 'la_parasail', 'la_confirmada'] })
  })
  it('«Pago pendiente» y «Potencial» se cambian por variables de entorno; vacías = no se tocan', async () => {
    vi.stubEnv('SUPERCHAT_LABEL_PENDING_PAYMENT', '')
    vi.stubEnv('SUPERCHAT_LABEL_PROSPECT', 'la_miPotencial')
    const calls = stub(['la_pago_pendiente', 'la_miPotencial'])
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ inbox_id: 'ib_web', labels: ['la_pago_pendiente', 'la_confirmada', 'la_parasail'] })
  })
  it('pago pendiente o recordatorio (no es compra): no se le quita ninguna etiqueta', async () => {
    const calls = stub(['la_pago_pendiente', 'la_potencial', 'la_cotizacion'])
    await sendMessages(buildPendingMessages(booking()))
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ inbox_id: 'ib_web' }])
  })
  it('las etiquetas de cada tour se cambian por variables de entorno; vacía = ese tour sin etiqueta', async () => {
    vi.stubEnv('SUPERCHAT_LABEL_PARASAIL', 'la_miParasail')
    let calls = stub()
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ inbox_id: 'ib_web', labels: ['la_confirmada', 'la_miParasail'] })
    vi.stubEnv('SUPERCHAT_LABEL_PARASAIL', '')
    calls = stub()
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ inbox_id: 'ib_web', labels: ['la_confirmada'] })
  })
  it('pago pendiente: la conversación del cliente pasa al buzón web, sin etiqueta confirmada', async () => {
    const calls = stub()
    await sendMessages(buildPendingMessages(booking()))
    const patches = calls.filter((c) => c.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0]!.body).toEqual({ inbox_id: 'ib_web' })
    expect(calls.some((c) => c.url.includes('/conversations/') && c.method === 'GET')).toBe(false)
  })
  it('el buzón y la etiqueta se cambian por variables de entorno; vacías = no se mueve nada', async () => {
    vi.stubEnv('SUPERCHAT_WEB_INBOX_ID', 'ib_otro')
    vi.stubEnv('SUPERCHAT_LABEL_CONFIRMED', '')
    vi.stubEnv('SUPERCHAT_LABEL_QUOTE_SENT', '')
    vi.stubEnv('SUPERCHAT_LABEL_PENDING_PAYMENT', '')
    vi.stubEnv('SUPERCHAT_LABEL_PROSPECT', '')
    vi.stubEnv('SUPERCHAT_LABEL_PARASAIL', '')
    let calls = stub()
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ inbox_id: 'ib_otro' }])
    vi.stubEnv('SUPERCHAT_WEB_INBOX_ID', '')
    calls = stub()
    await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  })
  it('si Superchat falla al mover la conversación, el envío sigue contando como enviado', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { method?: string } = {}) =>
      url.endsWith('/messages') ? new Response('{"conversation_id":"cv_1"}', { status: 200 }) : init.method === 'PATCH' ? new Response('no', { status: 422 }) : new Response('{"labels":[]}'),
    )
    const results = await sendMessages(buildPaidMessages(booking({ status: 'paid' })))
    expect(results.every((r) => r.ok)).toBe(true)
  })
})

describe('reservas abandonadas', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k')
    vi.stubEnv('CRON_SECRET', 'abc')
  })

  it('reclama solo las pendientes entre 10 y 30 minutos que aún no se avisaron', async () => {
    let url = ''
    let body: Record<string, unknown> = {}
    vi.stubGlobal('fetch', async (u: string, init: { body: string }) => {
      url = u
      body = JSON.parse(init.body)
      return new Response(JSON.stringify([booking()]), { status: 200 })
    })
    const now = Date.parse('2026-10-28T19:00:00Z')
    const rows = await claimAbandonedBookings(10 * 60_000, 30 * 60_000, now)
    expect(rows).toHaveLength(1)
    const q = decodeURIComponent(url)
    expect(q).toContain('status=eq.pending_payment')
    expect(q).toContain('abandoned_notified_at=is.null')
    expect(q).toContain('created_at=lte.2026-10-28T18:50:00.000Z')
    expect(q).toContain('created_at=gt.2026-10-28T18:30:00.000Z')
    expect(body).toEqual({ abandoned_notified_at: '2026-10-28T19:00:00.000Z' })
  })
  it('si la columna aún no existe (migración pendiente) no avisa a nadie ni falla', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"message":"column abandoned_notified_at does not exist"}', { status: 400 }))
    expect(await claimAbandonedBookings(600_000, 1_800_000)).toEqual([])
  })
  it('la tarea de cada 5 minutos avisa al cliente y al asesor de una reserva abandonada, una vez', async () => {
    const sent: { url: string; body?: { content?: { template_id?: string }; to?: { identifier: string }[] } }[] = []
    vi.stubGlobal('fetch', async (u: string, init: { method?: string; body?: string } = {}) => {
      if (u.includes('/rest/v1/bookings') && init.method === 'PATCH') {
        const patch = JSON.parse(init.body ?? '{}')
        // 1ª llamada: reclama la reserva abandonada; 2ª (vencimiento): nada que vencer
        return new Response(JSON.stringify('abandoned_notified_at' in patch ? [booking()] : []), { status: 200 })
      }
      if (u.endsWith('api.superchat.com/v1.0/messages')) sent.push({ url: u, body: JSON.parse(init.body ?? '{}') })
      return new Response('{}', { status: 200 })
    })
    const res = await expireHandler(new Request('https://x/api/expire-bookings', { headers: { authorization: 'Bearer abc' } }))
    expect(await res.json()).toMatchObject({ expired: 0, abandonedNotified: 1 })
    await new Promise((r) => setTimeout(r, 20)) // el envío corre en segundo plano
    expect(sent.map((s) => s.body?.content?.template_id).sort()).toEqual(['tpl_xa', 'tpl_xa', 'tpl_xc'])
    expect(sent.map((s) => s.body?.to?.[0]?.identifier).sort()).toEqual(['+573001234567', '+573101112233', '+573209998877'])
  })
})

describe('GET /c/<número> (abrir chat con el cliente)', () => {
  it('abre su chat en Superchat, nunca en WhatsApp normal', async () => {
    const { GET } = await import('./chat.js')
    const res = GET(new Request('https://parasailcartagena.com/api/chat?phone=573001234567'))
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://app.superchat.de/inbox/find/?wa=573001234567')
    // La conversación exacta (también la de quien solo tiene usuario de WhatsApp) y, sin saber cuál es, la bandeja.
    expect(GET(new Request('https://x/api/chat?phone=cv_Abc123')).headers.get('location')).toBe('https://app.superchat.de/inbox/cv_Abc123')
    expect(GET(new Request('https://x/api/chat?phone=0')).headers.get('location')).toBe('https://app.superchat.de/inbox')
  })
  it('vercel.json enruta /c/<número> al redirector', async () => {
    const { readFileSync } = await import('node:fs')
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: { source: string; destination: string }[] }
    expect(cfg.rewrites).toContainEqual({ source: '/c/:phone', destination: '/api/chat?phone=:phone' })
  })
  it('solo acepta números: no es un redirector abierto', async () => {
    const { GET } = await import('./chat.js')
    for (const bad of ['', 'abc', 'cv_', 'cv_a/../x', '123', 'https://malo.com', '57300123456789012345', '573001234567/../x', '573 00']) {
      expect(GET(new Request(`https://x/api/chat?phone=${encodeURIComponent(bad)}`)).status).toBe(400)
    }
  })
})

describe('GET /api/whatsapp-check?list=1', () => {
  it('lista canales y plantillas y propone la variable de entorno de cada ID', async () => {
    vi.stubEnv('CRON_SECRET', 'abc')
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/channels'))
        return new Response(JSON.stringify({ results: [{ id: 'mc_wa', type: 'whats_app', name: 'Parasail Cartagena' }, { id: 'mc_ig', type: 'instagram', name: 'IG' }] }), { status: 200 })
      return new Response(
        JSON.stringify({
          results: [
            { id: 'tpl_p', name: 'parasail_reserva_confirmada', status: 'submitted' },
            { id: 'tpl_1', name: 'Reserva_confirmada', status: 'approved' },
            { id: 'tpl_2', name: 'pago pendiente', status: 'pending' },
            { id: 'tpl_v', name: 'alerta_nueva_visita', status: 'pending' },
            { id: 'tpl_r', name: 'visita_registrada', status: 'pending' },
            { id: 'tpl_n', name: 'visita_no_llego', status: 'pending' },
            { id: 'tpl_x', name: 'otra', status: 'approved' },
          ],
        }),
        { status: 200 },
      )
    })
    const { GET } = await import('./whatsapp-check.js')
    const res = await GET(new Request('https://x/api/whatsapp-check?list=1', { headers: { authorization: 'Bearer abc' } }))
    const body = await res.json()
    // Las plantillas de visitas al club (de otra marca en la misma cuenta de Superchat) ya no se proponen: Parasail no tiene visitas.
    // La de Parasail (prefijo `parasail_`) manda sobre la de otra marca con el mismo nombre, venga antes o después.
    expect(body.suggestedEnv).toEqual({ SUPERCHAT_TPL_PAID_CUSTOMER: 'tpl_p', SUPERCHAT_TPL_PENDING_CUSTOMER: 'tpl_2', SUPERCHAT_CHANNEL_ID: 'mc_wa' })
    expect(body.missing.sort()).toEqual(['SUPERCHAT_TPL_CANCEL_CUSTOMER', 'SUPERCHAT_TPL_CLOSED_ADVISOR', 'SUPERCHAT_TPL_CONFIRM_CUSTOMER', 'SUPERCHAT_TPL_DAY_BEFORE', 'SUPERCHAT_TPL_LEAD_CUSTOMER', 'SUPERCHAT_TPL_ONSITE_CUSTOMER', 'SUPERCHAT_TPL_OPERATOR_CHANGE', 'SUPERCHAT_TPL_PAID_ADVISOR', 'SUPERCHAT_TPL_PAYMENT_RECEIVED', 'SUPERCHAT_TPL_PAY_CHOICE', 'SUPERCHAT_TPL_PENDING_ADVISOR', 'SUPERCHAT_TPL_PENDING_CUSTOMER_SITE', 'SUPERCHAT_TPL_PROSPECT_REMINDER', 'SUPERCHAT_TPL_QUOTE_EXPIRY', 'SUPERCHAT_TPL_QUOTE_PDF', 'SUPERCHAT_TPL_REVIEW_REQUEST'])
  })
  it('lee todas las páginas de plantillas (la de Parasail puede quedar en la segunda)', async () => {
    vi.stubEnv('CRON_SECRET', 'abc')
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/channels')) return new Response(JSON.stringify({ results: [{ id: 'mc_wa', type: 'whats_app', name: 'Parasail Cartagena' }] }), { status: 200 })
      if (url.includes('after=pag2')) return new Response(JSON.stringify({ results: [{ id: 'tpl_p2', name: 'parasail_pago_recibido', status: 'submitted' }], pagination: { next_cursor: null } }), { status: 200 })
      return new Response(JSON.stringify({ results: [{ id: 'tpl_mc', name: 'pago_recibido', status: 'approved' }], pagination: { next_cursor: 'pag2' } }), { status: 200 })
    })
    const { GET } = await import('./whatsapp-check.js')
    const body = await (await GET(new Request('https://x/api/whatsapp-check?list=1', { headers: { authorization: 'Bearer abc' } }))).json()
    expect(body.templates.map((t: { id: string }) => t.id)).toEqual(['tpl_mc', 'tpl_p2'])
    expect(body.suggestedEnv.SUPERCHAT_TPL_PAYMENT_RECEIVED).toBe('tpl_p2')
  })
  it('sin llave de Superchat responde con un error claro y exige la clave de las tareas', async () => {
    vi.stubEnv('CRON_SECRET', 'abc')
    delete process.env.SUPERCHAT_API_KEY
    const { GET } = await import('./whatsapp-check.js')
    expect((await GET(new Request('https://x/api/whatsapp-check?list=1'))).status).toBe(401)
    expect((await GET(new Request('https://x/api/whatsapp-check?list=1', { headers: { authorization: 'Bearer abc' } }))).status).toBe(502)
  })
})

describe('venta manual: confirmación al cliente', () => {
  const manual = (over: Partial<BookingRow> = {}) =>
    booking({ source: 'manual', status: 'paid', experience_id: 'parasail', slot_id: 'manual', plan_name: 'Parasail al amanecer', start_time: '05:00', adults: 2, children: 0, total_cop: 320000, discount_cop: 20000, amount_due_cop: 100000, holder_phone: '3001234567', ...over })

  it('usa la plantilla de pago confirmado, solo al cliente, con plan, hora y saldo (descuento incluido)', () => {
    const msgs = buildManualSaleMessages(manual(), [])
    expect(msgs).toHaveLength(1)
    expect(msgs[0]!.kind).toBe('paidCustomer')
    expect(msgs[0]!.to).toBe('+573001234567')
    expect(msgs[0]!.variables).toHaveLength(EXPECTED_VARIABLES.paidCustomer.body)
    expect(msgs[0]!.variables).toEqual(['Ana', 'Parasail al amanecer', expect.stringContaining('5:00 a. m.'), '2 adultos', '$100.000', '$200.000'])
  })
  it('sin hora registrada solo muestra la fecha; sin celular válido no hay mensaje', () => {
    expect(buildManualSaleMessages(manual({ start_time: null }), [])[0]!.variables[2]).not.toContain('·')
    expect(buildManualSaleMessages(manual({ holder_phone: '123' }), [])).toEqual([])
  })
  it('al registrarla, el chat del cliente pasa al buzón web con «Confirmada» y el tour que compró', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k')
    const calls: { url: string; method: string; body?: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined })
      if (url.includes('/rest/v1/bookings')) return new Response(JSON.stringify([manual()]), { status: 200 })
      if (url.endsWith('/messages')) return new Response('{"id":"msg_1","conversation_id":"cv_m1"}', { status: 200 })
      if (url.includes('/conversations/') && method === 'GET') return new Response('{"labels":[]}', { status: 200 })
      return new Response('{}', { status: 200 })
    })
    const { notifyManualSale } = await import('./_lib/whatsapp-notify.js')
    await notifyManualSale(manual().id)
    const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/conversations/'))
    expect(patch?.url).toBe('https://api.superchat.com/v1.0/conversations/cv_m1')
    expect(patch?.body).toEqual({ inbox_id: 'ib_web', labels: ['la_confirmada', 'la_parasail'] })
  })
  it('cliente que solo dejó su usuario de WhatsApp: la confirmación va a su contacto de Superchat (ct_… de su chat ch_…) y cambia sus etiquetas', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k')
    const row = manual({ holder_phone: '' })
    const calls: { url: string; method: string; body?: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined })
      if (url.includes('/rest/v1/bookings')) return new Response(JSON.stringify([row]), { status: 200 })
      if (url.includes('/rest/v1/quote_items?booking_id=in.')) return new Response(JSON.stringify([{ quote_id: '0f0e0d0c-0b0a-4908-8706-050403020100' }]), { status: 200 })
      if (url.includes('/rest/v1/quotes?id=eq.')) return new Response(JSON.stringify([{ wa_handle_id: 'ch_AnaSai01' }]), { status: 200 })
      // Su contacto de Superchat: el del potencial que tiene ese chat.
      if (url.includes('/rest/v1/prospects?wa_handle_id=eq.ch_AnaSai01')) return new Response(JSON.stringify([{ superchat_contact_id: 'ct_AnaSai' }]), { status: 200 })
      if (url.endsWith('/messages')) return new Response('{"id":"msg_1","conversation_id":"cv_u1"}', { status: 200 })
      if (url.includes('/conversations/') && method === 'GET') return new Response('{"labels":[{"id":"la_potencial"},{"id":"la_cotizacion"},{"id":"la_parasail"}]}', { status: 200 })
      return new Response('{}', { status: 200 })
    })
    const { notifyManualSale } = await import('./_lib/whatsapp-notify.js')
    await notifyManualSale(row.id)
    const sent = calls.filter((c) => c.url.endsWith('/messages')).map((c) => c.body as { to: { identifier: string }[] })
    expect(sent.map((m) => m.to[0]!.identifier)).toContain('ct_AnaSai')
    expect(sent.map((m) => m.to[0]!.identifier)).not.toContain('ch_AnaSai01')
    const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/conversations/'))
    expect(patch?.url).toBe('https://api.superchat.com/v1.0/conversations/cv_u1')
    // Salen «Potencial» y «Cotizacion»; queda el tour (parasail) y entra «Confirmada».
    expect(patch?.body).toEqual({ inbox_id: 'ib_web', labels: ['la_parasail', 'la_confirmada'] })
  })
  it('sin celular: con chat de Superchat la confirmación sale a su chat; el botón del asesor nunca lleva el handle', () => {
    const [m, advisor] = buildManualSaleMessages(manual({ holder_phone: '' }), ['+573009998877'], undefined, { customerChat: 'ch_AnaSai01' })
    expect(m).toMatchObject({ kind: 'paidCustomer', to: 'ch_AnaSai01', experiences: ['parasail'] })
    expect(advisor!.variables[2]).toBe('-') // sin celular no hay botón de chat (nunca los dígitos del handle)
    expect(buildManualSaleMessages(manual({ holder_phone: '' }), [], undefined, { customerChat: 'no-es-un-chat' })).toEqual([])
  })
  it('venta rápida SIN ABONO (paga al guía): su propia plantilla con el valor a pagar (descuento incluido), nada de «Pagaste hoy $0»', () => {
    const [m] = buildManualSaleMessages(manual({ amount_due_cop: 0 }), [])
    expect(m!.kind).toBe('onsiteCustomer')
    expect(m!.variables).toEqual(['Ana', 'Parasail al amanecer', expect.stringContaining('5:00 a. m.'), '2 adultos', '$300.000'])
    expect(m!.variables).toHaveLength(EXPECTED_VARIABLES.onsiteCustomer.body)
  })
  it('el equipo recibe el aviso de venta pagada (cliente, detalle con canal, abono y saldo, y el chat del cliente)', () => {
    const msgs = buildManualSaleMessages(manual({ sale_channel: 'call' }), ['+573101112233'])
    expect(msgs.map((m) => [m.kind, m.to])).toEqual([['paidCustomer', '+573001234567'], ['paidAdvisor', '+573101112233']])
    expect(msgs[1]!.variables).toEqual([
      'Ana María Pérez · 3001234567',
      'Venta manual por llamada · Parasail al amanecer · vie 30 oct · 5:00 a. m. · 2 adultos · Pagó $100.000 · Resta $200.000 · Correo: ana@correo.com',
      '573001234567',
    ])
    expect(msgs[1]!.variables).toHaveLength(EXPECTED_VARIABLES.paidAdvisor.body + EXPECTED_VARIABLES.paidAdvisor.buttons)
    // Sin abono, el equipo recibe el aviso de PAGO PENDIENTE (no el de venta pagada): «venta rápida sin abono · paga al guía».
    const onsite = buildManualSaleMessages(manual({ amount_due_cop: 0 }), ['+573101112233'])
    expect(onsite.map((m) => m.kind)).toEqual(['onsiteCustomer', 'pendingAdvisor'])
    expect(onsite[1]!.variables[1]).toBe('Venta manual · Venta rápida sin abono · paga al guía · Parasail al amanecer · vie 30 oct · 5:00 a. m. · 2 adultos · Valor $300.000 · Correo: ana@correo.com')
    // Con todo lo que haya: documento, correo, quién vendió y la nota. Parasail no lleva hospedaje: aunque una venta vieja tenga
    // el hotel guardado, el aviso ya no lo menciona.
    const full = buildManualSaleMessages(manual({ amount_due_cop: 0, lodging: 'Be Happy Hotel', holder_document: '1020304050', notes: 'Viene con\nsu mamá' }), ['+573101112233'], undefined, { seller: 'Laura Salamanca' })
    expect(full[1]!.variables[1]).toBe('Venta manual · Venta rápida sin abono · paga al guía · Parasail al amanecer · vie 30 oct · 5:00 a. m. · 2 adultos · Valor $300.000 · Doc. 1020304050 · Correo: ana@correo.com · Vendió: Laura Salamanca · Nota: Viene con su mamá')
  })
  it('sin celular válido del cliente, el equipo igual recibe el aviso', () => {
    expect(buildManualSaleMessages(manual({ holder_phone: '123' }), ['+573101112233']).map((m) => m.kind)).toEqual(['paidAdvisor'])
  })
  it('cotización con varios productos: UN mensaje al cliente y uno por asesor, con todos los productos y los montos sumados', () => {
    const first = manual({ id: 'g1', group_id: 'g1', plan_name: 'Parasail al amanecer', start_time: '05:00', adults: 3, total_cop: 450000, discount_cop: 0, amount_due_cop: 45000, date: '2026-11-15' })
    // Un producto que no es el parasail (otro plan de la lista de productos de venta).
    const second = manual({ id: 'g2', group_id: 'g1', experience_id: 'transporte', plan_name: 'Transporte nocturno *pareja', start_time: '18:15', adults: 2, total_cop: 230000, discount_cop: 0, amount_due_cop: 23000, date: '2026-11-15' })
    const msgs = buildManualSaleMessages(first, ['+573101112233'], [first, second])
    expect(msgs.map((m) => m.kind)).toEqual(['paidCustomer', 'paidAdvisor'])
    const v = msgs[0]!.variables
    expect(v).toHaveLength(EXPECTED_VARIABLES.paidCustomer.body)
    expect(v[1]).toBe('1) Parasail al amanecer (5:00 a. m., 3 adultos) · 2) Transporte nocturno *pareja (6:15 p. m., 2 adultos)')
    expect(v[2]).not.toContain('·')
    expect(v[3]).toBe('las indicadas en cada experiencia')
    expect(v.slice(4)).toEqual(['$68.000', '$612.000'])
    expect(msgs[1]!.variables[1]).toContain('2 productos: Parasail al amanecer dom 15 nov 5:00 a. m. 3 adultos / Transporte nocturno *pareja dom 15 nov 6:15 p. m. 2 adultos')
    expect(msgs[1]!.variables[1]).toContain('Pagó $68.000 · Resta $612.000')
    for (const m of msgs) for (const x of m.variables) expect(x).not.toMatch(/[\r\n\t]/)
  })
  it('varios productos: cada asesor recibe solo los productos que tiene encendidos, con su abono y saldo', () => {
    // El parasail y un producto fuera de la matriz de avisos (columna «Otros productos»).
    const first = manual({ id: 'g1', group_id: 'g1', experience_id: 'transporte', plan_name: 'Transporte *pareja', start_time: '18:15', adults: 2, total_cop: 200000, discount_cop: 0, amount_due_cop: 40000, date: '2026-11-27', notes: 'COT-0050' })
    const second = manual({ id: 'g2', group_id: 'g1', experience_id: 'parasail', plan_name: 'Parasail', start_time: '05:00', adults: 2, total_cop: 380000, discount_cop: 0, amount_due_cop: 76000, date: '2026-11-28', notes: 'COT-0050' })
    const msgs = buildManualSaleMessages(first, [{ phone: '+573101112233', products: null }, { phone: '+573104445566', products: ['parasail'] }, { phone: '+573207778899', products: ['otro'] }], [first, second])
    expect(msgs.map((m) => [m.kind, m.to])).toEqual([['paidCustomer', '+573001234567'], ['paidAdvisor', '+573101112233'], ['paidAdvisor', '+573104445566'], ['paidAdvisor', '+573207778899']])
    // El cliente recibe todo.
    expect(msgs[0]!.variables.slice(4)).toEqual(['$116.000', '$464.000'])
    // Quien tiene todo: los dos productos, montos sumados y la nota una sola vez.
    expect(msgs[1]!.variables[1]).toContain('2 productos: Transporte *pareja vie 27 nov 6:15 p. m. 2 adultos / Parasail sáb 28 nov 5:00 a. m. 2 adultos')
    expect(msgs[1]!.variables[1]).toContain('Pagó $116.000 · Resta $464.000')
    expect(msgs[1]!.variables[1]).toContain('Nota: COT-0050')
    expect(msgs[1]!.variables[1]).not.toContain('COT-0050 · COT-0050')
    // El guía (solo parasail): nada del transporte, y solo la plata del parasail.
    expect(msgs[2]!.variables[1]).toBe('Venta manual · Parasail · sáb 28 nov · 5:00 a. m. · 2 adultos · Pagó $76.000 · Resta $304.000 · Correo: ana@correo.com · Nota: COT-0050')
    // Quien solo tiene «Otros productos»: solo el transporte.
    expect(msgs[3]!.variables[1]).toContain('Transporte *pareja')
    expect(msgs[3]!.variables[1]).not.toContain('Parasail')
    expect(msgs[3]!.variables[1]).toContain('Pagó $40.000 · Resta $160.000')
  })
  it('pago pendiente web con varias actividades: cada asesor solo con las suyas', () => {
    // Otra actividad que no es el parasail (cae en «Otros productos») y el parasail.
    const a = booking({ id: 'p1', group_id: 'p1', experience_id: 'tour-islas', status: 'pending_payment' })
    const b = booking({ id: 'p2', group_id: 'p1', experience_id: 'parasail', status: 'pending_payment', total_cop: 380000, amount_due_cop: 76000 })
    const msgs = buildPendingMessages(a, [{ phone: '+573101112233', products: null }, { phone: '+573104445566', products: ['parasail'] }], [a, b])
    const guia = msgs.find((m) => m.to === '+573104445566')!
    expect(guia.variables[1]).toContain('Parasail')
    expect(guia.variables[1]).not.toContain('tour-islas')
    expect(guia.variables[1]).toContain('Anticipo sin pagar $76.000')
    expect(msgs.find((m) => m.to === '+573101112233')!.variables[1]).toContain('tour-islas')
  })
  it('varios productos en días distintos: cada uno lleva su día', () => {
    const a = manual({ id: 'g1', group_id: 'g1', date: '2026-11-15' })
    const b = manual({ id: 'g2', group_id: 'g1', date: '2026-11-16' })
    const v = buildManualSaleMessages(a, [], [a, b])[0]!.variables
    expect(v[1]).toContain('(dom 15 nov, 5:00 a. m., 2 adultos)')
    expect(v[1]).toContain('(lun 16 nov, 5:00 a. m., 2 adultos)')
    expect(v[2]).toContain(' y ')
    expect(v[3]).toBe('2 adultos')
  })
  it('notifyManualSale de una venta en grupo: solo la reserva que lo encabeza envía, y un solo mensaje al cliente', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k')
    const g1 = manual({ id: '11111111-1111-4111-8111-111111111111', group_id: '11111111-1111-4111-8111-111111111111' })
    const g2 = manual({ id: '22222222-2222-4222-8222-222222222222', group_id: '11111111-1111-4111-8111-111111111111', plan_name: 'Transporte' })
    const sent: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.includes('/rest/v1/bookings') && url.includes('group_id=eq.')) return new Response(JSON.stringify([g1, g2]), { status: 200 })
      if (url.includes('/rest/v1/bookings')) return new Response(JSON.stringify([url.includes(g2.id) ? g2 : g1]), { status: 200 })
      if (url.endsWith('/messages')) {
        sent.push(JSON.parse(init.body ?? '{}'))
        return new Response('{"id":"msg_1","conversation_id":"cv_m1"}', { status: 200 })
      }
      return new Response('[]', { status: 200 })
    })
    const { notifyManualSale } = await import('./_lib/whatsapp-notify.js')
    await Promise.all([notifyManualSale(g1.id), notifyManualSale(g2.id)])
    const toCustomer = sent.filter((m) => JSON.stringify(m).includes('573001234567') && !JSON.stringify(m).includes('Ana María'))
    expect(toCustomer).toHaveLength(1)
    expect(JSON.stringify(toCustomer[0])).toContain('2) Transporte')
  })
  it('el celular sin indicativo es colombiano; con indicativo se respeta', () => {
    expect(manualPhoneE164('3001234567')).toBe('+573001234567')
    expect(manualPhoneE164('+57 300 123 4567')).toBe('+573001234567')
    expect(manualPhoneE164('+1 555 473 1557')).toBe('+15554731557')
  })
})
