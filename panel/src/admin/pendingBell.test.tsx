import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { PendingBell, type PendingCounts } from './HeaderActions'
import { pendingCount, signature, useAttended } from './attended'
import type { Me } from './api'

/** La bandeja de pendientes: el número NO se borra al abrirla; cada pendiente cuenta hasta que se resuelve o se marca «Ya lo atendí». */

const ME = { id: 'u1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null } as Me
const ZERO: PendingCounts = { hot: 0, expiring: 0, due: 0, late: 0, fresh: 0, leads: 0, payments: 0, receipts: 0, changes: 0 }
const bell = (counts: PendingCounts) => (
  <AdminProvider me={ME} signOut={() => undefined}>
    <PendingBell counts={counts} />
  </AdminProvider>
)

beforeEach(() => window.localStorage.clear())
afterEach(() => window.localStorage.clear())

describe('bandeja de pendientes', () => {
  it('abrirla no borra el número: lo pendiente sigue contando', async () => {
    const user = userEvent.setup()
    render(bell({ ...ZERO, hot: 2, payments: 1 }))
    const icon = screen.getByRole('button', { name: 'Pendientes: 3' })
    expect(icon).toHaveTextContent('3')
    await user.click(icon)
    const list = screen.getByRole('dialog', { name: 'Pendientes' })
    expect(within(list).getByText('Abrieron su cotización')).toBeInTheDocument()
    expect(within(list).getByText(/lo marcas «Ya lo atendí»/)).toBeInTheDocument()
    await user.click(icon)
    expect(screen.getByRole('button', { name: 'Pendientes: 3' })).toHaveTextContent('3')
  })
})

describe('«Ya lo atendí» (guardado en la base)', () => {
  const Q = { id: 'q1', last_viewed_at: '2026-11-20T10:00:00Z', valid_until: '2026-11-22' }
  // La base de prueba: las marcas de cada persona (la de verdad solo deja leer y cambiar las propias).
  let db: { kind: string; item_id: string; sig: string; marked_at: string }[]
  let fail: boolean
  let rpcs: { name: string; body: Record<string, unknown> }[]
  beforeEach(() => {
    db = []
    fail = false
    rpcs = []
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = String(url)
      const ok = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
      if (u.includes('/admin/pending-marks')) return ok({ rows: db, total: db.length, page: 1, size: 100 })
      const m = u.match(/rpc\/(pending_(?:un)?mark)$/)
      if (m) {
        const body = JSON.parse(init.body ?? '{}') as Record<string, string>
        rpcs.push({ name: m[1]!, body })
        if (fail) return new Response(JSON.stringify({ error: 'server_error' }), { status: 500 })
        db = db.filter((r) => !(r.kind === body.p_kind && r.item_id === body.p_id))
        if (m[1] === 'pending_mark') db.push({ kind: body.p_kind!, item_id: body.p_id!, sig: body.p_sig ?? '', marked_at: '2026-11-24T10:00:00Z' })
        return ok({ ok: true, result: null })
      }
      return ok({ rows: [], total: 0, page: 1, size: 25 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('lo marcado deja de contar y se ve igual en otro equipo; desmarcar lo devuelve', async () => {
    const { result } = renderHook(() => useAttended('u1'))
    expect(pendingCount(result.current, 'hot', [Q])).toBe(1)
    act(() => result.current.mark('hot', Q.id, signature('hot', Q)))
    // Al instante, sin esperar a la base.
    expect(pendingCount(result.current, 'hot', [Q])).toBe(0)
    await waitFor(() => expect(db).toHaveLength(1))
    expect(rpcs[0]).toEqual({ name: 'pending_mark', body: { p_kind: 'hot', p_id: 'q1', p_sig: '2026-11-20T10:00:00Z' } })

    // Otro equipo (otra instancia del panel) lee la marca de la base.
    const other = renderHook(() => useAttended('u1'))
    await waitFor(() => expect(pendingCount(other.result.current, 'hot', [Q])).toBe(0))

    act(() => other.result.current.unmark('hot', Q.id))
    await waitFor(() => expect(db).toHaveLength(0))
    await waitFor(() => expect(pendingCount(result.current, 'hot', [Q])).toBe(1))
  })

  it('si el cliente vuelve a abrir la cotización, vuelve a contar', async () => {
    db = [{ kind: 'hot', item_id: 'q1', sig: Q.last_viewed_at, marked_at: '2026-11-24T10:00:00Z' }]
    const { result } = renderHook(() => useAttended('u1'))
    await waitFor(() => expect(pendingCount(result.current, 'hot', [Q])).toBe(0))
    expect(pendingCount(result.current, 'hot', [{ ...Q, last_viewed_at: '2026-11-20T15:00:00Z' }])).toBe(1)
  })

  it('si no se puede guardar, vuelve a contar y lo avisa', async () => {
    fail = true
    const { result } = renderHook(() => useAttended('u1'))
    act(() => result.current.mark('leads', 'l1', ''))
    await waitFor(() => expect(result.current.error).toMatch(/No se pudo guardar/))
    expect(pendingCount(result.current, 'leads', [{ id: 'l1' }])).toBe(1)
  })

  it('las marcas que la versión anterior guardaba en el navegador se suben a la base y se borran de aquí', async () => {
    window.localStorage.setItem('parasail:pendientes-atendidos:u1', JSON.stringify({ 'leads:l1': { s: '', t: Date.now() }, 'hot:q1': { s: Q.last_viewed_at, t: Date.now() } }))
    const { result } = renderHook(() => useAttended('u1'))
    await waitFor(() => expect(db).toHaveLength(2))
    expect(window.localStorage.getItem('parasail:pendientes-atendidos:u1')).toBeNull()
    await waitFor(() => expect(pendingCount(result.current, 'hot', [Q])).toBe(0))
  })
})
