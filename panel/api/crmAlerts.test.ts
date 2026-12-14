import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildExpiryMessage, buildHotQuoteMessages, buildRenewRequestMessages, planOf, runQuoteAlerts, whenExpires, type ExpiringQuote, type HotQuote, type RenewRequest } from './_lib/crmAlerts.js'
import { EXPECTED_VARIABLES } from './_lib/whatsapp-notify.js'

/** CRM · Paso 5: aviso «abrió tu cotización» al asesor y recordatorio de vencimiento al cliente (tarea de cada 5 minutos). */

const hot = (over: Partial<HotQuote> = {}): HotQuote => ({
  id: 'q1', number: 12, slug: 'ABCD2345', first_name: 'Rita', last_name: 'Paz', phone: '+573112000001', total_cop: 260000, valid_until: '2026-11-24', views: 1,
  created_by: 'u1', advisor_name: 'Laura', advisor_whatsapp: '+573001112233',
  items: [{ name: 'Parasail', date: '2026-11-15', adults: 2, children: 0, experience_id: 'parasail' }],
  ...over,
})
const renewReq = (over: Partial<RenewRequest> = {}): RenewRequest => ({ ...hot({ id: 'q3', number: 9, valid_until: '2026-11-17' }), renew_requested_at: '2026-11-18T14:00:00Z', ...over })
const expiring = (over: Partial<ExpiringQuote> = {}): ExpiringQuote => ({
  id: 'q2', number: 7, slug: 'WXYZ6789', first_name: 'Tom Ruiz', phone: '3112000002', total_cop: 80000, valid_until: '2026-11-19', today: '2026-11-18', created_by: 'u1',
  items: [{ name: 'Parasail', date: '2026-11-20', adults: 1, children: 0, experience_id: 'parasail' }, { name: 'Traslado', date: null, adults: 1, children: 0, experience_id: null }],
  ...over,
})

