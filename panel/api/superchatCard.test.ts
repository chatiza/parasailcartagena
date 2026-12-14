// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cardRemoveOldFields, cardTest, noteContent, runSuperchatCards } from './_lib/superchatCard.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Ficha del cliente en Superchat como NOTA INTERNA en su conversación de WhatsApp (canal de Parasail Cartagena): no toca los datos del contacto,
 * una sola nota por cliente (la nueva primero, después se borra la anterior) y nunca se pierde la ficha si algo falla.
 */

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
const CUST = 'c0000000-0000-4000-8000-000000000001'
const admin: Session = { token: 'jwt-admin', me: { id: 'u1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const CARD = '• Cliente: 1 compra ($460.000)\n• Próximo: Paddle nocturno, jue 19 nov 18:15, 4 personas, saldo $368.000'

let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let due: Record<string, unknown>[]
let enabled: boolean
let convs: Record<string, unknown[]>
let search: Record<string, { id: string }[]>
let noteStatus: number
let deleteStatus: number
let attrs: { id: string; name: string; type: string }[]
let stored: { summary_attr: string | null; link_attr: string | null }

beforeEach(() => {
  calls = []
  enabled = true
  noteStatus = 200
  deleteStatus = 200
  search = {}
  convs = { ct_ana: [{ id: 'cv_otra', status: 'open', channel: { id: 'mc_otra_marca', type: 'whats_app' } }, { id: 'cv_crab', status: 'done', channel: { id: 'mc_parasail', type: 'whats_app' } }] }
  due = [{ phone_key: '3001112233', phone: '+573001112233', name: 'Ana Ruiz', customer_id: CUST, contact_id: 'ct_ana', conversation_id: null, note_id: null, card: CARD, card_hash: 'a'.repeat(32) }]
  attrs = [{ id: 'cat_res', name: 'Parasail Cartagena · Resumen', type: 'text' }, { id: 'cat_link', name: 'Parasail Cartagena · Ficha', type: 'text' }, { id: 'cat_potencial', name: 'Potencial', type: 'single_select' }, { id: 'cat_impostor', name: 'Parasail Cartagena · Resumen', type: 'text' }]
  stored = { summary_attr: 'cat_res', link_attr: 'cat_link' }
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SITE_URL: 'https://parasailcartagena.com' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url: u, method, body })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.includes('/rest/v1/sc_card_settings?select=enabled')) return ok([{ enabled }])
    if (u.includes('/rest/v1/sc_card_settings?select=summary_attr')) return ok([stored])
    if (u.endsWith('/rpc/sc_cards_due')) return ok(due)
    if (u.endsWith('/rpc/sc_card_done') || u.endsWith('/rpc/sc_card_clear_attrs')) return new Response(null, { status: 204 })
    if (u.endsWith('/rpc/sc_card_preview')) return ok({ text: CARD, customer_id: CUST, phone: '+573001112233', name: 'Ana Ruiz', phone_key: '3001112233', hash: 'b'.repeat(32), contact_id: 'ct_ana', conversation_id: null, note_id: null })
    if (u.endsWith('/rpc/sc_card_summary')) return ok({ enabled: true })
    if (u.startsWith(`${SC}/contacts/search`)) return ok({ results: search[(body as { query: { value: { value: string }[] } }).query.value[0]!.value] ?? [] })
    const cv = /\/contacts\/(ct_[a-z]+)\/conversations/.exec(u)
    if (cv) return ok({ results: convs[cv[1]!] ?? [] })
    if (/\/conversations\/[a-z_]+\/notes$/.test(u) && method === 'POST') return noteStatus === 200 ? ok({ id: `no_nueva${calls.length}` }) : ok({}, noteStatus)
    if (/\/conversations\/[a-z_]+\/notes\/[a-z_0-9]+$/.test(u) && method === 'DELETE') return new Response(null, { status: deleteStatus })
    if (u.startsWith(`${SC}/custom-attributes`) && method === 'GET') return ok({ results: attrs.map((a) => ({ ...a, resource: 'contact' })) })
    if (u.startsWith(`${SC}/custom-attributes/`) && method === 'DELETE') return new Response(null, { status: 204 })
    return ok({}, 404)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const doneBody = () => calls.find((c) => c.url.endsWith('/rpc/sc_card_done'))!.body
const posted = () => calls.filter((c) => c.method === 'POST' && c.url.includes('/notes'))
const deleted = () => calls.filter((c) => c.method === 'DELETE').map((c) => c.url)

describe('La nota de la ficha', () => {
  it('título, una línea por dato y el enlace a la ficha del panel', () => {
    expect(noteContent(CARD, CUST)).toBe(`🪂 Ficha Parasail Cartagena (se actualiza sola)\n${CARD}\nVer ficha completa: https://parasailcartagena.com/admin#/admin/clientes/${CUST}`)
    vi.stubEnv('SITE_URL', '')
    vi.stubEnv('VITE_SITE_URL', '')
    expect(noteContent(CARD, CUST)).toBe(`🪂 Ficha Parasail Cartagena (se actualiza sola)\n${CARD}`)
  })
})

describe('La tarea de cada 5 minutos', () => {
  it('escribe la nota en la conversación de Parasail Cartagena (no en la de otra marca) y NO toca los datos del contacto', async () => {
    expect(await runSuperchatCards()).toEqual({ written: 1, checked: 1 })
    expect(posted()).toEqual([expect.objectContaining({ url: `${SC}/conversations/cv_crab/notes`, body: { content: noteContent(CARD, CUST) } })])
    expect(calls.some((c) => c.method === 'PATCH' || (c.url.includes('/contacts/ct_ana') && c.method !== 'GET'))).toBe(false)
    expect(doneBody()).toEqual({ p_key: '3001112233', p_contact: 'ct_ana', p_hash: 'a'.repeat(32), p_status: 'ok', p_error: null, p_conversation: 'cv_crab', p_note: expect.stringMatching(/^no_nueva/) })
  })

  it('cuando cambia: primero la nota nueva y después borra la anterior (queda una sola)', async () => {
    due = [{ ...due[0], conversation_id: 'cv_crab', note_id: 'no_vieja' }]
    expect(await runSuperchatCards()).toEqual({ written: 1, checked: 1 })
    const order = calls.filter((c) => c.url.includes('/notes')).map((c) => c.method)
    expect(order).toEqual(['POST', 'DELETE'])
    expect(deleted()).toEqual([`${SC}/conversations/cv_crab/notes/no_vieja`])
  })

  it('si la nota nueva no sale, la anterior se queda (nunca se pierde la ficha)', async () => {
    due = [{ ...due[0], conversation_id: 'cv_crab', note_id: 'no_vieja' }]
    noteStatus = 500
    expect(await runSuperchatCards()).toEqual({ written: 0, checked: 1 })
    expect(deleted()).toEqual([])
    expect(doneBody()).toMatchObject({ p_status: 'error', p_error: 'http_500', p_note: null })
  })

  it('si no se puede borrar la anterior, igual queda escrita la nueva', async () => {
    due = [{ ...due[0], conversation_id: 'cv_crab', note_id: 'no_vieja' }]
    deleteStatus = 500
    expect(await runSuperchatCards()).toEqual({ written: 1, checked: 1 })
    expect(doneBody()).toMatchObject({ p_status: 'ok' })
  })

  it('sin contacto conocido: lo busca por celular (también con +57); sin contacto o sin conversación de Parasail Cartagena, queda «sin contacto»', async () => {
    due = [{ ...due[0], contact_id: null, phone: '3001112233' }]
    expect(await runSuperchatCards()).toEqual({ written: 0, checked: 1 })
    expect(calls.filter((c) => c.url.startsWith(`${SC}/contacts/search`)).map((c) => (c.body as { query: { value: { value: string }[] } }).query.value[0]!.value)).toEqual(['+3001112233', '+573001112233'])
    expect(doneBody()).toMatchObject({ p_status: 'no_contact', p_contact: null })
    calls = []
    search['+573001112233'] = [{ id: 'ct_ana' }]
    convs.ct_ana = [{ id: 'cv_otra', status: 'open', channel: { id: 'mc_otra_marca' } }]
    expect(await runSuperchatCards()).toEqual({ written: 0, checked: 1 })
    expect(doneBody()).toMatchObject({ p_status: 'no_contact', p_contact: 'ct_ana' })
    expect(posted()).toHaveLength(0)
  })

  it('lo encuentra por celular y escribe la nota', async () => {
    due = [{ ...due[0], contact_id: null }]
    search['+573001112233'] = [{ id: 'ct_ana' }]
    expect(await runSuperchatCards()).toEqual({ written: 1, checked: 1 })
    expect(doneBody()).toMatchObject({ p_status: 'ok', p_contact: 'ct_ana', p_conversation: 'cv_crab' })
  })

  it('si Superchat pide calma (429), para y sigue en la próxima vuelta', async () => {
    noteStatus = 429
    expect(await runSuperchatCards()).toEqual({ written: 0, checked: 0, stopped: 'busy' })
    expect(calls.some((c) => c.url.endsWith('/rpc/sc_card_done'))).toBe(false)
  })

  it('apagada (o sin Superchat): no hace nada', async () => {
    enabled = false
    expect(await runSuperchatCards()).toEqual({ written: 0, checked: 0, stopped: 'off' })
    vi.stubEnv('SUPERCHAT_API_KEY', '')
    expect(await runSuperchatCards()).toEqual({ written: 0, checked: 0, stopped: 'off' })
    expect(calls.some((c) => c.url.startsWith(SC))).toBe(false)
  })
})

describe('Ajustes', () => {
  it('«Quitar los campos viejos» borra SOLO los dos que se crearon (id guardado y nombre exacto) y los olvida', async () => {
    const r = await (await cardRemoveOldFields(admin)).json()
    expect(r).toEqual({ ok: true, removed: 2 })
    expect(deleted().sort()).toEqual([`${SC}/custom-attributes/cat_link`, `${SC}/custom-attributes/cat_res`])
    expect(calls.some((c) => c.url.endsWith('/rpc/sc_card_clear_attrs'))).toBe(true)
  })

  it('un campo con ese id pero otro nombre no se toca', async () => {
    attrs = attrs.map((a) => (a.id === 'cat_link' ? { ...a, name: 'Otra marca · Ficha' } : a))
    expect(await (await cardRemoveOldFields(admin)).json()).toEqual({ ok: true, removed: 1 })
    expect(deleted()).toEqual([`${SC}/custom-attributes/cat_res`])
  })

  it('«Probar» escribe la nota de un cliente real y devuelve el texto', async () => {
    const r = await (await cardTest(admin, { phone: '300 111 2233' })).json()
    expect(r).toMatchObject({ status: 'ok', contact_id: 'ct_ana', conversation_id: 'cv_crab', note: noteContent(CARD, CUST) })
    expect(calls.find((c) => c.url.endsWith('/rpc/sc_card_preview'))!.body).toEqual({ p_phone: '300 111 2233' })
  })

  it('solo el administrador', async () => {
    const advisor = { ...admin, me: { ...admin.me, role: 'advisor' } } as Session
    await expect(cardRemoveOldFields(advisor)).rejects.toMatchObject({ status: 403 })
    await expect(cardTest(advisor, { phone: '3001112233' })).rejects.toMatchObject({ status: 403 })
  })
})
