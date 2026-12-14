import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import type { Task } from './pages/TodayTasks'
import { ActionCard, type CrabyAction } from './craby/CrabyPanel'

/** Copiloto · Etapa 3 en el panel: las tareas en «Hoy» (las mías o las del equipo, marcar hechas, borrar, crear y asignar) y abrir lo que se creó. */

const today = todayIso()
const ME = 'u1'
const LAURA = 'b0000000-0000-4000-8000-000000000002'
const BK = 'c0000000-0000-4000-8000-000000000001'
const T1 = 'd0000000-0000-4000-8000-000000000001'
const T2 = 'd0000000-0000-4000-8000-000000000002'
const T3 = 'd0000000-0000-4000-8000-000000000003'

const task = (over: Partial<Task> = {}): Task => ({
  id: T1, text: 'Llamar a Ana para cobrar el saldo', due_date: addDays(today, -1), done_at: null, user_id: ME, user_name: 'Yo Mismo', created_by: ME, created_by_name: 'Yo Mismo',
  booking_id: BK, booking_label: `Ana Pérez · ${addDays(today, 2)}`, prospect_id: null, prospect_label: null, ...over,
})

let role: 'admin' | 'advisor'
let rows: Task[]
let calls: { url: string; method: string; body?: Record<string, unknown> }[]
beforeEach(() => {
  role = 'advisor'
  rows = [
    task(),
    task({ id: T2, text: 'Confirmar transporte', due_date: today, booking_id: null, booking_label: null, created_by: 'jefe', created_by_name: 'Jaider' }),
    task({ id: T3, text: 'Revisar pago de Discovery', due_date: addDays(today, 3), user_id: LAURA, user_name: 'Laura', created_by: LAURA, created_by_name: 'Laura', booking_id: null, booking_label: null }),
  ]
  calls = []
  window.location.hash = '#/admin/hoy'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined })
    const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: ME, role, full_name: 'Yo Mismo', provider_id: null, provider_name: null } })
    if (u.includes('/admin/tasks')) {
      const mine = u.includes('scope=mine')
      const list = mine ? rows.filter((t) => t.user_id === ME) : rows
      return ok({ today, open: list.length, due: list.filter((t) => t.due_date <= today).length, late: list.filter((t) => t.due_date < today).length, rows: list })
    }
    if (u.includes('/admin/today')) return ok({ user: ME, today, whatsapp: '+573001112233', hot: [], expiring: [], due: [], fresh: [], leads: [], counts: { hot: 0, expiring: 0, due: 0, late: 0, fresh: 0, leads: 0, total: 0 } })
    if (u.includes('/admin/team')) return ok({ rows: [{ id: ME, name: 'Yo Mismo', role }, { id: LAURA, name: 'Laura', role: 'advisor' }] })
    if (u.includes('/rpc/')) return ok({ ok: true, result: null })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

const section = async () => within(await screen.findByRole('region', { name: 'Tareas' }))
const rpc = (name: string) => calls.filter((c) => c.url.includes(`/rpc/${name}`))

