import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncLeads, improveOrigin, onlyOwnAds, originOf, originLabelOf, phone10Of, withTitleCode } from './_lib/leads-sync.js'
import { titleKey } from '../src/lib/adTitles'

/* Sincronización de clientes de Superchat: con un Superchat y una base (PostgREST) simulados en memoria. */

const SC = 'https://api.superchat.com/v1.0'
const MINE = 'mc_MINE'
const OTHER = 'mc_OTHER_BRAND'
const API_KEY = 'sc-secret-key-123'
/** Ids del workspace de Superchat: vienen de las variables de entorno (SUPERCHAT_ATTR_LEAD_ORIGIN, SUPERCHAT_ATTR_AD_ID, SUPERCHAT_FIRST_CONVERSATION). */
const ATTR_ORIGIN = 'ca_ORIGEN_DEL_LEAD'
const ATTR_AD_ID = 'ca_ID_ANUNCIO'
const FIRST_CONVERSATION = 'cv_PRIMERA_DE_LA_LINEA'

interface Contact { id: string; first_name?: string; last_name?: string; created_at: string; handles: { type: string; value: string }[]; custom_attributes: { id: string; value: unknown }[] }
type Msg = { direction: string; created_at: string; content?: { body: string } }

let contacts: Record<string, Contact>
let conversations: Record<string, { id: string; channel: { id: string }; contacts: { id: string }[]; labels?: { name: string }[] }>
let messages: Record<string, Msg[]>
let pages: Record<string, { results: string[]; next: string | null }>
let scCalls: { method: string; url: string; headers: Record<string, string> }[]
let scFail: ((url: string) => Response | null) | null
let tables: { state: Map<string, { key: string; value: string }>; runs: Record<string, unknown>[]; leads: Map<string, Record<string, unknown>>; bookings: Record<string, unknown>[] }
let dbUrls: string[]
let dbBodies: { call: string; body: unknown }[]
let dbFail: ((table: string, method: string) => Response | null) | null
/** La base sin la migración 20261210000000 (no existe la columna ad_title). */
let noTitleColumn: boolean
/** La base sin la migración 20261212000000 (no existe la columna stage). */
let noStageColumn: boolean
/** La base sin la migración 20261214000000 (no existe la columna code_inferred ni la tabla ads_title_codes). */
let noInferredColumn: boolean
let noLabelColumn: boolean
/** «Título normalizado → código» que dejó la lectura de los anuncios de Meta (tabla ads_title_codes). */
let titleCodes: { title_key: string; code: string | null }[]
let runSeq: number

const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
const contact = (id: string, phone: string | null, origin?: unknown, adId?: string, extra: Partial<Contact> = {}): Contact => ({
  id, first_name: 'Nombre', last_name: 'Secreto', created_at: iso(500),
  handles: phone ? [{ type: 'phone', value: phone }] : [{ type: 'whats_app_username', value: '@usuario' }],
  custom_attributes: [...(origin !== undefined ? [{ id: ATTR_ORIGIN, value: origin }] : []), ...(adId ? [{ id: ATTR_AD_ID, value: adId }] : [])], ...extra,
})
const chat = (cv: string, ct: string, channel = MINE) => { conversations[cv] = { id: cv, channel: { id: channel }, contacts: [{ id: ct }] } }

