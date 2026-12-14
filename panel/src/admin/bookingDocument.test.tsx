import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import BookingDetail from './pages/BookingDetail'
import { auditSummary, type AuditRow } from './audit'
import { documentText, normalizeDocument } from './format'
import { ERRORS } from './labels'
import type { Me } from './api'

/** Número de documento del cliente (opcional): venta manual, ficha de la reserva y edición por el administrador. */

const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const booking = (over: Record<string, unknown> = {}) => ({
  id: ID, holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', holder_email: 'a@x.co', lodging: 'Hotel Sol', experience_id: 'cabalgata', date: '2026-11-07', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'paid', online_status: 'paid',
  total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 260000, refunded_cop: 0, net_paid_cop: 260000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-06T22:32:00Z', source: 'web',
  start_time: null,
  ...over,
})
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

describe('documento: texto y normalización', () => {
  it('se guarda sin puntos, guiones, comas ni espacios y en mayúsculas', () => {
    expect(normalizeDocument('1.234.567-890')).toEqual({ value: '1234567890', valid: true })
    expect(normalizeDocument(' ab 123 456 ')).toEqual({ value: 'AB123456', valid: true })
    expect(normalizeDocument('900.123.456-7')).toEqual({ value: '9001234567', valid: true })
  })
  it('vacío o solo separadores significa «sin documento» y es válido (es opcional)', () => {
    expect(normalizeDocument('')).toEqual({ value: null, valid: true })
    expect(normalizeDocument('  . - ')).toEqual({ value: null, valid: true })
  })
  it('de 4 a 20 letras o números; lo demás es inválido', () => {
    expect(normalizeDocument('1234').valid).toBe(true)
    expect(normalizeDocument('123').valid).toBe(false)
    expect(normalizeDocument('1'.repeat(20)).valid).toBe(true)
    expect(normalizeDocument('1'.repeat(21)).valid).toBe(false)
    expect(normalizeDocument('123$456').valid).toBe(false)
    expect(normalizeDocument('12ñ456').valid).toBe(false)
  })
  it('se muestra con puntos si son solo números (aunque sean muchos dígitos) y tal cual si tiene letras', () => {
    expect(documentText('1234567890')).toBe('1.234.567.890')
    expect(documentText('12345678901234567890')).toBe('12.345.678.901.234.567.890') // sin perder dígitos
    expect(documentText('AB123456')).toBe('AB123456')
    expect(documentText(null)).toBe('')
    expect(documentText(undefined)).toBe('')
  })
  it('el error de la base tiene su mensaje en español', () => {
    expect(ERRORS.invalid_document).toMatch(/documento/i)
  })
})

/** Panel abierto como asesor: `auth/me` da la sesión; `extra` atiende lo demás (productos, RPC…). */
function stubAdvisorApp(extra: (url: string, init: { method?: string; body?: string }) => Response | undefined) {
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'b1', role: 'advisor', full_name: 'Asesora', provider_id: null, provider_name: null } }), { status: 200 })
    return extra(u, init) ?? new Response('{}', { status: 200 })
  })
}

describe('Nueva venta: documento opcional', () => {
  let sent: Record<string, unknown>[]
  beforeEach(() => {
    sent = []
    window.location.hash = '#/admin/nueva-venta'
    stubAdvisorApp((u, init) => {
      if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      if (u.endsWith('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [], hotels: [] } }), { status: 200 })
      if (u.endsWith('rpc/create_manual_sale')) {
        sent.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, result: 'sale-1' }), { status: 200 })
      }
      return undefined
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText('Nombre'), 'Luis')
    await user.type(screen.getByLabelText('Apellido'), 'Gómez')
    await user.type(screen.getByLabelText(/Número de celular/), '3115550000')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), '__other')
    await user.type(screen.getByLabelText('Producto: escribe el nombre'), 'Tour Cabo de la Vela')
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-02-01')
    await user.type(screen.getByLabelText(/Precio por persona/), '200000')
  }

  it('el campo es opcional: no es obligatorio y, si queda vacío, la venta se guarda SIN mandar el documento (misma llamada de siempre)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    const field = screen.getByLabelText(/Número de documento/)
    expect(field).not.toBeRequired()
    expect(screen.getByRole('button', { name: /^Guardar venta/ })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(sent[0]).not.toHaveProperty('p_document')
  })

  it('con documento: viaja normalizado (sin puntos ni guiones)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.type(screen.getByLabelText(/Número de documento/), '1.234.567-890')
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ p_document: '1234567890', p_adults: 1, p_children: 0 })
  })

  it('un documento inválido muestra el aviso y no deja guardar; al corregirlo, sí', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    const field = screen.getByLabelText(/Número de documento/)
    await user.type(field, '12')
    expect(screen.getByRole('alert')).toHaveTextContent(ERRORS.invalid_document!)
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: /^Guardar venta/ })).toBeDisabled()
    await user.type(field, '3456')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Guardar venta/ })).toBeEnabled()
  })

  it('después de guardar, el formulario siguiente empieza sin documento', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await fill(user)
    await user.type(screen.getByLabelText(/Número de documento/), '52111222')
    await user.click(screen.getByRole('button', { name: /^Guardar venta/ }))
    await user.click(await screen.findByRole('button', { name: 'Registrar otra venta' }))
    expect(await screen.findByLabelText(/Número de documento/)).toHaveValue('')
  })
})

