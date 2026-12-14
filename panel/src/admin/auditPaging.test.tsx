import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'

/** Auditoría: «Movimientos» y «Últimos avisos de Bold, correos y WhatsApp» van de 5 en 5, con paginación (la página no se alarga). */

let calls: string[]
const log = (i: number) => ({ id: i, at: '2026-11-10T12:00:00Z', source: 'whatsapp', level: 'info', message: `Aviso número ${i}`, booking_id: null, detail: null, resolved_at: null })

beforeEach(() => {
  calls = []
  window.location.hash = '#/admin/auditoria'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url)
    calls.push(u)
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role: 'admin', full_name: 'Persona Panel', provider_id: null, provider_name: null } })
    if (u.includes('whatsapp/status')) return ok({ config: { apiKey: true, channelId: true, advisors: 1, abandonedAfterMinutes: 10, expireAfterMinutes: 30 }, templates: [] })
    if (u.includes('/integrations')) {
      const page = Number(new URL(u, 'https://x').searchParams.get('page') ?? '1')
      return ok({ rows: [0, 1, 2, 3, 4].map((i) => log((page - 1) * 5 + i + 1)), total: 12, page, size: 5 })
    }
    return ok({ rows: [], total: 0, page: 1, size: 5 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const sizeOf = (u: string) => new URL(u, 'https://x').searchParams.get('size')

describe('auditoría de 5 en 5', () => {
  it('los movimientos se piden de a 5', async () => {
    render(<AdminApp />)
    await waitFor(() => expect(calls.some((u) => /\/audit\?/.test(u))).toBe(true))
    expect(sizeOf(calls.find((u) => /\/audit\?/.test(u))!)).toBe('5')
  })
  it('los últimos avisos muestran 5 y se pasa de página', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Mensajes' }))
    expect(await screen.findByText('Aviso número 1')).toBeInTheDocument()
    expect(screen.queryByText('Aviso número 6')).not.toBeInTheDocument()
    expect(screen.getByText('1–5 de 12')).toBeInTheDocument()
    expect(sizeOf(calls.find((u) => u.includes('/integrations'))!)).toBe('5')
    await user.click(screen.getByRole('button', { name: 'Página siguiente' }))
    expect(await screen.findByText('Aviso número 6')).toBeInTheDocument()
    expect(screen.queryByText('Aviso número 1')).not.toBeInTheDocument()
  })
})