beforeEach(() => {
  scCalls = []
  scFail = null
  dbFail = null
  noTitleColumn = false
  noStageColumn = false
  noInferredColumn = false
  noLabelColumn = false
  titleCodes = []
  runSeq = 1
  tables = { state: new Map(), runs: [], leads: new Map(), bookings: [] }
  dbUrls = []
  dbBodies = []
  contacts = {
    ct_1: contact('ct_1', '+57 300 111 0001', ['AD111']),
    ct_2: contact('ct_2', '+57 300 111 0002', ['AD112']),
    ct_3: contact('ct_3', '(300) 111-0003', []),
    ct_4: contact('ct_4', '3001110004', undefined, 'PC-AD121'),
    ct_x: contact('ct_x', '+57 311 999 9999', ['AD999']),
  }
  conversations = {}
  chat(FIRST_CONVERSATION, 'ct_1')
  chat('cv_A', 'ct_x', OTHER) // de otra marca del mismo workspace
  chat('cv_B', 'ct_2')
  chat('cv_C', 'ct_3')
  chat('cv_D', 'ct_x', OTHER)
  chat('cv_E', 'ct_4')
  messages = {
    [FIRST_CONVERSATION]: [{ direction: 'inbound', created_at: iso(300), content: { body: 'Hola, quiero reservar el parasail' } }],
    cv_B: [{ direction: 'outbound', created_at: iso(240) }, { direction: 'inbound', created_at: iso(250) }, { direction: 'inbound', created_at: iso(200) }],
    cv_C: [{ direction: 'inbound', created_at: iso(120), content: { body: 'mensaje privado del cliente' } }],
    cv_E: [{ direction: 'inbound', created_at: iso(30) }],
  }
  pages = {
    [FIRST_CONVERSATION]: { results: ['cv_A', 'cv_B', 'cv_C', 'cv_D'], next: 'cur1' },
    cur1: { results: ['cv_E'], next: null },
    cv_E: { results: [], next: null },
  }
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPERCHAT_API_KEY: API_KEY, SUPERCHAT_CHANNEL_ID: MINE, SUPERCHAT_ATTR_LEAD_ORIGIN: ATTR_ORIGIN, SUPERCHAT_ATTR_AD_ID: ATTR_AD_ID, SUPERCHAT_FIRST_CONVERSATION: FIRST_CONVERSATION })) vi.stubEnv(k, v)

  vi.stubGlobal('fetch', async (input: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const url = String(input)
    const method = init.method ?? 'GET'
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (url.startsWith(SC)) {
      scCalls.push({ method, url, headers: init.headers ?? {} })
      const forced = scFail?.(url)
      if (forced) return forced
      const u = new URL(url)
      const path = u.pathname.replace('/v1.0', '')
      let m: RegExpExecArray | null
      if (path === '/conversations') {
        const p = pages[u.searchParams.get('after') ?? '']
        return p ? json({ results: p.results.map((id) => conversations[id]), pagination: { next_cursor: p.next } }) : json({ results: [], pagination: { next_cursor: null } })
      }
      if ((m = /^\/conversations\/([^/]+)\/messages$/.exec(path))) return json({ results: messages[m[1]!] ?? [], pagination: { next_cursor: null } })
      if ((m = /^\/conversations\/([^/]+)$/.exec(path))) return conversations[m[1]!] ? json(conversations[m[1]!]) : json({ error: 'not found' }, 404)
      if ((m = /^\/contacts\/([^/]+)$/.exec(path))) return contacts[m[1]!] ? json(contacts[m[1]!]) : json({ error: 'not found' }, 404)
      return json({}, 404)
    }
    // --- PostgREST simulado (solo lo que usa la sincronización) ---
    const u = new URL(url)
    const table = u.pathname.replace('/rest/v1/', '')
    dbUrls.push(`${method} ${table}?${u.searchParams}`)
    const forced = dbFail?.(table, method)
    if (forced) return forced
    const q = u.searchParams
    const body = init.body ? JSON.parse(init.body) : null
    dbBodies.push({ call: `${method} ${table}?${u.searchParams}`, body })
    if (table === 'superchat_sync_state') {
      if (method === 'GET') return json([...tables.state.values()].filter((r) => `eq.${r.key}` === q.get('key')).map((r) => ({ value: r.value })))
      for (const row of [body].flat()) tables.state.set(row.key, row)
      return new Response(null, { status: 201 })
    }
    if (table === 'superchat_sync_runs') {
      if (method === 'POST') { const row = { id: runSeq++, ...body }; tables.runs.push(row); return json([{ id: row.id }], 201) }
      const run = tables.runs.find((r) => `eq.${r.id}` === q.get('id'))
      Object.assign(run ?? {}, body)
      return new Response(null, { status: 204 })
    }
    if (table === 'bookings') return json(tables.bookings)
    if (table === 'ads_title_codes') {
      if (noInferredColumn) return json({ code: 'PGRST205', message: "Could not find the table 'public.ads_title_codes' in the schema cache" }, 404)
      return json(titleCodes)
    }
    if (table === 'superchat_leads') {
      for (const [missing, column] of [[noTitleColumn, 'ad_title'], [noStageColumn, 'stage'], [noInferredColumn, 'code_inferred'], [noLabelColumn, 'origin_label']] as const) {
        if (!missing) continue
        if (method === 'GET' && new RegExp(`(^|,)${column}(,|$)`).test(q.get('select') ?? '')) return json({ code: '42703', message: `column superchat_leads.${column} does not exist` }, 400)
        if (method !== 'GET' && JSON.stringify(body).includes(`"${column}"`)) return json({ code: 'PGRST204', message: `Could not find the '${column}' column of 'superchat_leads' in the schema cache` }, 400)
      }
      if (method === 'GET') {
        let rows = [...tables.leads.values()]
        const phones = /^in\.\((.*)\)$/.exec(q.get('phone10') ?? '')
        if (phones) rows = rows.filter((r) => phones[1]!.split(',').includes(r.phone10 as string))
        const notRecent = /^\(reviewed_at\.is\.null,reviewed_at\.lt\.(.*)\)$/.exec(q.get('or') ?? '')
        if (notRecent) rows = rows.filter((r) => !r.reviewed_at || Date.parse(r.reviewed_at as string) < Date.parse(notRecent[1]!))
        const ids = /^in\.\((.*)\)$/.exec(q.get('contact_id') ?? '')
        if (ids) rows = rows.filter((r) => ids[1]!.split(',').includes(r.contact_id as string))
        const since = /^gte\.(.*)$/.exec(q.get('arrived_at') ?? '')
        if (since) rows = rows.filter((r) => Date.parse(r.arrived_at as string) >= Date.parse(since[1]!))
        // Retrocarga por título: sin código, origen «Otro» y con título.
        if (q.get('ad_code') === 'is.null') rows = rows.filter((r) => !r.ad_code)
        const origin = /^eq\.(.*)$/.exec(q.get('origin') ?? '')
        if (origin) rows = rows.filter((r) => r.origin === origin[1])
        if (q.get('ad_title') === 'not.is.null') rows = rows.filter((r) => !!r.ad_title)
        if (q.get('order') === 'reviewed_at.asc.nullsfirst') rows.sort((a, b) => (a.reviewed_at ? Date.parse(a.reviewed_at as string) : -Infinity) - (b.reviewed_at ? Date.parse(b.reviewed_at as string) : -Infinity))
        return json(rows.slice(0, Number(q.get('limit') ?? 1000)))
      }
      if (method === 'POST') {
        const rows = [body].flat()
        // PostgREST exige las mismas columnas en todo el lote.
        if (new Set(rows.map((r) => Object.keys(r).sort().join(','))).size > 1) return json({ message: 'All object keys must match', code: 'PGRST102' }, 400)
        for (const r of rows) tables.leads.set(r.contact_id, { ...tables.leads.get(r.contact_id), ...r })
        return new Response(null, { status: 201 })
      }
      if (method === 'PATCH') {
        const many = /^in\.\((.*)\)$/.exec(q.get('contact_id') ?? '')
        if (many) {
          // Actualización por lote de la retrocarga: solo a quien sigue sin código (si el equipo lo anotó mientras, no se toca).
          const done: { contact_id: string }[] = []
          for (const id of many[1]!.split(',')) {
            const row = tables.leads.get(id)
            if (!row || (q.get('ad_code') === 'is.null' && row.ad_code)) continue
            tables.leads.set(id, { ...row, ...body })
            done.push({ contact_id: id })
          }
          return json(done)
        }
        const id = /^eq\.(.*)$/.exec(q.get('contact_id') ?? '')![1]!
        tables.leads.set(id, { ...tables.leads.get(id), ...body })
        return new Response(null, { status: 204 })
      }
    }
    return json({}, 404)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const run = (o: Parameters<typeof syncLeads>[0] = {}) => syncLeads({ pauseMs: 0, ...o })
const lead = (id: string) => tables.leads.get(id)!

describe('lectura de un contacto', () => {
  it('el celular son los últimos 10 dígitos sin importar el formato; sin número no hay celular', () => {
    expect(phone10Of(contact('c', '+57 300 111 0001'))).toBe('3001110001')
    expect(phone10Of(contact('c', '(300) 111-0001'))).toBe('3001110001')
    expect(phone10Of(contact('c', '3001110001'))).toBe('3001110001')
    expect(phone10Of(contact('c', '+1 (415) 555-0142'))).toBe('4155550142')
    expect(phone10Of(contact('c', '12345'))).toBeNull()
    expect(phone10Of(contact('c', null))).toBeNull()
  })
  it('el origen sale del atributo (llega como lista) o del ID del anuncio; sin nada es «Otro»', () => {
    expect(originOf(contact('c', null, ['AD112']))).toEqual({ origin: 'PC-AD112', adCode: 'PC-AD112', adTitle: null, label: 'AD112' })
    expect(originOf(contact('c', null, 'ad 121'))).toEqual({ origin: 'PC-AD121', adCode: 'PC-AD121', adTitle: null, label: 'ad 121' })
    expect(originOf(contact('c', null, [], 'PC-AD131'))).toEqual({ origin: 'PC-AD131', adCode: 'PC-AD131', adTitle: 'PC-AD131', label: null })
    expect(originOf(contact('c', null, ['Web']))).toEqual({ origin: 'Web', adCode: null, adTitle: null, label: 'Web' })
    expect(originOf(contact('c', null, ['Instagram']))).toEqual({ origin: 'Otro', adCode: null, adTitle: null, label: 'Instagram' })
    expect(originOf(contact('c', null))).toEqual({ origin: 'Otro', adCode: null, adTitle: null, label: null })
  })
  it('el flujo de Superchat escribe el origen solo: «Agregar» puede dejar varios valores (un código gana a «Web»; con dos códigos, el primero) y el título del anuncio de ID_ANUNCIO no se confunde con un código', () => {
    expect(originOf(contact('c', null, ['Web', 'AD112']))).toMatchObject({ origin: 'PC-AD112', adCode: 'PC-AD112' })
    expect(originOf(contact('c', null, ['AD112', 'AD131']))).toMatchObject({ origin: 'PC-AD112', adCode: 'PC-AD112' })
    // ID_ANUNCIO trae el TÍTULO del anuncio (el flujo lo traduce a «Origen del Lead»): ningún título real parece un código.
    for (const title of ['Parasail Cartagena · $130.000 p/p', 'Vuela sobre el mar · Cartagena $130.000', 'Parasail doble · Cartagena $150.000', 'Parasail atardecer · Cartagena $150.000', 'Parasail con drone · Cartagena $210.000', 'Parasail en pareja Cartagena · $210.000'])
      expect(originOf(contact('c', null, [], title)), title).toEqual({ origin: 'Otro', adCode: null, adTitle: title, label: null })
    // Mientras el flujo aún no escribe el origen, el cliente queda sin código y la siguiente lectura lo recoge.
    expect(originOf(contact('c', null, undefined, 'Vuela sobre el mar · Cartagena $130.000'))).toEqual({ origin: 'Otro', adCode: null, adTitle: 'Vuela sobre el mar · Cartagena $130.000', label: null })
  })
  it('el «Origen del Lead» tal cual (para las ventas que no son de un anuncio): opciones separadas por coma, sin repetir, limpio y corto', () => {
    expect(originLabelOf(contact('c', null, ['Web 2']))).toBe('Web 2')
    expect(originLabelOf(contact('c', null, ['Instagram', ' Linktree ', 'Instagram']))).toBe('Instagram, Linktree')
    expect(originLabelOf(contact('c', null, ['Web\n\t2']))).toBe('Web 2')
    expect(originLabelOf(contact('c', null, [{ id: 'co_1', value: 'Referido' }] as unknown as string[]))).toBe('Referido')
    expect(originLabelOf(contact('c', null, ['x'.repeat(200)]))).toHaveLength(120)
    expect(originLabelOf(contact('c', null, []))).toBeNull()
    expect(originLabelOf(contact('c', null))).toBeNull()
  })
  it('el origen solo mejora: un código manda, «Web» reemplaza a «Otro», y nunca se baja a «Otro»', () => {
    const none = { origin: 'Otro', ad_code: null }
    expect(improveOrigin(none, { origin: 'PC-AD112', adCode: 'PC-AD112' })).toEqual({ origin: 'PC-AD112', ad_code: 'PC-AD112' })
    expect(improveOrigin(none, { origin: 'Web', adCode: null })).toEqual({ origin: 'Web', ad_code: null })
    expect(improveOrigin({ origin: 'PC-AD112', ad_code: 'PC-AD112' }, { origin: 'PC-AD113', adCode: 'PC-AD113' })).toEqual({ origin: 'PC-AD113', ad_code: 'PC-AD113' })
    expect(improveOrigin({ origin: 'PC-AD112', ad_code: 'PC-AD112' }, { origin: 'Otro', adCode: null })).toEqual({ origin: 'PC-AD112', ad_code: 'PC-AD112' })
    expect(improveOrigin({ origin: 'Web', ad_code: null }, { origin: 'Otro', adCode: null })).toEqual({ origin: 'Web', ad_code: null })
  })
})

describe('avance', () => {
  it('primera corrida: lee la primera conversación aparte, avanza por las páginas y guarda SOLO los clientes de la línea de Parasail Cartagena', async () => {
    const s = await run()
    expect(s).toMatchObject({ pages: 2, seen: 6, ours: 4, saved: 4, done: true })
    expect([...tables.leads.keys()].sort()).toEqual(['ct_1', 'ct_2', 'ct_3', 'ct_4'])
    // De las otras marcas no se lee ni siquiera el contacto.
    expect(scCalls.some((c) => c.url.includes('ct_x'))).toBe(false)
    expect(scCalls.some((c) => c.url.includes('/conversations/cv_A/messages') || c.url.includes('/conversations/cv_D/messages'))).toBe(false)
    expect(tables.state.get('conversations_cursor')?.value).toBe('cv_E')
  })

  it('sin primera conversación configurada (SUPERCHAT_FIRST_CONVERSATION vacía), recorre la lista desde el inicio', async () => {
    vi.stubEnv('SUPERCHAT_FIRST_CONVERSATION', '')
    pages[''] = { results: [FIRST_CONVERSATION, 'cv_A', 'cv_B', 'cv_C', 'cv_D'], next: 'cur1' }
    const s = await run()
    expect(s).toMatchObject({ pages: 2, seen: 6, ours: 4, saved: 4, done: true })
    expect([...tables.leads.keys()].sort()).toEqual(['ct_1', 'ct_2', 'ct_3', 'ct_4'])
    expect(scCalls.some((c) => c.url.includes('/conversations?') && !c.url.includes('after='))).toBe(true)
  })

  it('guarda celular, llegada (primer mensaje del cliente) y código; el origen sin código queda «Otro»', async () => {
    await run()
    expect(lead('ct_1')).toMatchObject({ phone10: '3001110001', origin: 'PC-AD111', ad_code: 'PC-AD111', channel_id: MINE })
    expect(lead('ct_2')).toMatchObject({ phone10: '3001110002', ad_code: 'PC-AD112' })
    expect(lead('ct_3')).toMatchObject({ phone10: '3001110003', origin: 'Otro', ad_code: null })
    expect(lead('ct_4')).toMatchObject({ phone10: '3001110004', ad_code: 'PC-AD121' })
    // Llegada = el PRIMER mensaje entrante (los mensajes llegan sin orden): ct_2 escribió hace 250 min, no 200 ni el de la tienda a los 240.
    expect(Math.abs(Date.parse(lead('ct_2').arrived_at as string) - (Date.now() - 250 * 60_000))).toBeLessThan(5_000)
  })

  it('NO guarda datos personales: ni nombre, ni mensajes, ni correo, ni etiquetas', async () => {
    await run()
    const all = JSON.stringify([...tables.leads.values()])
    for (const secret of ['Nombre', 'Secreto', 'mensaje privado', 'Hola, quiero reservar', '@usuario', 'ct_x']) expect(all).not.toContain(secret)
    for (const row of tables.leads.values()) {
      expect(Object.keys(row).sort()).toEqual(['ad_code', 'ad_title', 'arrived_at', 'channel_id', 'code_inferred', 'contact_id', 'conversation_id', 'origin', 'origin_label', 'phone10', 'reviewed_at', 'stage'])
      expect(row.phone10 === null || /^\d{10}$/.test(row.phone10 as string)).toBe(true)
    }
  })

  it('es resumible y no repite: la segunda corrida parte del cursor y no trae nada nuevo', async () => {
    await run()
    scCalls = []
    const s = await run()
    expect(s).toMatchObject({ saved: 0, done: true })
    expect(scCalls.some((c) => c.url.includes('/conversations?') && c.url.includes('after=cv_E'))).toBe(true)
    expect(scCalls.some((c) => c.url.includes(FIRST_CONVERSATION))).toBe(false)
    expect(tables.leads.size).toBe(4)
  })

  it('un cliente con dos conversaciones queda en UN solo registro, con la llegada más temprana', async () => {
    chat('cv_E2', 'ct_2')
    messages.cv_E2 = [{ direction: 'inbound', created_at: iso(900) }]
    pages.cur1 = { results: ['cv_E', 'cv_E2'], next: null }
    pages.cv_E2 = { results: [], next: null }
    await run()
    expect(tables.leads.size).toBe(4)
    expect(Math.abs(Date.parse(lead('ct_2').arrived_at as string) - (Date.now() - 900 * 60_000))).toBeLessThan(5_000)
  })

  it('si la primera conversación no es de la línea de Parasail Cartagena, se salta sin guardar nada', async () => {
    conversations[FIRST_CONVERSATION]!.channel.id = OTHER
    const s = await run()
    expect(tables.leads.has('ct_1')).toBe(false)
    expect(s.ours).toBe(3)
  })

  it('un contacto que ya no existe (404) se omite y no traba la sincronización', async () => {
    delete contacts.ct_3
    const s = await run()
    expect(s.done).toBe(true)
    expect([...tables.leads.keys()].sort()).toEqual(['ct_1', 'ct_2', 'ct_4'])
    expect(tables.state.get('conversations_cursor')?.value).toBe('cv_E')
  })

  it('con el presupuesto de tiempo agotado no avanza, y la corrida siguiente sigue donde quedó', async () => {
    const first = await run({ budgetMs: 0 }) // 0 (no 1): con 1 ms, si el reloj no avanzó entre dos lecturas el avance sí corría una vez y la prueba fallaba al azar
    expect(first.pages).toBe(0)
    expect(first.done).toBe(false)
    expect(tables.leads.size).toBe(1) // solo la primera conversación, que se lee aparte
    expect(tables.state.get('conversations_cursor')?.value).toBe(FIRST_CONVERSATION)
    const second = await run()
    expect(second.done).toBe(true)
    expect(tables.leads.size).toBe(4)
  })
})

describe('título del anuncio (ID_ANUNCIO): para saber a qué anuncio le falta su rama en el flujo de Superchat', () => {
  const TITLE = 'Parasail atardecer · Cartagena $150.000'
  it('el título limpio se guarda con el cliente (sin saltos de línea, espacios sencillos, máx. 200) y un anuncio sin título queda en null', async () => {
    contacts.ct_3!.custom_attributes = [{ id: ATTR_AD_ID, value: `  Parasail\natardecer   ·\tCartagena $150.000\u0000 ` }]
    await run()
    expect(lead('ct_3')).toMatchObject({ ad_title: TITLE, ad_code: null, origin: 'Otro' })
    expect(lead('ct_1').ad_title).toBeNull()
    contacts.ct_3!.custom_attributes = [{ id: ATTR_AD_ID, value: 'x'.repeat(500) }]
    expect(originOf(contacts.ct_3!).adTitle).toHaveLength(200)
  })
  it('un título que llega tarde se recoge en el repaso y cuenta como cambio aunque el código no cambie; lo ya guardado no se borra', async () => {
    await run()
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    contacts.ct_3!.custom_attributes = [{ id: ATTR_AD_ID, value: TITLE }]
    const s = await run()
    expect(lead('ct_3')).toMatchObject({ ad_title: TITLE, ad_code: null })
    expect(s.changed).toBeGreaterThanOrEqual(1)
    // Si el equipo borra el atributo, el título que ya se sabía se conserva.
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    contacts.ct_3!.custom_attributes = []
    await run()
    expect(lead('ct_3').ad_title).toBe(TITLE)
  })
  it('el título nuevo reemplaza al anterior, y no se manda el título de nuevo cuando no cambió', async () => {
    contacts.ct_3!.custom_attributes = [{ id: ATTR_AD_ID, value: TITLE }]
    await run()
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    contacts.ct_3!.custom_attributes = [{ id: ATTR_AD_ID, value: 'Parasail doble · Cartagena $150.000' }]
    await run()
    expect(lead('ct_3').ad_title).toBe('Parasail doble · Cartagena $150.000')
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    dbBodies = []
    await run()
    const sent = dbBodies.filter((c) => c.call.startsWith('PATCH superchat_leads?contact_id=eq.ct_3'))
    expect(sent.length).toBeGreaterThan(0)
    for (const c of sent) expect(Object.keys(c.body as object)).not.toContain('ad_title')
  })
  it('si la base aún no tiene la columna (SQL sin aplicar), la sincronización sigue igual: guarda a los clientes sin título y sin fallar', async () => {
    noTitleColumn = true
    contacts.ct_3!.custom_attributes = [{ id: ATTR_AD_ID, value: TITLE }]
    const s = await run()
    expect(s).toMatchObject({ saved: 4, done: true })
    expect(tables.leads.size).toBe(4)
    for (const row of tables.leads.values()) expect(Object.keys(row)).not.toContain('ad_title')
    expect(tables.runs.at(-1)).toMatchObject({ ok: true })
    // El repaso también funciona sin la columna.
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    contacts.ct_3!.custom_attributes = [{ id: ATTR_ORIGIN, value: ['AD122'] }]
    await run()
    expect(lead('ct_3')).toMatchObject({ ad_code: 'PC-AD122' })
    expect(tables.runs.every((r) => r.ok === true)).toBe(true)
  })
  it('un fallo de la base que no es «falta la columna» no se confunde con ello: la corrida falla y se anota', async () => {
    dbFail = (table, method) => (table === 'superchat_leads' && method === 'GET' ? new Response(JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }), { status: 500 }) : null)
    await expect(run()).rejects.toMatchObject({ code: 'storage_error' })
    expect(tables.runs.at(-1)).toMatchObject({ ok: false })
  })
})