describe('ficha de la reserva y edición por el administrador', () => {
  let posts: { path: string; body: Record<string, unknown> }[]
  let current: Record<string, unknown>
  let audit: AuditRow[]

  beforeEach(() => {
    posts = []
    audit = []
    current = booking()
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') {
        posts.push({ path: String(url).replace('/api/admin/', ''), body: JSON.parse(init.body ?? '{}') })
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      if (String(url).includes('users') || String(url).includes('providers')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      return new Response(JSON.stringify({ booking: current, payments: [], changes: [], audit }), { status: 200 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  const openDetail = () =>
    render(
      <AdminProvider me={ADMIN} signOut={() => undefined}>
        <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
      </AdminProvider>,
    )
  const openEdit = async () => {
    const user = userEvent.setup()
    openDetail()
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    await screen.findByLabelText(/Número de documento del cliente/)
    return user
  }
  const save = async (user: ReturnType<typeof userEvent.setup>, reason: string) => {
    await user.type(screen.getByLabelText(/Motivo del cambio/), reason)
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  }

  it('la ficha muestra el documento con puntos; sin documento no aparece la fila', async () => {
    current = booking({ holder_document: '1234567890' })
    openDetail()
    expect(await screen.findByText('Documento del cliente')).toBeInTheDocument()
    expect(screen.getByText('1.234.567.890')).toBeInTheDocument()
  })

  it('sin documento (y sin columna, antes de aplicar el SQL) la ficha no muestra la fila ni falla', async () => {
    openDetail()
    await screen.findByText('Detalle de la reserva')
    expect(screen.queryByText('Documento del cliente')).not.toBeInTheDocument()
  })

  it('agrega el documento a una reserva que no lo tenía: viaja normalizado', async () => {
    const user = await openEdit()
    expect(screen.getByLabelText(/Número de documento del cliente/)).toHaveValue('')
    await user.type(screen.getByLabelText(/Número de documento del cliente/), '9.876.543-2')
    await save(user, 'El cliente envió su cédula')
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'rpc/admin_update_booking', body: { p_id: ID, p_patch: { holder_document: '98765432' }, p_reason: 'El cliente envió su cédula' } })
  })

  it('cambia un documento ya guardado', async () => {
    current = booking({ holder_document: '1234567890' })
    const user = await openEdit()
    const field = screen.getByLabelText(/Número de documento del cliente/)
    expect(field).toHaveValue('1234567890')
    expect(screen.getByText(/Guardado: 1\.234\.567\.890/)).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, '1020304050')
    await save(user, 'Corrige el número')
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { holder_document: '1020304050' }, p_reason: 'Corrige el número' })
  })

  it('dejarlo vacío lo borra (se manda nulo)', async () => {
    current = booking({ holder_document: '1234567890' })
    const user = await openEdit()
    await user.clear(screen.getByLabelText(/Número de documento del cliente/))
    await save(user, 'El cliente pidió borrarlo')
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { holder_document: null }, p_reason: 'El cliente pidió borrarlo' })
  })

  it('si no se toca, no se manda; y escribirlo con otro formato (mismo número) tampoco cuenta como cambio', async () => {
    current = booking({ holder_document: '1234567890' })
    const user = await openEdit()
    const field = screen.getByLabelText(/Número de documento del cliente/)
    await user.clear(field)
    await user.type(field, '1.234.567.890')
    await save(user, 'Nada')
    expect(await screen.findByText('No hay cambios para guardar.')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it('un documento inválido avisa y no deja guardar', async () => {
    const user = await openEdit()
    await user.type(screen.getByLabelText(/Número de documento del cliente/), '12')
    expect(screen.getByRole('alert')).toHaveTextContent(ERRORS.invalid_document!)
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Prueba')
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
    expect(posts).toHaveLength(0)
  })

  it('el historial muestra «Documento» sin exponer el número', () => {
    audit = []
    const r: AuditRow = {
      id: 1, at: '2026-11-06T12:00:00Z', actor_id: 'u1', actor_id_name: 'Jaider', actor_role: 'admin', action: 'update', table_name: 'bookings', record_id: ID,
      old_values: { holder_document: '[dato personal]' }, new_values: { holder_document: '[dato personal]' }, reason: 'Cédula',
    }
    const s = auditSummary(r, 'cabalgata')
    expect(s.changes).toEqual(['Documento: [dato personal] → [dato personal]'])
    expect(s.changes.join(' ')).not.toMatch(/\d{5,}/)
  })
})
