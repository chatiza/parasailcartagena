import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RPC } from './_lib/admin/handlers.js'

/**
 * El panel llama a la base por /api/admin/rpc/<nombre> y el servidor solo acepta las funciones de su lista (RPC). Si el panel usa una
 * función que no está en la lista, en producción responde 404 (unknown_rpc) aunque las pruebas del panel pasen (simulan el servidor).
 * Esta prueba lee el código del panel y exige que cada `api.rpc('…')` esté en la lista.
 */

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f) ? [p] : []
  })

const CALL = /api\.rpc(?:<[^>()]*>)?\(\s*'([a-z_]+)'/g

describe('funciones que el panel puede llamar', () => {
  const used = new Map<string, string>()
  for (const f of files(join(__dirname, '..', 'src'))) for (const m of readFileSync(f, 'utf8').matchAll(CALL)) used.set(m[1]!, f)

  it('encuentra las llamadas del panel', () => {
    expect(used.size).toBeGreaterThan(50)
    expect(used.has('link_prospect')).toBe(true)
  })

  it('cada api.rpc del panel está en la lista del servidor', () => {
    const missing = [...used].filter(([name]) => !Object.hasOwn(RPC, name)).map(([name, file]) => `${name} (${file})`)
    expect(missing).toEqual([])
  })

  it('link_prospect: el potencial y una sola de las dos (cotización o venta), para administrador y asesores', () => {
    expect(RPC.link_prospect).toEqual({ roles: ['admin', 'advisor'], args: { p_id: 'uuid', p_quote: 'uuid?', p_booking: 'uuid?' }, required: ['p_id'] })
  })
})
