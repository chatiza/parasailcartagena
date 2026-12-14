import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'
import { SEND_TIMING } from './_lib/admin/quotes.js'
import { resetContactCaches } from './_lib/superchat.js'
import type { QuoteForClient } from './_lib/quotes.js'

/**
 * Enviar la cotización por WhatsApp desde el panel (POST /api/admin/quotes/:id/send): por la API de Superchat, SIN plantilla (la
 * conversación con el cliente ya está abierta), en 4 mensajes y en este orden: la presentación con el enlace, el PDF adjunto, la pregunta
 * de cómo reservar y el abono. El panel manda los pasos uno a uno; la base (quote_wa_step, aquí simulada) recuerda cuáles salieron para que
 * un reintento nunca repita un mensaje.
 */

const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const RUN = '11111111-2222-4333-8444-555555555555'
const TOKEN = 'K7P2QX9M'
const USER_TOKEN = 'user.jwt.token'
const INTRO = `¡Listo! Ya tengo tu propuesta 🪂\n\nAquí ves todos los detalles:\nhttps://parasailcartagena.com/cot/${TOKEN.toLowerCase()}`
// El valor de ESTA cotización (abono de $300.000 sobre $970.000): cuánto paga hoy y cuánto al guía.
const QUESTION = 'Para separar tus cupos solo necesitas un abono de *$300.000* 🌴\n\nEl resto, *$670.000*, lo pagas al guía el día de la actividad.'
// Sin la plantilla de botones puesta: la pregunta natural.
const DEPOSIT = '¿Prefieres pagar desde la web o te ayudo por aquí?'

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown }
type StepEvent = { p_quote: string; p_run: string; p_step: number; p_event: string; p_by: string | null; p_message_id: string | null; p_reason: string | null }
let calls: Call[]
let role: string
let row: Record<string, unknown>
let pub: QuoteForClient
/** Estado que devuelve Superchat al consultar cada mensaje (por defecto «sent»). */
let delivery: string
let deliveryById: Record<string, string>
let messageReplies: Response[]
let uploadReply: Response | null
let stepRpcStatus: number
/** Estado en Meta de la plantilla de forma de pago (tn_pago). */
let payChoiceStatus: string
let forcedBegin: Record<string, unknown> | null
/** Respuesta de Superchat al etiquetar la conversación (PATCH /conversations/:id). */
let labelStatus: number
/** Experiencias de los productos de la cotización (quote_items), para la etiqueta del tour. */
let itemExperiences: (string | null)[]
/** Simulación de quote_wa_step: por corrida, qué pasos tienen mensaje aceptado y cuáles ya salieron. */
let runs: Map<string, Record<number, { id?: string; ok?: boolean }>>

function waStep(b: StepEvent): Record<string, unknown> {
  const r = runs.get(b.p_run)
  if (b.p_event === 'begin') {
    if (forcedBegin) return forcedBegin
    if (!r) {
      if (b.p_step !== 1) return { error: 'send_not_found' }
      runs.set(b.p_run, {})
      return { action: 'send' }
    }
    const st = r[b.p_step]
    if (st?.ok) return { action: 'done', message_id: st.id ?? null }
    for (let k = 1; k < b.p_step; k++) if (!r[k]?.ok) return { error: 'send_out_of_order' }
    if (st?.id) return { action: 'check', message_id: st.id }
    return { action: 'send' }
  }
  if (!r) return { error: 'send_not_found' }
  if (b.p_event === 'accepted') r[b.p_step] = { id: b.p_message_id! }
  if (b.p_event === 'ok' || b.p_event === 'unconfirmed') {
    r[b.p_step] = { ...r[b.p_step], ok: true }
    return { ok: true, done: b.p_step === 4 }
  }
  if (b.p_event === 'failed') delete r[b.p_step]
  return { ok: true }
}

const quote = (): QuoteForClient => ({
  id: QID, slug: TOKEN, code: 'COT-0007', created_at: '2026-11-13T15:00:00Z', valid_until: '2099-11-20', state: 'open',
  first_name: 'Ana', last_name: 'Cotiza', hotel: null, message: null, total_cop: 970000, deposit_cop: 300000, paid_cop: 0, seller: 'Laura',
  items: [{ name: 'Parasail', description: null, date: '2099-11-21', start_time: '17:00', adults: 2, children: 0, infants: 0, per_person: true, unit_price_cop: 485000, discount_cop: 0, total_cop: 970000 }],
  bold_link_id: null, bold_link_url: null, bold_link_amount: null, bold_link_at: null,
})

const send = (body: unknown = {}, id = QID) => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', `quotes/${id}/send`)
  return POST(new Request(url, { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: JSON.stringify(body) }))
}
const step = async (n: number, run = RUN) => (await send({ run, step: n })).json() as Promise<Record<string, unknown>>

