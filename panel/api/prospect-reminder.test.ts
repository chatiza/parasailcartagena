import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claimProspectReminders, type ProspectReminderRow } from './_lib/store.js'
import { buildProspectMessages, EXPECTED_VARIABLES } from './_lib/whatsapp-notify.js'
import { hourInColombia } from './_lib/validate.js'

const row = (over: Partial<ProspectReminderRow> = {}): ProspectReminderRow => ({
  id: 'p1', holder_name: 'Ana María Pérez', holder_phone: '+57 3001234567', wa_username: null, plan: 'Cabalgata', plan_date: '2026-11-15', pax: 2, followup_date: '2026-11-14', ...over,
})

let calls: { url: string; method: string; body?: Record<string, unknown> }[]
beforeEach(() => {
  calls = []
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    return new Response(JSON.stringify([row()]), { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('recordatorio programado de un potencial', () => {
  it('escribe al cliente con su plan y avisa a cada asesor con el botón del chat', () => {
    const msgs = buildProspectMessages(row(), ['+573101112233'])
    expect(msgs.map((m) => [m.kind, m.to])).toEqual([['prospectReminder', '+573001234567'], ['pendingAdvisor', '+573101112233']])
    expect(msgs[0]!.variables).toEqual(['Ana', 'Cabalgata para el dom 15 nov · 2 personas'])
    expect(msgs[1]!.variables).toEqual(['Ana María Pérez · +57 3001234567', 'Hoy toca recordarle · Cabalgata para el dom 15 nov · 2 personas · Se le envió la plantilla', '573001234567'])
    for (const m of msgs) expect(m.variables).toHaveLength(EXPECTED_VARIABLES[m.kind].body + EXPECTED_VARIABLES[m.kind].buttons)
  })
  it('sin número válido no hay plantilla al cliente, pero el asesor sí se entera y sabe que debe escribirle a mano', () => {
    const msgs = buildProspectMessages(row({ holder_phone: '', wa_username: '@ana' }), ['+573101112233'])
    expect(msgs.map((m) => m.kind)).toEqual(['pendingAdvisor'])
    expect(msgs[0]!.variables[0]).toBe('Ana María Pérez · @ana')
    expect(msgs[0]!.variables[1]).toContain('Sin número: escríbele a mano')
  })
  it('sin plan ni fecha usa un texto neutro', () => {
    const msgs = buildProspectMessages(row({ plan: '', plan_date: null, pax: null }), [])
    expect(msgs[0]!.variables).toEqual(['Ana', 'tu plan'])
  })
  it('reclama solo los abiertos, con envío automático, sin enviar y con el día llegado (o atrasado), y los marca de una vez', async () => {
    const rows = await claimProspectReminders('2026-11-14', Date.parse('2026-11-14T15:00:00Z'))
    expect(rows).toHaveLength(1)
    const c = calls.at(-1)!
    expect(c.method).toBe('PATCH')
    for (const f of ['status=eq.open', 'auto_remind=eq.true', 'reminder_sent_at=is.null', 'followup_date=lte.2026-11-14']) expect(c.url).toContain(f)
    expect(c.body).toEqual({ reminder_sent_at: '2026-11-14T15:00:00.000Z' })
  })
  it('la hora se cuenta en Colombia (UTC−5): a las 13:59 UTC aún son las 8, a las 14:00 UTC ya son las 9', () => {
    expect(hourInColombia(Date.parse('2026-11-14T13:59:00Z'))).toBe(8)
    expect(hourInColombia(Date.parse('2026-11-14T14:00:00Z'))).toBe(9)
    expect(hourInColombia(Date.parse('2026-11-14T04:59:00Z'))).toBe(23) // el día anterior en Colombia
  })
})

describe('recordatorios al cliente: se adaptan a las variables de la plantilla', () => {
  /** Superchat simulado: la plantilla del recordatorio tiene `vars` variables; guarda lo que se envía. */
  const superchat = (vars: number) => {
    const sent: { template_id: string; variables: { position: number; value: string }[] }[] = []
    vi.stubEnv('SUPERCHAT_API_KEY', 'sk_test')
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', 'mc_wa_1')
    vi.stubEnv('SUPERCHAT_TPL_PROSPECT_REMINDER', 'tn_potencial')
    vi.stubEnv('SUPERCHAT_TPL_LEAD_CUSTOMER', 'tn_lead')
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.includes('/templates/')) {
        const variables = Array.from({ length: vars }, (_, i) => ({ position: i + 1 }))
        return new Response(JSON.stringify({ id: url.split('/').pop(), name: 'x', status: 'APPROVED', content: { category: 'MARKETING', variables, buttons: [] } }), { status: 200 })
      }
      if (url.endsWith('/messages') && init.method === 'POST') {
        sent.push(JSON.parse(init.body!).content)
        return new Response('{"id":"mr_1"}', { status: 200 })
      }
      return new Response('[]', { status: 200 })
    })
    return sent
  }

  it('plantilla sin variables (reactivacion_viaje_proximo): se envía sin variables', async () => {
    const sent = superchat(0)
    const { sendMessages } = await import('./_lib/whatsapp-notify.js')
    const [r] = await sendMessages(buildProspectMessages(row(), []))
    expect(r!.ok).toBe(true)
    expect(sent).toEqual([expect.objectContaining({ template_id: 'tn_potencial', variables: [] })])
  })
  it('plantilla con 1 variable: solo el nombre; con 2: nombre y plan', async () => {
    let sent = superchat(1)
    const { sendMessages } = await import('./_lib/whatsapp-notify.js')
    await sendMessages(buildProspectMessages(row(), []))
    expect(sent[0]!.variables).toEqual([{ position: 1, value: 'Ana' }])
    sent = superchat(2)
    await sendMessages(buildProspectMessages(row(), []))
    expect(sent[0]!.variables).toEqual([{ position: 1, value: 'Ana' }, { position: 2, value: 'Cabalgata para el dom 15 nov · 2 personas' }])
  })
  it('las demás plantillas no se tocan: el aviso al asesor lleva siempre sus 3 variables', async () => {
    const sent = superchat(0)
    vi.stubEnv('SUPERCHAT_TPL_PENDING_ADVISOR', 'tn_asesor')
    const { sendMessages } = await import('./_lib/whatsapp-notify.js')
    await sendMessages(buildProspectMessages(row(), ['+573101112233']))
    expect(sent.find((c) => c.template_id === 'tn_asesor')!.variables).toHaveLength(3)
  })
  it('el panel marca «Variables OK» para un recordatorio con 0, 1 o 2 variables, y no con 3', async () => {
    const { variablesToSend } = await import('./_lib/whatsapp-notify.js')
    for (const kind of ['prospectReminder', 'leadCustomer'] as const) {
      expect([0, 1, 2, 3].map((n) => variablesToSend(kind, n))).toEqual([0, 1, 2, 2])
    }
    expect(variablesToSend('pendingAdvisor', 0)).toBe(3)
    superchat(0)
    const { diagnose } = await import('./_lib/whatsapp-diagnose.js')
    const t = (await diagnose()).templates.find((x) => x.kind === 'prospectReminder')!
    expect(t).toMatchObject({ variablesInTemplate: 0, variablesSentByCode: 0, matches: true })
  })
})

describe('el aviso de un potencial solo le llega a su dueño (o al administrador)', () => {
  const staff = [
    { user_id: 'u-sofia', role: 'advisor', whatsapp: '+573101112233' },
    { user_id: 'u-laura', role: 'advisor', whatsapp: '+573104445566' },
    { user_id: 'u-sin', role: 'advisor', whatsapp: null },
    { user_id: 'u-admin', role: 'admin', whatsapp: '+573109998877' },
  ]
  const serve = (status = 200) => {
    calls = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push({ url, method: 'GET' })
      return new Response(JSON.stringify(status === 200 ? staff : { message: 'x' }), { status })
    })
  }
  it('con dueño y número: solo él, nunca otro asesor', async () => {
    serve()
    const { ownerOrAdminNumbers } = await import('./_lib/recipients.js')
    expect(await ownerOrAdminNumbers('u-sofia')).toEqual(['+573101112233'])
    expect(calls[0]!.url).toContain('staff?select=user_id,role,whatsapp&active=eq.true')
  })
  it('sin dueño o sin número: los administradores', async () => {
    serve()
    const { ownerOrAdminNumbers } = await import('./_lib/recipients.js')
    expect(await ownerOrAdminNumbers(null)).toEqual(['+573109998877'])
    expect(await ownerOrAdminNumbers('u-sin')).toEqual(['+573109998877'])
    expect(await ownerOrAdminNumbers('u-inactivo')).toEqual(['+573109998877'])
  })
  it('si la base falla: a nadie del equipo (no a la lista de ventas)', async () => {
    serve(500)
    const { ownerOrAdminNumbers } = await import('./_lib/recipients.js')
    expect(await ownerOrAdminNumbers('u-sofia')).toEqual([])
  })
  it('reclama también el dueño de cada potencial', async () => {
    await claimProspectReminders('2026-11-14', Date.parse('2026-11-14T15:00:00Z'))
    expect(calls.at(-1)!.url).toContain('owner_id')
  })
})
