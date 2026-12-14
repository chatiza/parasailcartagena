import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { reloadApp } from './reload'

vi.mock('./reload', () => ({ reloadApp: vi.fn() }))

/** La app instalada en la pantalla de inicio no tiene barra de dirección ni botón de recargar: el encabezado trae uno. */
describe('botón de recargar la app (celular)', () => {
  beforeEach(() => {
    vi.mocked(reloadApp).mockClear()
    window.location.hash = '#/admin/inicio'
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role: 'advisor', full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-summary')) return new Response(JSON.stringify({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
  })

  it('el encabezado tiene el botón «Recargar la app» y al pulsarlo recarga', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Recargar la app' }))
    expect(reloadApp).toHaveBeenCalledTimes(1)
  })

  it('quien aún no entró (inicio de sesión) no lo ve', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":"unauthorized"}', { status: 401 }))
    render(<AdminApp />)
    await screen.findByRole('button', { name: 'Entrar' })
    expect(screen.queryByRole('button', { name: 'Recargar la app' })).not.toBeInTheDocument()
  })

  it('también lo tienen el conductor (Jhon) y el panel de disponibilidad (Sara), solo con el ícono (dice «Actualizar» al pasar el mouse)', async () => {
    for (const role of ['driver', 'availability']) {
      vi.mocked(reloadApp).mockClear()
      vi.stubGlobal('fetch', async (url: string) => {
        const u = String(url)
        if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role, full_name: 'Jhon Sara', provider_id: null, provider_name: null } }), { status: 200 })
        if (u.includes('-profile')) return new Response(JSON.stringify({ full_name: 'Jhon Sara', email: 'x@x.co', created_at: '', phone: null, vehicle: null, plate: null, products: [], last_update: null }), { status: 200 })
        if (u.includes('availability-board')) return new Response(JSON.stringify({ from: '', to: '', role, products: [], slots: [], unassigned: [] }), { status: 200 })
        return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25 }), { status: 200 })
      })
      window.location.hash = '#/admin'
      const user = userEvent.setup()
      const { unmount } = render(<AdminApp />)
      const button = await screen.findByRole('button', { name: 'Recargar la app' })
      expect(button).toHaveAttribute('title', 'Actualizar')
      expect(button).toHaveTextContent('')
      await user.click(button)
      expect(reloadApp).toHaveBeenCalledTimes(1)
      unmount()
    }
  })
})
