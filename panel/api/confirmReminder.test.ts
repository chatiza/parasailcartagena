// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './admin.js'
import { buttonSuffix } from './_lib/admin/confirmReminder.js'

/**
 * Recordatorio de CONFIRMACIÓN desde la cotización (plantilla `confirma_tu_reserva`, Marketing, con botones): nombre, lo que reservó y el
 * abono, y el botón «Confirmar mi reserva» con lo que le falta a su URL base para llegar a la cotización. Manual; respeta «no contactar».
 */

const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let role: string
let row: Record<string, unknown>
let state: string
let tpl: { status: string; vars: number; target: string | null }
let optouts: unknown[]

beforeEach(() => {
  calls = []
  role = 'advisor'
  state = 'open'
  optouts = []
  tpl = { status: 'approved', vars: 4, target: 'https://parasailcartagena.com/cot/{{1}}' }
  row = { id: QID, slug: 'K7P2QX9M', status: 'open', phone: '3001112233', first_name: 'Karina Durán', deposit_cop: 52000, online_paid_cop: null }
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon',
    SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_x',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rest/v1/rpc/app_me')) return ok({ id: 'u1', role, full_name: 'Laura', provider_id: null, provider_name: null })
    if (u.includes('/rest/v1/quotes?id=eq.') && (init.method ?? 'GET') === 'GET') return ok([row])
    if (u.endsWith('/rest/v1/rpc/quote_by_token')) return ok({ id: QID, slug: 'K7P2QX9M', code: 'COT-0037', state, deposit_cop: 52000, items: [{ name: 'Cabalgata', date: '2026-11-28', adults: 2, children: 0 }] })
    if (u.includes('/rest/v1/campaign_optouts')) return ok(optouts)
    if (u.includes('/rest/v1/whatsapp_template_settings')) return ok([{ confirm_customer_template_id: 'tpl_conf' }])
    if (u.includes('/v1.0/templates/')) {
      return ok({ id: 'tpl_conf', status: tpl.status, content: { variables: Array.from({ length: tpl.vars }, (_, i) => ({ position: i + 1 })), buttons: tpl.target ? [{ type: 'url', title: 'Confirmar mi reserva', target: tpl.target }, { type: 'quick_reply', title: 'Hablar con un asesor' }] : [] } })
    }
    if (u.endsWith('/v1.0/messages')) return ok({ id: 'm1', status: 'processing', conversation_id: 'cv_1' })
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const post = () => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', `quotes/${QID}/confirm-reminder`)
  return POST(new Request(url, { method: 'POST', headers: { cookie: 'mc_at=user.jwt', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: '{}' }))
}
const sent = () => calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[] } })

describe('lo que va en la variable del botón', () => {
  it('lo que le falta a la URL base para llegar a la cotización', () => {
    expect(buttonSuffix('https://parasailcartagena.com/cot/{{1}}', 'https://parasailcartagena.com/cot/k7p2qx9m')).toBe('k7p2qx9m')
    expect(buttonSuffix('https://parasailcartagena.com/{{1}}', 'https://parasailcartagena.com/cot/k7p2qx9m')).toBe('cot/k7p2qx9m')
    expect(buttonSuffix('https://checkout.bold.co/{{1}}', 'https://parasailcartagena.com/cot/k7p2qx9m')).toBeNull()
  })
})

describe('recordar confirmación desde la cotización', () => {
  it('nombre, lo que reservó, el abono y el botón al enlace de la cotización', async () => {
    expect(await (await post()).json()).toEqual({ ok: true })
    const [m] = sent()
    expect(m!.to).toEqual([{ identifier: '+573001112233' }])
    expect(m!.content.template_id).toBe('tpl_conf')
    expect(m!.content.variables.map((v) => v.value)).toEqual(['Karina', expect.stringMatching(/^Cabalgata para el \S+ 28 nov · 2 personas$/), '$52.000', 'k7p2qx9m'])
    // Queda cuándo se le recordó (se muestra en la ficha).
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes(`/rest/v1/quotes?id=eq.${QID}`) && typeof c.body?.confirm_reminded_at === 'string')).toBe(true)
  })

  it('si el botón no lleva a la cotización no envía y dice a dónde apunta', async () => {
    tpl = { ...tpl, target: 'https://checkout.bold.co/{{1}}' }
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'button_url_mismatch', base: 'https://checkout.bold.co/' })
    expect(sent()).toHaveLength(0)
  })

  it('en revisión o en «no contactar»: no envía', async () => {
    tpl = { ...tpl, status: 'pending' }
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'template_pending' })
    tpl = { ...tpl, status: 'approved' }
    optouts = [{ phone: '+573001112233' }]
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'opted_out' })
    expect(sent()).toHaveLength(0)
  })

  it('no se envía una vencida, vendida o pagada en línea', async () => {
    state = 'expired'
    expect(await (await post()).json()).toEqual({ error: 'quote_expired' })
    row = { ...row, status: 'sold' }
    expect(await (await post()).json()).toEqual({ error: 'quote_closed' })
    row = { ...row, status: 'open', online_paid_cop: 52000 }
    expect(await (await post()).json()).toEqual({ error: 'quote_paid_online' })
    expect(sent()).toHaveLength(0)
  })
})
