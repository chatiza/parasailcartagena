import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { customerDetail, customerSegments } from './_lib/admin/customers.js'
import { crmFunnel } from './_lib/admin/crmFunnel.js'
import { crmTeam, crmToday, referralsBoard, teamMonth } from './_lib/admin/crmToday.js'
import { customerFilters, LISTS, prospectFilters } from './_lib/admin/lists.js'
import type { Session } from './_lib/admin/session.js'

/** Directorio de clientes: búsqueda (filtros que llegan a PostgREST) y la ficha con su historial. */

const SB = 'https://x.supabase.co'
const CID = '11111111-2222-4333-8444-555555555555'
type Call = { method: string; url: string; body?: unknown }
let calls: Call[]
let detailStatus: number

const advisor: Session = { token: 'jwt', me: { id: 'u2', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null }, setCookies: [] }
const provider: Session = { ...advisor, me: { ...advisor.me, role: 'provider' } }
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
const f = (q: Record<string, string>) => customerFilters(new URLSearchParams(q))

describe('buscar clientes', () => {
  it('por nombre: cada palabra, sin tildes ni mayúsculas', () => {
    expect(f({ q: 'Ána  PÉREZ' })).toEqual(['search=like.*ana*', 'search=like.*perez*'])
  })

  it('por celular: los últimos 10 dígitos, escritos como sea', () => {
    expect(f({ q: '300 123' })).toEqual(['phone_key=like.*300123*'])
    expect(f({ q: '+57 300 111 2233' })).toEqual(['phone_key=like.*3001112233*'])
  })

  it('nombre y celular a la vez', () => {
    expect(f({ q: 'ana 3001' })).toEqual(['search=like.*ana*', 'phone_key=like.*3001*'])
  })

  it('sin nada útil que buscar no devuelve a todos', () => {
    expect(f({ q: '12' })).toEqual(['id=is.null'])
    expect(f({})).toEqual([])
  })

  it('un celular exacto (para «este celular ya es de…»)', () => {
    expect(f({ phone: '+573001112233' })).toEqual(['phone_key=eq.3001112233'])
    expect(f({ phone: '123' })).toEqual([])
  })

  it('nada que altere la consulta pasa (caracteres especiales fuera)', () => {
    expect(f({ q: 'ana*,or=(x)' }).every((x) => !/[(),]/.test(x.split('=').slice(1).join('=')))).toBe(true)
  })

  it('por grupo: solo los grupos conocidos (lo demás se ignora)', () => {
    expect(f({ segment: 'en_isla_sin_plan' })).toEqual(['segments=cs.%7Ben_isla_sin_plan%7D'])
    expect(f({ segment: 'recompra', q: 'ana' })).toEqual(['segments=cs.%7Brecompra%7D', 'search=like.*ana*'])
    expect(f({ segment: 'todos),or=(x' })).toEqual([])
  })

  it('trae la estadía y los grupos de cada cliente', () => {
    expect(LISTS.customers!.select(advisor)).toContain('stay_from,stay_until')
    expect(LISTS.customers!.select(advisor)).toContain('segments')
  })

  it('solo administrador y asesores; consulta la vista con cifras', () => {
    expect(LISTS.customers!.roles).toEqual(['admin', 'advisor'])
    expect(LISTS.customers!.rel).toBe('customers_panel')
    expect(LISTS.customers!.select(advisor)).not.toContain('search')
  })
})