beforeEach(() => {
  resetContactCaches()
  calls = []
  role = 'advisor'
  delivery = 'sent'
  deliveryById = {}
  messageReplies = []
  uploadReply = null
  stepRpcStatus = 200
  forcedBegin = null
  labelStatus = 200
  itemExperiences = []
  runs = new Map()
  row = { id: QID, number: 7, slug: TOKEN, status: 'open', phone: '3001112233', first_name: 'Ana', online_paid_cop: null, wa_sent_at: null, wa_sends: 0, created_by: 'u1' }
  pub = quote()
  payChoiceStatus = 'approved'
  Object.assign(SEND_TIMING, { pollMs: 0, textWaitMs: 0, mediaWaitMs: 0, retryAfterMs: 0, gapMs: 0 })
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon',
    SUPERCHAT_API_KEY: 'sc-key', SUPERCHAT_CHANNEL_ID: 'mc_canal', DEPOSIT_PERCENT: '20',
    // Etiquetas de Superchat: ya no vienen escritas en el código, salen de las variables de entorno.
    SUPERCHAT_LABEL_QUOTE_SENT: 'la_cotizacion', SUPERCHAT_LABEL_PARASAIL: 'la_parasail',
  })) vi.stubEnv(k, v)
  let n = 0
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, headers: init.headers ?? {}, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify({ id: 'u1', role, full_name: 'Laura', provider_id: null, provider_name: null }), { status: 200 })
    if (url.includes('/rest/v1/quotes?id=eq.')) return new Response(JSON.stringify([row]), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/quote_by_token')) return new Response(JSON.stringify(pub), { status: 200 })
    if (url.includes('/rest/v1/quote_items?quote_id=eq.')) return new Response(JSON.stringify(itemExperiences.map((experience_id) => ({ experience_id }))), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/quote_wa_step')) {
      if (stepRpcStatus !== 200) return new Response('{"message":"db down"}', { status: stepRpcStatus })
      return new Response(JSON.stringify(waStep(JSON.parse(init.body as string) as StepEvent)), { status: 200 })
    }
    if (url === 'https://api.superchat.com/v1.0/files') return uploadReply ?? new Response(JSON.stringify({ id: 'fi_pdf' }), { status: 200 })
    if (url === 'https://api.superchat.com/v1.0/messages') return messageReplies.shift() ?? new Response(JSON.stringify({ id: `msg_${++n}`, status: 'processed', conversation_id: 'cv_1' }), { status: 200 })
    if (url.startsWith('https://api.superchat.com/v1.0/messages/')) {
      const id = url.split('/').pop()!
      return new Response(JSON.stringify({ id, status: deliveryById[id] ?? delivery, conversation_id: 'cv_1' }), { status: 200 })
    }
    if (url === 'https://api.superchat.com/v1.0/templates/tn_pago') {
      // La plantilla «¿Cómo prefieres pagar?»: botón «En línea» con el código en la dirección y «Transferencia» de respuesta rápida.
      return new Response(JSON.stringify({ id: 'tn_pago', name: 'forma_de_pago', status: payChoiceStatus, content: { body: '¿Cómo prefieres pagar? 👇', variables: [{ position: 1 }], buttons: [{ type: 'url', title: 'En línea', target: 'https://parasailcartagena.com/pagar/{{1}}' }, { type: 'quick_reply', title: 'Transferencia' }] } }), { status: 200 })
    }
    if (url.startsWith('https://api.superchat.com/v1.0/templates/')) {
      return new Response(JSON.stringify({ id: url.split('/').pop(), name: 'reactivacion', status: 'approved', content: { body: 'Hola {{1}}, ¿sigues con {{2}}?', variables: [{ position: 1 }, { position: 2 }] } }), { status: 200 })
    }
    if (url.startsWith('https://api.superchat.com/v1.0/conversations/')) {
      if (method === 'GET') return new Response(JSON.stringify({ id: 'cv_1', labels: [{ id: 'la_pauta' }] }), { status: 200 })
      return new Response(labelStatus === 200 ? '{}' : '{"errors":[{"title":"bad"}]}', { status: labelStatus })
    }
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const messages = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/messages').map((c) => c.body as { to: { identifier: string }[]; from: { channel_id: string }; content: Record<string, unknown> })
const stepEvents = () => calls.filter((c) => c.url.endsWith('rpc/quote_wa_step')).map((c) => c.body as StepEvent)
const uploads = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/files')
const labelPatches = () => calls.filter((c) => c.url.startsWith('https://api.superchat.com/v1.0/conversations/') && c.method === 'PATCH')
const logs = () => calls.filter((c) => c.url.includes('integration_log')).map((c) => c.body as { level: string; message: string; detail: Record<string, unknown> })

describe('enviar la cotización por WhatsApp en 4 mensajes (Superchat, sin plantilla)', () => {
  it('los 4 pasos, en orden y con los textos aprobados: la propuesta con el enlace, el PDF adjunto, el valor y cómo quiere pagar', async () => {
    expect(await step(1)).toEqual({ ok: true, step: 1, confirmed: true, done: false })
    expect(await step(2)).toEqual({ ok: true, step: 2, confirmed: true, done: false })
    expect(await step(3)).toEqual({ ok: true, step: 3, confirmed: true, done: false })
    expect(await step(4)).toEqual({ ok: true, step: 4, confirmed: true, done: true })
    const [intro, pdf, question, deposit] = messages()
    expect(messages()).toHaveLength(4)
    // Al celular del cliente (Colombia sin indicativo → formato internacional), por el canal de WhatsApp.
    expect(intro!.to).toEqual([{ identifier: '+573001112233' }])
    expect(intro!.from).toEqual({ channel_id: 'mc_canal' })
    // Textos exactos: sin nombre ni el total (ya están en el PDF); el valor sí, porque es lo que paga hoy.
    expect(intro!.content).toEqual({ type: 'text', body: INTRO })
    expect(pdf!.content).toEqual({ type: 'media', file_id: 'fi_pdf' })
    expect(question!.content).toEqual({ type: 'text', body: QUESTION })
    expect(deposit!.content).toEqual({ type: 'text', body: DEPOSIT })
    for (const m of [intro, question, deposit]) expect(String(m!.content.body)).not.toMatch(/Ana|970|COT-|\/api\/|admin/)
    expect(messages().some((m) => m.content.type === 'whats_app_template')).toBe(false)
  })

  it('el PDF va como archivo adjunto real, uno solo, con nombre «Cotizacion-0007.pdf» y de ESA cotización', async () => {
    for (const n of [1, 2, 3, 4]) await step(n)
    expect(uploads()).toHaveLength(1)
    const file = (uploads()[0]!.body as FormData).get('file') as File
    expect(file.name).toBe('Cotizacion-0007.pdf')
    expect(file.type).toBe('application/pdf')
    const bytes = new Uint8Array(await file.arrayBuffer())
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    expect(calls.filter((c) => c.url.endsWith('rpc/quote_by_token')).every((c) => (c.body as { p_token: string }).p_token === TOKEN)).toBe(true)
  })

  it('al llegarle el PDF, la conversación de Superchat recibe la etiqueta de cotización enviada (sin quitarle las suyas), una sola vez', async () => {
    await step(1)
    expect(labelPatches()).toHaveLength(0)
    await step(2)
    expect(labelPatches()).toHaveLength(1)
    expect(labelPatches()[0]!.url).toBe('https://api.superchat.com/v1.0/conversations/cv_1')
    expect(labelPatches()[0]!.body).toEqual({ labels: ['la_pauta', 'la_cotizacion'] })
    await step(3)
    await step(4)
    expect(labelPatches()).toHaveLength(1)
  })

  it('también la etiqueta del tour cotizado (una por tour, sin repetir; un producto sin experiencia no lleva)', async () => {
    // Dos veces el parasail, un producto con experiencia pero sin etiqueta de tour (transporte) y uno sin experiencia.
    itemExperiences = ['parasail', 'transporte', 'parasail', null]
    await step(1)
    await step(2)
    expect(labelPatches()[0]!.body).toEqual({ labels: ['la_pauta', 'la_cotizacion', 'la_parasail'] })
  })

  it('si Superchat no deja poner la etiqueta, el envío sigue y queda el aviso', async () => {
    labelStatus = 500
    await step(1)
    expect(await step(2)).toEqual({ ok: true, step: 2, confirmed: true, done: false })
    expect(logs().at(-1)).toMatchObject({ level: 'warning', message: expect.stringContaining('etiqueta') })
  })

  it('con la variable vacía no se etiqueta', async () => {
    vi.stubEnv('SUPERCHAT_LABEL_QUOTE_SENT', '')
    for (const n of [1, 2, 3, 4]) await step(n)
    expect(labelPatches()).toHaveLength(0)
  })

  it('sin la de cotización, igual se pone la del tour', async () => {
    vi.stubEnv('SUPERCHAT_LABEL_QUOTE_SENT', '')
    itemExperiences = ['parasail']
    for (const n of [1, 2]) await step(n)
    expect(labelPatches()[0]!.body).toEqual({ labels: ['la_pauta', 'la_parasail'] })
  })

  it('cada paso se anota en la base: empieza, Superchat lo acepta (con su id) y WhatsApp lo confirma; el 4 la deja enviada', async () => {
    await step(1)
    expect(stepEvents().map((e) => [e.p_step, e.p_event, e.p_message_id])).toEqual([[1, 'begin', null], [1, 'accepted', 'msg_1'], [1, 'ok', null]])
    expect(stepEvents()[0]).toMatchObject({ p_quote: QID, p_run: RUN, p_by: 'u1' })
    for (const n of [2, 3, 4]) await step(n)
    expect(logs().filter((l) => l.level === 'info')).toHaveLength(1)
    expect(logs()[0]!.message).toContain('COT-0007 enviada por WhatsApp')
  })

  it('espera a que WhatsApp confirme cada mensaje antes de responder (así el siguiente no se adelanta)', async () => {
    await step(1)
    const i = calls.findIndex((c) => c.url === 'https://api.superchat.com/v1.0/messages/msg_1')
    const ok = calls.findIndex((c) => c.url.endsWith('rpc/quote_wa_step') && (c.body as StepEvent).p_event === 'ok')
    expect(i).toBeGreaterThan(-1)
    expect(ok).toBeGreaterThan(i)
  })

  it('reintentar un paso que ya salió NO lo reenvía (sin mensajes repetidos)', async () => {
    await step(1)
    await step(2)
    calls = []
    expect(await step(1)).toEqual({ ok: true, step: 1, confirmed: true, done: false })
    expect(await step(2)).toEqual({ ok: true, step: 2, confirmed: true, done: false })
    expect(messages()).toHaveLength(0)
    expect(uploads()).toHaveLength(0)
  })

  it('si Superchat ya lo había aceptado (la petición se cortó), revisa su estado en vez de mandarlo otra vez', async () => {
    runs.set(RUN, { 1: { id: 'msg_viejo' } })
    expect(await step(1)).toEqual({ ok: true, step: 1, confirmed: true, done: false })
    expect(messages()).toHaveLength(0)
    expect(calls.some((c) => c.url === 'https://api.superchat.com/v1.0/messages/msg_viejo')).toBe(true)
  })

  it('no se salta pasos: el 3 no sale si el PDF no salió', async () => {
    await step(1)
    expect(await step(3)).toEqual({ ok: false, step: 3, reason: 'send_out_of_order' })
    expect(messages()).toHaveLength(1)
  })

  it('conversación cerrada (el cliente no escribe hace 24 h, Superchat responde 409): lo dice, no reintenta y no sigue', async () => {
    messageReplies = [new Response('{"errors":[{"title":"Plazo de conversación cerrado","detail":"El plazo de conversación está cerrado","status_code":409}]}', { status: 409 })]
    expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'window_closed' })
    expect(messages()).toHaveLength(1)
    expect(stepEvents().at(-1)).toMatchObject({ p_step: 1, p_event: 'failed', p_reason: 'window_closed' })
    expect(logs()[0]).toMatchObject({ level: 'error', message: expect.stringContaining('paso 1 de 4') })
    // Cuando el cliente escriba, reintentar retoma ese paso.
    expect(await step(1)).toEqual({ ok: true, step: 1, confirmed: true, done: false })
  })

  it('un 409 por dos mensajes casi a la vez se reintenta una vez', async () => {
    messageReplies = [new Response('{"errors":[{"title":"Conflict"}]}', { status: 409 })]
    expect(await step(1)).toEqual({ ok: true, step: 1, confirmed: true, done: false })
    expect(messages()).toHaveLength(2)
  })

  it('WhatsApp lo rechaza después de aceptarlo (sending_failed): dice qué paso falló y al reintentar lo manda de nuevo', async () => {
    await step(1)
    await step(2)
    deliveryById = { msg_3: 'sending_failed' }
    expect(await step(3)).toEqual({ ok: false, step: 3, reason: 'not_delivered' })
    expect(logs().at(-1)).toMatchObject({ level: 'error', message: expect.stringContaining('paso 3 de 4, valor') })
    expect(await step(3)).toEqual({ ok: true, step: 3, confirmed: true, done: false })
    expect(messages().filter((m) => m.content.body === QUESTION)).toHaveLength(2)
    expect(await step(4)).toMatchObject({ ok: true, done: true })
  })

  it('WhatsApp aún no confirma: sigue, pero lo dice (confirmed: false)', async () => {
    delivery = 'processed'
    expect(await step(1)).toEqual({ ok: true, step: 1, confirmed: false, done: false })
    expect(stepEvents().at(-1)).toMatchObject({ p_event: 'unconfirmed' })
  })

  it('no se pudo subir el PDF: falla el paso 2 sin mandar nada', async () => {
    await step(1)
    uploadReply = new Response('{"errors":[{"title":"too big"}]}', { status: 400 })
    expect(await step(2)).toEqual({ ok: false, step: 2, reason: 'upload_failed' })
    expect(messages()).toHaveLength(1)
  })

  it('Superchat saturado (429) o número rechazado (400): lo dice', async () => {
    messageReplies = [new Response('{}', { status: 429 })]
    expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'rate_limited' })
    messageReplies = [new Response('{"errors":[{"title":"Unknown identifier type"}]}', { status: 400 })]
    expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'rejected' })
  })

  it('otro envío de la misma cotización en curso o recién terminado: no manda nada', async () => {
    forcedBegin = { error: 'send_in_progress' }
    expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'send_in_progress' })
    forcedBegin = { error: 'quote_just_sent' }
    expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'quote_just_sent' })
    expect(messages()).toHaveLength(0)
  })

  it('si la base no responde, no manda nada (no habría cómo evitar repetirlo)', async () => {
    stepRpcStatus = 500
    expect((await send({ run: RUN, step: 1 })).status).toBe(503)
    expect(messages()).toHaveLength(0)
  })

  it('un panel que aún no se ha recargado (sin pasos): los 4 seguidos en el mismo llamado', async () => {
    expect(await (await send({})).json()).toEqual({ ok: true, confirmed: true })
    expect(messages().map((m) => m.content.type === 'text' ? m.content.body : m.content.type)).toEqual([INTRO, 'media', QUESTION, DEPOSIT])
    delivery = 'sending_failed'
    expect(await (await send({})).json()).toEqual({ ok: false, step: 1, reason: 'not_delivered' })
  })

  it('pedido mal formado: 400', async () => {
    expect((await send({ run: 'x', step: 1 })).status).toBe(400)
    expect((await send({ run: RUN, step: 5 })).status).toBe(400)
    expect(messages()).toHaveLength(0)
  })

  it('no se envía: anulada o vendida, pagada en línea, vencida o sin Superchat', async () => {
    row = { ...row, status: 'sold' }
    expect((await send({ run: RUN, step: 1 })).status).toBe(409)
    row = { ...row, status: 'open', online_paid_cop: 300000 }
    expect(await (await send({ run: RUN, step: 1 })).json()).toEqual({ error: 'quote_paid_online' })
    row = { ...row, online_paid_cop: null }
    pub = { ...quote(), state: 'expired' }
    expect(await (await send({ run: RUN, step: 1 })).json()).toEqual({ error: 'quote_expired' })
    pub = quote()
    vi.stubEnv('SUPERCHAT_API_KEY', '')
    expect(await (await send({ run: RUN, step: 1 })).json()).toEqual({ error: 'superchat_not_configured' })
    expect(calls.some((c) => c.url.includes('superchat'))).toBe(false)
    expect(stepEvents()).toHaveLength(0)
  })

  it('un proveedor no envía cotizaciones', async () => {
    role = 'provider'
    expect((await send({ run: RUN, step: 1 })).status).toBe(403)
    expect(messages()).toHaveLength(0)
  })
})

