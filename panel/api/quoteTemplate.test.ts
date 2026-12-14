// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './admin.js'
import type { QuoteForClient } from './_lib/quotes.js'

/**
 * La cotización con PLANTILLA (`cotizacion_pdf`) para el cliente que no ha escrito en 24 h: el PDF como encabezado, nombre y plan, y el
 * botón al enlace. Queda compartida y etiquetada como el envío normal. Solo con la plantilla aprobada; respeta «no contactar».
 */

const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
let calls: { url: string; method: string; body?: unknown }[]
let row: Record<string, unknown>
let pub: QuoteForClient
let tpl: { status: string; vars: number; target: string | null }
let optouts: unknown[]
let messageReply: Response | null

const quote = (): QuoteForClient => ({
  id: QID, slug: 'K7P2QX9M', code: 'COT-0037', created_at: '2026-11-13T15:00:00Z', valid_until: '2099-11-20', state: 'open',
  first_name: 'Karina', last_name: 'Durán', hotel: null, message: null, total_cop: 260000, deposit_cop: 52000, paid_cop: 0, seller: 'Laura',
  items: [{ name: 'Parasail', description: null, date: '2099-11-28', start_time: '17:00', adults: 2, children: 0, infants: 0, per_person: true, unit_price_cop: 130000, discount_cop: 0, total_cop: 260000 }],
  bold_link_id: null, bold_link_url: null, bold_link_amount: null, bold_link_at: null,
})

beforeEach(() => {
  calls = []
  optouts = []
  messageReply = null
  tpl = { status: 'approved', vars: 3, target: 'https://parasailcartagena.com/cot/{{1}}' }
  row = { id: QID, slug: 'K7P2QX9M', status: 'open', phone: '3001112233', first_name: 'Karina Durán', online_paid_cop: null }
  pub = quote()
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon',
    SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_x',
    // La etiqueta «Cotizacion» de Superchat sale de la variable de entorno (sin ella no se etiqueta).
    SUPERCHAT_LABEL_QUOTE_SENT: 'la_cotizacion',
  })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: unknown } = {}) => {
    const u = decodeURIComponent(String(url))
    const method = init.method ?? 'GET'
    calls.push({ url: u, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.endsWith('/rest/v1/rpc/app_me')) return ok({ id: 'u1', role: 'advisor', full_name: 'Laura', provider_id: null, provider_name: null })
    if (u.includes('/rest/v1/quotes?id=eq.')) return ok([row])
    if (u.endsWith('/rest/v1/rpc/quote_by_token')) return ok(pub)
    if (u.includes('/rest/v1/campaign_optouts')) return ok(optouts)
    if (u.includes('/rest/v1/whatsapp_template_settings')) return ok([{ quote_pdf_template_id: 'tpl_cot' }])
    if (u.includes('/v1.0/templates/')) {
      return ok({ id: 'tpl_cot', status: tpl.status, content: { header: { type: 'document' }, variables: Array.from({ length: tpl.vars }, (_, i) => ({ position: i + 1 })), buttons: tpl.target ? [{ type: 'url', title: 'Ver mi cotización', target: tpl.target }] : [] } })
    }
    if (u === 'https://api.superchat.com/v1.0/files') return ok({ id: 'fi_pdf' })
    if (u.endsWith('/v1.0/messages')) return messageReply ?? ok({ id: 'm1', status: 'processing', conversation_id: 'cv_1' })
    if (u.includes('/v1.0/conversations/')) return method === 'GET' ? ok({ id: 'cv_1', labels: [] }) : ok({})
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const post = () => {
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', `quotes/${QID}/send-template`)
  return POST(new Request(url, { method: 'POST', headers: { cookie: 'mc_at=user.jwt', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com', 'content-type': 'application/json' }, body: '{}' }))
}
const sent = () => calls.filter((c) => c.url.endsWith('/v1.0/messages')).map((c) => c.body as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[]; file?: { id: string } } })

describe('cotización con plantilla (cliente sin escribir en 24 h)', () => {
  it('un solo mensaje: el PDF de encabezado, nombre, plan y el botón al enlace; queda compartida y etiquetada', async () => {
    expect(await (await post()).json()).toEqual({ ok: true })
    const [m] = sent()
    expect(m!.to).toEqual([{ identifier: '+573001112233' }])
    expect(m!.content.template_id).toBe('tpl_cot')
    expect(m!.content.file).toEqual({ id: 'fi_pdf' })
    expect(m!.content.variables.map((v) => v.value)).toEqual(['Karina', expect.stringMatching(/^Parasail para el \S+ 28 nov · 2 personas$/), 'k7p2qx9m'])
    expect(((calls.find((c) => c.url === 'https://api.superchat.com/v1.0/files')!.body as FormData).get('file') as File).name).toBe('Cotizacion-0037.pdf')
    expect(calls.filter((c) => c.url.endsWith('/rest/v1/rpc/mark_quote_sent')).map((c) => c.body)).toEqual([{ p_id: QID }])
    expect(calls.find((c) => c.url.includes('/v1.0/conversations/cv_1') && c.method === 'PATCH')?.body).toEqual({ labels: ['la_cotizacion'] })
  })

  it('plantilla sin botón: solo las 2 variables del cuerpo', async () => {
    tpl = { status: 'approved', vars: 2, target: null }
    expect(await (await post()).json()).toEqual({ ok: true })
    expect(sent()[0]!.content.variables).toHaveLength(2)
  })

  it('en revisión, en «no contactar» o con un botón que no lleva a la cotización: no envía', async () => {
    tpl = { ...tpl, status: 'pending' }
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'template_pending' })
    tpl = { ...tpl, status: 'approved', target: 'https://otra.com/{{1}}' }
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'button_url_mismatch', base: 'https://otra.com/' })
    tpl = { ...tpl, target: 'https://parasailcartagena.com/cot/{{1}}' }
    optouts = [{ phone: '+573001112233' }]
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'opted_out' })
    expect(sent()).toHaveLength(0)
  })

  it('si Superchat no lo acepta, no la marca como compartida', async () => {
    messageReply = new Response('{"errors":[{"title":"bad"}]}', { status: 400 })
    expect(await (await post()).json()).toEqual({ ok: false, reason: 'rejected' })
    expect(calls.some((c) => c.url.endsWith('/rest/v1/rpc/mark_quote_sent'))).toBe(false)
  })

  it('no se envía una vencida, vendida o pagada en línea', async () => {
    pub = { ...quote(), state: 'expired' }
    expect(await (await post()).json()).toEqual({ error: 'quote_expired' })
    row = { ...row, status: 'sold' }
    expect(await (await post()).json()).toEqual({ error: 'quote_closed' })
    row = { ...row, status: 'open', online_paid_cop: 52000 }
    expect(await (await post()).json()).toEqual({ error: 'quote_paid_online' })
    expect(sent()).toHaveLength(0)
  })
})