describe('etapa del funnel (etiquetas de la conversación): solo se guarda la etapa, nunca las etiquetas', () => {
  it('la etapa sale de las etiquetas de la conversación (la más avanzada) y las etiquetas no se guardan', async () => {
    conversations.cv_B!.labels = [{ name: 'Parasail' }, { name: 'Potencial' }]
    conversations.cv_C!.labels = [{ name: 'Basura' }]
    conversations[FIRST_CONVERSATION]!.labels = [{ name: 'Sin respuesta' }]
    await run()
    expect(lead('ct_2').stage).toBe('calientes')
    expect(lead('ct_3').stage).toBe('basura')
    expect(lead('ct_1').stage).toBe('frios')
    expect(lead('ct_4').stage).toBe('otros') // sin etiquetas
    const all = JSON.stringify([...tables.leads.values()])
    for (const label of ['Potencial', 'Parasail', 'Basura', 'Sin respuesta']) expect(all).not.toContain(label)
  })
  it('un cliente con dos conversaciones se queda con la etapa más avanzada', async () => {
    chat('cv_F', 'ct_2')
    messages.cv_F = [{ direction: 'inbound', created_at: iso(20) }]
    pages.cur1 = { results: ['cv_E', 'cv_F'], next: null }
    conversations.cv_B!.labels = [{ name: 'Potencial' }]
    conversations.cv_F!.labels = [{ name: 'Rechazada' }]
    await run()
    expect(lead('ct_2').stage).toBe('rechazada')
  })
  it('en el repaso la etapa se lee de la conversación del cliente y se corrige (incluso si bajan las etiquetas)', async () => {
    conversations.cv_C!.labels = [{ name: 'Seguimiento' }]
    await run()
    expect(lead('ct_3').stage).toBe('en_proceso')
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    scCalls = []
    conversations.cv_C!.labels = [{ name: 'Pago pendiente' }]
    const s = await run()
    expect(lead('ct_3').stage).toBe('calientes')
    expect(s.changed).toBeGreaterThanOrEqual(1)
    expect(scCalls.some((c) => c.url.endsWith('/conversations/cv_C') && c.method === 'GET')).toBe(true)
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    conversations.cv_C!.labels = []
    await run()
    expect(lead('ct_3').stage).toBe('otros')
  })
  it('una conversación que ya no existe no se puede leer: se conserva la etapa y la sincronización sigue sana', async () => {
    conversations.cv_C!.labels = [{ name: 'Potencial' }]
    await run()
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    delete conversations.cv_C
    const s = await run()
    expect(lead('ct_3').stage).toBe('calientes')
    expect(s.reviewed).toBeGreaterThan(0)
    expect(tables.runs.every((r) => r.ok === true)).toBe(true)
  })
  it('si la base aún no tiene la columna (SQL sin aplicar), sigue igual: sin guardar etapas y sin leer conversaciones en el repaso', async () => {
    noStageColumn = true
    conversations.cv_C!.labels = [{ name: 'Potencial' }]
    await run()
    for (const row of tables.leads.values()) expect(Object.keys(row)).not.toContain('stage')
    expect(tables.leads.size).toBe(4)
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    scCalls = []
    await run()
    expect(scCalls.some((c) => /\/conversations\/cv_[A-Z]$/.test(c.url))).toBe(false)
    expect(tables.runs.every((r) => r.ok === true)).toBe(true)
  })
  it('sin ninguna de las columnas nuevas también funciona', async () => {
    noTitleColumn = true
    noStageColumn = true
    noInferredColumn = true
    noLabelColumn = true
    const s = await run()
    expect(s).toMatchObject({ saved: 4, done: true })
    for (const row of tables.leads.values()) expect(Object.keys(row).sort()).toEqual(['ad_code', 'arrived_at', 'channel_id', 'contact_id', 'conversation_id', 'origin', 'phone10', 'reviewed_at'])
  })
})

