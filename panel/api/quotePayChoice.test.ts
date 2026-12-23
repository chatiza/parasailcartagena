// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleTransferTap, isTransferTap, templateVariables } from './_lib/quotePayChoice.js'
import { handleCampaignWebhook } from './_lib/campaigns.js'
import { DELIVERY_POLL, resetContactCaches } from './_lib/superchat.js'

/**
 * El cliente elige cómo pagar su cotización: la plantilla con «En línea» (enlace a /pagar/<código>) y «Transferencia». Al tocar
 * «Transferencia» le llegan, en orden, la plantilla con los datos de la cuenta (texto e imagen) y la plantilla «02: Pago mensaje»
 * («🔒 Realiza tu pago…»), y el asesor recibe el aviso (una vez).
 */

const QUOTE = { id: 'q1', number: 7, slug: 'K7P2QX9M', first_name: 'Ana', last_name: 'Ruiz', phone: '3001110001', deposit_cop: 117000, total_cop: 390000, pay_plan: 'deposit', created_by: 'u-ase', first: true }
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let found: Record<string, unknown> | null
let transferTpl: { status: string; body: string; type?: string; header?: { type: string; file_id: string } }
/** «02: Pago mensaje»: plantilla de texto de Superchat (no de WhatsApp), como está en la cuenta. `null` = Superchat no la entrega. */
let afterTpl: Record<string, unknown> | null
let messageOk: boolean
/** Archivos adjuntos de la plantilla de datos (fuera del encabezado), como los guarda Superchat. */
let attachments: Record<string, unknown>[]
let polls: Record<string, number>
let mediaIds: Set<string>
/** Cotización enviada por el chat del usuario de WhatsApp (`wa_handle_id`), para el cliente que escribe sin mostrar su número. */
let byHandle: Record<string, unknown>[]
let alreadyMarked: boolean
/** Finanzas → Cuentas para recibir: las cuentas activas (`null` = falta aplicar la migración) y los textos. */
let accountsTable: Record<string, unknown>[] | null
let transferTexts: Record<string, unknown> | null
/** Archivos de Superchat que ya no sirven (el envío falla). */
let staleFiles: Set<string>

