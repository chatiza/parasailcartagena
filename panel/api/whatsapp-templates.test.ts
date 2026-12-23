import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './admin.js'
import { sendMessages } from './_lib/whatsapp-notify.js'

/**
 * Comunicación → WhatsApp → Plantillas: el ID en Superchat de las plantillas de ventas y recordatorios se cambia desde el panel
 * (tabla `whatsapp_template_settings`), sin entrar a Vercel. Vacío = el de Vercel. Solo el administrador.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = { url: string; method: string; headers: Record<string, string>; body?: any }
let calls: Call[]
let me: Record<string, unknown>
let row: Record<string, string> | null
let tplLookup: (id: string) => Response

const people = {
  admin: { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null },
  advisor: { id: 's1', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null },
}
const EMPTY = { paid_advisor_template_id: '', pending_advisor_template_id: '', paid_customer_template_id: '', pending_customer_template_id: '', lead_customer_template_id: '', prospect_reminder_template_id: '', quote_expiry_template_id: '', review_request_template_id: '', onsite_customer_template_id: '', payment_received_template_id: '', day_before_template_id: '', closed_advisor_template_id: '', operator_change_template_id: '', cancel_customer_template_id: '', confirm_customer_template_id: '', quote_pdf_template_id: '', pay_choice_template_id: '', transfer_template_id: '', receipt_advisor_template_id: '' }
const headers = { cookie: 'mc_at=tok', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com' }
const post = (route: string, body: unknown = {}) => POST(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, { method: 'POST', headers, body: JSON.stringify(body) }))
const get = (route: string) => GET(new Request(`https://parasailcartagena.com/api/admin?route=${route}`, { headers }))
const writes = () => calls.filter((c) => c.url.includes('/rest/v1/whatsapp_template_settings') && c.method === 'PATCH')
const sent = () => calls.filter((c) => c.url === 'https://api.superchat.com/v1.0/messages')

beforeEach(() => {
  calls = []
  me = people.admin
  row = { ...EMPTY }
  tplLookup = (id) => new Response(JSON.stringify({ id, name: `nombre_${id}`, status: 'approved' }), { status: 200 })
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon',
    SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'ch', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pagada', SUPERCHAT_TPL_PENDING_ADVISOR: '', SUPERCHAT_TPL_PROSPECT_REMINDER: 'tpl_potencial',
    SUPERCHAT_TPL_PAID_CUSTOMER: '', SUPERCHAT_TPL_PENDING_CUSTOMER: '', SUPERCHAT_TPL_LEAD_CUSTOMER: '',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const call: Call = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (url.startsWith('https://api.superchat.com/v1.0/templates/')) return tplLookup(decodeURIComponent(url.split('/templates/')[1]!))
    if (url.startsWith('https://api.superchat.com')) return new Response(JSON.stringify({ id: 'mr_1', conversation_id: 'cv_1' }), { status: 200 })
    if (url.endsWith('/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (url.includes('/rest/v1/whatsapp_template_settings')) {
      if (!row) return new Response(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.whatsapp_template_settings'" }), { status: 404 })
      if (call.method === 'PATCH') {
        Object.assign(row, call.body)
        return new Response(JSON.stringify([row]), { status: 200 })
      }
      return new Response(JSON.stringify([row]), { status: 200 })
    }
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Plantillas de WhatsApp desde el panel', () => {
  it('sin nada escrito usa las de Vercel y dice cuáles faltan, con su nombre y estado en Superchat', async () => {
    const d = (await (await get('whatsapp-templates')).json()) as { templates: Record<string, Record<string, unknown>>; editable: boolean; superchat: boolean }
    expect(d.editable).toBe(true)
    expect(d.superchat).toBe(true)
    expect(d.templates.paidAdvisor).toEqual({ panel: '', vercel: 'tpl_pagada', id: 'tpl_pagada', name: 'nombre_tpl_pagada', status: 'approved' })
    expect(d.templates.pendingAdvisor).toEqual({ panel: '', vercel: '', id: '' })
    expect(Object.keys(d.templates)).toEqual(['paidAdvisor', 'closedAdvisor', 'operatorChangeAdvisor', 'receiptAdvisor', 'pendingAdvisor', 'paidCustomer', 'pendingCustomer', 'leadCustomer', 'prospectReminder', 'quoteExpiry', 'reviewRequest', 'onsiteCustomer', 'paymentReceived', 'dayBefore', 'cancelCustomer', 'confirmCustomer', 'quotePdf', 'payChoice', 'transferData'])
  })

  it('guarda solo el ID que se pide (sin espacios), con el JWT del administrador; desde ese momento manda sobre el de Vercel', async () => {
    expect((await post('whatsapp-templates', { prospect_reminder_template_id: '  tn_nuevo ' })).status).toBe(200)
    expect(writes()).toHaveLength(1)
    expect(writes()[0]!.body).toEqual({ prospect_reminder_template_id: 'tn_nuevo', updated_by: 'a1' })
    expect(writes()[0]!.headers.authorization).toBe('Bearer tok')
    const d = (await (await get('whatsapp-templates')).json()) as { templates: Record<string, Record<string, unknown>> }
    expect(d.templates.prospectReminder).toMatchObject({ panel: 'tn_nuevo', vercel: 'tpl_potencial', id: 'tn_nuevo' })
    // Vaciarlo vuelve al de Vercel.
    await post('whatsapp-templates', { prospect_reminder_template_id: '' })
    expect(((await (await get('whatsapp-templates')).json()) as { templates: Record<string, Record<string, unknown>> }).templates.prospectReminder).toMatchObject({ panel: '', id: 'tpl_potencial' })
  })

  it('rechaza IDs inválidos y cuerpos vacíos sin escribir nada', async () => {
    for (const body of [{ paid_advisor_template_id: 'con espacios' }, { paid_advisor_template_id: 'ab' }, { paid_advisor_template_id: 5 }, {}, { otra_cosa: 'tn_x' }]) {
      expect((await post('whatsapp-templates', body)).status).toBe(400)
    }
    expect(writes()).toHaveLength(0)
  })

  it('solo el administrador la ve y la cambia', async () => {
    me = people.advisor
    expect((await get('whatsapp-templates')).status).toBe(403)
    expect((await post('whatsapp-templates', { paid_advisor_template_id: 'tn_x' })).status).toBe(403)
    expect(writes()).toHaveLength(0)
  })

  it('sin el SQL aplicado: se usan las de Vercel, no deja editar y guardar responde «migration_pending»', async () => {
    row = null
    const d = (await (await get('whatsapp-templates')).json()) as { templates: Record<string, Record<string, unknown>>; editable: boolean }
    expect(d.editable).toBe(false)
    expect(d.templates.paidAdvisor).toMatchObject({ id: 'tpl_pagada' })
    const res = await post('whatsapp-templates', { paid_advisor_template_id: 'tn_x' })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'migration_pending' })
  })

  it('el aviso de pago pendiente cuenta como listo cuando su ID está en el panel (aunque no esté en Vercel)', async () => {
    const before = (await (await get('sales-recipients')).json()) as { ready: Record<string, boolean> }
    expect(before.ready).toMatchObject({ paidTemplate: true, pendingTemplate: false })
    row!.pending_advisor_template_id = 'tn_pendiente'
    const after = (await (await get('sales-recipients')).json()) as { ready: Record<string, boolean> }
    expect(after.ready).toMatchObject({ paidTemplate: true, pendingTemplate: true })
  })
})

describe('al enviar se usa el ID del panel', () => {
  it('con el ID escrito en el panel, el aviso sale con esa plantilla; vacío, con la de Vercel', async () => {
    row!.paid_advisor_template_id = 'tn_panel'
    await sendMessages([{ kind: 'paidAdvisor', to: '+573001112233', variables: ['a', 'b', 'c', 'd', 'e', 'f'] }])
    expect(JSON.stringify(sent()[0]!.body)).toContain('tn_panel')
    calls = []
    row!.paid_advisor_template_id = ''
    await sendMessages([{ kind: 'paidAdvisor', to: '+573001112233', variables: ['a', 'b', 'c', 'd', 'e', 'f'] }])
    expect(JSON.stringify(sent()[0]!.body)).toContain('tpl_pagada')
  })

  it('si la base no responde, sale con la de Vercel (no se queda sin enviar)', async () => {
    row = null
    await sendMessages([{ kind: 'paidAdvisor', to: '+573001112233', variables: ['a', 'b', 'c', 'd', 'e', 'f'] }])
    expect(sent()).toHaveLength(1)
    expect(JSON.stringify(sent()[0]!.body)).toContain('tpl_pagada')
  })

  it('el recordatorio a un potencial usa el ID del panel', async () => {
    row!.prospect_reminder_template_id = 'tn_potencial_nuevo'
    await sendMessages([{ kind: 'prospectReminder', to: '+573001112233', variables: ['Ana', 'Velero'] }])
    expect(JSON.stringify(sent()[0]!.body)).toContain('tn_potencial_nuevo')
  })
})

describe('crear la plantilla de forma de pago desde el panel', () => {
  it('la crea en Superchat (botón «Pagar en línea» a /pagar/<código> y «Transferencia») y deja su ID puesto', async () => {
    const base = globalThis.fetch
    const created: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.startsWith('https://api.superchat.com/v1.0/templates?')) return new Response(JSON.stringify({ results: [] }), { status: 200 })
      if (url === 'https://api.superchat.com/v1.0/channels/ch') return new Response(JSON.stringify({ id: 'ch', whats_app_business_account_id: 'waba_1' }), { status: 200 })
      if (url === 'https://api.superchat.com/v1.0/templates' && init.method === 'POST') {
        created.push(JSON.parse(init.body!))
        return new Response(JSON.stringify({ id: 'tn_pago_nueva', status: 'submitted' }), { status: 201 })
      }
      return base(url, init)
    })
    const res = await post('whatsapp-templates/pay-choice')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 'tn_pago_nueva', status: 'submitted', existed: false })
    expect(created[0]).toEqual({
      name: 'parasail_forma_de_pago', whats_app_business_account_id: 'waba_1',
      content: {
        type: 'whats_app_template', category: 'utility', language: 'es', body: '¿Cómo prefieres pagar? 👇', variables: [],
        buttons: [
          { type: 'dynamic_url', text: 'Pagar en línea', target: 'https://parasailcartagena.com/pagar/', example_url_suffix: 'k7p2qx9m' },
          { type: 'quick_reply', text: 'Transferencia' },
        ],
      },
    })
    expect(row?.pay_choice_template_id).toBe('tn_pago_nueva')
  })

  it('solo el administrador', async () => {
    me = people.advisor
    expect((await post('whatsapp-templates/pay-choice')).status).toBe(403)
  })
})
