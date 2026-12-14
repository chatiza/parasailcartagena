import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AdminProvider } from './context'
import Providers from './pages/Providers'

/** Proveedores → Resumen: con un número impar de proveedores, la última tarjeta ocupa todo el ancho (no queda media pantalla en blanco). */

const prov = (id: string, name: string) => ({
  id, name, active: true, bookings: 22, passengers: 55, sales_cop: 7800000, commission_generated_cop: 5950000, commission_paid_cop: 0,
  commission_pending_cop: 5950000, adjustments_cop: 0, settled_cop: 0, owed_now_cop: 8080000, provider_collected_cop: 4535000, net_owed_now_cop: 3545000,
})
const NAMES = ['Discovery', 'Velero Sky', 'Paddle Glow']

const show = (n: number) => {
  const list = NAMES.slice(0, n).map((name, i) => prov(`p${i + 1}`, name))
  vi.stubGlobal('fetch', async (input: string) => {
    const u = String(input)
    if (u.includes('provider-summary')) return new Response(JSON.stringify(list), { status: 200 })
    return new Response(JSON.stringify({ rows: list.map((p) => ({ id: p.id, name: p.name, active: true })), total: n, page: 1, size: 100 }), { status: 200 })
  })
  render(<AdminProvider me={{ id: 'a', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }} signOut={() => undefined}><Providers /></AdminProvider>)
}
/** ¿La tarjeta de este proveedor ocupa las 2 columnas en pantalla grande? */
const isWide = async (name: string) => (await screen.findByRole('heading', { name })).closest('section')!.classList.contains('lg:col-span-2')

afterEach(() => vi.unstubAllGlobals())

describe('tarjetas de proveedores sin espacio en blanco', () => {
  it('un solo proveedor: su tarjeta ocupa todo el ancho', async () => {
    show(1)
    expect(await isWide('Discovery')).toBe(true)
  })
  it('dos proveedores: lado a lado, ninguno a todo el ancho', async () => {
    show(2)
    expect(await isWide('Discovery')).toBe(false)
    expect(await isWide('Velero Sky')).toBe(false)
  })
  it('tres proveedores: solo el último ocupa todo el ancho', async () => {
    show(3)
    expect(await isWide('Discovery')).toBe(false)
    expect(await isWide('Velero Sky')).toBe(false)
    expect(await isWide('Paddle Glow')).toBe(true)
  })
})