beforeEach(() => {
  calls = []
  found = { ...QUOTE }
  transferTpl = { status: 'approved', body: '*Ahorros Bancolombia:* 55400011978\n*Llave:* 0093611201', header: { type: 'image', file_id: 'fi_banco' } }
  messageOk = true
  afterTpl = { id: 'tn_fvK1aymmlJ6S06bvNVcnJ', status: 'approved', name: '02: Pago mensaje', content: { body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.', file_ids: [], variables: [], type: 'generic_template' } }
  attachments = []
  polls = {}
  mediaIds = new Set()
  byHandle = []
  alreadyMarked = false
  accountsTable = []
  transferTexts = null
  staleFiles = new Set()
  resetContactCaches()
  DELIVERY_POLL.ms = 0
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_TPL_PENDING_ADVISOR: 'tpl_pendiente' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rpc/quote_for_transfer')) return ok(found)
    if (u.includes('/rest/v1/quotes?wa_handle_id=eq.')) return ok(byHandle)
    if (u.includes('/rest/v1/quotes?id=eq.') && init.method === 'PATCH') return ok(alreadyMarked ? [] : [{ id: 'q9' }])
    // Juliana escribe con su usuario de WhatsApp: el aviso no trae su número; su conversación y su contacto, sí.
    if (u.endsWith('/v1.0/conversations/cv_jul')) return ok({ id: 'cv_jul', channel: { id: 'mc_parasail' }, contacts: [{ id: 'ct_jul' }] })
    if (u.endsWith('/v1.0/conversations/cv_otra')) return ok({ id: 'cv_otra', channel: { id: 'mc_otra_marca' }, contacts: [{ id: 'ct_jul' }] })
    if (u.endsWith('/v1.0/contacts/ct_jul')) return ok({ id: 'ct_jul', handles: [{ type: 'whats_app_username', id: 'ch_jul1', value: '@juliana.r' }] })
    if (u.includes('/rest/v1/transfer_accounts?active=is.true')) return accountsTable ? ok(accountsTable) : ok({ code: 'PGRST205', message: 'no table' }, 404)
    if (u.includes('/rest/v1/transfer_message_settings')) return ok(transferTexts ? [transferTexts] : [])
    if (u.includes('/rest/v1/transfer_accounts?id=eq.') && init.method === 'PATCH') return new Response(null, { status: 204 })
    if (u.includes('/storage/v1/object/public/product-photos/')) return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { status: 200 })
    if (u.endsWith('/v1.0/files')) return ok({ id: 'fi_nuevo' })
    // La plantilla «datos para transferir» quedó puesta en el panel (la migración la deja con el ID de Superchat).
    if (u.includes('/rest/v1/whatsapp_template_settings')) return ok([{ transfer_template_id: 'tn_FHcb4CtIjHsrMGEsQjEjo' }])
    if (u.includes('/v1.0/templates/tn_FHcb4CtIjHsrMGEsQjEjo')) return ok({ id: 'tn_FHcb4CtIjHsrMGEsQjEjo', status: transferTpl.status, content: { body: transferTpl.body, variables: [], buttons: [], header: transferTpl.header, files: attachments, ...(transferTpl.type ? { type: transferTpl.type } : {}) } })
    if (u.includes('/v1.0/templates/tn_fvK1aymmlJ6S06bvNVcnJ')) return afterTpl ? ok(afterTpl) : ok({ errors: [{ title: 'boom' }] }, 500)
    if (u.includes('/v1.0/templates/')) return ok({ id: 'x', status: 'approved', content: { variables: [1, 2, 3].map((position) => ({ position })) } })
    // Estado de cada mensaje: la imagen tarda (primero «processing», después «sent»); los textos salen enseguida.
    if (u.includes('/v1.0/messages/')) {
      const id = u.split('/').pop()!
      const n = (polls[id] = (polls[id] ?? 0) + 1)
      return ok({ id, status: mediaIds.has(id) && n < 3 ? 'processing' : 'sent', conversation_id: 'cv_1' })
    }
    if (u.endsWith('/v1.0/messages')) {
      const b = typeof init.body === 'string' ? (JSON.parse(init.body) as { content?: { type?: string } }) : {}
      if (b.content?.type === 'media') mediaIds.add(`mr_${calls.length}`)
      if (staleFiles.has(String((b.content as { file_id?: unknown } | undefined)?.file_id))) return ok({ errors: [{ title: 'file not found' }] }, 404)
    }
    if (u.endsWith('/v1.0/messages')) return messageOk ? ok({ id: `mr_${calls.length}`, status: 'processing', conversation_id: 'cv_1' }) : ok({ errors: [{ title: 'bad' }] }, 400)
    if (u.includes('/rest/v1/staff?')) return ok([{ user_id: 'u-ase', role: 'advisor', whatsapp: '+573001234567' }, { user_id: 'u-admin', role: 'admin', whatsapp: '+573005554433' }])
    if (u.includes('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const sent = () => calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: Record<string, unknown> })
const tap = (body = 'Transferencia', from = '+573001110001') => handleTransferTap({ from: { identifier: from }, content: { body } })

describe('el cliente toca «Transferencia»', () => {
  it('reconoce el botón (con o sin emoji) y nada más', () => {
    expect(isTransferTap('Transferencia')).toBe(true)
    expect(isTransferTap('🏦 Transferencia')).toBe(true)
    expect(isTransferTap('por transferencia')).toBe(true)
    expect(isTransferTap('¿Puedo pagar por transferencia mañana?')).toBe(false)
    expect(isTransferTap(undefined)).toBe(false)
  })

  it('le llega la plantilla con la imagen y los datos, después «02: Pago mensaje»; el asesor recibe el aviso', async () => {
    expect(await tap()).toBe(true)
    expect(calls.find((c) => c.url.endsWith('/rpc/quote_for_transfer'))!.body).toEqual({ p_phone: '573001110001' })
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001')
    expect(toClient).toHaveLength(2)
    expect(toClient[0]!.content).toEqual({ type: 'whats_app_template', template_id: 'tn_FHcb4CtIjHsrMGEsQjEjo', variables: [], file: { id: 'fi_banco' } })
    expect(toClient[1]!.content).toEqual({ type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' })
    const toAdvisor = sent().find((m) => m.to[0]!.identifier === '+573001234567')!
    expect(toAdvisor.content.template_id).toBe('tpl_pendiente')
    expect((toAdvisor.content.variables as { value: string }[]).map((v) => v.value)).toEqual(['Ana Ruiz · 3001110001', 'Eligió pagar por transferencia · COT-0007 · $117.000 · pendiente del comprobante', '573001110001'])
    // Al administrador no le llega: la cotización tiene asesor con WhatsApp.
    expect(sent().some((m) => m.to[0]!.identifier === '+573005554433')).toBe(false)
  })

  it('si toca otra vez, le vuelven a llegar los datos pero el asesor no recibe un segundo aviso', async () => {
    found = { ...QUOTE, first: false }
    await tap()
    expect(sent().filter((m) => m.to[0]!.identifier === '+573001110001')).toHaveLength(2)
    expect(sent().some((m) => m.to[0]!.identifier === '+573001234567')).toBe(false)
  })

  it('la plantilla de datos es de texto de Superchat (como «01: Pago Parasail Cartagena»): ni se intenta como plantilla; salen su texto, su imagen y «02: Pago mensaje»', async () => {
    transferTpl = { status: 'approved', type: 'generic_template', body: '¡Listo! Te dejo los datos 👇\n\n*Ahorros Bancolombia:* 55400011978 \n*Llave:* 0093611201\n ' }
    attachments = [{ id: 'fi_B00sSlOQT5mYFuIosW7d6', name: 'pago-whatsapp-1280x1600.jpg', usageType: 'ATTACHMENT_TEXT_TEMPLATE', contentType: 'image/jpeg' }]
    await tap()
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'text', body: '¡Listo! Te dejo los datos 👇\n\n*Ahorros Bancolombia:* 55400011978 \n*Llave:* 0093611201' },
      { type: 'media', file_id: 'fi_B00sSlOQT5mYFuIosW7d6' },
      { type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
    ])
  })

  it('si Superchat no entrega «02: Pago mensaje», sale su mismo texto', async () => {
    afterTpl = null
    await tap()
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient.at(-1)).toEqual({ type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' })
    expect(toClient).toHaveLength(2)
  })

  it('si la plantilla no es de WhatsApp o no está aprobada: se mandan su texto y su imagen como mensajes normales', async () => {
    transferTpl = { ...transferTpl, status: 'draft' }
    await tap()
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'text', body: '*Ahorros Bancolombia:* 55400011978\n*Llave:* 0093611201' },
      { type: 'media', file_id: 'fi_banco' },
      { type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
    ])
  })

  it('la imagen como ARCHIVO ADJUNTO de la plantilla (no en el encabezado) también sale: datos, imagen y «Cuando transfieras…»', async () => {
    transferTpl = { status: 'draft', body: '¡Listo! Te dejo los datos 👇\n\n*Ahorros Bancolombia:* 55400011978' }
    attachments = [{ id: 'fi_adjunta1', name: 'pago-whatsapp-1280x1600.jpg', mime_type: 'image/jpeg' }]
    await tap()
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'text', body: '¡Listo! Te dejo los datos 👇\n\n*Ahorros Bancolombia:* 55400011978' },
      { type: 'media', file_id: 'fi_adjunta1' },
      { type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
    ])
  })

  it('«Cuando transfieras…» sale solo cuando WhatsApp confirmó la imagen (la imagen tarda en subir y no puede llegar de última)', async () => {
    transferTpl = { status: 'draft', body: '¡Listo! Te dejo los datos 👇' }
    attachments = [{ id: 'fi_adjunta1' }]
    await tap()
    const posts = calls.map((c, i) => ({ c, i })).filter(({ c }) => c.url.endsWith('/v1.0/messages'))
    const types = posts.map(({ c }) => (c.body as { content: { type: string; body?: string } }).content)
    // Datos, imagen y «Cuando transfieras…» al cliente; después, el aviso (plantilla) al asesor.
    expect(types.map((t) => t.type)).toEqual(['text', 'media', 'text', 'whats_app_template'])
    const media = posts[1]!
    const mediaId = `mr_${media.i + 1}`
    expect(polls[mediaId]).toBe(3)
    // El último mensaje al cliente sale después de la tercera consulta (la que dice «sent»).
    expect(posts[2]!.i).toBeGreaterThan(calls.map((c) => c.url).lastIndexOf(`https://api.superchat.com/v1.0/messages/${mediaId}`))
  })

  it('sin cotización abierta enviada por WhatsApp a ese número: los datos le llegan igual (pidió transferir) y el aviso va a los administradores', async () => {
    found = null
    expect(await tap()).toBe(true)
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'whats_app_template', template_id: 'tn_FHcb4CtIjHsrMGEsQjEjo', variables: [], file: { id: 'fi_banco' } },
      { type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
    ])
    const toAdmin = sent().find((m) => m.to[0]!.identifier === '+573005554433')!
    expect((toAdmin.content.variables as { value: string }[]).map((v) => v.value)).toEqual(['Cliente · +573001110001', 'Eligió pagar por transferencia · no se encontró su cotización enviada por WhatsApp · pendiente del comprobante', '573001110001'])
    expect(sent().some((m) => m.to[0]!.identifier === '+573001234567')).toBe(false)
  })

  it('si la búsqueda de la cotización falla, los datos le llegan igual', async () => {
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => (decodeURIComponent(String(url)).endsWith('/rpc/quote_for_transfer') ? new Response('{}', { status: 500 }) : base(url, init)))
    expect(await tap()).toBe(true)
    expect(sent().filter((m) => m.to[0]!.identifier === '+573001110001')).toHaveLength(2)
  })

  it('un mensaje que no es «Transferencia» no hace nada', async () => {
    expect(await tap('hola, ¿tienen cupo?')).toBe(false)
    expect(sent()).toHaveLength(0)
  })

  it('llega por el aviso de Superchat de mensajes que entran (el mismo de Campañas)', async () => {
    const out = await handleCampaignWebhook({ event: 'message_inbound', message: { content: { type: 'text', body: 'Transferencia' }, from: { identifier: '+573001110001' }, to: { channel_id: 'mc_parasail' } } })
    expect(out).toMatchObject({ action: 'transfer_requested' })
  })
})