describe('código por título: si el flujo no escribió el código, se deduce del título del anuncio', () => {
  const ATARDECER = '🌄 Parasail atardecer · Cartagena $150.000'
  const SOBRE_EL_MAR = '🌅 Vuela sobre el mar · Cartagena $130.000'
  const CODES = new Map([[titleKey(ATARDECER)!, 'PC-AD132'], [titleKey(SOBRE_EL_MAR)!, 'PC-AD112']])
  beforeEach(() => {
    titleCodes = [{ title_key: titleKey(ATARDECER)!, code: 'PC-AD132' }, { title_key: titleKey(SOBRE_EL_MAR)!, code: 'PC-AD112' }, { title_key: 'repetido entre dos anuncios', code: null },
      ...['111', '121', '131'].map((n) => ({ title_key: `parasail anuncio ${n}`, code: `PC-AD${n}` }))]
  })

  describe('la regla', () => {
    const none = { origin: 'Otro', ad_code: null }
    it('sin código y con un título conocido, se deduce y queda marcado', () => {
      expect(withTitleCode(none, { adCode: null }, false, ATARDECER, CODES)).toEqual({ origin: 'PC-AD132', ad_code: 'PC-AD132', code_inferred: true })
    })
    it('el título de Superchat sin emoji ni mayúsculas también coincide', () => {
      expect(withTitleCode(none, { adCode: null }, false, 'parasail ATARDECER · cartagena $150.000', CODES)).toMatchObject({ ad_code: 'PC-AD132', code_inferred: true })
    })
    it('un código anotado hoy por el equipo manda aunque el título diga otro anuncio, y desmarca lo deducido', () => {
      expect(withTitleCode({ origin: 'PC-AD131', ad_code: 'PC-AD131' }, { adCode: 'PC-AD131' }, true, ATARDECER, CODES)).toEqual({ origin: 'PC-AD131', ad_code: 'PC-AD131', code_inferred: false })
    })
    it('un código que ya había no se toca: ni uno anotado ni uno deducido', () => {
      expect(withTitleCode({ origin: 'PC-AD131', ad_code: 'PC-AD131' }, { adCode: null }, false, ATARDECER, CODES)).toEqual({ origin: 'PC-AD131', ad_code: 'PC-AD131', code_inferred: false })
      expect(withTitleCode({ origin: 'PC-AD132', ad_code: 'PC-AD132' }, { adCode: null }, true, ATARDECER, CODES)).toEqual({ origin: 'PC-AD132', ad_code: 'PC-AD132', code_inferred: true })
    })
    it('si el equipo anotó «Web», se respeta: no se deduce', () => {
      expect(withTitleCode({ origin: 'Web', ad_code: null }, { adCode: null }, false, ATARDECER, CODES)).toEqual({ origin: 'Web', ad_code: null, code_inferred: false })
    })
    it('título desconocido, repetido entre anuncios, vacío o sin mapa: nada', () => {
      for (const [title, codes] of [['⛵ Parasail doble · Cartagena $150.000', CODES], [null, CODES], ['', CODES], [ATARDECER, null], [ATARDECER, new Map<string, string>()]] as const)
        expect(withTitleCode(none, { adCode: null }, false, title, codes), String(title)).toEqual({ origin: 'Otro', ad_code: null, code_inferred: false })
    })
  })

  describe('solo los anuncios de la cuenta de Parasail Cartagena (el contacto de Superchat es uno para todas las marcas)', () => {
    const VOLAR = 'Reserva antes de que se agoten 🚨🚁'
    it('con el título de otra marca no cuenta, aunque su código (AD121) exista también en Parasail', async () => {
      contacts.ct_2 = contact('ct_2', '+57 300 111 0002', ['AD121'], VOLAR)
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', ['AD613', 'Web'])
      contacts.ct_4 = contact('ct_4', '3001110004', [], '🎉 Cartagena: tu celebración, en el aire')
      await run()
      expect(lead('ct_2')).toMatchObject({ origin: 'Otro', ad_code: null, ad_title: null, origin_label: null })
      expect(lead('ct_3')).toMatchObject({ origin: 'Web', ad_code: null, origin_label: 'Web' })
      expect(lead('ct_4')).toMatchObject({ origin: 'Otro', ad_code: null, ad_title: null })
      expect(lead('ct_1')).toMatchObject({ ad_code: 'PC-AD111' }) // el propio sigue
    })
    it('limpia a los que ya estaban guardados, sin esperar al repaso', async () => {
      const base = { conversation_id: 'cv_Z', channel_id: MINE, phone10: '3009990000', arrived_at: iso(600), code_inferred: false, reviewed_at: iso(1) }
      tables.leads.set('ct_v', { ...base, contact_id: 'ct_v', origin: 'PC-AD121', ad_code: 'PC-AD121', ad_title: VOLAR, origin_label: 'AD121' })
      tables.leads.set('ct_m', { ...base, contact_id: 'ct_m', origin: 'PC-AD121', ad_code: 'PC-AD121', ad_title: null, origin_label: 'AD121' })
      await run()
      expect(lead('ct_v')).toMatchObject({ origin: 'Otro', ad_code: null, ad_title: null, origin_label: null })
      expect(lead('ct_m')).toMatchObject({ ad_code: 'PC-AD121' }) // el que escogió el administrador no se toca
    })
    it('un anuncio propio que ya se sabía se conserva si después el contacto entra por el de otra marca', () => {
      const own = new Map<string, string | null>([[titleKey(ATARDECER)!, 'PC-AD132']])
      const prev = { origin: 'PC-AD132', ad_code: 'PC-AD132', ad_title: ATARDECER, origin_label: 'AD132' }
      const r = onlyOwnAds(own, prev, originOf(contact('c', null, ['AD121'], VOLAR)))
      expect(r.prev).toEqual(prev)
      expect(r.fresh).toEqual({ origin: 'Otro', adCode: null, adTitle: null, label: null })
    })
    it('sin la lista de anuncios (Meta sin conectar) no se descarta nada', () => {
      const f = originOf(contact('c', null, ['AD121'], VOLAR))
      expect(onlyOwnAds(new Map(), undefined, f).fresh).toBe(f)
    })
  })

  describe('al guardar a los clientes', () => {
    it('un cliente con título pero sin código queda con el código del anuncio, marcado como deducido; el título no se pierde', async () => {
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], ATARDECER)
      const s = await run()
      expect(s.titled).toBe(1)
      expect(lead('ct_3')).toMatchObject({ origin: 'PC-AD132', ad_code: 'PC-AD132', code_inferred: true, ad_title: ATARDECER })
    })

    it('los clientes con código del equipo quedan con code_inferred en false, aunque su título diga otro anuncio', async () => {
      contacts.ct_2 = contact('ct_2', '+57 300 111 0002', ['AD112'], ATARDECER)
      const s = await run()
      expect(s.titled).toBe(0)
      expect(lead('ct_2')).toMatchObject({ ad_code: 'PC-AD112', code_inferred: false })
      expect(lead('ct_1')).toMatchObject({ ad_code: 'PC-AD111', code_inferred: false })
    })

    it('un título que no corresponde a un único anuncio no deduce nada', async () => {
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], 'Repetido entre dos anuncios')
      const s = await run()
      expect(s.titled).toBe(0)
      expect(lead('ct_3')).toMatchObject({ origin: 'Otro', ad_code: null, code_inferred: false })
    })

    it('sin el mapa de títulos (aún no se leyó Meta), la sincronización sigue igual', async () => {
      titleCodes = []
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], ATARDECER)
      const s = await run()
      expect(s).toMatchObject({ saved: 4, done: true, titled: 0 })
      expect(lead('ct_3')).toMatchObject({ ad_code: null, code_inferred: false })
    })
  })

  describe('retrocarga: clientes ya guardados con título y sin código', () => {
    const seed = (id: string, extra: Record<string, unknown> = {}) =>
      tables.leads.set(id, { contact_id: id, conversation_id: `cv_${id}`, channel_id: MINE, phone10: '3009990000', arrived_at: iso(600), origin: 'Otro', ad_code: null, ad_title: ATARDECER, code_inferred: false, reviewed_at: iso(5), ...extra })

    it('les deduce el código de una vez, sin leer a Superchat los contactos ni los chats de esos clientes', async () => {
      seed('ct_old1')
      seed('ct_old2', { ad_title: SOBRE_EL_MAR })
      seed('ct_old3', { ad_title: '⛵ Parasail doble · Cartagena $150.000' })
      scCalls = []
      const s = await run()
      expect(s.titled).toBeGreaterThanOrEqual(2)
      expect(lead('ct_old1')).toMatchObject({ origin: 'PC-AD132', ad_code: 'PC-AD132', code_inferred: true })
      expect(lead('ct_old2')).toMatchObject({ origin: 'PC-AD112', ad_code: 'PC-AD112', code_inferred: true })
      expect(lead('ct_old3')).toMatchObject({ origin: 'Otro', ad_code: null, code_inferred: false })
      expect(scCalls.some((c) => c.url.includes('ct_old') || c.url.includes('cv_ct_old'))).toBe(false)
    })

    it('no toca a quien tiene código, a quien el equipo marcó como «Web» ni a quien ya se había deducido', async () => {
      seed('ct_team', { origin: 'PC-AD131', ad_code: 'PC-AD131' })
      seed('ct_web', { origin: 'Web' })
      seed('ct_done', { origin: 'PC-AD132', ad_code: 'PC-AD132', code_inferred: true })
      await run()
      expect(lead('ct_team')).toMatchObject({ origin: 'PC-AD131', ad_code: 'PC-AD131', code_inferred: false })
      expect(lead('ct_web')).toMatchObject({ origin: 'Web', ad_code: null, code_inferred: false })
      expect(lead('ct_done')).toMatchObject({ ad_code: 'PC-AD132', code_inferred: true })
    })

    it('es idempotente: la segunda corrida no vuelve a deducir', async () => {
      seed('ct_old1')
      const first = await run()
      expect(first.titled).toBeGreaterThanOrEqual(1)
      for (const l of tables.leads.values()) l.reviewed_at = iso(5)
      const second = await run()
      expect(second.titled).toBe(0)
      expect(lead('ct_old1')).toMatchObject({ ad_code: 'PC-AD132', code_inferred: true })
    })

    it('si el equipo anota el código mientras tanto, gana el equipo (la actualización solo toca a quien sigue sin código)', async () => {
      seed('ct_race')
      const real = globalThis.fetch
      vi.stubGlobal('fetch', async (input: string, init?: { method?: string; body?: string }) => {
        // Justo antes de la actualización por lote, el equipo anota un código.
        if (init?.method === 'PATCH' && String(input).includes('ad_code=is.null')) tables.leads.set('ct_race', { ...tables.leads.get('ct_race'), origin: 'PC-AD121', ad_code: 'PC-AD121' })
        return real(input as never, init as never)
      })
      await run()
      expect(lead('ct_race')).toMatchObject({ ad_code: 'PC-AD121', code_inferred: false })
    })
  })

  describe('en el repaso', () => {
    it('un cliente guardado sin código y con título recibe el código deducido', async () => {
      await run()
      for (const l of tables.leads.values()) l.reviewed_at = iso(180)
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], SOBRE_EL_MAR)
      tables.leads.set('ct_3', { ...lead('ct_3'), ad_title: null })
      await run()
      expect(lead('ct_3')).toMatchObject({ origin: 'PC-AD112', ad_code: 'PC-AD112', code_inferred: true })
    })

    it('cuando el equipo anota el código real, reemplaza al deducido y deja de estar marcado', async () => {
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], ATARDECER)
      await run()
      expect(lead('ct_3')).toMatchObject({ ad_code: 'PC-AD132', code_inferred: true })
      for (const l of tables.leads.values()) l.reviewed_at = iso(180)
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', ['AD131'], ATARDECER)
      await run()
      expect(lead('ct_3')).toMatchObject({ origin: 'PC-AD131', ad_code: 'PC-AD131', code_inferred: false })
    })

    it('si el equipo borra el atributo, el código deducido se conserva (nunca se baja a «Otro»)', async () => {
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], ATARDECER)
      await run()
      for (const l of tables.leads.values()) l.reviewed_at = iso(180)
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [])
      await run()
      expect(lead('ct_3')).toMatchObject({ ad_code: 'PC-AD132', code_inferred: true })
    })
  })

  describe('sin la actualización de la base', () => {
    it('sin la columna nueva ni la tabla, la sincronización sigue igual: no deduce y no guarda esa columna', async () => {
      noInferredColumn = true
      contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], ATARDECER)
      const s = await run()
      expect(s).toMatchObject({ saved: 4, done: true, titled: 0 })
      expect(lead('ct_3')).toMatchObject({ ad_code: null })
      for (const row of tables.leads.values()) expect(Object.keys(row)).not.toContain('code_inferred')
      expect(tables.runs.every((r) => r.ok === true)).toBe(true)
    })
  })

  it('el resumen de la corrida (lo que se guarda en el registro) trae cuántos se asignaron por título', async () => {
    contacts.ct_3 = contact('ct_3', '(300) 111-0003', [], ATARDECER)
    await run()
    expect(tables.runs[0]!.detail).toMatchObject({ titled: 1 })
  })
})

