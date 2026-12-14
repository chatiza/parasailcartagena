import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'

/** «Sin pagar»: el administrador elimina clientes de prueba (con motivo y ELIMINAR); el asesor solo da seguimiento. */

const LID = '11111111-1111-4111-8111-111111111111'
const lead = (over: Record<string, unknown> = {}) => ({
  id: LID, created_at: '2026-11-08T15:00:00Z', updated_at: '2026-11-08T15:00:00Z', status: 'open', summary: 'Cabalgata · dom 15 nov · 1 adulto', activity_date: '2026-11-15',
  total_cop: 130000, holder_name: 'Cliente Prueba Uno', holder_email: 'a@b.co', holder_phone: '+57 3001234567', lodging: 'Hotel', note: null, contacted_at: null, reminded_at: null, ...over,
})

let role: 'admin' | 'advisor'
let calls: { url: string; body?: Record<string, unknown> }[]

beforeEach(() => {
  calls = []
  role = 'admin'
  window.location.hash = '#/admin/seguimiento'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Persona Panel', provider_id: null, provider_name: null } })
    if (u.endsWith('rpc/admin_delete_booking_leads')) return ok({ ok: true, result: { deleted: [LID], missing: [] } })
    if (u.includes('/leads')) return ok({ rows: [lead()], total: 1, page: 1, size: 25 })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('clientes sin pagar', () => {
  it('el administrador elimina: selecciona, escribe motivo y ELIMINAR, y se envía una sola operación', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findAllByText('Cliente Prueba Uno')
    expect(screen.queryByRole('button', { name: /Eliminar \(/ })).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('checkbox', { name: 'Seleccionar a Cliente Prueba Uno' })[0]!)
    await user.click(await screen.findByRole('button', { name: 'Eliminar (1)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar clientes sin pagar' })
    const confirm = within(dialog).getByRole('button', { name: 'Eliminar definitivamente' })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog).getByLabelText('Motivo'), 'Pruebas del sistema')
    expect(confirm).toBeDisabled() // falta escribir ELIMINAR
    await user.type(within(dialog).getByLabelText('Escribe ELIMINAR para confirmar'), 'ELIMINAR')
    await user.click(confirm)
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/admin_delete_booking_leads'))?.body).toEqual({ p_ids: [LID], p_reason: 'Pruebas del sistema', p_confirm: 'ELIMINAR' }))
    expect(await screen.findByText('Eliminación terminada')).toBeInTheDocument()
  })

  it('el asesor (vendedor) no tiene «Sin pagar»: es solo del administrador', async () => {
    role = 'advisor'
    render(<AdminApp />)
    await waitFor(() => expect(screen.getAllByText('Operaciones').length).toBeGreaterThan(0))
    expect(screen.queryByText('Cliente Prueba Uno')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sin pagar/ })).not.toBeInTheDocument()
  })
})
