import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPendingSiteTemplate, PENDING_BODY } from './_lib/superchat.js'
import { buildPendingMessages } from './_lib/whatsapp-notify.js'
import type { BookingRow } from './_lib/store.js'

/** «Completa tu pago» de Wompi: crear la plantilla pago_pendiente_web en Superchat y usarla con clientes de Wompi. */

let calls: { method: string; url: string; body: Record<string, unknown> | null }[]
let existing: { id: string; name: string; status: string }[]
/** Segunda página de plantillas (el Superchat compartido tiene más de 100). */
let page2: { id: string; name: string; status: string }[] | null

beforeEach(() => {
  calls = []
  existing = []
  page2 = null
  vi.stubEnv('SUPERCHAT_API_KEY', 'sk')
  vi.stubEnv('SUPERCHAT_CHANNEL_ID', 'mc_parasail')
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ method, url, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null })
    if (method === 'GET' && url.includes('/templates?') && url.includes('after=pag2')) return new Response(JSON.stringify({ results: page2 ?? [] }), { status: 200 })
    if (method === 'GET' && url.includes('/templates?')) return new Response(JSON.stringify({ results: existing, pagination: { next_cursor: page2 ? 'pag2' : null } }), { status: 200 })
    if (method === 'GET' && url.endsWith('/channels/mc_parasail')) return new Response(JSON.stringify({ id: 'mc_parasail', type: 'whats_app', whats_app_business_account_id: 'waba_123' }), { status: 200 })
    if (method === 'POST' && url.endsWith('/templates')) return new Response(JSON.stringify({ id: 'tn_nueva', status: 'submitted' }), { status: 200 })
    return new Response('{}', { status: 404 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('crear pago_pendiente_web en Superchat', () => {
  it('la crea como Utilidad en español, con el texto de pago_pendiente y el botón a la web', async () => {
    const r = await createPendingSiteTemplate('https://parasailcartagena.com')
    expect(r).toEqual({ id: 'tn_nueva', status: 'submitted', existed: false })
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.url).toBe('https://api.superchat.com/v1.0/templates')
    expect(post.body).toMatchObject({
      name: 'parasail_pago_pendiente_web',
      whats_app_business_account_id: 'waba_123',
      content: {
        type: 'whats_app_template', category: 'utility', language: 'es', body: PENDING_BODY, variables: [],
        buttons: [{ type: 'dynamic_url', text: 'Completar pago', target: 'https://parasailcartagena.com/?reserva=' }],
      },
    })
    expect(PENDING_BODY).toContain('{{4}}')
    expect(PENDING_BODY).not.toContain('{{5}}')
  })
  it('si ya existe una con ese nombre, la reutiliza (no la duplica)', async () => {
    existing = [{ id: 'tn_vieja', name: 'parasail_pago_pendiente_web', status: 'approved' }]
    expect(await createPendingSiteTemplate('https://parasailcartagena.com')).toEqual({ id: 'tn_vieja', status: 'approved', existed: true })
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })
  it('la encuentra aunque esté en la segunda página de Superchat (no la duplica)', async () => {
    existing = [{ id: 'tn_mrcrab', name: 'pago_pendiente_web', status: 'approved' }]
    page2 = [{ id: 'tn_parasail', name: 'parasail_pago_pendiente_web', status: 'submitted' }]
    expect(await createPendingSiteTemplate('https://parasailcartagena.com')).toEqual({ id: 'tn_parasail', status: 'submitted', existed: true })
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })
  it('no toma la de otra marca con el nombre sin prefijo', async () => {
    existing = [{ id: 'tn_mrcrab', name: 'pago_pendiente_web', status: 'approved' }]
    expect(await createPendingSiteTemplate('https://parasailcartagena.com')).toEqual({ id: 'tn_nueva', status: 'submitted', existed: false })
  })
  it('sin canal configurado no crea nada', async () => {
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', '')
    expect(await createPendingSiteTemplate('https://x.co')).toEqual({ error: 'superchat_channel_not_configured' })
  })
})

describe('el recordatorio al cliente de Wompi', () => {
  const booking = (over: Partial<BookingRow> = {}) =>
    ({
      id: '53c198b6-2d03-4295-8fbe-5aedd31cd361', created_at: '2026-11-28T10:00:00Z', status: 'pending_payment', experience_id: 'cabalgata', date: '2026-11-30',
      slot_id: 'morning', duration_id: 'h1', adults: 2, children: 0, total_cop: 260000, amount_due_cop: 52000, lang: 'es', holder_name: 'Ana Pérez',
      holder_email: 'a@x.co', holder_phone: '+57 3001234567', lodging: 'Hotel', bold_link_id: 'ref-w1', bold_payment_url: 'https://checkout.wompi.co/p/?x', bold_payment_id: null,
      pay_provider: 'wompi', paid_at: null, ...over,
    }) as BookingRow
  it('usa pago_pendiente_web y manda el id de la reserva al botón', () => {
    const m = buildPendingMessages(booking(), [], [booking()], 'tn_web').find((x) => x.kind === 'pendingCustomer')!
    expect(m.templateId).toBe('tn_web')
    expect(m.variables.at(-1)).toBe('53c198b6-2d03-4295-8fbe-5aedd31cd361')
  })
  it('sin la plantilla no se le envía (el botón de Bold no le serviría)', () => {
    expect(buildPendingMessages(booking(), [], [booking()], undefined).some((x) => x.kind === 'pendingCustomer')).toBe(false)
  })
  it('a un cliente de Bold le sigue llegando pago_pendiente con su código LNK_', () => {
    const m = buildPendingMessages(booking({ pay_provider: null, bold_link_id: 'LNK_ABC' }), [], undefined, 'tn_web').find((x) => x.kind === 'pendingCustomer')!
    expect(m.templateId).toBeUndefined()
    expect(m.variables.at(-1)).toBe('LNK_ABC')
  })
})
