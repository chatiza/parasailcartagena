// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAiClientForTests } from './_lib/aiAssist.js'
import { handleReceipt, isMedia } from './_lib/receipts.js'

/** El cliente manda la imagen de su pago: la IA la lee y avisa en el panel, por WhatsApp y por correo. Nunca registra el pago. */

const QUOTE = { id: 'q1', number: 7, first_name: 'Ana', last_name: 'Ruiz', deposit_cop: 117000, total_cop: 390000, created_by: null, transfer_requested: false }
const PAID = { is_receipt: true, amount_cop: 117000, bank: 'Nequi', paid_at: '22 dic 2026', reference: 'M123', recipient: 'Marine Parasail' }
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
let claim: unknown
let mime: string
let asked: Record<string, unknown>[]
let answer: () => unknown

beforeEach(() => {
  calls = []
  asked = []
  claim = { id: 'r1', quote: { ...QUOTE }, emails: ['jefe@example.com'] }
  mime = 'image/jpeg'
  answer = () => PAID
  setAiClientForTests(() => ({ beta: { messages: { parse: async (b: Record<string, unknown>) => {
    asked.push(b)
    return { parsed_output: answer(), stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100 } }
  } } } }))
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_TPL_RECEIPT_ADVISOR: 'tn_recibo', ANTHROPIC_API_KEY: 'k', RESEND_API_KEY: 're', TEAM_EMAIL: '' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = decodeURIComponent(String(url))
    calls.push({ url: u, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown) => new Response(JSON.stringify(d))
    if (u.endsWith('/rpc/receipt_claim')) return ok(claim)
    if (u.includes('/files/fi_1')) return ok({ id: 'fi_1', mime_type: mime, link: { url: 'https://files.example.com/a.jpg?s=1' } })
    if (u.startsWith('https://files.example.com/')) {
      expect(init.headers).toBeUndefined()
      return new Response(new Uint8Array([1, 2, 3]))
    }
    if (u.endsWith('/v1.0/messages/ms_1')) return ok({ id: 'ms_1', content: { type: 'media', file_id: 'fi_1' } })
    if (u.endsWith('/v1.0/messages')) return ok({ id: 'ms_9', status: 'processing', conversation_id: 'cv_9' })
    if (u.includes('/staff?')) return ok([{ user_id: 'u-admin', role: 'admin', whatsapp: '+573005554433' }])
    if (u.includes('/payment_receipts?id=eq.')) return new Response(null, { status: 204 })
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const msg = (content: Record<string, unknown> = { type: 'media', file_id: 'fi_1' }) => ({ id: 'ms_1', conversation_id: 'cv_1', from: { identifier: '+573001110001' }, content })
const saved = () => calls.find((c) => c.url.includes('/payment_receipts?id=eq.'))?.body
const wa = () => calls.filter((c) => c.url.endsWith('/v1.0/messages') && c.method === 'POST')
const mails = () => calls.filter((c) => c.url.includes('api.resend.com'))

describe('comprobante de pago en el chat', () => {
  it('lo lee, lo deja por verificar y avisa por WhatsApp y correo', async () => {
    await handleReceipt(msg())
    expect(calls.find((c) => c.url.endsWith('/rpc/receipt_claim'))!.body).toEqual({ p_message: 'ms_1', p_conversation: 'cv_1', p_phone: '573001110001', p_handle: null })
    expect(saved()).toMatchObject({ status: 'pending', amount_cop: 117000, bank: 'Nequi', reference: 'M123' })
    expect(wa()).toHaveLength(1)
    const sent = wa()[0]!.body as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[] } }
    expect(sent.to[0]!.identifier).toBe('+573005554433')
    expect(sent.content.template_id).toBe('tn_recibo')
    expect(sent.content.variables.map((v) => v.value)).toEqual(['Ana Ruiz · +573001110001', expect.stringMatching(/117\.000 · Nequi · 22 dic 2026 · Para: Marine Parasail · Ref\. M123 · COT-0007/), 'cv_1'])
    expect(mails()).toHaveLength(1)
    expect(mails()[0]!.body).toMatchObject({ to: ['jefe@example.com'], subject: expect.stringContaining('Ana Ruiz'), html: expect.stringContaining('https://app.superchat.de/inbox/cv_1') })
  })

  it('el aviso de Superchat no trae el archivo: lo busca en el mensaje', async () => {
    await handleReceipt(msg({ type: 'media' }))
    expect(saved()).toMatchObject({ status: 'pending' })
  })

  it('un PDF va como documento', async () => {
    mime = 'application/pdf'
    await handleReceipt(msg())
    expect(JSON.stringify(asked[0])).toContain('"type":"document"')
  })

  it('una foto cualquiera no avisa a nadie', async () => {
    answer = () => ({ ...PAID, is_receipt: false })
    await handleReceipt(msg())
    expect(saved()).toEqual({ status: 'not_receipt', cost_usd: expect.any(Number) })
    expect(wa()).toHaveLength(0)
    expect(mails()).toHaveLength(0)
  })

  it('un audio ni se manda a la IA; el mismo mensaje repetido no avisa dos veces', async () => {
    mime = 'audio/ogg'
    await handleReceipt(msg())
    expect(calls.some((c) => c.url.endsWith('/rpc/receipt_claim'))).toBe(false)
    mime = 'image/png'
    claim = null
    await handleReceipt(msg())
    expect(asked).toHaveLength(0)
    expect(wa()).toHaveLength(0)
  })

  it('si la IA falla: queda en el panel, y solo avisa si el cliente había elegido transferencia', async () => {
    answer = () => { throw new Error('boom') }
    await handleReceipt(msg())
    expect(saved()).toEqual({ status: 'pending', ai_error: 'ai_failed' })
    expect(wa()).toHaveLength(0)
    claim = { id: 'r2', quote: { ...QUOTE, transfer_requested: true }, emails: [] }
    await handleReceipt(msg())
    expect(wa()).toHaveLength(1)
    expect(JSON.stringify(wa()[0]!.body)).toContain('no se pudo leer')
  })

  it('solo mira los mensajes con archivo', () => {
    expect(isMedia(msg())).toBe(true)
    expect(isMedia(msg({ type: 'text', body: 'hola' }))).toBe(false)
    expect(isMedia(undefined)).toBe(false)
  })
})