describe('ficha del cliente', () => {
  beforeEach(() => {
    calls = []
    detailStatus = 200
    for (const [k, v] of Object.entries({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' })) vi.stubEnv(k, v)
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      calls.push({ method: init.method ?? 'GET', url, body: init.body ? JSON.parse(init.body) : undefined })
      if (url === `${SB}/rest/v1/rpc/customer_segment_counts`) return json({ en_isla: 2 })
      if (url === `${SB}/rest/v1/rpc/crm_funnel`) return json({ prospects: {} })
      if (url === `${SB}/rest/v1/rpc/crm_today`) return json({ counts: { total: 0 } })
      if (url === `${SB}/rest/v1/rpc/crm_team`) return json([{ id: 'u2', name: 'Asesor', role: 'advisor' }])
      if (url === `${SB}/rest/v1/rpc/team_month`) return json({ me: null })
      if (url === `${SB}/rest/v1/rpc/referrals_board`) return json({ totals: {} })
      if (url === `${SB}/rest/v1/rpc/customer_detail`) {
        return detailStatus === 200 ? json({ customer: { id: CID, name: 'Ana Pérez' }, bookings: [], quotes: [], prospects: [], leads: [] }) : json({ message: 'not_found' }, 400)
      }
      return json({}, 404)
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('pide el historial con la sesión del asesor', async () => {
    const res = await customerDetail(advisor, CID)
    expect(res.status).toBe(200)
    expect((await res.json()).customer.name).toBe('Ana Pérez')
    expect(calls).toEqual([expect.objectContaining({ method: 'POST', url: `${SB}/rest/v1/rpc/customer_detail`, body: { p_id: CID } })])
  })

  it('cuántos hay en cada grupo', async () => {
    const res = await customerSegments(advisor)
    expect(await res.json()).toEqual({ counts: { en_isla: 2 } })
    expect(calls).toEqual([expect.objectContaining({ method: 'POST', url: `${SB}/rest/v1/rpc/customer_segment_counts` })])
    await expect(customerSegments(provider)).rejects.toMatchObject({ status: 403 })
  })

  it('Embudo: solo el administrador, con un periodo válido, y pide crm_funnel', async () => {
    const admin: Session = { ...advisor, me: { ...advisor.me, role: 'admin' } }
    await expect(crmFunnel(advisor, new URLSearchParams({ from: '2026-11-01', to: '2026-11-30' }))).rejects.toMatchObject({ status: 403 })
    await expect(crmFunnel(admin, new URLSearchParams({ from: '2026-11-01' }))).rejects.toMatchObject({ status: 400, code: 'invalid_date' })
    expect(calls).toEqual([])
    const res = await crmFunnel(admin, new URLSearchParams({ from: '2026-11-01', to: '2026-11-30' }))
    expect(res.status).toBe(200)
    expect(calls).toEqual([expect.objectContaining({ method: 'POST', url: `${SB}/rest/v1/rpc/crm_funnel`, body: { p_from: '2026-11-01', p_to: '2026-11-30' } })])
  })

  it('«Hoy»: el asesor siempre pide lo suyo; el administrador, todo el equipo o una persona', async () => {
    const admin: Session = { ...advisor, me: { ...advisor.me, role: 'admin' } }
    await expect(crmToday(provider, new URLSearchParams())).rejects.toMatchObject({ status: 403 })
    await expect(crmToday(admin, new URLSearchParams({ user: 'x' }))).rejects.toMatchObject({ status: 400 })
    expect(calls).toEqual([])
    await crmToday(advisor, new URLSearchParams({ user: CID }))
    await crmToday(admin, new URLSearchParams())
    await crmToday(admin, new URLSearchParams({ user: CID }))
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      [`${SB}/rest/v1/rpc/crm_today`, { p_user: null }],
      [`${SB}/rest/v1/rpc/crm_today`, { p_user: null }],
      [`${SB}/rest/v1/rpc/crm_today`, { p_user: CID }],
    ])
  })

  it('Metas: el asesor siempre pide lo suyo; el administrador, el equipo o una persona; el mes es una fecha', async () => {
    const admin: Session = { ...advisor, me: { ...advisor.me, role: 'admin' } }
    await expect(teamMonth(provider, new URLSearchParams())).rejects.toMatchObject({ status: 403 })
    await expect(teamMonth(admin, new URLSearchParams({ month: '2026-13' }))).rejects.toMatchObject({ code: 'invalid_date' })
    await expect(teamMonth(admin, new URLSearchParams({ user: 'x' }))).rejects.toMatchObject({ status: 400 })
    expect(calls).toEqual([])
    await teamMonth(advisor, new URLSearchParams({ month: '2026-11-01', user: CID }))
    await teamMonth(admin, new URLSearchParams({ month: '2026-11-01', user: CID }))
    await teamMonth(admin, new URLSearchParams())
    expect(calls.map((c) => c.body)).toEqual([{ p_month: '2026-11-01', p_user: null }, { p_month: '2026-11-01', p_user: CID }, { p_month: null, p_user: null }])
  })

  it('Referidos: el tablero es solo del administrador', async () => {
    const admin: Session = { ...advisor, me: { ...advisor.me, role: 'admin' } }
    await expect(referralsBoard(advisor)).rejects.toMatchObject({ status: 403 })
    await expect(referralsBoard(provider)).rejects.toMatchObject({ status: 403 })
    expect(calls).toEqual([])
    await referralsBoard(admin)
    expect(calls.map((c) => [c.url, c.body])).toEqual([[`${SB}/rest/v1/rpc/referrals_board`, {}]])
  })

  it('el equipo comercial (nombres para el dueño): administrador y asesores', async () => {
    await expect(crmTeam(provider)).rejects.toMatchObject({ status: 403 })
    expect(await (await crmTeam(advisor)).json()).toEqual({ rows: [{ id: 'u2', name: 'Asesor', role: 'advisor' }] })
  })

  it('potenciales por dueño: los míos, por tomar o los de una persona', () => {
    const pf = (q: Record<string, string>) => prospectFilters(new URLSearchParams(q), advisor)
    expect(pf({ owner: 'me' })).toEqual(['owner_id=eq.u2'])
    expect(pf({ owner: 'none', status: 'open' })).toEqual(['status=eq.open', 'owner_id=is.null'])
    expect(pf({ owner: CID })).toEqual([`owner_id=eq.${CID}`])
    expect(pf({ owner: 'x' })).toEqual([])
    expect(LISTS.prospects!.select(advisor)).toContain('owner_id')
  })

  it('un cliente que no existe responde 404', async () => {
    detailStatus = 404
    await expect(customerDetail(advisor, CID)).rejects.toMatchObject({ status: 404, code: 'not_found' })
  })

  it('el proveedor no entra y un id inválido ni llega a la base', async () => {
    await expect(customerDetail(provider, CID)).rejects.toMatchObject({ status: 403 })
    await expect(customerDetail(advisor, 'x')).rejects.toMatchObject({ status: 404 })
    expect(calls).toEqual([])
  })
})