describe('repaso: el anuncio se anota tarde', () => {
  beforeEach(async () => {
    await run()
    // Los clientes recién guardados cuentan como leídos hace poco (no se releen): se envejecen para probar el repaso.
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    scCalls = []
  })
  it('un código anotado después de que el cliente escribió se recoge en la siguiente corrida', async () => {
    expect(lead('ct_3').ad_code).toBeNull()
    contacts.ct_3!.custom_attributes = [{ id: ATTR_ORIGIN, value: ['AD122'] }]
    const s = await run()
    expect(lead('ct_3')).toMatchObject({ origin: 'PC-AD122', ad_code: 'PC-AD122' })
    expect(s.changed).toBeGreaterThanOrEqual(1)
  })
  it('un código corregido por el equipo reemplaza al anterior; si borran el atributo, se conserva lo que ya se sabía', async () => {
    contacts.ct_2!.custom_attributes = [{ id: ATTR_ORIGIN, value: ['AD113'] }]
    await run()
    expect(lead('ct_2').ad_code).toBe('PC-AD113')
    contacts.ct_2!.custom_attributes = []
    await run()
    expect(lead('ct_2').ad_code).toBe('PC-AD113')
  })
  it('el «Origen del Lead» tal cual (Web 2, Instagram…) se guarda en el repaso, se corrige, y si borran el atributo se conserva', async () => {
    contacts.ct_3!.custom_attributes = [{ id: ATTR_ORIGIN, value: ['Web 2'] }]
    await run()
    expect(lead('ct_3')).toMatchObject({ origin: 'Web', ad_code: null, origin_label: 'Web 2' })
    contacts.ct_3!.custom_attributes = [{ id: ATTR_ORIGIN, value: ['Instagram', 'Linktree'] }]
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    await run()
    expect(lead('ct_3').origin_label).toBe('Instagram, Linktree')
    contacts.ct_3!.custom_attributes = []
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    await run()
    expect(lead('ct_3').origin_label).toBe('Instagram, Linktree')
  })
  it('un celular que aparece tarde se guarda y nunca se borra', async () => {
    contacts.ct_3!.handles = [{ type: 'phone', value: '+57 320 555 0000' }]
    await run()
    expect(lead('ct_3').phone10).toBe('3205550000')
    contacts.ct_3!.handles = []
    await run()
    expect(lead('ct_3').phone10).toBe('3205550000')
  })
  it('reparte el repaso: primero a quien lleva más tiempo sin repasar', async () => {
    tables.leads.get('ct_1')!.reviewed_at = iso(600)
    tables.leads.get('ct_2')!.reviewed_at = iso(10)
    await run({ maxReview: 1 })
    expect(scCalls.filter((c) => /\/contacts\/ct_/.test(c.url)).map((c) => c.url.split('/').pop())).toEqual(['ct_1'])
  })
  it('solo repasa a quienes llegaron en los últimos 45 días', async () => {
    tables.leads.get('ct_1')!.arrived_at = new Date(Date.now() - 60 * 86_400_000).toISOString()
    await run()
    expect(scCalls.some((c) => c.url.endsWith('/contacts/ct_1'))).toBe(false)
  })
  it('un contacto borrado en Superchat se marca como repasado (no se reintenta cada hora) y no rompe la corrida', async () => {
    delete contacts.ct_4
    tables.leads.get('ct_4')!.reviewed_at = null
    const s = await run()
    expect(s.review_error).toBeUndefined()
    expect(lead('ct_4').reviewed_at).not.toBeNull()
  })
  it('si el repaso falla, el avance ya guardado se conserva y la corrida cuenta como buena', async () => {
    scFail = (url) => (/\/contacts\/ct_/.test(url) ? new Response('{}', { status: 500 }) : null)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = await run()
    expect(s.review_error).toBe('superchat_error')
    expect(tables.runs.at(-1)).toMatchObject({ ok: true })
  })
})

