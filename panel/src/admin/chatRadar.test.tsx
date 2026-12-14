import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { chatAction, type RadarList } from './pages/ChatRadar'

/** Vender → Radar de chats: las cifras, los filtros, cada cliente con lo que dijo, el chat en Superchat y «Ya no importa». */

const today = todayIso()
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()

const LIST = (): RadarList => ({
  counts: { todos: 2, sin_responder: 1, me_dejaron: 1, en_la_isla: 1, llegan: 1, alta: 1 },
  meta: { tracked: 120, last_scan: hoursAgo(0.1), pending_ai: 4 },
  today,
  rows: [
    { id: A, conversation_id: 'cv_ana', name: 'Ana Ruiz', phone10: '3001112233', owner: 'Laura Asesora', last_dir: 'in', last_in_at: hoursAgo(5), last_out_at: hoursAgo(6), last_at: hoursAgo(5),
      intent: 'alta', arrival: addDays(today, 2), departure: addDays(today, 6), pax: 4, interest: 'Velero al atardecer', objection: null, summary: 'Preguntó cómo pagar', next_step: 'Mandarle el link de pago',
      classified: true, window_open: true, unanswered: true, ghosted: false, island: false, arriving: true, score: 90, prospect_id: null, prospect_status: null },
    { id: B, conversation_id: 'cv_beto', name: null, phone10: '3009998877', owner: null, last_dir: 'out', last_in_at: hoursAgo(50), last_out_at: hoursAgo(30), last_at: hoursAgo(30),
      intent: 'media', arrival: addDays(today, -1), departure: addDays(today, 3), pax: 2, interest: null, objection: 'Le pareció caro', summary: 'Le mandamos precios', next_step: null,
      classified: true, window_open: false, unanswered: false, ghosted: true, island: true, arriving: false, score: 60, prospect_id: null, prospect_status: null },
  ],
})