describe('la ficha trae el último envío por WhatsApp', () => {
  const detail = () => {
    const url = new URL('https://parasailcartagena.com/api/admin')
    url.searchParams.set('route', `quotes/${QID}`)
    return GET(new Request(url, { headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin' } }))
  }

  it('con sus pasos (para mostrar el progreso o qué falta), leído con el usuario', async () => {
    const last = { id: RUN, started_at: '2026-11-16T15:00:00Z', steps: { 1: { id: 'mr_1', ok_at: '2026-11-16T15:00:02Z' } }, failed_step: 2, failed_reason: 'upload_failed', done_at: null }
    vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string> } = {}) => {
      calls.push({ url, method: 'GET', headers: init.headers ?? {} })
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify({ id: 'u1', role, full_name: 'Laura', provider_id: null, provider_name: null }), { status: 200 })
      if (url.includes('/rest/v1/quotes?id=eq.')) return new Response(JSON.stringify([row]), { status: 200 })
      if (url.includes('/rest/v1/quote_wa_sends?')) return new Response(JSON.stringify([last]), { status: 200 })
      return new Response('[]', { status: 200 })
    })
    const data = (await (await detail()).json()) as { last_send: unknown }
    expect(data.last_send).toEqual(last)
    const read = calls.find((c) => c.url.includes('/rest/v1/quote_wa_sends?'))!
    expect(read.url).toContain(`quote_id=eq.${QID}`)
    expect(read.headers.Authorization ?? read.headers.authorization).toContain(USER_TOKEN)
  })

  it('si la tabla aún no existe (sitio publicado antes de la migración), la ficha igual abre', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify({ id: 'u1', role, full_name: 'Laura', provider_id: null, provider_name: null }), { status: 200 })
      if (url.includes('/rest/v1/quotes?id=eq.')) return new Response(JSON.stringify([row]), { status: 200 })
      if (url.includes('/rest/v1/quote_wa_sends?')) return new Response('{"message":"relation does not exist"}', { status: 404 })
      return new Response('[]', { status: 200 })
    })
    const res = await detail()
    expect(res.status).toBe(200)
    expect(((await res.json()) as { last_send: unknown }).last_send).toBeNull()
  })
})

