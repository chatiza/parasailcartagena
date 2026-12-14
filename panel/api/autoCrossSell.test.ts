import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoCampaignName, rebuyExtras, runAutoCrossSell, runAutoRebuy, usesReferralCode } from './_lib/autoCrossSell.js'

/** Venta cruzada automática: la tarea diaria arma la campaña del día con las reglas de Campañas y una sola vez por día y por viaje. */

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
// 19 nov 2026, 11:00 a. m. en Colombia (16:00 UTC).
const NOW = new Date('2026-11-19T16:00:00Z')
type Call = { method: string; path: string; body?: unknown }

const TEMPLATE = {
  id: 'tn_cruzada', name: 'otra_experiencia', status: 'approved',
  content: { category: 'marketing', body: 'Hola {{1}}, ¿qué tal tu {{2}}? Aún te queda isla: mira nuestras otras experiencias.', variables: [{ position: 1 }, { position: 2 }], buttons: [] },
}
const contact = (over: Record<string, unknown>) => ({
  id: 'k1', phone: '+573200000001', name: 'Eva Ruiz', city: '', city_key: '', arrival_date: '2026-11-18', departure_date: '2026-11-22', client_type: '', contact_status: '',
  tags: ['Directorio', 'Ya compró'], extra: { 'Última experiencia': 'Cabalgata' }, consent: 'yes', import_id: null, last_campaign_at: null, ...over,
})

let calls: Call[]
let settings: Record<string, unknown>
let claimed: boolean
let cands: unknown[]
let contacts: unknown[]
let recipientsFail: boolean
let templateStatus: number
/** Recompra (Paso 9): sus ajustes, quiénes cumplen y si se pidieron los códigos de referido. */
let rebuy: Record<string, unknown>
let rebuyCands: Record<string, unknown>[]
let codesPrepared: boolean
const REBUY_TEMPLATE = {
  id: 'tn_vuelve', name: 'te_extranamos', status: 'approved',
  content: { category: 'marketing', body: 'Hola {{1}}, hace un año viniste en {{2}} a la {{3}}. Tu código: {{4}}', variables: [{ position: 1 }, { position: 2 }, { position: 3 }, { position: 4 }], buttons: [] },
}

beforeEach(() => {
  calls = []
  claimed = true
  recipientsFail = false
  templateStatus = 200
  settings = {
    enabled: true, template_id: 'tn_cruzada', template_name: 'otra_experiencia', template_category: 'marketing', template_body: TEMPLATE.content.body,
    mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'extra:Última experiencia', fallback: 'experiencia' }],
    send_hour: 10, days_after: 1, consent: 'yes', last_run_on: '2026-11-18', last_result: null,
  }
  cands = [
    { phone: '+573200000001', phone_key: '3200000001', trip_from: '2026-11-18', name: 'Eva Ruiz' },
    { phone: '+573200000005', phone_key: '3200000005', trip_from: '2026-11-18', name: 'Rita Mar' },
  ]
  contacts = [contact({}), contact({ id: 'k5', phone: '+573200000005', name: 'Rita Mar', consent: 'unknown' })]
  codesPrepared = false
  rebuy = {
    enabled: true, template_id: 'tn_vuelve', template_name: 'te_extranamos', template_category: 'marketing', template_body: REBUY_TEMPLATE.content.body,
    mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'extra:Mes del viaje' }, { position: 3, source: 'extra:Experiencia del viaje' }, { position: 4, source: 'extra:Código de referido' }],
    send_hour: 10, lead_days: 45, consent: 'yes', last_run_on: '2026-11-18', last_result: null,
  }
  rebuyCands = [{ phone: '+573200000001', phone_key: '3200000001', trip_from: '2026-01-03', name: 'Eva Ruiz', plan: 'Cabalgata', trip_month: 'enero', referral_code: null }]
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    const ok = (v: unknown, status = 200) => new Response(v === null ? null : JSON.stringify(v), { status })
    if (url.startsWith(`${SC}/templates/`)) return templateStatus === 200 ? ok(url.includes('tn_vuelve') ? REBUY_TEMPLATE : TEMPLATE) : ok({}, templateStatus)
    const u = new URL(url)
    const path = decodeURIComponent(u.pathname.replace('/rest/v1/', '') + u.search)
    calls.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined })
    if (path.startsWith('auto_cross_sell?select=')) return ok([settings])
    if (path.startsWith('auto_rebuy?select=')) return ok([rebuy])
    if (method === 'PATCH' && path.startsWith('auto_rebuy?singleton=eq.true&enabled=eq.true')) return ok([rebuy])
    if (method === 'PATCH' && path.startsWith('auto_rebuy?')) return ok(null, 204)
    if (path === 'rpc/auto_rebuy_candidates') return ok(rebuyCands)
    if (path === 'rpc/auto_rebuy_prepare_codes') {
      codesPrepared = true
      rebuyCands = rebuyCands.map((c) => ({ ...c, referral_code: c.referral_code ?? 'ANA7KX' }))
      return ok(1)
    }
    if (method === 'POST' && path === 'auto_rebuy_sent') return ok(null, 201)
    if (method === 'PATCH' && path.startsWith('auto_cross_sell?singleton=eq.true&enabled=eq.true')) return ok(claimed ? [settings] : [])
    if (method === 'PATCH' && path.startsWith('auto_cross_sell?')) return ok(null, 204)
    if (path === 'rpc/auto_cross_sell_candidates') return ok(cands)
    if (path.startsWith('campaign_contacts?')) return ok(contacts)
    if (path.startsWith('campaign_optouts?')) return ok([])
    if (path === 'rpc/campaign_buyer_phones') return ok([])
    if (path.startsWith('campaign_recipients?')) return ok([])
    if (path.startsWith('campaign_settings?')) return ok([{ min_days_between: 7 }])
    if (method === 'POST' && path === 'campaigns') return ok([{ id: 'camp-1' }], 201)
    if (method === 'POST' && path === 'campaign_recipients') return recipientsFail ? ok({ message: 'boom' }, 500) : ok(null, 201)
    if (method === 'POST' && path === 'auto_cross_sell_sent') return ok(null, 201)
    if (path.startsWith('campaigns?id=eq.camp-1')) return ok(null, 204)
    if (path === 'integration_log') return ok(null, 201)
    return ok({}, 404)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const made = (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path)

