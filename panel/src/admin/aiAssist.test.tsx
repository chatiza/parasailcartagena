import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import { resetAiStatusForTests } from './ai/AiSuggest'
import { NAV } from './Shell'

/** Paso 10 · «Sugerir respuesta con IA» en los potenciales y las cotizaciones, y Ajustes → Asistente IA. */

const today = todayIso()
const P1 = '11111111-1111-4111-8111-111111111111'
const prospect = {
  id: P1, created_at: '2026-11-08T15:00:00Z', status: 'open', holder_name: 'Ana Pérez', holder_phone: '+573001112233', wa_username: null, plan: 'Cabalgata', pax: 2,
  plan_date: addDays(today, 20), notes: null, followup_date: today, note: null, followups: 0, last_contact_at: null, closed_at: null, booking_id: null,
}
const SUGGESTION = {
  reply: 'Hola Ana 🪂 ¡Claro que sí! Para el 20 de diciembre tengo cupo en la cabalgata de las 5 p. m. ¿Te la separo?', summary: 'Pregunta por cupo para la cabalgata.',
  interest: 'alto', next_step: 'Enviarle la cotización con el abono.', offers: ['Velero al amanecer'], has_conversation: true, used_today: 4, daily_limit: 40,
}
const USAGE = {
  configured: false, model: 'claude-opus-5-5', month: '2026-11-01',
  settings: { enabled: false, daily_limit: 40, guide: '', updated_at: '2026-11-18T10:00:00Z' },
  totals: { requests: 12, errors: 1, cost_usd: '0.84000', today: 3 },
  by_user: [{ user_id: 'u1', name: 'Laura Asesora', requests: 9, cost_usd: '0.63000', today: 2 }],
}