describe('enviar solo el PDF (vendida: el actualizado; abierta: el asesor escribe el mensaje a mano)', () => {
  const sendPdf = () => {
    const url = new URL('https://parasailcartagena.com/api/admin')
    url.searchParams.set('route', `quotes/${QID}/send-pdf`)
    return POST(new Request(url, { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: '{}' }))
  }

  it('manda solo el PDF (adjunto, sin texto), con lo abonado de la venta, y no toca el envío por pasos', async () => {
    row = { ...row, status: 'sold' }
    pub = { ...quote(), state: 'sold', paid_cop: 52000 }
    expect(await (await sendPdf()).json()).toEqual({ ok: true, confirmed: true })
    expect(messages()).toHaveLength(1)
    expect(messages()[0]!.content).toEqual({ type: 'media', file_id: 'fi_pdf' })
    // Ya es venta: el archivo se llama «Reserva», no «Cotización».
    expect(((uploads()[0]!.body as FormData).get('file') as File).name).toBe('Reserva-0007.pdf')
    expect(stepEvents()).toHaveLength(0)
    expect(logs().at(-1)).toMatchObject({ level: 'info', message: expect.stringContaining('PDF actualizado') })
  })

  it('vendida: si la conversación está cerrada lo dice', async () => {
    row = { ...row, status: 'sold' }
    pub = { ...quote(), state: 'sold' }
    messageReplies = [new Response('{"errors":[{"title":"Plazo de conversación cerrado","status_code":409}]}', { status: 409 })]
    expect(await (await sendPdf()).json()).toEqual({ ok: false, reason: 'window_closed' })
  })

  it('abierta (cliente con quien ya se conversa): solo el PDF, sin presentación, pregunta ni abono; queda compartida y etiquetada', async () => {
    expect(await (await sendPdf()).json()).toEqual({ ok: true, confirmed: true })
    expect(messages()).toHaveLength(1)
    expect(messages()[0]!.content).toEqual({ type: 'media', file_id: 'fi_pdf' })
    expect(((uploads()[0]!.body as FormData).get('file') as File).name).toBe('Cotizacion-0007.pdf')
    // No usa el envío por pasos (no cuenta como «enviada en 4 mensajes»), pero sí deja constancia de que el cliente ya la tiene.
    expect(stepEvents()).toHaveLength(0)
    expect(calls.filter((c) => c.url.endsWith('/rest/v1/rpc/mark_quote_sent')).map((c) => c.body)).toEqual([{ p_id: QID }])
    expect(labelPatches()).toHaveLength(1)
    expect(labelPatches()[0]!.body).toEqual({ labels: ['la_pauta', 'la_cotizacion'] })
    expect(logs().at(-1)).toMatchObject({ level: 'info', message: expect.stringContaining('solo el PDF') })
  })

  it('abierta: no se manda si está anulada, pagada en línea o vencida', async () => {
    row = { ...row, status: 'cancelled' }
    expect(await (await sendPdf()).json()).toEqual({ error: 'quote_closed' })
    row = { ...row, status: 'open', online_paid_cop: 300000 }
    expect(await (await sendPdf()).json()).toEqual({ error: 'quote_paid_online' })
    row = { ...row, online_paid_cop: null }
    pub = { ...quote(), state: 'expired' }
    expect(await (await sendPdf()).json()).toEqual({ error: 'quote_expired' })
    expect(messages()).toHaveLength(0)
  })

  it('abierta: fuera de la ventana de 24 h lo dice y no la marca como compartida', async () => {
    messageReplies = [new Response('{"errors":[{"title":"Plazo de conversación cerrado","status_code":409}]}', { status: 409 })]
    expect(await (await sendPdf()).json()).toEqual({ ok: false, reason: 'window_closed' })
    expect(calls.filter((c) => c.url.endsWith('/rest/v1/rpc/mark_quote_sent'))).toHaveLength(0)
  })

  it('un proveedor no puede', async () => {
    role = 'provider'
    row = { ...row, status: 'sold' }
    expect((await sendPdf()).status).toBe(403)
    expect(messages()).toHaveLength(0)
  })
})