describe('el cliente que escribe con su usuario de WhatsApp (sin mostrar su número)', () => {
  const QUOTE_HANDLE = { id: 'q9', number: 119, slug: 'V3L3R0X9', first_name: 'Juliana', last_name: '', phone: '', deposit_cop: 160000, total_cop: 680000, pay_plan: 'commission', created_by: 'u-ase', transfer_requested_at: null }
  const tapUser = (conversation = 'cv_jul') => handleTransferTap({ conversation_id: conversation, from: { identifier: '@juliana.r' }, content: { body: 'Transferencia' } })

  it('se encuentra su cotización por el chat de su usuario: le llegan los datos a su contacto y el asesor recibe el aviso', async () => {
    found = null
    byHandle = [QUOTE_HANDLE]
    expect(await tapUser()).toBe(true)
    const q = calls.find((c) => c.url.includes('/rest/v1/quotes?wa_handle_id=eq.ch_jul1'))!.url
    expect(q).toContain('status=eq.open')
    expect(q).toContain('online_paid_cop=is.null')
    expect(q).toContain('pay_plan=in.(deposit,commission)')
    expect(q).toMatch(/valid_until=gte\.\d{4}-\d{2}-\d{2}/)
    const toClient = sent().filter((m) => m.to[0]!.identifier === 'ct_jul').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'whats_app_template', template_id: 'tn_FHcb4CtIjHsrMGEsQjEjo', variables: [], file: { id: 'fi_banco' } },
      { type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
    ])
    const toAdvisor = sent().find((m) => m.to[0]!.identifier === '+573001234567')!
    expect((toAdvisor.content.variables as { value: string }[]).map((v) => v.value)).toEqual(['Juliana · @juliana.r', 'Eligió pagar por transferencia · COT-0119 · $160.000 · pendiente del comprobante', 'cv_jul'])
  })

  it('si ya la había pedido, le vuelven a llegar los datos pero el asesor no recibe otro aviso', async () => {
    found = null
    byHandle = [{ ...QUOTE_HANDLE, transfer_requested_at: '2026-12-09T20:31:00Z' }]
    await tapUser()
    expect(sent().filter((m) => m.to[0]!.identifier === 'ct_jul')).toHaveLength(2)
    expect(sent().some((m) => m.to[0]!.identifier === '+573001234567')).toBe(false)
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('sin cotización: los datos le llegan igual y el aviso va a los administradores', async () => {
    found = null
    await tapUser()
    expect(sent().filter((m) => m.to[0]!.identifier === 'ct_jul')).toHaveLength(2)
    const toAdmin = sent().find((m) => m.to[0]!.identifier === '+573005554433')!
    expect((toAdmin.content.variables as { value: string }[])[0]!.value).toBe('Cliente · @juliana.r')
  })

  it('una conversación de otra marca (el Superchat es compartido) no recibe nada', async () => {
    found = null
    expect(await tapUser('cv_otra')).toBe(false)
    expect(sent()).toHaveLength(0)
  })

  it('un identificador que no es un número (aunque tenga dígitos) no se toma como celular', async () => {
    found = null
    await handleTransferTap({ conversation_id: 'cv_jul', from: { identifier: 'ch_1234567890123' }, content: { body: 'Transferencia' } })
    expect(calls.some((c) => c.url.endsWith('/rpc/quote_for_transfer'))).toBe(false)
    expect(sent().filter((m) => m.to[0]!.identifier === 'ct_jul')).toHaveLength(2)
  })
})