describe('mensajes', () => {
  it('aviso al asesor con la plantilla de pago pendiente: cliente, detalle con 🔥 y el botón del chat', () => {
    const [m] = buildHotQuoteMessages(hot({ views: 3 }), ['+573001112233'])
    expect(m).toEqual({
      kind: 'pendingAdvisor',
      to: '+573001112233',
      variables: ['Rita Paz · +573112000001', `🔥 Abrió tu cotización COT-0012 (3.ª vez) · $260.000 · Parasail para el dom 15 nov · 2 personas · vence el mar 24 nov`, '573112000001'],
    })
    expect(m!.variables).toHaveLength(EXPECTED_VARIABLES.pendingAdvisor.body + EXPECTED_VARIABLES.pendingAdvisor.buttons)
    expect(buildHotQuoteMessages(hot(), ['+1', '+2']).map((x) => x.variables[1]!.startsWith('🔥 Abrió tu cotización COT-0012 · '))).toEqual([true, true])
  })
  it('cotización con varios productos: cada número de la lista solo con los suyos (sin el total de lo que no es suyo)', () => {
    // Un plan libre (sin experiencia: «Otros productos») y un parasail.
    const q = hot({ items: [
      { name: 'Tour Islas del Rosario', date: '2026-11-27', adults: 2, children: 0, experience_id: null },
      { name: 'Parasail', date: '2026-11-28', adults: 2, children: 0, experience_id: 'parasail' },
    ] })
    const msgs = buildHotQuoteMessages(q, [{ phone: '+573001112233', products: null }, { phone: '+573104445566', products: ['parasail'] }, { phone: '+573207778899', products: ['otro'] }])
    expect(msgs.map((m) => m.to)).toEqual(['+573001112233', '+573104445566', '+573207778899'])
    expect(msgs[0]!.variables[1]).toBe('🔥 Abrió tu cotización COT-0012 · $260.000 · Tour Islas del Rosario y 1 más para el vie 27 nov · 2 personas · vence el mar 24 nov')
    expect(msgs[1]!.variables[1]).toBe('🔥 Abrió tu cotización COT-0012 · Parasail para el sáb 28 nov · 2 personas · vence el mar 24 nov')
    expect(msgs[2]!.variables[1]).toBe('🔥 Abrió tu cotización COT-0012 · Tour Islas del Rosario para el vie 27 nov · 2 personas · vence el mar 24 nov')
    // Quien solo tiene «Otros productos» no recibe el aviso de una cotización que solo es de parasail.
    expect(buildHotQuoteMessages(hot(), [{ phone: '+573207778899', products: ['otro'] }])).toEqual([])
  })
  it('recordatorio con la plantilla propia: nombre, plan, cuándo vence y el código del enlace', () => {
    const m = buildExpiryMessage(expiring(), true)!
    expect(m).toEqual({ kind: 'quoteExpiry', to: '+573112000002', variables: ['Tom', 'Parasail y 1 más para el vie 20 nov · 1 persona', 'mañana (jue 19 nov)', 'wxyz6789'] })
    expect(m.variables).toHaveLength(EXPECTED_VARIABLES.quoteExpiry.body + EXPECTED_VARIABLES.quoteExpiry.buttons)
  })
  it('sin plantilla propia usa la de reactivación (nombre y plan); sin celular válido no hay mensaje', () => {
    expect(buildExpiryMessage(expiring(), false)).toEqual({ kind: 'prospectReminder', to: '+573112000002', variables: ['Tom', 'Parasail y 1 más para el vie 20 nov · 1 persona'] })
    expect(buildExpiryMessage(expiring({ phone: '12' }), true)).toBeNull()
  })
  it('sin celular (solo usuario de WhatsApp): el aviso dice su usuario y el recordatorio va a su chat de Superchat', () => {
    const [m] = buildHotQuoteMessages(hot({ phone: '', wa_username: 'ana.sai' }), ['+573001112233'])
    expect(m!.variables[0]).toBe('Rita Paz · @ana.sai')
    expect(m!.variables[2]).toBe('0')
    expect(buildExpiryMessage(expiring({ phone: '', wa_username: 'tom.ruiz', wa_handle_id: 'ch_TomRuiz1' }), true)?.to).toBe('ch_TomRuiz1')
    expect(buildExpiryMessage(expiring({ phone: '', wa_username: 'tom.ruiz', wa_handle_id: null }), true)).toBeNull()
  })
  it('pedido de renovación al asesor: misma plantilla, con 🔁, cuándo venció y que se renueva en el panel', () => {
    const [m] = buildRenewRequestMessages(renewReq(), ['+573001112233'])
    expect(m).toEqual({
      kind: 'pendingAdvisor',
      to: '+573001112233',
      variables: ['Rita Paz · +573112000001', '🔁 Pide renovar su cotización COT-0009 (venció el mar 17 nov) · $260.000 · Parasail para el dom 15 nov · 2 personas · Renuévala en el panel: mismo enlace', '573112000001'],
    })
    expect(m!.variables).toHaveLength(EXPECTED_VARIABLES.pendingAdvisor.body + EXPECTED_VARIABLES.pendingAdvisor.buttons)
    expect(buildRenewRequestMessages(renewReq({ phone: '', wa_username: 'ana.sai' }), ['+1'])[0]!.variables[0]).toBe('Rita Paz · @ana.sai')
  })
  it('textos', () => {
    expect(whenExpires('2026-11-18', '2026-11-18')).toBe('hoy (mié 18 nov)')
    expect(planOf([])).toBe('tu plan')
  })
})

