import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { auditSummary } from './audit'
import { prettyPhone } from './pages/AlertRecipients'

const R1 = { id: '11111111-1111-1111-1111-111111111111', name: 'Jaider', phone: '+573001112233', notify_paid: true, notify_pending: true, active: true, created_at: '2026-11-07T10:00:00Z' }
const R2 = { id: '22222222-2222-2222-2222-222222222222', name: 'Gerencia hotel', phone: '+14155550123', notify_paid: true, notify_pending: false, active: false, created_at: '2026-11-07T11:00:00Z' }
const READY = { superchat: true, paidTemplate: true, pendingTemplate: true }

let me: Record<string, unknown>
let data: Record<string, unknown>
let listFails: { status: number; error: string } | null
let postFails: { status: number; error: string } | null
let testResult: Record<string, unknown>
let sent: { url: string; body: Record<string, unknown> }[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  me = { id: 'a', role: 'admin', full_name: 'Administrador Prueba', provider_id: null, provider_name: null }
  data = { managed: true, rows: [R1, R2], legacy: [], ready: READY }
  listFails = null
  postFails = null
  testResult = { sent: [{ kind: 'paidAdvisor', to: '…2233', ok: true }] }
  sent = []
  window.location.hash = '#/admin/avisos'
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return json({ me })
    if (u.includes('ops-summary')) return json({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] })
    if (u.includes('sales-recipients')) {
      if (init.method === 'POST') {
        sent.push({ url: u.split('/api/admin/')[1]!, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
        if (postFails) return json({ error: postFails.error }, postFails.status)
        return json(u.endsWith('/test') ? testResult : { ok: true })
      }
      return listFails ? json({ error: listFails.error }, listFails.status) : json(data)
    }
    return json({})
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const row = (name: string) => screen.getByText(name).closest('li')!

describe('«Avisos WhatsApp»: menú y permisos', () => {
  it('el administrador la ve en el menú; el asesor no la ve ni puede abrirla por la dirección', async () => {
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Avisos de ventas por WhatsApp' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'WhatsApp' }).length).toBeGreaterThan(0)
  })
  it('un asesor que abre la dirección es llevado a su inicio y no ve la opción', async () => {
    me = { id: 'b', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
    render(<AdminApp />)
    await waitFor(() => expect(window.location.hash).toBe('#/admin/inicio'))
    expect(screen.queryByRole('button', { name: 'WhatsApp' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Avisos de ventas por WhatsApp' })).not.toBeInTheDocument()
  })
})

describe('«Avisos WhatsApp»: la lista', () => {
  it('muestra cada número con su nombre, qué avisos recibe y si está pausado', async () => {
    render(<AdminApp />)
    const a = within(await screen.findByText('Jaider').then((el) => el.closest('li')!))
    expect(a.getByText('+57 300 111 2233')).toBeInTheDocument()
    expect(a.getByText('Venta pagada')).toBeInTheDocument()
    expect(a.getByText('Pago pendiente')).toBeInTheDocument()
    expect(a.getByRole('switch')).toBeChecked()
    const b = within(row('Gerencia hotel'))
    expect(b.getByText('+14155550123')).toBeInTheDocument()
    expect(b.getByText('Pausado: no recibe nada')).toBeInTheDocument()
    expect(b.queryByText('Pago pendiente')).not.toBeInTheDocument()
    expect(b.getByRole('switch')).not.toBeChecked()
  })
  it('lista vacía: invita a agregar el primer número y avisa que nadie recibe', async () => {
    data = { managed: true, rows: [], legacy: [], ready: READY }
    render(<AdminApp />)
    expect(await screen.findByText('No hay números en la lista')).toBeInTheDocument()
    expect(screen.getByText(/Nadie está recibiendo avisos de ventas ahora/)).toBeInTheDocument()
  })
  it('si todos están pausados avisa que nadie está recibiendo', async () => {
    data = { managed: true, rows: [{ ...R1, active: false }], legacy: [], ready: READY }
    render(<AdminApp />)
    expect(await screen.findByText(/Nadie está recibiendo avisos de ventas ahora/)).toBeInTheDocument()
    expect(screen.getByText(/Todos los números están pausados/)).toBeInTheDocument()
  })
  it('antes de usar el panel muestra, solo lectura, los números que hoy vienen de Vercel y explica qué pasará al tocar la lista', async () => {
    data = { managed: false, rows: [], legacy: [{ phone: '+573101112233' }, { phone: '+573209998877' }], ready: READY }
    render(<AdminApp />)
    expect(await screen.findByText('+57 310 111 2233')).toBeInTheDocument()
    expect(screen.getByText('+57 320 999 8877')).toBeInTheDocument()
    expect(screen.getAllByText('Configurado en Vercel')).toHaveLength(2)
    expect(screen.getByText(/estos 2 números, configurados en Vercel/)).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByText(/Nadie está recibiendo/)).not.toBeInTheDocument()
  })
  it('«Administrarlos aquí» pasa esos números al panel sin agregar ni quitar nada, y recarga la lista', async () => {
    data = { managed: false, rows: [], legacy: [{ phone: '+573101112233' }], ready: READY }
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Administrarlos aquí' }))
    await waitFor(() => expect(sent).toEqual([{ url: 'sales-recipients/import', body: {} }]))
  })
  it('avisa si falta la configuración de Superchat (los avisos no saldrían)', async () => {
    data = { managed: true, rows: [R1], legacy: [], ready: { superchat: false, paidTemplate: false, pendingTemplate: false } }
    render(<AdminApp />)
    expect(await screen.findByText(/Los avisos no pueden salir/)).toBeInTheDocument()
  })
  it('avisa qué aviso no saldrá cuando falta el ID de su plantilla', async () => {
    data = { managed: true, rows: [R1], legacy: [], ready: { superchat: true, paidTemplate: true, pendingTemplate: false } }
    render(<AdminApp />)
    // Dice cuál falta y lleva a «Plantillas», donde se pone el ID sin entrar a Vercel.
    expect(await screen.findByText(/pago pendiente/, { selector: 'b' })).toBeInTheDocument()
    expect(screen.queryByText(/venta pagada/, { selector: 'b' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Plantillas' })).toHaveAttribute('href', '#/admin/avisos/plantillas')
    expect(screen.queryByText(/Los avisos no pueden salir/)).not.toBeInTheDocument()
  })
  it('con la migración sin aplicar explica qué archivo ejecutar en Supabase', async () => {
    listFails = { status: 503, error: 'migration_pending' }
    render(<AdminApp />)
    expect(await screen.findByText(/aplicar-avisos-de-venta\.sql/)).toBeInTheDocument()
    expect(screen.getByText(/SQL Editor/)).toBeInTheDocument()
  })
})

describe('«Avisos WhatsApp»: agregar, pausar, editar, quitar y probar', () => {
  it('agregar un número: manda nombre, número y los avisos elegidos, y recarga la lista', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Agregar número' }))
    await user.type(screen.getByLabelText('Nombre'), 'María Gómez')
    await user.type(screen.getByLabelText('Número de WhatsApp'), '310 444 5566')
    await user.click(screen.getByRole('checkbox', { name: /Pago pendiente/ })) // solo «Venta pagada»
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ url: 'sales-recipients', body: { name: 'María Gómez', phone: '310 444 5566', notify_paid: true, notify_pending: false, active: true } })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
  it('no deja guardar un número sin ningún aviso', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Agregar número' }))
    await user.type(screen.getByLabelText('Nombre'), 'Luis')
    await user.type(screen.getByLabelText('Número de WhatsApp'), '3104445566')
    await user.click(screen.getByRole('checkbox', { name: /Venta pagada/ }))
    await user.click(screen.getByRole('checkbox', { name: /Pago pendiente/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('Elige al menos un aviso')
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeDisabled()
    expect(sent).toHaveLength(0)
  })
  it('si el número ya estaba, muestra el motivo dentro de la ventana sin cerrarla', async () => {
    postFails = { status: 409, error: 'recipient_exists' }
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Agregar número' }))
    await user.type(screen.getByLabelText('Nombre'), 'Jaider otra vez')
    await user.type(screen.getByLabelText('Número de WhatsApp'), '3001112233')
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    expect(await screen.findByText('Ese número ya está en la lista.')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
  it('el interruptor pausa y reactiva sin abrir ninguna ventana', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Jaider')
    await user.click(within(row('Jaider')).getByRole('switch'))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ url: `sales-recipients/${R1.id}`, body: { active: false } })
    await user.click(within(row('Gerencia hotel')).getByRole('switch'))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ url: `sales-recipients/${R2.id}`, body: { active: true } })
  })
  it('editar abre el formulario con los datos actuales y guarda el cambio', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Jaider')
    await user.click(within(row('Jaider')).getByRole('button', { name: 'Editar a Jaider' }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Jaider')
    expect(screen.getByLabelText('Número de WhatsApp')).toHaveValue('+573001112233')
    await user.clear(screen.getByLabelText('Nombre'))
    await user.type(screen.getByLabelText('Nombre'), 'Jaider Sánchez')
    await user.click(screen.getByRole('checkbox', { name: /Pago pendiente/ }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ url: `sales-recipients/${R1.id}`, body: { name: 'Jaider Sánchez', phone: '+573001112233', notify_paid: true, notify_pending: false, active: true } })
  })
  it('quitar pide confirmación: si se cancela no se borra nada; si se acepta, se quita', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Jaider')
    await user.click(within(row('Jaider')).getByRole('button', { name: 'Quitar a Jaider' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('+57 300 111 2233'))
    expect(sent).toHaveLength(0)
    await user.click(within(row('Jaider')).getByRole('button', { name: 'Quitar a Jaider' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ url: `sales-recipients/${R1.id}/delete`, body: {} })
  })
  it('«Probar» envía el mensaje de prueba a ese número y dice si Superchat lo aceptó', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Jaider')
    await user.click(within(row('Jaider')).getByRole('button', { name: 'Enviar mensaje de prueba a Jaider' }))
    expect(await screen.findByText(/Superchat aceptó el mensaje de prueba para Jaider/)).toBeInTheDocument()
    expect(sent[0]!.url).toBe(`sales-recipients/${R1.id}/test`)
  })
  it('si Superchat rechaza la prueba, lo dice con el motivo', async () => {
    testResult = { sent: [{ kind: 'paidAdvisor', to: '…2233', ok: false, reason: 'http_400', response: 'template not approved' }] }
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Jaider')
    await user.click(within(row('Jaider')).getByRole('button', { name: 'Enviar mensaje de prueba a Jaider' }))
    expect(await screen.findByText(/Superchat rechazó el envío \(http_400\)\. template not approved/)).toBeInTheDocument()
  })
})

describe('«Avisos WhatsApp»: formato y auditoría', () => {
  it('da formato legible a los números de Colombia y deja los de otros países como están', () => {
    expect(prettyPhone('+573001112233')).toBe('+57 300 111 2233')
    expect(prettyPhone('+14155550123')).toBe('+14155550123')
    expect(prettyPhone('+5712345678')).toBe('+5712345678')
  })
  it('Auditoría explica qué número se agregó y quién; y muestra Sí/No en vez de true/false', () => {
    const base = { id: 1, at: '2026-11-07T10:00:00Z', actor_id: 'u', actor_role: 'admin', table_name: 'whatsapp_recipients', record_id: R1.id, reason: null }
    const created = auditSummary({ ...base, action: 'insert', old_values: null, new_values: { name: 'Jaider', phone: '+573001112233', notify_paid: true, notify_pending: false, active: true } })
    expect(created.title).toBe('Número de avisos de venta creado')
    expect(created.changes.join(' ')).toMatch(/Nombre: Jaider · WhatsApp: \+573001112233/)
    expect(created.changes.join(' ')).toMatch(/Aviso de venta pagada: Sí · Aviso de pago pendiente: No/)
    const paused = auditSummary({ ...base, action: 'update', old_values: { active: true }, new_values: { active: false } })
    expect(paused.changes).toEqual(['Activo: Sí → No'])
    const removed = auditSummary({ ...base, action: 'delete', old_values: { name: 'Jaider', phone: '+573001112233', notify_paid: true, notify_pending: true }, new_values: null })
    expect(removed.title).toBe('Número de avisos de venta eliminado')
    expect(removed.changes.join(' ')).toMatch(/Jaider/)
  })
  it('Auditoría de la lista de visitas: dice qué número se agregó, sin «avisos de venta» que no le corresponden', () => {
    const base = { id: 2, at: '2026-11-07T10:00:00Z', actor_id: 'u', actor_role: 'admin', table_name: 'visit_alert_recipients', record_id: R1.id, reason: null }
    const created = auditSummary({ ...base, action: 'insert', old_values: null, new_values: { name: 'Laura Recepción', phone: '+573154445566', active: true } })
    expect(created.title).toBe('Número de alertas de visitas creado')
    expect(created.changes.join(' ')).toMatch(/Nombre: Laura Recepción · WhatsApp: \+573154445566/)
    expect(created.changes.join(' ')).not.toMatch(/venta|pendiente/i)
    expect(auditSummary({ ...base, table_name: 'visit_alert_settings', action: 'update', old_values: { managed: false }, new_values: { managed: true } }).changes).toEqual(['Lista administrada en el panel: No → Sí'])
  })
})