describe('reactivar el chat cuando la ventana de 24 h está cerrada (POST /api/admin/quotes/:id/reopen)', () => {
  const reopen = () => {
    const url = new URL('https://parasailcartagena.com/api/admin')
    url.searchParams.set('route', `quotes/${QID}/reopen`)
    return POST(new Request(url, { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: '{}' }))
  }
  const sentToSuperchat = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/messages' && c.method === 'POST')

  it('manda la plantilla de reactivación con el nombre y el plan de la cotización', async () => {
    vi.stubEnv('SUPERCHAT_TPL_PROSPECT_REMINDER', 'tn_reactivar')
    const res = await reopen()
    expect(await res.json()).toEqual({ ok: true })
    const [m] = sentToSuperchat()
    expect(m).toBeDefined()
    const body = m!.body as { to: { identifier: string }[]; content: { type: string; template_id: string; variables: { position: number; value: string }[] } }
    expect(body.content.type).toBe('whats_app_template')
    expect(body.content.template_id).toBe('tn_reactivar')
    expect(body.content.variables.map((v) => v.value)).toEqual(['Ana', expect.stringMatching(/^Parasail para el .+ · 2 personas$/)])
  })

  it('sin plantilla configurada no manda nada y lo dice', async () => {
    const res = await reopen()
    expect(await res.json()).toEqual({ ok: false, reason: 'template_not_configured' })
    expect(sentToSuperchat()).toHaveLength(0)
  })

  it('una cotización vendida o anulada no se reactiva', async () => {
    vi.stubEnv('SUPERCHAT_TPL_PROSPECT_REMINDER', 'tn_reactivar')
    row = { ...row, status: 'sold' }
    const res = await reopen()
    expect(res.status).toBe(409)
    expect(sentToSuperchat()).toHaveLength(0)
  })
})