let calls: { url: string; body?: Record<string, unknown> }[]
let role: 'admin' | 'advisor'
beforeEach(() => {
  calls = []
  role = 'advisor'
  window.location.hash = '#/admin/radar'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Laura Asesora', provider_id: null, provider_name: null } })
    if (u.endsWith('rpc/chat_radar_list')) return ok({ ok: true, result: LIST() })
    if (u.endsWith('rpc/chat_radar_settings_get')) return ok({ ok: true, result: { lost_label_id: 'la_NoCompro', lost_label_name: '❌ No compró' } })
    if (u.endsWith('chat-radar/labels')) return ok({ current: { lost_label_id: null, lost_label_name: null }, folders: [{ folder_id: 'la_F1', labels: [{ id: 'la_Club', name: 'Club' }, { id: 'la_NoCompro', name: '❌ No compró' }] }] })
    if (u.endsWith('chat-radar/label')) return ok({ lost_label_id: 'la_NoCompro', lost_label_name: '❌ No compró' })
    if (u.endsWith('chat-radar/dismiss')) return ok({ ok: true, closed: true, labels_cleared: true, label_name: '❌ No compró', error: null, result: 'Cerrada en Superchat · solo con «❌ No compró»' })
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('Radar de chats', () => {
  it('muestra a cada cliente con quién le debe la respuesta, sus fechas y lo que dijo', async () => {
    render(<AdminApp />)
    const ana = (await screen.findByText('Ana Ruiz')).closest('li')!
    expect(ana).toHaveTextContent('Escribió hace 5 h · nadie le ha contestado')
    expect(ana).toHaveTextContent('Intención alta')
    expect(ana).toHaveTextContent('4 personas')
    expect(ana).toHaveTextContent('Siguiente paso: Mandarle el link de pago')
    expect(ana).toHaveTextContent('Ventana de 24 h abierta')
    // El botón dice qué hacer con ese cliente y abre SU conversación en Superchat.
    expect(within(ana).getByRole('link', { name: 'Responder ahora' })).toHaveAttribute('href', 'https://app.superchat.de/inbox/cv_ana')
    const beto = screen.getByText('300 999 8877').closest('li')!
    expect(beto).toHaveTextContent('Le escribimos hace 30 h · no ha respondido')
    expect(beto).toHaveTextContent('Está en Cartagena ahora')
    expect(beto).toHaveTextContent('Lo frena: Le pareció caro')
    expect(beto).toHaveTextContent('solo con plantilla')
    expect(within(beto).getByRole('link', { name: 'Retomar conversación' })).toHaveAttribute('href', 'https://app.superchat.de/inbox/cv_beto')
    expect(screen.getByText(/120 chats en el radar · 4 por leer con IA/)).toBeInTheDocument()
    expect(calls.find((c) => c.url.endsWith('rpc/chat_radar_list'))!.body).toMatchObject({ p_bucket: 'todos', p_days: 7, p_hours: 2 })
  })

  it('las cifras filtran y «Ya no importa» pide confirmar, cierra en Superchat y lo saca de la lista', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Ana Ruiz')
    await user.click(screen.getAllByRole('button', { name: /Sin responder/ })[0]!)
    expect(calls.filter((c) => c.url.endsWith('rpc/chat_radar_list')).at(-1)!.body).toMatchObject({ p_bucket: 'sin_responder' })
    const ana = (await screen.findByText('Ana Ruiz')).closest('li')!
    await user.click(within(ana).getByRole('button', { name: 'Ya no importa' }))
    // Primero explica qué va a pasar en Superchat; nada se envía hasta confirmar.
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('se cierra la conversación en la bandeja')
    expect(dialog).toHaveTextContent('se le quitan todas las etiquetas y se le pone «❌ No compró»')
    expect(calls.some((c) => c.url.endsWith('chat-radar/dismiss'))).toBe(false)
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar en Superchat' }))
    expect(calls.find((c) => c.url.endsWith('chat-radar/dismiss'))!.body).toEqual({ id: A })
    expect(await screen.findByText(/la conversación de Ana Ruiz quedó cerrada en Superchat y solo con la etiqueta «❌ No compró»/)).toBeInTheDocument()
    expect(screen.getByText('300 999 8877')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('el administrador elige la etiqueta de «No compró» entre las de Superchat (el asesor no ve ese ajuste)', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<AdminApp />)
    await screen.findByText('Ana Ruiz')
    expect(screen.queryByText('Etiqueta de «No compró»')).not.toBeInTheDocument()
    unmount()
    role = 'admin'
    render(<AdminApp />)
    await screen.findByText('Ana Ruiz')
    await user.click(screen.getByRole('button', { name: 'Elegir etiqueta' }))
    const select = await screen.findByLabelText('Etiqueta de Superchat')
    expect(within(select).getByRole('group', { name: /Carpeta: Club, ❌ No compró/ })).toBeInTheDocument()
    await user.selectOptions(select, 'la_NoCompro')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(calls.find((c) => c.url.endsWith('chat-radar/label'))!.body).toEqual({ label_id: 'la_NoCompro' })
    expect(await screen.findByText('Guardado.')).toBeInTheDocument()
    expect(screen.getByText(/Ahora:/).closest('p')).toHaveTextContent('Ahora: «❌ No compró»')
  })

  it('el texto del botón del chat según el caso', () => {
    const no = { unanswered: false, ghosted: false, island: false, arriving: false }
    expect(chatAction({ ...no, unanswered: true, arriving: true })).toBe('Responder ahora')
    expect(chatAction({ ...no, ghosted: true, island: true })).toBe('Retomar conversación')
    expect(chatAction({ ...no, island: true })).toBe('Escribirle hoy')
    expect(chatAction({ ...no, arriving: true })).toBe('Escribirle antes de que llegue')
    expect(chatAction(no)).toBe('Ir al chat')
  })
})
