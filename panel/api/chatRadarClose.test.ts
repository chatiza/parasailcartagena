// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatRadarDismiss, chatRadarLabels, chatRadarSetLabel } from './_lib/admin/chatRadar.js'
import { closeConversation } from './_lib/superchat.js'
import { ApiError } from './_lib/http.js'
import type { Session } from './_lib/admin/session.js'

/**
 * RADAR DE CHATS · «Ya no importa» cierra la conversación en Superchat, le quita todas las etiquetas y le deja solo la de «No compró».
 * Lo que se informa es lo que se LEE en Superchat después del cambio. Las conversaciones de otras marcas (workspace compartido) no se tocan.
 */

const SB = 'https://sb.test'
const SC = 'https://api.superchat.com/v1.0'
const ID = '11111111-1111-4111-8111-111111111111'
const admin = { token: 'jwt-admin', me: { id: 'u1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const advisor = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session

let calls: { url: string; method: string; body?: Record<string, unknown>; auth?: string }[]
let conv: { status: string; labels: { id: string }[]; channel: { id: string } }
let patchMode: 'replace' | 'add' | 'fail'
let setting: { lost_label_id: string | null; lost_label_name: string | null }

beforeEach(() => {
  calls = []
  patchMode = 'replace'
  setting = { lost_label_id: 'la_NoCompro', lost_label_name: '❌ No compró' }
  conv = { status: 'open', labels: [{ id: 'la_Velero' }, { id: 'la_Potencial' }], channel: { id: 'mc_parasail' } }
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_EXTRA_CHANNEL_IDS: 'mc_ig' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url: u, method: init.method ?? 'GET', body, auth: init.headers?.authorization })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rpc/chat_radar_dismiss')) return ok({ ok: true, conversation_id: 'cv_ana', channel_id: 'mc_parasail' })
    if (u.endsWith('/rpc/chat_radar_settings_get')) return ok(setting)
    if (u.endsWith('/rpc/chat_radar_set_label')) return ok({ lost_label_id: body.p_label, lost_label_name: body.p_name })
    if (u.endsWith('/rpc/chat_radar_closed')) return new Response(null, { status: 204 })
    if (u.includes('/rest/v1/integration_log')) return new Response(null, { status: 201 })
    if (u === `${SC}/conversations/cv_ana` && (init.method ?? 'GET') === 'GET') return ok({ id: 'cv_ana', ...conv })
    if (u === `${SC}/conversations/cv_ana` && init.method === 'PATCH') {
      if (patchMode === 'fail') return ok({ errors: [{ title: 'x' }] }, 422)
      conv.status = body.status
      conv.labels = patchMode === 'replace' ? body.labels.map((id: string) => ({ id })) : [...conv.labels, ...body.labels.map((id: string) => ({ id }))]
      return ok({ id: 'cv_ana' })
    }
    if (u.startsWith(`${SC}/labels`)) {
      if (u.includes('after=')) return ok({ results: [{ id: 'la_NoCompro', name: '❌ No compró', color: '#9D1012', folder_id: 'la_FolderCrab' }], pagination: { next_cursor: null } })
      return ok({ results: [{ id: 'la_Velero', name: 'Velero', folder_id: 'la_FolderCrab' }, { id: 'la_Otra', name: 'Confirmada', folder_id: 'la_FolderOtra' }], pagination: { next_cursor: 'la_Otra' } })
    }
    return ok({}, 404)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const patchCall = () => calls.find((c) => c.method === 'PATCH' && c.url.startsWith(SC))

describe('«Ya no importa»', () => {
  it('cierra la conversación, le quita todas las etiquetas y le deja solo la de «No compró»', async () => {
    const r = (await (await chatRadarDismiss(advisor, { id: ID })).json()) as Record<string, unknown>
    // La base decide si es suyo (con la sesión de quien lo pide).
    expect(calls.find((c) => c.url.endsWith('/rpc/chat_radar_dismiss'))).toMatchObject({ body: { p_id: ID }, auth: 'Bearer jwt-asesor' })
    expect(patchCall()!.body).toEqual({ status: 'done', labels: ['la_NoCompro'] })
    expect(conv).toMatchObject({ status: 'done', labels: [{ id: 'la_NoCompro' }] })
    expect(r).toMatchObject({ ok: true, closed: true, labels_cleared: true, label_name: '❌ No compró', error: null })
    expect(calls.find((c) => c.url.endsWith('/rpc/chat_radar_closed'))!.body).toMatchObject({ p_id: ID, p_closed: true, p_result: 'Cerrada en Superchat · solo con «❌ No compró»' })
  })

  it('sin etiqueta elegida, la deja sin etiquetas', async () => {
    setting = { lost_label_id: null, lost_label_name: null }
    const r = (await (await chatRadarDismiss(admin, { id: ID })).json()) as Record<string, unknown>
    expect(patchCall()!.body).toEqual({ status: 'done', labels: [] })
    expect(r).toMatchObject({ closed: true, labels_cleared: true, label_name: null })
  })

  it('dice la verdad si Superchat no quitó las etiquetas (lo que se lee después, no lo que se pidió) y lo anota', async () => {
    patchMode = 'add'
    const r = (await (await chatRadarDismiss(admin, { id: ID })).json()) as Record<string, unknown>
    expect(r).toMatchObject({ closed: true, labels_cleared: false })
    expect(r.result).toBe('Cerrada en Superchat · quedaron 3 etiquetas')
    expect(calls.some((c) => c.url.includes('/rest/v1/integration_log'))).toBe(true)
  })

  it('si Superchat rechaza el cambio, sale del radar pero lo dice', async () => {
    patchMode = 'fail'
    const r = (await (await chatRadarDismiss(admin, { id: ID })).json()) as Record<string, unknown>
    expect(r).toMatchObject({ closed: false, labels_cleared: false, error: 'http_422' })
    expect(conv.status).toBe('open')
  })

  it('una conversación de otra marca (workspace compartido) no se toca', async () => {
    conv.channel.id = 'mc_otra_marca'
    const r = await closeConversation('cv_ana', ['la_NoCompro'], ['mc_parasail'])
    expect(r).toMatchObject({ closed: false, error: 'other_channel' })
    expect(patchCall()).toBeUndefined()
  })

  it('un id inválido no llega a la base', async () => {
    await expect(chatRadarDismiss(admin, { id: 'x' })).rejects.toBeInstanceOf(ApiError)
    expect(calls).toHaveLength(0)
  })
})

describe('la etiqueta de «No compró»', () => {
  it('lista las etiquetas de Superchat por carpeta (todas las páginas), solo para el administrador', async () => {
    const r = (await (await chatRadarLabels(admin)).json()) as { current: unknown; folders: { folder_id: string; labels: { name: string }[] }[] }
    expect(r.folders.map((f) => [f.folder_id, f.labels.map((l) => l.name)])).toEqual([['la_FolderCrab', ['Velero', '❌ No compró']], ['la_FolderOtra', ['Confirmada']]])
    expect(r.current).toEqual(setting)
    await expect(chatRadarLabels(advisor)).rejects.toMatchObject({ status: 403 })
  })

  it('guarda solo una etiqueta que existe en Superchat, con su nombre', async () => {
    const r = (await (await chatRadarSetLabel(admin, { label_id: 'la_NoCompro' })).json()) as Record<string, unknown>
    expect(r).toEqual({ lost_label_id: 'la_NoCompro', lost_label_name: '❌ No compró' })
    await expect(chatRadarSetLabel(admin, { label_id: 'la_NoExiste' })).rejects.toMatchObject({ code: 'label_not_found' })
    await expect(chatRadarSetLabel(admin, { label_id: 'nope' })).rejects.toMatchObject({ code: 'invalid_label' })
    await expect(chatRadarSetLabel(advisor, { label_id: 'la_NoCompro' })).rejects.toMatchObject({ status: 403 })
  })
})