describe('cliente que solo dejó su usuario de WhatsApp (escribe sin mostrar su número)', () => {
  type ScData = { search?: Record<string, unknown[]>; conversations?: Record<string, unknown[]>; conversation?: Record<string, unknown>; contacts?: Record<string, unknown> }
  /** Superchat simulado: búsqueda por usuario, conversaciones de un contacto, una conversación y un contacto. */
  const withSuperchat = (d: ScData) => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: Record<string, unknown> = {}) => {
      const u = String(url)
      const reply = (v: unknown, status = 200) => {
        calls.push({ url: u, method: String(init.method ?? 'GET'), headers: {}, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
        return new Response(JSON.stringify(v), { status })
      }
      if (u.startsWith('https://api.superchat.com/v1.0/contacts/search')) {
        const value = (JSON.parse(String(init.body)) as { query: { value: { value: string }[] } }).query.value[0]!.value
        return reply({ results: d.search?.[value.replace(/^@/, '').toLowerCase()] ?? [] })
      }
      const conv = /\/contacts\/(ct_\w+)\/conversations/.exec(u)
      if (conv) return reply({ results: d.conversations?.[conv[1]!] ?? [] })
      const one = /\/conversations\/(cv_\w+)$/.exec(u)
      if (one && String(init.method ?? 'GET') === 'GET' && d.conversation) return d.conversation[one[1]!] ? reply(d.conversation[one[1]!]) : reply({}, 404)
      const ct = /\/contacts\/(ct_\w+)$/.exec(u)
      if (ct && d.contacts) return d.contacts[ct[1]!] ? reply(d.contacts[ct[1]!]) : reply({}, 404)
      return base(url, init as RequestInit)
    })
  }
  const searches = () => calls.filter((c) => c.url.includes('/contacts/search')).map((c) => (c.body as { query: { value: { field: string; value: string }[] } }).query.value[0]!.value)
  const quotePatches = () => calls.filter((c) => c.url.includes('/rest/v1/quotes?id=eq.') && c.method === 'PATCH').map((c) => c.body)
  const connect = async (link: unknown) => {
    const url = new URL('https://parasailcartagena.com/api/admin')
    url.searchParams.set('route', `quotes/${QID}/chat`)
    const res = await POST(new Request(url, { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: JSON.stringify({ link }) }))
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }

  describe('conectar su chat pegando el enlace de Superchat', () => {
    beforeEach(() => {
      row = { ...row, phone: '', wa_username: 'ana.sai', wa_handle_id: null, prospect_id: null }
    })
    it('con el enlace de la conversación: guarda el handle de su usuario y después la cotización sale a ese chat', async () => {
      withSuperchat({
        conversation: { cv_Abc123: { id: 'cv_Abc123', channel: { id: 'mc_canal' }, contacts: [{ id: 'ct_ana' }] } },
        contacts: { ct_ana: { id: 'ct_ana', handles: [{ id: 'ch_Ana01', type: 'whats_app_username', value: '@ana.sai' }] } },
      })
      expect(await connect('https://app.superchat.com/inbox/ib_x/conversations/cv_Abc123?tab=1')).toEqual({ status: 200, body: { ok: true, username: 'ana.sai', phone: false } })
      expect(quotePatches()).toEqual([{ wa_handle_id: 'ch_Ana01' }])
      expect(logs().at(-1)!.message).toContain('chat de Superchat conectado (@ana.sai)')
    })
    it('si Superchat tiene su celular y la cotización no, también lo guarda', async () => {
      withSuperchat({
        conversation: { cv_Abc123: { id: 'cv_Abc123', channel: { id: 'mc_canal' }, contacts: [{ id: 'ct_ana' }] } },
        contacts: { ct_ana: { id: 'ct_ana', handles: [{ id: 'ch_Ana01', type: 'whats_app_username', value: 'ana.sai' }, { id: 'ch_tel', type: 'phone', value: '+57 300 111 2233' }] } },
      })
      expect((await connect('cv_Abc123')).body).toEqual({ ok: true, username: 'ana.sai', phone: true })
      expect(quotePatches()).toEqual([{ wa_handle_id: 'ch_Ana01', phone: '+573001112233' }])
    })
    it('con el id del contacto (ct_…): usa su conversación en el WhatsApp de Parasail Cartagena', async () => {
      withSuperchat({
        conversations: { ct_ana: [{ id: 'cv_otra', channel: { id: 'mc_otra_marca' }, status: 'open' }, { id: 'cv_mr', channel: { id: 'mc_canal' }, status: 'done' }] },
        contacts: { ct_ana: { id: 'ct_ana', handles: [{ id: 'ch_Ana01', type: 'whats_app_username', value: 'ana.sai' }] } },
      })
      expect((await connect('ct_ana')).body).toMatchObject({ ok: true })
      expect(quotePatches()).toEqual([{ wa_handle_id: 'ch_Ana01' }])
    })
    it('un chat de otro canal (Instagram u otra marca) no se acepta', async () => {
      withSuperchat({ conversation: { cv_Ig1: { id: 'cv_Ig1', channel: { id: 'mc_instagram' }, contacts: [{ id: 'ct_ana' }] } }, contacts: {} })
      expect((await connect('cv_Ig1')).body).toEqual({ ok: false, reason: 'chat_other_channel' })
      expect(quotePatches()).toEqual([])
    })
    it('un enlace sin id de chat, o un chat que no existe, se explica', async () => {
      withSuperchat({ conversation: {}, contacts: {} })
      expect((await connect('https://app.superchat.com/inbox')).body).toEqual({ ok: false, reason: 'chat_link_invalid' })
      expect((await connect('cv_NoExiste')).body).toEqual({ ok: false, reason: 'chat_not_found' })
      expect((await connect('')).status).toBe(400)
    })
    it('un contacto sin usuario de WhatsApp ni celular no sirve', async () => {
      withSuperchat({
        conversation: { cv_Abc123: { id: 'cv_Abc123', channel: { id: 'mc_canal' }, contacts: [{ id: 'ct_ana' }] } },
        contacts: { ct_ana: { id: 'ct_ana', handles: [{ id: 'ch_mail', type: 'mail', value: 'ana@x.co' }] } },
      })
      expect((await connect('cv_Abc123')).body).toEqual({ ok: false, reason: 'no_whatsapp_handle' })
    })
  })

  const reopen = () => {
    const url = new URL('https://parasailcartagena.com/api/admin')
    url.searchParams.set('route', `quotes/${QID}/reopen`)
    return POST(new Request(url, { method: 'POST', headers: { cookie: `mc_at=${USER_TOKEN}`, 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: '{}' }))
  }
  /** El potencial desde el que se hizo la cotización (por si la cotización no trae el chat). */
  const withProspect = (rows: unknown[]) => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: Record<string, unknown> = {}) => {
      if (String(url).includes('/rest/v1/prospects?id=eq.')) {
        calls.push({ url, method: 'GET', headers: {} })
        return new Response(JSON.stringify(rows), { status: 200 })
      }
      return base(url, init as RequestInit)
    })
  }

  /** La base: el potencial o la cotización que tiene ese chat (`wa_handle_id`), de donde sale su contacto de Superchat (`ct_…`). */
  const withHandleRows = (prospects: unknown[], quotes: unknown[]) => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: Record<string, unknown> = {}) => {
      const u = String(url)
      if (u.includes('/rest/v1/prospects?wa_handle_id=eq.')) {
        calls.push({ url: u, method: 'GET', headers: {} })
        return new Response(JSON.stringify(prospects), { status: 200 })
      }
      if (u.includes('/rest/v1/quotes?wa_handle_id=eq.')) return new Response(JSON.stringify(quotes), { status: 200 })
      return base(url, init as RequestInit)
    })
  }

  it('los 4 mensajes van a su CONTACTO de Superchat (ct_…), nunca al chat ch_… (Superchat lo rechaza), y la bitácora dice a qué usuario', async () => {
    row = { ...row, phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01' }
    withHandleRows([{ superchat_contact_id: 'ct_AnaSai' }], [])
    for (const n of [1, 2, 3, 4]) expect((await step(n)).ok).toBe(true)
    expect(messages()).toHaveLength(4)
    expect(messages().every((m) => m.to[0]!.identifier === 'ct_AnaSai')).toBe(true)
    expect(logs().some((l) => l.message.includes('→ @ana.sai'))).toBe(true)
    // El contacto se busca una sola vez para los 4 mensajes.
    expect(calls.filter((c) => c.url.includes('/rest/v1/prospects?wa_handle_id=eq.')).length).toBeLessThanOrEqual(1)
  })

  it('si no aparece su contacto de Superchat, no le manda nada a Superchat y le dice al asesor que conecte su chat', async () => {
    row = { ...row, phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01', prospect_id: null }
    withHandleRows([], [])
    expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'no_whatsapp_chat' })
    expect(messages()).toHaveLength(0)
    expect(logs().some((l) => l.level === 'error' && l.message.includes('(no_whatsapp_chat) → @ana.sai'))).toBe(true)
  })

  it('si la cotización no trae el chat, usa el del potencial desde el que se hizo', async () => {
    row = { ...row, phone: '', wa_username: 'ana.sai', wa_handle_id: null, prospect_id: '22222222-3333-4444-8555-666666666666' }
    withProspect([{ wa_handle_id: 'ch_DelPotencial' }])
    withHandleRows([{ superchat_contact_id: 'ct_DelPotencial' }], [])
    expect((await step(1)).ok).toBe(true)
    expect(messages()[0]!.to).toEqual([{ identifier: 'ct_DelPotencial' }])
    // Queda en la cotización (la confirmación de la compra lo usa).
    expect(calls.filter((c) => c.url.includes('/rest/v1/quotes?id=eq.') && c.method === 'PATCH').map((c) => c.body)).toEqual([{ wa_handle_id: 'ch_DelPotencial' }])
  })

  it('sin chat conocido no manda nada y lo explica', async () => {
    row = { ...row, phone: '', wa_username: 'nadie.conocido', wa_handle_id: null, prospect_id: null }
    const res = await send({ run: RUN, step: 1 })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'no_whatsapp_chat' })
    expect(messages()).toHaveLength(0)
    // Antes de rendirse lo buscó en Superchat por su usuario (con y sin @).
    expect(searches()).toEqual(['nadie.conocido', '@nadie.conocido'])
  })

  it('sin potencial: lo busca en Superchat por su usuario, le manda a su chat y lo deja guardado en la cotización', async () => {
    row = { ...row, phone: '', wa_username: 'Ana.Sai', wa_handle_id: null, prospect_id: null }
    withSuperchat({
      search: { 'ana.sai': [{ id: 'ct_ana', handles: [{ id: 'ch_Ana01', type: 'whats_app_username', value: '@ana.sai' }] }] },
      conversations: { ct_ana: [{ id: 'cv_ana', channel: { id: 'mc_canal' }, status: 'open' }] },
    })
    expect((await step(1)).ok).toBe(true)
    expect(messages()[0]!.to).toEqual([{ identifier: 'ct_ana' }])
    expect(quotePatches()).toEqual([{ wa_handle_id: 'ch_Ana01' }])
  })

  it('un contacto con ese usuario que nunca le escribió al WhatsApp de Parasail Cartagena no sirve (el workspace es de varias marcas)', async () => {
    row = { ...row, phone: '', wa_username: 'ana.sai', wa_handle_id: null, prospect_id: null }
    withSuperchat({
      search: { 'ana.sai': [{ id: 'ct_ana', handles: [{ id: 'ch_Ana01', type: 'whats_app_username', value: 'ana.sai' }] }] },
      conversations: { ct_ana: [{ id: 'cv_otra', channel: { id: 'mc_otra_marca' }, status: 'open' }] },
    })
    const res = await send({ run: RUN, step: 1 })
    expect(await res.json()).toMatchObject({ error: 'no_whatsapp_chat' })
    expect(messages()).toHaveLength(0)
    expect(quotePatches()).toEqual([])
  })

  it('la plantilla de reactivación también va a su chat (sin revisar «no contactar», que es por celular)', async () => {
    vi.stubEnv('SUPERCHAT_TPL_PROSPECT_REMINDER', 'tn_reactivar')
    row = { ...row, phone: '', wa_username: 'ana.sai', wa_handle_id: 'ch_AnaSai01' }
    withHandleRows([{ superchat_contact_id: 'ct_AnaSai' }], [])
    expect(await (await reopen()).json()).toEqual({ ok: true })
    expect(messages()[0]!.to).toEqual([{ identifier: 'ct_AnaSai' }])
    expect(calls.some((c) => c.url.includes('campaign_optouts'))).toBe(false)
  })

  describe('con celular Y usuario de WhatsApp (quien escribe con su usuario es en Superchat OTRO contacto, sin ese celular)', () => {
    const NO_START = () => new Response(JSON.stringify({ errors: [{ title: 'No se permite iniciar una conversación', detail: 'No está permitido iniciar una conversación', status_code: 400 }] }), { status: 400 })
    const phoneSearches = () => searches().filter((v) => v.startsWith('+'))

    it('si su celular no tiene chat con Parasail Cartagena, la cotización sale a su chat de usuario (así falló COT-0113)', async () => {
      row = { ...row, phone: '3112120305', wa_username: 'luis.r', wa_handle_id: 'ch_Luis01', prospect_id: null }
      withSuperchat({
        search: { '+573112120305': [{ id: 'ct_viejo', handles: [{ id: 'ch_tel', type: 'phone', value: '+573112120305' }] }] },
        conversations: { ct_viejo: [] },
      })
      withHandleRows([{ superchat_contact_id: 'ct_luis' }], [])
      for (const n of [1, 2, 3, 4]) expect((await step(n)).ok).toBe(true)
      expect(messages().every((m) => m.to[0]!.identifier === 'ct_luis')).toBe(true)
      expect(logs().some((l) => l.message.includes('→ @luis.r'))).toBe(true)
      // El celular se revisa una vez para los 4 mensajes.
      expect(phoneSearches()).toEqual(['+573112120305'])
    })

    it('si su celular sí tiene chat con Parasail Cartagena, sigue saliendo a su celular', async () => {
      row = { ...row, phone: '3001112233', wa_username: 'ana.sai', wa_handle_id: 'ch_Ana01', prospect_id: null }
      withSuperchat({
        search: { '+573001112233': [{ id: 'ct_ana', handles: [{ id: 'ch_tel', type: 'phone', value: '+573001112233' }] }] },
        conversations: { ct_ana: [{ id: 'cv_otra', channel: { id: 'mc_otra_marca' }, status: 'open' }, { id: 'cv_ana', channel: { id: 'mc_canal' }, status: 'open' }] },
      })
      expect((await step(1)).ok).toBe(true)
      expect(messages()[0]!.to).toEqual([{ identifier: '+573001112233' }])
    })

    it('si Superchat no responde al revisar el celular, sale al celular como siempre', async () => {
      row = { ...row, phone: '3001112233', wa_username: 'ana.sai', wa_handle_id: 'ch_Ana01', prospect_id: null }
      const base = globalThis.fetch
      vi.stubGlobal('fetch', async (url: string, init: Record<string, unknown> = {}) =>
        String(url).includes('/contacts/search') ? new Response('{}', { status: 503 }) : base(url, init as RequestInit))
      expect((await step(1)).ok).toBe(true)
      expect(messages()[0]!.to).toEqual([{ identifier: '+573001112233' }])
    })

    it('solo con celular: no consulta nada y, si ese número no tiene chat, lo dice claro (no «revisa el número»)', async () => {
      messageReplies = [NO_START()]
      expect(await step(1)).toEqual({ ok: false, step: 1, reason: 'phone_no_chat' })
      expect(searches()).toEqual([])
      expect(logs().some((l) => l.level === 'error' && l.message.includes('(phone_no_chat)'))).toBe(true)
    })

    it('al conectar su chat: si escribe desde otro número y el de la cotización no tiene chat, queda el número de su chat', async () => {
      row = { ...row, phone: '3112120305', wa_username: null, wa_handle_id: null, prospect_id: null }
      withSuperchat({
        conversation: { cv_Luis: { id: 'cv_Luis', channel: { id: 'mc_canal' }, contacts: [{ id: 'ct_luis' }] } },
        // Superchat le pone el usuario «unknown» a quien escribe con su número: no es un usuario de WhatsApp.
        contacts: { ct_luis: { id: 'ct_luis', handles: [{ id: 'ch_tel2', type: 'phone', value: '+57 321 555 0000' }, { id: 'ch_unk', type: 'whats_app_username', value: 'unknown' }] } },
        search: { '+573112120305': [] },
      })
      expect((await connect('cv_Luis')).body).toEqual({ ok: true, username: null, phone: true })
      expect(quotePatches()).toEqual([{ phone: '+573215550000' }])
      expect(logs().at(-1)!.message).toContain('con el celular de su chat (…0000)')
    })

    it('al conectar su chat: si el número de la cotización sí tiene chat, no se cambia', async () => {
      row = { ...row, phone: '3001112233', wa_username: null, wa_handle_id: null, prospect_id: null }
      withSuperchat({
        conversation: { cv_Otro: { id: 'cv_Otro', channel: { id: 'mc_canal' }, contacts: [{ id: 'ct_otro' }] } },
        contacts: { ct_otro: { id: 'ct_otro', handles: [{ id: 'ch_tel2', type: 'phone', value: '+573215550000' }] } },
        search: { '+573001112233': [{ id: 'ct_ana' }] },
        conversations: { ct_ana: [{ id: 'cv_ana', channel: { id: 'mc_canal' }, status: 'open' }] },
      })
      expect((await connect('cv_Otro')).body).toEqual({ ok: true, username: null, phone: true })
      expect(quotePatches()).toEqual([])
    })

    it('al conectar el chat de su usuario con celular en la cotización: queda su chat y la cotización sale por ahí', async () => {
      row = { ...row, phone: '3112120305', wa_username: null, wa_handle_id: null, prospect_id: null }
      withSuperchat({
        conversation: { cv_Luis: { id: 'cv_Luis', channel: { id: 'mc_canal' }, contacts: [{ id: 'ct_luis' }] } },
        contacts: { ct_luis: { id: 'ct_luis', handles: [{ id: 'ch_Luis01', type: 'whats_app_username', value: 'luis.r' }] } },
        search: { '+573112120305': [] },
      })
      expect((await connect('cv_Luis')).body).toEqual({ ok: true, username: 'luis.r', phone: true })
      expect(quotePatches()).toEqual([{ wa_handle_id: 'ch_Luis01', wa_username: 'luis.r' }])
      row = { ...row, wa_handle_id: 'ch_Luis01', wa_username: 'luis.r' }
      expect((await step(1)).ok).toBe(true)
      expect(messages()[0]!.to).toEqual([{ identifier: 'ct_luis' }])
    })
  })
})

