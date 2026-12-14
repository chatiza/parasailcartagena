import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import Providers from './pages/Providers'

/** Proveedores → Liquidaciones → abrir una: el botón del PDF para mandárselo al proveedor. */

const SID = 'a1b2c3d4-1111-4111-8111-111111111111'
const settlement = {
  id: SID, provider_id: 'p1', provider: { name: 'Discovery' }, period_from: '2026-11-01', period_to: '2026-11-30', status: 'draft',
  commission_total_cop: 2400000, adjustments_cop: 0, total_cop: 2400000, collected_cop: 721000, net_cop: 1679000, paid_at: null,
  payment_method: null, payment_reference: null, notes: null, created_at: '2026-12-02T15:00:00Z', experience_id: 'velero', only_attended: true,
}

beforeEach(() => {
  vi.stubGlobal('fetch', async (input: string) => {
    const u = String(input)
    if (u.includes(`/settlements/${SID}`)) return new Response(JSON.stringify({ settlement, bookings: [], adjustments: [] }), { status: 200 })
    if (u.includes('/settlements')) return new Response(JSON.stringify({ rows: [settlement], total: 1, page: 1, size: 50 }), { status: 200 })
    if (u.includes('/providers')) return new Response(JSON.stringify({ rows: [{ id: 'p1', name: 'Discovery', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
    return new Response(JSON.stringify(u.includes('provider-summary') ? [] : { rows: [], total: 0, page: 1, size: 50 }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('PDF de la liquidación', () => {
  it('se descarga desde la liquidación abierta, también en borrador', async () => {
    const user = userEvent.setup()
    render(<AdminProvider me={{ id: 'a', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }} signOut={() => undefined}><Providers /></AdminProvider>)
    await user.click(await screen.findByText('Liquidaciones'))
    await user.click(await screen.findByRole('button', { name: /Discovery/ }))
    const dlg = await screen.findByRole('dialog', { name: 'Liquidación · Discovery' })
    const link = await within(dlg).findByRole('link', { name: /Descargar PDF para Discovery/ })
    expect(link).toHaveAttribute('href', `/api/admin/settlements/${SID}/pdf`)
    expect(link).toHaveAttribute('target', '_blank')
  })
})
