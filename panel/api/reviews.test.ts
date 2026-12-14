import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './review.js'
import { buildLowReviewAlert, buildReviewRequest, runReviewRequests, type ReviewRequest } from './_lib/reviews.js'
import { reviewsSummary, saveReviewSettings } from './_lib/admin/reviews.js'
import { EXPECTED_VARIABLES } from './_lib/whatsapp-notify.js'
import type { Session } from './_lib/admin/session.js'

/** Postventa (Paso 6): la encuesta que sale sola, la página /opina/<código> y el tablero del administrador. */

const SB = 'https://x.supabase.co'
const CODE = 'K7P2QX9M'
type Call = { url: string; method: string; body?: unknown }
let calls: Call[]
let claim: ReviewRequest[]
let submit: Record<string, unknown>
let panel: Record<string, string>
let sendOk: boolean

const req = (r: Partial<ReviewRequest> = {}): ReviewRequest => ({ id: 'r1', code: CODE, phone: '+573005000001', name: 'Ana Ruiz', plans: 'Cabalgata, Velero al amanecer', visit_date: '2026-11-17', ...r })

beforeEach(() => {
  calls = []
  claim = [req()]
  panel = {}
  sendOk = true
  submit = { rating: 5, low: false, alert: false, google_url: 'https://g.page/r/x/review', name: 'Ana Ruiz', phone: '+573005000001', plans: 'Cabalgata', visit_date: '2026-11-17', comment: null, advisor_whatsapp: null }
  for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'anon', SITE_URL: 'https://parasail.test', SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'mc_1', SUPERCHAT_TPL_PENDING_ADVISOR: 'tn_pend' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    const method = init.method ?? 'GET'
    calls.push({ url: u, method, body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rest/v1/rpc/claim_review_requests')) return ok(claim)
    if (u.endsWith('/rest/v1/rpc/review_mark_sent')) return new Response('', { status: 204 })
    if (u.endsWith('/rest/v1/rpc/review_by_code')) return ok({ code: CODE, first_name: 'Ana', plans: 'Cabalgata', visit_date: '2026-11-17', rating: null, comment: null, answered: false, can_change: true, google_url: null, alert_below: 4 })
    if (u.endsWith('/rest/v1/rpc/review_submit')) return ok(submit)
    if (u.endsWith('/rest/v1/rpc/review_google_click')) return ok('https://g.page/r/x/review')
    if (u.endsWith('/rest/v1/rpc/reviews_summary')) return ok({ kpis: { sent: 3 } })
    if (u.includes('review_settings?singleton=eq.true')) return ok([{ singleton: true }])
    if (u.includes('whatsapp_template_settings')) return ok([panel])
    if (u.includes('whatsapp_report_settings')) return ok([{ managed: true }])
    if (u.includes('whatsapp_recipients')) return ok([{ id: 'w1', phone: '+573009998877', notify_pending: true, active: true }])
    if (u.includes('/templates/')) return ok({ id: 'x', name: 'x', status: 'APPROVED', content: { variables: [1, 2, 3].map((position) => ({ position })), buttons: [] } })
    if (u.endsWith('/messages') && method === 'POST') return sendOk ? ok({ id: 'ms_1' }) : ok({ errors: [{ title: 'no' }] }, 400)
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const sent = () => calls.filter((c) => c.url.endsWith('/messages') && c.method === 'POST').map((c) => c.body as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[] } })
const rpc = (fn: string) => calls.filter((c) => c.url.endsWith(`/rest/v1/rpc/${fn}`))

describe('mensajes', () => {
  it('la encuesta: nombre, sus experiencias y el código del enlace (botón «Calificar»)', () => {
    const m = buildReviewRequest(req())!
    expect(m).toEqual({ kind: 'reviewRequest', to: '+573005000001', variables: ['Ana', 'Cabalgata, Velero al amanecer', 'k7p2qx9m'] })
    expect(m.variables).toHaveLength(EXPECTED_VARIABLES.reviewRequest.body + EXPECTED_VARIABLES.reviewRequest.buttons)
    expect(buildReviewRequest(req({ phone: '12' }))).toBeNull()
  })
  it('el aviso de calificación baja: estrellas, experiencia, comentario y el chat del cliente', () => {
    const [m] = buildLowReviewAlert({ rating: 2, name: 'Sol Mar', phone: '+573005000006', plans: 'Paddle nocturno', comment: 'Salió tarde' }, ['+573001112233'])
    expect(m).toEqual({ kind: 'pendingAdvisor', to: '+573001112233', variables: ['Sol Mar · +573005000006', '⭐ 2/5 en Paddle nocturno · «Salió tarde» · Escríbele hoy', '573005000006'] })
  })
})

describe('la tarea de cada 5 minutos', () => {
  it('sin la plantilla de la encuesta no arma ninguna (así no quedan «enviadas» que nunca salieron)', async () => {
    expect(await runReviewRequests()).toMatchObject({ claimed: 0, skipped: 'no_template' })
    expect(rpc('claim_review_requests')).toHaveLength(0)
  })
  it('con la plantilla: arma las del día, las envía y deja anotado que salieron', async () => {
    panel = { review_request_template_id: 'tn_encuesta' }
    const r = await runReviewRequests()
    await Promise.all(r.sends)
    expect(r.claimed).toBe(1)
    expect(sent()).toEqual([expect.objectContaining({ to: [{ identifier: '+573005000001' }], content: expect.objectContaining({ template_id: 'tn_encuesta' }) })])
    expect(sent()[0]!.content.variables.map((v) => v.value)).toEqual(['Ana', 'Cabalgata, Velero al amanecer', 'k7p2qx9m'])
    expect(rpc('review_mark_sent')[0]!.body).toEqual({ p_id: 'r1', p_ok: true, p_error: null })
  })
  it('si WhatsApp la rechaza, queda anotado por qué', async () => {
    panel = { review_request_template_id: 'tn_encuesta' }
    sendOk = false
    const r = await runReviewRequests()
    await Promise.all(r.sends)
    expect(rpc('review_mark_sent')[0]!.body).toMatchObject({ p_id: 'r1', p_ok: false })
  })
})

describe('la página /opina/<código>', () => {
  const get = (c: string) => GET(new Request(`https://parasail.test/api/review?c=${c}`))
  const post = (action: string, body: unknown, origin = 'https://parasail.test') =>
    POST(new Request(`https://parasail.test/api/review?c=${CODE}&action=${action}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }))

  it('un código inventado no llega a la base', async () => {
    expect((await get('nada')).status).toBe(404)
    expect(calls).toEqual([])
  })
  it('muestra la encuesta y cuenta que la abrió', async () => {
    const res = await get(CODE)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ first_name: 'Ana', plans: 'Cabalgata' })
    expect(rpc('review_by_code')[0]!.body).toEqual({ p_code: CODE, p_track: true })
    expect(res.headers.get('cache-control')).toContain('no-store')
  })
  it('calificar: guarda y responde lo justo (sin el celular del cliente)', async () => {
    const res = await post('rate', { rating: 5, comment: '¡Genial!' })
    expect(await res.json()).toEqual({ rating: 5, low: false, google_url: 'https://g.page/r/x/review', referral: null })
    expect(rpc('review_submit')[0]!.body).toEqual({ p_code: CODE, p_rating: 5, p_comment: '¡Genial!' })
    expect(sent()).toHaveLength(0)
  })
  it('Referidos encendido: con la calificación buena responde su código para recomendar', async () => {
    submit = { ...submit, referral: { code: 'ANA7KX', percent: 10, reward_cop: 20000 } }
    const res = await post('rate', { rating: 5 })
    expect(await res.json()).toEqual({ rating: 5, low: false, google_url: 'https://g.page/r/x/review', referral: { code: 'ANA7KX', percent: 10, reward_cop: 20000 } })
  })
  it('calificación baja: avisa por WhatsApp a quien vendió y a la lista de ventas', async () => {
    submit = { ...submit, rating: 2, low: true, alert: true, comment: 'Salió tarde', advisor_whatsapp: '+573001112233' }
    await post('rate', { rating: 2, comment: 'Salió tarde' })
    await vi.waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent().map((m) => m.to[0]!.identifier).sort()).toEqual(['+573001112233', '+573009998877'])
    expect(sent()[0]!.content.template_id).toBe('tn_pend')
  })
  it('una calificación que no es de 1 a 5, o desde otro sitio, no llega a la base', async () => {
    expect((await post('rate', { rating: 7 })).status).toBe(400)
    expect((await post('rate', { rating: 5 }, 'https://otro.sitio')).status).toBe(403)
    expect(rpc('review_submit')).toHaveLength(0)
  })
  it('el clic a Google queda contado y devuelve el enlace', async () => {
    expect(await (await post('google', {})).json()).toEqual({ url: 'https://g.page/r/x/review' })
  })
})

describe('el tablero (solo administrador)', () => {
  const admin: Session = { token: 'jwt', me: { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }, setCookies: [] }
  const advisor: Session = { ...admin, me: { ...admin.me, role: 'advisor' } }

  it('el periodo y si la plantilla está lista', async () => {
    await expect(reviewsSummary(advisor, new URLSearchParams({ from: '2026-11-01', to: '2026-11-30' }))).rejects.toMatchObject({ status: 403 })
    await expect(reviewsSummary(admin, new URLSearchParams({ from: 'x', to: '2026-11-30' }))).rejects.toMatchObject({ code: 'invalid_date' })
    expect(await (await reviewsSummary(admin, new URLSearchParams({ from: '2026-11-01', to: '2026-11-30' }))).json()).toEqual({ kpis: { sent: 3 }, template: false })
  })
  it('encenderla exige la plantilla; el enlace de Google debe ser https', async () => {
    await expect(saveReviewSettings(admin, { enabled: true })).rejects.toMatchObject({ code: 'template_not_configured' })
    await expect(saveReviewSettings(admin, { enabled: false, google_url: 'http://x' })).rejects.toMatchObject({ code: 'invalid_url' })
    await expect(saveReviewSettings(admin, { enabled: false, send_hour: 22 })).rejects.toMatchObject({ code: 'invalid_hour' })
    panel = { review_request_template_id: 'tn_encuesta' }
    await saveReviewSettings(admin, { enabled: true, google_url: ' https://g.page/r/x/review ', send_hour: 10, alert_below: 4 })
    const patch = calls.find((c) => c.url.includes('review_settings?singleton=eq.true') && c.method === 'PATCH')!
    expect(patch.body).toEqual({ enabled: true, google_url: 'https://g.page/r/x/review', send_hour: 10, alert_below: 4, updated_by: 'a1' })
  })
})
