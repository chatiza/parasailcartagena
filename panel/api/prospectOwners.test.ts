import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assigneeOf, runProspectOwners } from './_lib/prospectOwners.js'

/** El dueño del potencial = quien tiene asignada la conversación en Superchat: cuál conversación manda y la tarea de cada 5 minutos. */

describe('a quién está asignada', () => {
  const conv = (over: Record<string, unknown>) => ({ id: 'cv', status: 'open', channel: { id: 'mc_parasail' }, assigned_users: [{ email: 'laura@parasail.co' }], ...over })
  it('la conversación del canal de Parasail Cartagena; si hay varias, la abierta', () => {
    expect(assigneeOf([conv({ channel: { id: 'mc_otra' }, assigned_users: [{ email: 'x@otra.co' }] }), conv({})], 'mc_parasail')).toBe('laura@parasail.co')
    expect(assigneeOf([conv({ status: 'done', assigned_users: [{ email: 'viejo@parasail.co' }] }), conv({ assigned_users: [{ email: 'Pedro@Parasail.co ' }] })], 'mc_parasail')).toBe('pedro@parasail.co')
  })
  it('sin asignar → null; sin conversación en el canal (o solo spam) → no se sabe', () => {
    expect(assigneeOf([conv({ assigned_users: [] })], 'mc_parasail')).toBeNull()
    expect(assigneeOf([conv({ channel: { id: 'mc_otra' } })], 'mc_parasail')).toBeUndefined()
    expect(assigneeOf([conv({ status: 'spam' })], 'mc_parasail')).toBeUndefined()
    expect(assigneeOf([], undefined)).toBeUndefined()
  })
  it('el Instagram de Parasail Cartagena también cuenta (no el de otra marca)', () => {
    const own = ['mc_parasail', 'mc_ig_parasail']
    const ig = (over: Record<string, unknown> = {}) => conv({ channel: { id: 'mc_ig_parasail', type: 'instagram' }, assigned_users: [{ email: 'Sofia@Parasail.co' }], ...over })
    // Solo escribió por Instagram → su asesor.
    expect(assigneeOf([ig()], own)).toBe('sofia@parasail.co')
    expect(assigneeOf([conv({ channel: { id: 'mc_otra' }, assigned_users: [{ email: 'x@otra.co' }] }), ig()], own)).toBe('sofia@parasail.co')
    // En los dos: manda la abierta…
    expect(assigneeOf([conv({ status: 'done' }), ig()], own)).toBe('sofia@parasail.co')
    expect(assigneeOf([conv({}), ig({ status: 'done' })], own)).toBe('laura@parasail.co')
    // …con el mismo estado, la que tiene asesor; si las dos lo tienen, la de WhatsApp.
    expect(assigneeOf([conv({ assigned_users: [] }), ig()], own)).toBe('sofia@parasail.co')
    expect(assigneeOf([conv({}), ig()], own)).toBe('laura@parasail.co')
    expect(assigneeOf([conv({ assigned_users: [] }), ig({ assigned_users: [] })], own)).toBeNull()
    // Solo el WhatsApp configurado (sin Instagram) → el Instagram no cuenta.
    expect(assigneeOf([ig()], 'mc_parasail')).toBeUndefined()
    expect(assigneeOf([ig()], [])).toBe('sofia@parasail.co')
  })
})

describe('la tarea de cada 5 minutos', () => {
  let calls: { url: string; body?: Record<string, unknown> }[]
  let busyFor: string | null
  beforeEach(() => {
    calls = []
    busyFor = null
    for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail' })) vi.stubEnv(k, v)
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : undefined })
      const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
      if (url.endsWith('/rpc/prospects_owner_due')) return ok([{ contact_id: 'ct_a' }, { contact_id: 'ct_b' }, { contact_id: 'ct_c' }, { contact_id: 'ct_d' }, { contact_id: 'ct_e' }])
      const m = /\/contacts\/(ct_\w+)\/conversations/.exec(url)
      if (m) {
        if (m[1] === busyFor) return new Response('{}', { status: 429 })
        if (m[1] === 'ct_c') return new Response('{}', { status: 500 })
        return ok({ results: [{ id: 'cv', status: 'open', channel: { id: 'mc_parasail' }, assigned_users: m[1] === 'ct_b' ? [] : [{ email: 'laura@parasail.co' }] }] })
      }
      if (url.endsWith('/rpc/prospect_owner_from_superchat')) {
        const b = JSON.parse(init.body!) as { p_email: string | null; p_ok: boolean }
        return ok({ action: !b.p_ok ? 'unknown' : b.p_email ? 'assigned' : 'unassigned' })
      }
      return new Response('{}', { status: 404 })
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('revisa los que tocan y aplica a cada uno lo que dice Superchat (si no se pudo leer, solo queda revisado)', async () => {
    expect(await runProspectOwners(20)).toEqual({ checked: 5, assigned: 3 })
    expect(calls[0]!.body).toEqual({ p_limit: 20 })
    const sent = calls.filter((c) => c.url.endsWith('/rpc/prospect_owner_from_superchat')).map((c) => c.body)
    expect(sent).toContainEqual({ p_contact: 'ct_a', p_email: 'laura@parasail.co', p_ok: true })
    expect(sent).toContainEqual({ p_contact: 'ct_b', p_email: null, p_ok: true })
    expect(sent).toContainEqual({ p_contact: 'ct_c', p_email: null, p_ok: false })
  })

  it('si Superchat pide calma (429), para y sigue en la próxima vuelta', async () => {
    busyFor = 'ct_b'
    expect(await runProspectOwners(20)).toEqual({ checked: 3, assigned: 2, stopped: 'busy' })
    expect(calls.some((c) => c.url.includes('/contacts/ct_e/'))).toBe(false)
  })
})