describe('venta cruzada automática', () => {
  it('apagada no hace nada', async () => {
    settings.enabled = false
    expect(await runAutoCrossSell({ now: NOW })).toEqual({ skipped: 'off' })
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  it('antes de su hora espera', async () => {
    settings.send_hour = 12
    expect(await runAutoCrossSell({ now: NOW })).toEqual({ skipped: 'early' })
  })

  it('una vez al día: si ya se armó hoy, no repite', async () => {
    settings.last_run_on = '2026-11-19'
    expect(await runAutoCrossSell({ now: NOW })).toEqual({ skipped: 'done_today' })
  })

  it('arma la campaña del día con las reglas de Campañas y anota a quién le escribió (una vez por viaje)', async () => {
    const r = await runAutoCrossSell({ now: NOW })
    expect(r).toMatchObject({ day: '2026-11-19', candidates: 2, eligible: 1, campaign_id: 'camp-1', excluded: expect.objectContaining({ no_consent: 1 }) })
    // El día se reclama en la base antes de armar (dos corridas a la vez no arman dos campañas).
    const claim = calls.find((c) => c.method === 'PATCH' && c.path.startsWith('auto_cross_sell?singleton=eq.true&enabled=eq.true'))!
    expect(claim.path).toContain('or=(last_run_on.is.null,last_run_on.lt.2026-11-19)')
    expect(claim.body).toEqual({ last_run_on: '2026-11-19' })
    const camp = made('POST', 'campaigns')[0]!.body as Record<string, unknown>
    expect(camp).toMatchObject({ name: 'Venta cruzada automática · 19 de noviembre', template_id: 'tn_cruzada', total: 1, filters: { auto: 'cross_sell', days_after: 1, consent: 'yes' } })
    expect(made('POST', 'campaign_recipients')[0]!.body).toEqual([{ campaign_id: 'camp-1', contact_id: 'k1', phone: '+573200000001', name: 'Eva Ruiz', variables: ['Eva', 'Cabalgata'] }])
    expect(made('POST', 'auto_cross_sell_sent')[0]!.body).toEqual([{ phone_key: '3200000001', trip_from: '2026-11-18', campaign_id: 'camp-1' }])
    expect(calls.find((c) => c.method === 'PATCH' && c.path.startsWith('campaigns?id=eq.camp-1'))?.body).toMatchObject({ status: 'sending', paused_reason: null })
    const last = calls.filter((c) => c.method === 'PATCH' && c.path === 'auto_cross_sell?singleton=eq.true').at(-1)!.body as { last_result: Record<string, unknown> }
    expect(last.last_result).toMatchObject({ eligible: 1, candidates: 2, campaign_id: 'camp-1' })
  })

  it('con «también sin dato» entra quien no tiene la autorización registrada', async () => {
    settings.consent = 'yes_unknown'
    const r = await runAutoCrossSell({ now: NOW })
    expect(r).toMatchObject({ eligible: 2 })
  })

  it('si otra corrida ya reclamó el día, no arma nada', async () => {
    claimed = false
    expect(await runAutoCrossSell({ now: NOW })).toEqual({ skipped: 'done_today' })
    expect(made('POST', 'campaigns')).toEqual([])
  })

  it('sin nadie que cumpla, no crea campaña (y lo deja dicho)', async () => {
    cands = []
    expect(await runAutoCrossSell({ now: NOW })).toMatchObject({ candidates: 0, eligible: 0 })
    expect(made('POST', 'campaigns')).toEqual([])
  })

  it('una plantilla que ya no existe: no arma y lo registra', async () => {
    templateStatus = 404
    expect(await runAutoCrossSell({ now: NOW })).toMatchObject({ eligible: 0, error: 'template_not_found' })
    expect(made('POST', 'campaigns')).toEqual([])
    expect(made('POST', 'integration_log').length).toBe(1)
  })

  it('si falla al guardar la lista, borra la campaña a medias', async () => {
    recipientsFail = true
    expect(await runAutoCrossSell({ now: NOW })).toMatchObject({ error: 'storage_error' })
    expect(made('DELETE', 'campaigns?id=eq.camp-1').length).toBe(1)
    expect(made('POST', 'auto_cross_sell_sent')).toEqual([])
  })

  it('«Armar la de hoy ahora» no espera la hora (y tampoco repite: los de hoy ya están anotados)', async () => {
    settings.send_hour = 20
    settings.last_run_on = '2026-11-19'
    const r = await runAutoCrossSell({ now: NOW, force: true })
    expect(r).toMatchObject({ eligible: 1 })
    const claim = calls.find((c) => c.method === 'PATCH' && c.path.startsWith('auto_cross_sell?singleton=eq.true&enabled=eq.true'))!
    expect(claim.path).not.toContain('last_run_on')
  })

  it('nombre de la campaña del día', () => {
    expect(autoCampaignName('2026-12-24')).toBe('Venta cruzada automática · 24 de diciembre')
  })
})

describe('recompra automática (Paso 9)', () => {
  it('arma la del día con los que viajaron hace un año: el mes, lo que hizo y su código de referido (que se crea antes)', async () => {
    const r = await runAutoRebuy({ now: NOW })
    expect(r).toMatchObject({ day: '2026-11-19', candidates: 1, eligible: 1, campaign_id: 'camp-1' })
    expect(calls.find((c) => c.path === 'rpc/auto_rebuy_candidates')!.body).toEqual({ p_lead_days: 45 })
    // El código de referido se crea ANTES de armar la lista (así nadie queda fuera por no tener código).
    expect(codesPrepared).toBe(true)
    const prep = calls.findIndex((c) => c.path === 'rpc/auto_rebuy_prepare_codes')
    expect(prep).toBeGreaterThanOrEqual(0)
    expect(prep).toBeLessThan(calls.findIndex((c) => c.path === 'rpc/auto_rebuy_candidates'))
    expect(made('POST', 'campaigns')[0]!.body).toMatchObject({ name: 'Recompra automática · 19 de noviembre', template_id: 'tn_vuelve', filters: { auto: 'rebuy', lead_days: 45, consent: 'yes' } })
    expect(made('POST', 'campaign_recipients')[0]!.body).toEqual([{ campaign_id: 'camp-1', contact_id: 'k1', phone: '+573200000001', name: 'Eva Ruiz', variables: ['Eva', 'enero', 'Cabalgata', 'ANA7KX'] }])
    expect(made('POST', 'auto_rebuy_sent')[0]!.body).toEqual([{ phone_key: '3200000001', sent_on: '2026-11-19', trip_from: '2026-01-03', campaign_id: 'camp-1' }])
    expect(made('POST', 'auto_cross_sell_sent')).toEqual([])
  })

  it('sin el código en la plantilla no crea códigos de referido', async () => {
    rebuy.mapping = [{ position: 1, source: 'first_name' }, { position: 2, source: 'extra:Mes del viaje' }, { position: 3, source: 'extra:Experiencia del viaje' }, { position: 4, source: 'text', text: 'VUELVE10' }]
    expect(await runAutoRebuy({ now: NOW })).toMatchObject({ eligible: 1 })
    expect(codesPrepared).toBe(false)
  })

  it('apagada no hace nada; y no toca la venta cruzada', async () => {
    rebuy.enabled = false
    expect(await runAutoRebuy({ now: NOW })).toEqual({ skipped: 'off' })
    expect(calls.some((c) => c.path.startsWith('auto_cross_sell'))).toBe(false)
  })

  it('las columnas del viaje para las variables', () => {
    expect(rebuyExtras({ phone: '+57', phone_key: '1', trip_from: '2026-01-03', name: 'Eva', plan: 'Cabalgata', trip_month: 'enero', referral_code: null }, '(su código)'))
      .toEqual({ 'Experiencia del viaje': 'Cabalgata', 'Mes del viaje': 'enero', 'Código de referido': '(su código)' })
    expect(rebuyExtras({ phone: '+57', phone_key: '1', trip_from: '2026-01-03', name: 'Eva', referral_code: 'EVA234' })).toEqual({ 'Código de referido': 'EVA234' })
    expect(usesReferralCode([{ position: 1, source: 'extra:Código de referido' }])).toBe(true)
    expect(usesReferralCode([{ position: 1, source: 'first_name' }])).toBe(false)
    expect(autoCampaignName('2026-12-24', 'rebuy')).toBe('Recompra automática · 24 de diciembre')
  })
})
