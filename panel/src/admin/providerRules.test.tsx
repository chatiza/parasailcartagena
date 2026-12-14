import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import Providers from './pages/Providers'

/** Proveedores → «Valor a pagar»: solo los valores vigentes a la vista; los anteriores se ven aparte y se pueden eliminar. */

const rule = (id: string, exp: string, amount: number, valid_to: string | null, active = true) => ({
  id, provider_id: 'p1', provider: { name: 'Discovery' }, experience_id: exp, kind: 'fixed_per_pax', percent_bp: null, amount_cop: amount,
  valid_from: '2026-11-04', valid_to, active, notes: null,
})
const rules = [rule('r1', 'paddle', 170000, null), rule('r2', 'paddle', 200000, '2026-11-13'), rule('r3', 'velero', 100000, '2026-11-04', false)]
let rpcs: { name: string; body: Record<string, unknown> }[]

beforeEach(() => {
  rpcs = []
  vi.stubGlobal('fetch', async (input: string, init: { body?: string } = {}) => {
    const u = String(input)
    if (u.includes('/rpc/')) {
      rpcs.push({ name: u.split('/rpc/')[1]!, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
    }
    if (u.includes('/rules')) return new Response(JSON.stringify({ rows: rules, total: 3, page: 1, size: 100 }), { status: 200 })
    if (u.includes('/providers')) return new Response(JSON.stringify({ rows: [{ id: 'p1', name: 'Discovery', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
    return new Response(JSON.stringify(u.includes('provider-summary') ? [] : { rows: [], total: 0, page: 1, size: 50 }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('valores netos vigentes y anteriores', () => {
  it('muestra solo los vigentes; los anteriores aparecen al pedirlos y se pueden eliminar con motivo', async () => {
    const user = userEvent.setup()
    render(<AdminProvider me={{ id: 'a', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }} signOut={() => undefined}><Providers /></AdminProvider>)
    await user.click(await screen.findByText('Historial de valores'))
    expect(await screen.findByText(/170\.000 netos por pasajero/)).toBeInTheDocument()
    expect(screen.queryByText(/200\.000 netos por pasajero/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Eliminar/ })).not.toBeInTheDocument()
    // Los valores nuevos se ponen en Productos: aquí ya no se crean ni se cambian.
    expect(screen.queryByRole('button', { name: /Nuevo valor|Cambiar valor/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Productos → Editar/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Ver valores anteriores (2)' }))
    expect(screen.getByText(/200\.000 netos por pasajero/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Eliminar/ })).toHaveLength(2)

    await user.click(screen.getAllByRole('button', { name: /Eliminar/ })[1]!)
    await user.type(await screen.findByLabelText(/Motivo/), 'Se creó por error')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Eliminar' }))
    await waitFor(() => expect(rpcs).toEqual([{ name: 'admin_delete_commission_rule', body: { p_id: 'r3', p_reason: 'Se creó por error' } }]))
  })
})