let role: 'admin' | 'advisor'
let status: Record<string, unknown>
let assistFails: string | null
let posts: { path: string; body: Record<string, unknown> }[]
beforeEach(() => {
  role = 'advisor'
  status = { enabled: true, configured: true, daily_limit: 40, used_today: 3 }
  assistFails = null
  posts = []
  resetAiStatusForTests()
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Laura Asesora', provider_id: null, provider_name: null } })
    const path = u.split('/api/admin/')[1]?.split('?')[0] ?? ''
    if (init.method === 'POST') posts.push({ path, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
    if (path === 'ai-status') return ok(status)
    if (path === 'ai-usage') return ok(USAGE)
    if (path === 'ai-assist') return assistFails ? new Response(JSON.stringify({ error: assistFails }), { status: 400 }) : ok(SUGGESTION)
    if (path === 'chat-send') return ok({ ok: true, confirmed: true })
    if (path.startsWith('rpc/')) return ok({ ok: true, result: null })
    if (path === 'prospects' && u.includes('due=1')) return ok({ rows: [], total: 1, page: 1, size: 1 })
    if (path === 'prospects') return ok({ rows: [prospect], total: 1, page: 1, size: 100 })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('«Sugerir respuesta con IA» en un potencial', () => {
  it('pide la sugerencia con lo que quiere lograr el asesor y la muestra lista para revisar, copiar o abrir en WhatsApp', async () => {
    window.location.hash = '#/admin/potenciales'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Sugerir respuesta con IA/ }))
    const panel = screen.getByRole('region', { name: 'Sugerencia con IA' })
    await user.click(within(panel).getByRole('button', { name: 'Cerrar la venta' }))
    await user.click(within(panel).getByRole('button', { name: /^Sugerir$/ }))
    expect(await within(panel).findByLabelText('Mensaje sugerido')).toHaveValue(SUGGESTION.reply)
    expect(posts.find((p) => p.path === 'ai-assist')!.body).toEqual({ kind: 'prospect', id: P1, goal: 'Cerrar la venta' })
    expect(panel).toHaveTextContent('Interés alto')
    expect(panel).toHaveTextContent('En qué va: Pregunta por cupo para la cabalgata.')
    expect(panel).toHaveTextContent('Siguiente paso: Enviarle la cotización con el abono.')
    expect(panel).toHaveTextContent('Para ofrecerle: Velero al amanecer')
    expect(panel).toHaveTextContent('Llevas 4 de 40 sugerencias hoy')
    // El asesor la ajusta antes de enviarla: sale SU versión directo en la conversación del cliente (Superchat, sin plantilla).
    const box = within(panel).getByLabelText('Mensaje sugerido')
    await user.clear(box)
    await user.type(box, 'Hola Ana, ¿te separo la cabalgata?')
    await user.click(within(panel).getByRole('button', { name: /Enviar por WhatsApp/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/Mensaje/)).toHaveValue('Hola Ana, ¿te separo la cabalgata?')
    expect(within(dialog).getByRole('link', { name: /Abrir conversación/ })).toHaveAttribute('href', 'https://app.superchat.de/inbox/find/?wa=573001112233')
    await user.click(within(dialog).getByRole('button', { name: /^Enviar$/ }))
    await waitFor(() => expect(posts.find((p) => p.path === 'chat-send')?.body).toEqual({ kind: 'prospect', id: P1, text: 'Hola Ana, ¿te separo la cabalgata?' }))
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Enviado: WhatsApp se lo entregó.')
    await user.click(within(dialog).getByRole('button', { name: 'Listo' }))
    await user.click(within(panel).getByRole('button', { name: /Otra versión/ }))
    await waitFor(() => expect(posts.filter((p) => p.path === 'ai-assist')).toHaveLength(2))
  })

  it('si no se puede (tope del día) lo explica', async () => {
    assistFails = 'ai_limit'
    window.location.hash = '#/admin/potenciales'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Sugerir respuesta con IA/ }))
    await user.click(screen.getByRole('button', { name: /^Sugerir$/ }))
    expect(await screen.findByText(/Llegaste al tope de sugerencias de hoy/)).toBeInTheDocument()
  })

  it('apagado o sin la llave: no aparece el botón', async () => {
    status = { enabled: true, configured: false, daily_limit: 40, used_today: 0 }
    window.location.hash = '#/admin/potenciales'
    render(<AdminApp />)
    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument()
    await waitFor(() => expect(posts).toEqual([]))
    expect(screen.queryByRole('button', { name: /Sugerir respuesta con IA/ })).toBeNull()
  })
})

describe('Ajustes → Asistente IA (administrador)', () => {
  it('sin la llave lo advierte; muestra el gasto del mes y por persona; guarda encendido, tope y guía', async () => {
    role = 'admin'
    window.location.hash = '#/admin/asistente-ia'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/Falta la llave de Anthropic/)).toBeInTheDocument()
    expect(screen.getByText('Costo aprox. del mes').closest('div')!.parentElement).toHaveTextContent('US$ 0,84')
    // (el nombre también sale en el menú: se busca la fila de la tabla)
    expect((await screen.findAllByText('Laura Asesora')).map((e) => e.closest('tr')).find(Boolean)).toHaveTextContent('US$ 0,63')
    await user.click(screen.getByLabelText(/Asistente encendido/))
    const limit = screen.getByLabelText('Sugerencias por persona al día')
    await user.clear(limit)
    await user.type(limit, '25')
    await user.type(screen.getByLabelText('Guía de ventas'), 'Tuteamos.')
    // (la página también tiene los ajustes de Copiloto: se guarda el formulario de la guía)
    await user.click(within(limit.closest('form')!).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(posts.find((p) => p.path === 'rpc/save_ai_settings')?.body).toEqual({ p_enabled: true, p_daily_limit: 25, p_guide: 'Tuteamos.' }))
  })

  it('la página es solo del administrador, en Ajustes', () => {
    expect(NAV.find((n) => n.page === 'asistente-ia')).toMatchObject({ roles: ['admin'], group: 'ajustes' })
  })
})