describe('Hoy → Tareas', () => {
  it('el asesor ve las suyas: la atrasada primero en rojo, la que le asignaron y la reserva ligada', async () => {
    render(<AdminApp />)
    const s = await section()
    expect(await s.findByText('Llamar a Ana para cobrar el saldo')).toBeInTheDocument()
    expect(s.getByText('Tus tareas')).toBeInTheDocument()
    expect(s.getByText(/1 atrasada: va primero/)).toBeInTheDocument()
    expect(s.getByText('Atrasada · ayer')).toBeInTheDocument()
    expect(s.getByText('Hoy')).toBeInTheDocument()
    expect(s.getByText('Te la asignó Jaider')).toBeInTheDocument()
    expect(s.getByRole('link', { name: /Reserva: Ana Pérez/ })).toHaveAttribute('href', `#/admin/consulta/${BK}`)
    expect(s.queryByText('Revisar pago de Discovery')).not.toBeInTheDocument()
    expect(calls.find((c) => c.url.includes('/admin/tasks'))!.url).toContain('scope=mine')
  })

  it('marcar hecha y borrar (solo la que creó; la asignada no se borra)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const s = await section()
    await user.click(await s.findByRole('button', { name: 'Marcar hecha: Llamar a Ana para cobrar el saldo' }))
    await waitFor(() => expect(rpc('craby_task_done')[0]!.body).toEqual({ p_id: T1, p_done: true }))
    expect(s.getByRole('button', { name: 'Borrar: Llamar a Ana para cobrar el saldo' })).toBeInTheDocument()
    expect(s.queryByRole('button', { name: 'Borrar: Confirmar transporte' })).not.toBeInTheDocument()
    await user.click(s.getByRole('button', { name: 'Borrar: Llamar a Ana para cobrar el saldo' }))
    await waitFor(() => expect(rpc('craby_task_delete')[0]!.body).toEqual({ p_id: T1 }))
  })

  it('crear una tarea a mano (para hoy por defecto)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const s = await section()
    await user.click(await s.findByRole('button', { name: 'Nueva tarea' }))
    await user.type(s.getByLabelText('Nueva tarea'), 'Enviarle fotos del velero a Leo')
    await user.click(s.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(rpc('craby_task_add')[0]!.body).toEqual({ p_text: 'Enviarle fotos del velero a Leo', p_due: today }))
    expect(s.queryByLabelText('De')).not.toBeInTheDocument()
  })

  it('el administrador ve las del equipo (con de quién es) y le asigna una a Laura', async () => {
    role = 'admin'
    const user = userEvent.setup()
    render(<AdminApp />)
    const s = await section()
    expect(await s.findByText('Revisar pago de Discovery')).toBeInTheDocument()
    expect(s.getByText('Tareas del equipo')).toBeInTheDocument()
    expect(s.getAllByText('Laura').length).toBeGreaterThan(0)
    expect(calls.find((c) => c.url.includes('/admin/tasks'))!.url).toContain('scope=team')
    await user.click(s.getByRole('button', { name: 'Nueva tarea' }))
    await user.type(s.getByLabelText('Nueva tarea'), 'Llamar a Discovery')
    await user.selectOptions(s.getByLabelText('De'), LAURA)
    await user.click(s.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(rpc('craby_task_add')[0]!.body).toEqual({ p_text: 'Llamar a Discovery', p_due: today, p_user: LAURA }))
  })
})

describe('Copiloto: lo que se creó se puede abrir', () => {
  const base: CrabyAction = { id: 'a1', kind: 'platform_op', summary: 'Registrar una venta nueva', details: ['Cliente: Ana Pérez · 3001234567'], confirm: 'Registrar venta', tone: 'normal', expires_at: new Date(Date.now() + 600_000).toISOString() }

  it('después de confirmar, el botón abre la reserva nueva', () => {
    const onOpen = vi.fn()
    render(<ActionCard a={{ ...base, state: 'done', message: 'Venta registrada: reserva C0000000.', open: { label: 'Abrir la reserva', href: `#/admin/consulta/${BK}` } }} onConfirm={() => undefined} onCancel={() => undefined} onOpen={onOpen} />)
    expect(screen.getByRole('status')).toHaveTextContent('Venta registrada: reserva C0000000.')
    expect(screen.getByRole('link', { name: 'Abrir la reserva' })).toHaveAttribute('href', `#/admin/consulta/${BK}`)
  })

  it('un enlace raro no se muestra', () => {
    render(<ActionCard a={{ ...base, state: 'done', message: 'Listo.', open: { label: 'Abrir', href: 'javascript:alert(1)' } }} onConfirm={() => undefined} onCancel={() => undefined} />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('la tarjeta preparada muestra el botón propio de la operación', () => {
    render(<ActionCard a={{ ...base, tone: 'danger', confirm: 'Cancelar la reserva' }} onConfirm={() => undefined} onCancel={() => undefined} />)
    expect(screen.getByRole('button', { name: 'Cancelar la reserva' })).toBeInTheDocument()
    expect(screen.getByText('Cliente: Ana Pérez · 3001234567')).toBeInTheDocument()
  })
})
