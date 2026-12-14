import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import type { PostSaleData } from './pages/PostSale'

/** Resumen → Postventa: la encuesta después de la experiencia (calificaciones, por experiencia y proveedor, rescate y ajustes). */

const PID = '11111111-1111-4111-8111-111111111111'
const DATA = (): PostSaleData => ({
  from: '2026-11-01', to: '2026-11-30', template: true,
  settings: { enabled: true, google_url: 'https://g.page/r/parasail/review', send_hour: 11, alert_below: 4, last_run_on: '2026-11-18' },
  kpis: { created: 10, sent: 9, failed: 1, opened: 7, answered: 6, avg: 4.5, google: 3, low: 1 },
  distribution: { '1': 0, '2': 1, '3': 0, '4': 1, '5': 4 },
  by_plan: [{ plan: 'Cabalgata', answers: 4, avg: 4.75 }, { plan: 'Paddle nocturno', answers: 2, avg: 3.5 }],
  by_provider: [{ provider: 'Caballos del Mar', answers: 4, avg: 4.75 }],
  comments: [{ id: 'c1', name: 'Ana Ruiz', plans: 'Cabalgata', rating: 5, comment: 'El guía fue lo mejor', answered_at: '2026-11-18T15:00:00Z', visit_date: '2026-11-17' }],
  pending: [{ id: PID, name: 'Sol Mar', phone: '+573005000006', plans: 'Paddle nocturno', rating: 2, comment: 'Salió tarde', answered_at: '2026-11-18T16:00:00Z', visit_date: '2026-11-17', advisor: 'Laura' }],
})

let role: 'admin' | 'advisor'
let data: PostSaleData
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
beforeEach(() => {
  role = 'admin'
  data = DATA()
  calls = []
  window.location.hash = '#/admin/postventa'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Admin', provider_id: null, provider_name: null } })
    if (u.includes('/admin/reviews')) return ok(data)
    if (u.includes('/chat-send')) return ok({ ok: true, confirmed: false })
    if (u.includes('/rpc/') || u.includes('/review-settings')) return ok({ ok: true, result: null })
    if (role === 'advisor') return new Response(JSON.stringify({ error: 'server_error' }), { status: 500 })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('Postventa', () => {
  it('cuántas salieron, respondieron, el promedio, Google y por atender, para el periodo de arriba', async () => {
    render(<AdminApp />)
    expect(await screen.findByText('Encuestas enviadas')).toBeInTheDocument()
    expect(screen.getByText('4.5 ★')).toBeInTheDocument()
    expect(screen.getByText('1 no salieron')).toBeInTheDocument()
    expect(calls.some((c) => c.url.includes('/admin/reviews?') && /from=\d{4}-\d{2}-\d{2}/.test(c.url))).toBe(true)
    const dist = screen.getByRole('list', { name: 'Calificaciones por estrellas' })
    expect(within(dist).getAllByRole('listitem')[0]).toHaveTextContent('5 ★4 · 67 %')
  })

  it('por experiencia y por proveedor (lo bajo resalta), y los comentarios', async () => {
    render(<AdminApp />)
    const paddle = (await screen.findAllByText('Paddle nocturno')).map((e) => e.closest('tr')).find(Boolean)!
    expect(paddle).toHaveTextContent('3.5 ★')
    expect(screen.getAllByText('Caballos del Mar').length).toBeGreaterThan(0)
    expect(screen.getByText('«El guía fue lo mejor»')).toBeInTheDocument()
  })

  it('por atender: WhatsApp con un saludo y «Ya lo atendimos» con nota', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const list = await screen.findByRole('list', { name: 'Calificaciones bajas por atender' })
    const row = within(list).getByText('Sol Mar').closest('li')!
    expect(row).toHaveTextContent('«Salió tarde»')
    await user.click(within(row).getByRole('button', { name: /enviar por WhatsApp/ }))
    const chat = await screen.findByRole('dialog')
    await user.click(within(chat).getByRole('button', { name: /^Enviar$/ }))
    await waitFor(() => expect(calls.find((c) => c.url.includes('/chat-send'))?.body).toEqual({ kind: 'review', id: PID, text: expect.stringContaining('Vimos tu calificación') }))
    expect(await within(chat).findByRole('status')).toHaveTextContent('WhatsApp todavía no confirma')
    await user.click(within(chat).getByRole('button', { name: 'Listo' }))
    await user.click(within(row).getByRole('button', { name: /Ya lo atendimos/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), 'La llamé')
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/resolve_review'))?.body).toEqual({ p_id: PID, p_note: 'La llamé' }))
  })

  it('ajustes: guarda el enlace de Google, la hora y qué es «baja»', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const url = await screen.findByLabelText(/Enlace para dejar la reseña en Google/)
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
    await user.clear(url)
    await user.type(url, 'https://g.page/r/otra/review')
    await user.selectOptions(screen.getByLabelText('Desde qué hora sale'), '10')
    await user.selectOptions(screen.getByLabelText('Avisar al equipo si califica'), '2 estrellas o menos')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(calls.find((c) => c.url.includes('/review-settings'))?.body).toEqual({ enabled: true, google_url: 'https://g.page/r/otra/review', send_hour: 10, alert_below: 3 }))
  })

  it('apagada y sin plantilla: lo dice y no deja encenderla', async () => {
    data = { ...DATA(), template: false, settings: { ...DATA().settings!, enabled: false } }
    render(<AdminApp />)
    expect(await screen.findByText(/La encuesta está/)).toBeInTheDocument()
    expect(screen.getByText(/Falta la plantilla de la encuesta/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Enviar la encuesta automáticamente/ })).toBeDisabled()
  })

  it('es solo del administrador', async () => {
    role = 'advisor'
    render(<AdminApp />)
    await waitFor(() => expect(window.location.hash).not.toBe('#/admin/postventa'))
    expect(calls.some((c) => c.url.includes('/admin/reviews'))).toBe(false)
  })
})