describe('las variables de una plantilla', () => {
  it('la del botón de enlace lleva el código; las del texto, los valores', () => {
    const info = { variables: [{ position: 1 }, { position: 2 }], buttons: [{ type: 'url', target: 'https://parasailcartagena.com/pagar/{{2}}' }] }
    expect(templateVariables(info, 'k7p2qx9m', ['Ana'])).toEqual(['Ana', 'k7p2qx9m'])
    expect(templateVariables({ variables: [], buttons: [] }, 'k7p2qx9m', ['Ana'])).toEqual([])
  })
})

describe('Finanzas → Cuentas para recibir', () => {
  const BANCOLOMBIA = { id: 'a1', bank: 'Bancolombia', account_type: 'Ahorros', number: '55400011978', bre_key: '0093611201', holder: 'Parasail Cartagena SAS', holder_id: '', note: '', image_path: '/fotos/cuenta-aaaaaaaaaaaa.jpg', superchat_file_id: 'fi_qr1', active: true, position: 0 }
  const NEQUI = { id: 'a2', bank: 'Nequi', account_type: '', number: '300 123 4567', bre_key: '', holder: '', holder_id: '', note: 'Solo desde Colombia', image_path: null, superchat_file_id: null, active: true, position: 1 }

  it('con cuentas activas salen ellas (no la plantilla): los datos de todas, la imagen de cada una y el cierre del panel', async () => {
    accountsTable = [NEQUI, BANCOLOMBIA]
    transferTexts = { intro: '¡Perfecto! Estos son los datos 👇', closing: 'Cuando pagues, mándanos el comprobante por aquí 🙌' }
    expect(await tap()).toBe(true)
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'text', body: '¡Perfecto! Estos son los datos 👇\n\n*Ahorros Bancolombia:* 55400011978\n*Llave:* 0093611201\n*Titular:* Parasail Cartagena SAS\n\n*Nequi:* 300 123 4567\nSolo desde Colombia' },
      { type: 'media', file_id: 'fi_qr1' },
      { type: 'text', body: 'Cuando pagues, mándanos el comprobante por aquí 🙌' },
    ])
    // Ni se lee la plantilla de Superchat.
    expect(calls.some((c) => c.url.includes('/v1.0/templates/'))).toBe(false)
    // El asesor recibe el aviso igual.
    expect(sent().some((m) => m.to[0]!.identifier === '+573001234567')).toBe(true)
  })

  it('sin textos guardados salen el saludo y el cierre de siempre', async () => {
    accountsTable = [{ ...BANCOLOMBIA, image_path: null, superchat_file_id: null, holder: '' }]
    await tap()
    const toClient = sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)
    expect(toClient).toEqual([
      { type: 'text', body: '¡Listo! Te dejo los datos 👇\n\n*Ahorros Bancolombia:* 55400011978\n*Llave:* 0093611201' },
      { type: 'text', body: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
    ])
  })

  it('la imagen que aún no está en Superchat se sube la primera vez y se anota', async () => {
    accountsTable = [{ ...BANCOLOMBIA, superchat_file_id: null }]
    await tap()
    expect(calls.some((c) => c.url.endsWith('/storage/v1/object/public/product-photos/cuenta-aaaaaaaaaaaa.jpg'))).toBe(true)
    expect(calls.find((c) => c.url.includes('/rest/v1/transfer_accounts?id=eq.a1') && c.method === 'PATCH')!.body).toEqual({ superchat_file_id: 'fi_nuevo' })
    expect(sent().filter((m) => m.to[0]!.identifier === '+573001110001').map((m) => m.content)[1]).toEqual({ type: 'media', file_id: 'fi_nuevo' })
  })

  it('si el archivo guardado ya no sirve, la imagen se sube otra vez y sale', async () => {
    accountsTable = [BANCOLOMBIA]
    staleFiles = new Set(['fi_qr1'])
    await tap()
    const media = sent().filter((m) => m.to[0]!.identifier === '+573001110001' && m.content.type === 'media').map((m) => m.content.file_id)
    expect(media).toEqual(['fi_qr1', 'fi_nuevo'])
  })

  it('las cuentas apagadas no salen; sin ninguna activa (o sin la migración) sale la plantilla de Superchat de antes', async () => {
    accountsTable = [{ ...BANCOLOMBIA, active: false }]
    await tap()
    expect(sent().filter((m) => m.to[0]!.identifier === '+573001110001')[0]!.content.template_id).toBe('tn_FHcb4CtIjHsrMGEsQjEjo')
    calls = []
    accountsTable = null
    await tap()
    expect(sent().filter((m) => m.to[0]!.identifier === '+573001110001')[0]!.content.template_id).toBe('tn_FHcb4CtIjHsrMGEsQjEjo')
  })

  it('si no salen los datos, el cliente recibe «en un momento» y el asesor el aviso de mandárselos', async () => {
    accountsTable = [BANCOLOMBIA]
    messageOk = false
    await tap()
    const advisor = sent().find((m) => m.to[0]!.identifier === '+573001234567')
    expect((advisor!.content.variables as { value: string }[])[1]!.value).toMatch(/NO le llegaron los datos/)
  })
})
