import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { networkOf, openedByTeam, rememberTeamIp, teamNetHash } from './_lib/quoteTeamIp.js'

/** «La abrió N veces» sin contar al equipo: la red desde donde el asesor creó, editó o envió la cotización no suma visitas. */

const QID = '0f0e0d0c-0b0a-4908-8706-050403020100'
const from = (ip: string) => new Request('https://parasail.test/api/quote', { headers: { 'x-real-ip': ip } })

let calls: { url: string; method: string; body: unknown }[]
let teamRows: unknown[]
let status: number

beforeEach(() => {
  calls = []
  teamRows = []
  status = 200
  vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k')
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    if (status !== 200) return new Response('{"code":"PGRST205"}', { status })
    return new Response(JSON.stringify(init.method === 'POST' ? null : teamRows), { status: init.method === 'POST' ? 201 : 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('la red de una IP', () => {
  it('IPv4: la misma IP', () => {
    expect(networkOf('181.49.12.7')).toBe('181.49.12.7')
    expect(networkOf('::ffff:181.49.12.7')).toBe('181.49.12.7')
  })

  it('IPv6: los primeros 64 bits, así el computador del asesor se reconoce aunque cambie su dirección temporal', () => {
    expect(networkOf('2800:484:a1b2:3c00:1111:2222:3333:4444')).toBe('2800:484:a1b2:3c00::/64')
    expect(networkOf('2800:0484:A1B2:3C00:aaaa::1')).toBe('2800:484:a1b2:3c00::/64')
    expect(networkOf('2800:484::1')).toBe('2800:484:0:0::/64')
    expect(networkOf('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })

  it('la huella no es la IP, es igual para la misma red y distinta para otra', () => {
    const a = teamNetHash(from('2800:484:a1b2:3c00:1111:2222:3333:4444'))
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(teamNetHash(from('2800:484:a1b2:3c00:9999:8888:7777:6666'))).toBe(a)
    expect(teamNetHash(from('2800:484:a1b2:3c01:1111:2222:3333:4444'))).not.toBe(a)
    expect(teamNetHash(from('181.49.12.7'))).not.toBe(teamNetHash(from('181.49.12.8')))
    expect(teamNetHash(new Request('https://parasail.test/'))).toBeNull()
  })
})

describe('anotar la red del equipo', () => {
  it('guarda la huella de la red (nunca la IP) en la cotización; si ya estaba, la base la ignora', async () => {
    await rememberTeamIp(QID, from('181.49.12.7'))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.url).toBe('https://x.supabase.co/rest/v1/quote_team_ips')
    expect(calls[0]!.body).toEqual({ quote_id: QID, ip_hash: teamNetHash(from('181.49.12.7')) })
    expect(JSON.stringify(calls[0]!.body)).not.toContain('181.49')
  })

  it('sin IP o con un id que no es de cotización no anota nada; sin la migración no falla', async () => {
    await rememberTeamIp(QID, new Request('https://parasail.test/'))
    await rememberTeamIp('no-es-un-id', from('181.49.12.7'))
    expect(calls).toHaveLength(0)
    status = 404
    await expect(rememberTeamIp(QID, from('181.49.12.7'))).resolves.toBeUndefined()
  })
})

describe('¿la abre el equipo?', () => {
  it('sí, si la red está anotada en ESA cotización (por su código corto o el enlace largo de antes)', async () => {
    teamRows = [{ quote_id: QID }]
    expect(await openedByTeam('k7p2qx9m', from('181.49.12.7'))).toBe(true)
    expect(calls[0]!.url).toContain(`ip_hash=eq.${teamNetHash(from('181.49.12.7'))}`)
    expect(calls[0]!.url).toContain('quotes.slug=eq.K7P2QX9M')
    expect(await openedByTeam('a'.repeat(64), from('181.49.12.7'))).toBe(true)
    expect(calls[1]!.url).toContain(`quotes.token=eq.${'a'.repeat(64)}`)
  })

  it('no, si la red no está anotada, si el código no es válido, o si la base no responde (ante la duda se cuenta la visita)', async () => {
    expect(await openedByTeam('K7P2QX9M', from('181.49.12.7'))).toBe(false)
    expect(await openedByTeam('no valido', from('181.49.12.7'))).toBe(false)
    status = 404
    expect(await openedByTeam('K7P2QX9M', from('181.49.12.7'))).toBe(false)
    expect(await openedByTeam('K7P2QX9M', new Request('https://parasail.test/'))).toBe(false)
  })
})