describe('la tarea', () => {
  let rpcs: string[]
  let sent: { to: string; template_id: string; values: string[] }[]
  let hotRows: HotQuote[]
  let expRows: ExpiringQuote[]
  let renewRows: RenewRequest[]
  let panel: Record<string, string>
  beforeEach(() => {
    rpcs = []
    sent = []
    hotRows = [hot()]
    expRows = [expiring()]
    renewRows = []
    panel = {}
    for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'mc_wa_1', SUPERCHAT_TPL_PENDING_ADVISOR: 'tn_pend' })) vi.stubEnv(k, v)
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = String(url)
      const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
      if (u.includes('/rpc/claim_hot_quotes')) { rpcs.push('hot'); return ok(hotRows) }
      if (u.includes('/rpc/claim_quote_expiry_reminders')) { rpcs.push('expiry'); return ok(expRows) }
      if (u.includes('/rpc/claim_quote_renew_requests')) { rpcs.push('renew'); return ok(renewRows) }
      if (u.includes('whatsapp_template_settings')) return ok([panel])
      if (u.includes('whatsapp_report_settings')) return ok([{ managed: true }])
      if (u.includes('whatsapp_recipients')) return ok([{ id: 'r1', phone: '+573009998877', notify_pending: true, active: true }])
      if (u.includes('/staff?')) return ok([{ user_id: 'u-otro', role: 'advisor', whatsapp: '+573009998877' }, { user_id: 'u-admin', role: 'admin', whatsapp: '+573005554433' }])
      if (u.includes('/templates/')) return ok({ id: 'x', name: 'x', status: 'APPROVED', content: { variables: [1, 2, 3, 4].map((position) => ({ position })), buttons: [] } })
      if (u.endsWith('/messages') && init.method === 'POST') {
        const b = JSON.parse(init.body!) as { to: { identifier: string }[]; content: { template_id: string; variables: { value: string }[] } }
        sent.push({ to: b.to[0]!.identifier, template_id: b.content.template_id, values: b.content.variables.map((v) => v.value) })
        return ok({ id: 'ms_1' })
      }
      return ok([])
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  const run = async (hour: number) => {
    const r = await runQuoteAlerts(hour, 9)
    await Promise.all(r.sends)
    return r
  }

  it('de noche no avisa ni recuerda nada (ni siquiera reclama: queda en la lista «Hoy»)', async () => {
    expect(await run(23)).toMatchObject({ hot: 0, expiry: 0 })
    expect(await run(6)).toMatchObject({ hot: 0, expiry: 0 })
    expect(rpcs).toEqual([])
  })
  it('a las 8: avisa al asesor, pero el recordatorio al cliente espera la hora de los recordatorios', async () => {
    expect(await run(8)).toMatchObject({ hot: 1, expiry: 0, renew: 0 })
    expect(rpcs).toEqual(['hot', 'renew'])
    expect(sent).toEqual([expect.objectContaining({ to: '+573001112233', template_id: 'tn_pend' })])
  })
  it('si el asesor no tiene WhatsApp, el aviso va al administrador (nunca a la lista de ventas ni a otro asesor)', async () => {
    hotRows = [hot({ advisor_whatsapp: null })]
    await run(10)
    expect(sent.filter((s) => s.template_id === 'tn_pend').map((s) => s.to)).toEqual(['+573005554433'])
  })
  it('el recordatorio usa la plantilla propia si está escrita en el panel', async () => {
    panel = { quote_expiry_template_id: 'tn_vence' }
    hotRows = []
    await run(10)
    expect(sent).toEqual([{ to: '+573112000002', template_id: 'tn_vence', values: ['Tom', 'Parasail y 1 más para el vie 20 nov · 1 persona', 'mañana (jue 19 nov)', 'wxyz6789'] }])
  })
  it('sin plantilla propia, la de reactivación; sin ninguna, no sale y queda en la bitácora', async () => {
    hotRows = []
    vi.stubEnv('SUPERCHAT_TPL_PROSPECT_REMINDER', 'tn_react')
    await run(10)
    expect(sent.map((s) => s.template_id)).toEqual(['tn_react'])
    vi.stubEnv('SUPERCHAT_TPL_PROSPECT_REMINDER', '')
    sent = []
    await run(10)
    expect(sent).toEqual([])
  })
  it('el pedido de renovación del cliente: de día sale al asesor; de noche ni se reclama', async () => {
    hotRows = []
    expRows = []
    renewRows = [renewReq()]
    expect(await run(23)).toMatchObject({ renew: 0 })
    expect(rpcs).not.toContain('renew')
    expect(await run(10)).toMatchObject({ renew: 1 })
    expect(sent).toEqual([expect.objectContaining({ to: '+573001112233', template_id: 'tn_pend', values: expect.arrayContaining([expect.stringMatching(/^🔁 Pide renovar su cotización COT-0009/)]) })])
  })
  it('sin WhatsApp del asesor, el pedido va al administrador', async () => {
    hotRows = []
    expRows = []
    renewRows = [renewReq({ advisor_whatsapp: null })]
    await run(10)
    expect(sent.map((s) => s.to)).toEqual(['+573005554433'])
  })
  it('si la base no responde, no rompe la tarea', async () => {
    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }))
    expect(await run(10)).toMatchObject({ hot: 0, expiry: 0 })
  })
})