describe('el 4.º mensaje: cómo quiere pagar', () => {
  it('con la plantilla de botones aprobada: sale la plantilla con el código de la cotización en el botón «En línea»', async () => {
    vi.stubEnv('SUPERCHAT_TPL_PAY_CHOICE', 'tn_pago')
    for (const n of [1, 2, 3]) await step(n)
    expect(await step(4)).toEqual({ ok: true, step: 4, confirmed: true, done: true })
    const last = messages().at(-1)!
    expect(last.content).toEqual({ type: 'whats_app_template', template_id: 'tn_pago', variables: [{ position: 1, value: TOKEN.toLowerCase() }] })
  })

  it('con la plantilla todavía en revisión: sale la pregunta en texto (el envío nunca queda a medias)', async () => {
    vi.stubEnv('SUPERCHAT_TPL_PAY_CHOICE', 'tn_pago')
    payChoiceStatus = 'submitted'
    for (const n of [1, 2, 3, 4]) await step(n)
    expect(messages().at(-1)!.content).toEqual({ type: 'text', body: DEPOSIT })
  })

  it('«Todo en la actividad»: 3 mensajes (propuesta, PDF y valor) y el envío queda completo sin preguntar cómo pagar', async () => {
    row = { ...row, pay_plan: 'onsite' }
    pub = { ...quote(), deposit_cop: 0 }
    for (const n of [1, 2, 3]) await step(n)
    expect(await step(4)).toEqual({ ok: true, step: 4, confirmed: true, done: true })
    expect(messages()).toHaveLength(3)
    expect(messages()[2]!.content).toEqual({ type: 'text', body: 'No tienes que pagar nada por adelantado 🙌\n\nSolo confirma tu asistencia con el botón de tu propuesta y el día de la actividad le pagas *$970.000* al guía.' })
  })
})