describe('el número de la venta', () => {
  beforeEach(async () => {
    await run()
    for (const l of tables.leads.values()) l.reviewed_at = iso(180)
    scCalls = []
    dbUrls = []
  })
  const contactReads = () => scCalls.filter((c) => /\/contacts\/ct_/.test(c.url)).map((c) => c.url.split('/').pop())

  it('lee la conversación del celular de una venta reciente aunque el cliente haya escrito hace más de 45 días', async () => {
    tables.leads.get('ct_3')!.arrived_at = new Date(Date.now() - 100 * 86_400_000).toISOString()
    tables.bookings = [{ holder_phone: '+57 300 111 0003' }]
    contacts.ct_3!.custom_attributes = [{ id: ATTR_ORIGIN, value: ['AD122'] }] // el origen que quedó anotado al registrar la venta
    await run()
    // El de la venta se lee PRIMERO (antes que los recientes), una sola vez, y recoge el origen anotado.
    expect(contactReads()[0]).toBe('ct_3')
    expect(contactReads().filter((c) => c === 'ct_3')).toHaveLength(1)
    expect(lead('ct_3')).toMatchObject({ origin: 'PC-AD122', ad_code: 'PC-AD122' })
  })
  it('un cliente antiguo SIN venta reciente no se vuelve a leer', async () => {
    tables.leads.get('ct_3')!.arrived_at = new Date(Date.now() - 100 * 86_400_000).toISOString()
    await run()
    expect(contactReads()).not.toContain('ct_3')
  })
  it('solo cuentan las ventas por WhatsApp y llamada (la web ya se registra como «web») de los últimos 60 días', async () => {
    await run()
    const q = decodeURIComponent(dbUrls.find((u) => u.startsWith('GET bookings?'))!)
    expect(q).toContain('sale_channel=neq.web')
    expect(q).toContain('booking_status=in.(confirmed,rescheduled,reschedule_requested,completed)')
    const since = new URLSearchParams(q.split('?')[1]).get('created_at')!.replace('gte.', '')
    expect(Math.abs(Date.parse(since) - (Date.now() - 60 * 86_400_000))).toBeLessThan(60_000)
  })
  it('el celular de la venta se compara por sus últimos 10 dígitos, escrito como esté; los de menos de 10 dígitos se ignoran', async () => {
    tables.leads.get('ct_3')!.arrived_at = new Date(Date.now() - 100 * 86_400_000).toISOString()
    tables.leads.get('ct_4')!.arrived_at = new Date(Date.now() - 100 * 86_400_000).toISOString()
    tables.bookings = [{ holder_phone: '(300) 111 0003' }, { holder_phone: '+57 3001110003' }, { holder_phone: '12345' }, { holder_phone: null }, { holder_phone: '300-111-0004' }]
    await run()
    // Los dos de ventas van primero, cada uno UNA sola vez aunque su celular se repita o venga escrito distinto.
    expect(contactReads().slice(0, 2).sort()).toEqual(['ct_3', 'ct_4'])
    expect(new Set(contactReads()).size).toBe(contactReads().length)
    // Los celulares repetidos se piden a la base una sola vez.
    expect(decodeURIComponent(dbUrls.find((u) => u.includes('superchat_leads?phone10=in.'))!)).toMatch(/in\.\(3001110003,3001110004\)/)
  })
  it('no relee a quien se leyó hace menos de 20 minutos, ni siquiera si su celular es de una venta', async () => {
    tables.leads.get('ct_3')!.reviewed_at = iso(5)
    tables.bookings = [{ holder_phone: '3001110003' }]
    await run()
    expect(contactReads()).not.toContain('ct_3')
  })
  it('mientras la sincronización todavía se pone al día, solo repasa a los clientes de celulares de ventas', async () => {
    tables.state.set('conversations_cursor', { key: 'conversations_cursor', value: FIRST_CONVERSATION })
    pages[FIRST_CONVERSATION] = { results: ['cv_A', 'cv_D'], next: 'cur1' } // páginas de otras marcas: no leen contactos
    pages.cur1 = { results: ['cv_E'], next: null }
    tables.bookings = [{ holder_phone: '3001110003' }]
    const s = await run({ maxPages: 1 })
    expect(s.done).toBe(false)
    expect(contactReads()).toEqual(['ct_3']) // ct_1, ct_2 y ct_4 son recientes pero no de ventas: esperan a que se ponga al día
  })
  it('ya al día, repasa a los de las ventas primero y luego a los recientes', async () => {
    tables.bookings = [{ holder_phone: '3001110004' }]
    tables.leads.get('ct_4')!.reviewed_at = iso(30) // el más reciente de todos…
    await run({ maxReview: 2 })
    expect(contactReads()[0]).toBe('ct_4') // …pero va primero porque es el de una venta
    expect(contactReads()).toHaveLength(2)
  })
  it('sin ventas recientes no consulta a Superchat por ellas ni falla', async () => {
    tables.bookings = []
    const s = await run()
    expect(s.review_error).toBeUndefined()
  })
})

describe('solo lectura', () => {
  it('a Superchat solo se le hacen GET, con la llave en la cabecera (nunca en la URL ni en un log)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const info = vi.spyOn(console, 'log').mockImplementation(() => {})
    await run()
    expect(scCalls.length).toBeGreaterThan(5)
    expect(scCalls.every((c) => c.method === 'GET')).toBe(true)
    expect(scCalls.every((c) => c.headers['X-API-KEY'] === API_KEY)).toBe(true)
    expect(scCalls.some((c) => c.url.includes(API_KEY))).toBe(false)
    expect(JSON.stringify([spy.mock.calls, info.mock.calls])).not.toContain(API_KEY)
    // Y nunca se pide algo que envíe mensajes o cambie etiquetas/atributos.
    expect(scCalls.some((c) => /\/messages$/.test(new URL(c.url).pathname) && c.method !== 'GET')).toBe(false)
  })
})

describe('fallos', () => {
  it('sin llave o sin canal de Superchat: 503 y no se llama a nada', async () => {
    for (const k of ['SUPERCHAT_API_KEY', 'SUPERCHAT_CHANNEL_ID']) {
      vi.stubEnv(k, '')
      await expect(run()).rejects.toMatchObject({ status: 503, code: 'superchat_not_configured' })
      vi.stubEnv(k, k === 'SUPERCHAT_API_KEY' ? API_KEY : MINE)
    }
    expect(scCalls).toHaveLength(0)
    expect(tables.state.size).toBe(0)
  })
  it('si Superchat falla a mitad, la corrida se cae SIN avanzar el cursor (no se salta nada) y queda anotada; la siguiente reintenta', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    scFail = (url) => (url.endsWith('/contacts/ct_3') ? new Response('{}', { status: 500 }) : null)
    await expect(run()).rejects.toMatchObject({ status: 502, code: 'superchat_error' })
    expect(tables.state.get('conversations_cursor')?.value).toBe(FIRST_CONVERSATION)
    expect(tables.leads.has('ct_4')).toBe(false)
    expect(tables.runs.at(-1)).toMatchObject({ ok: false, detail: { error: 'superchat_error' } })
    expect(tables.state.get('running_since')?.value).toBe('') // el candado se suelta
    scFail = null
    const s = await run()
    expect(s.done).toBe(true)
    expect(tables.leads.size).toBe(4)
  })
  it('una llave rechazada por Superchat (401) se distingue de una falla cualquiera', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    scFail = () => new Response('{}', { status: 401 })
    await expect(run()).rejects.toMatchObject({ code: 'superchat_unauthorized' })
    expect(tables.runs.at(-1)).toMatchObject({ ok: false, detail: { error: 'superchat_unauthorized' } })
  })
  it('lo que queda anotado de una falla nunca incluye la llave ni lo que dijo Superchat', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    scFail = () => new Response(`{"message":"clave ${API_KEY} inválida"}`, { status: 403 })
    await expect(run()).rejects.toBeTruthy()
    expect(JSON.stringify(tables.runs)).not.toContain(API_KEY)
    expect(JSON.stringify(tables.runs)).not.toContain('inválida')
  })
  it('si aún no se aplicó la actualización de la base: 503 «migration_pending» y no se llama a Superchat', async () => {
    dbFail = () => new Response(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.superchat_sync_state'" }), { status: 404 })
    await expect(run()).rejects.toMatchObject({ status: 503, code: 'migration_pending' })
    expect(scCalls).toHaveLength(0)
  })
})

describe('una sola corrida a la vez', () => {
  it('si otra corrida empezó hace poco, esta no hace nada', async () => {
    tables.state.set('running_since', { key: 'running_since', value: new Date(Date.now() - 20_000).toISOString() })
    const s = await run()
    expect(s.skipped).toBe('busy')
    expect(scCalls).toHaveLength(0)
    expect(tables.runs).toHaveLength(0)
  })
  it('un candado viejo (corrida que murió) no bloquea', async () => {
    tables.state.set('running_since', { key: 'running_since', value: new Date(Date.now() - 5 * 60_000).toISOString() })
    const s = await run()
    expect(s.skipped).toBeUndefined()
    expect(s.done).toBe(true)
  })
  it('cada corrida buena queda registrada con sus conteos y suelta el candado', async () => {
    await run()
    expect(tables.runs).toHaveLength(1)
    expect(tables.runs[0]).toMatchObject({ ok: true, detail: { saved: 4, done: true } })
    expect(tables.runs[0]!.finished_at).toBeTruthy()
    expect(tables.state.get('running_since')?.value).toBe('')
  })
})
