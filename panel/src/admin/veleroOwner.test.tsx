import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ManualPaymentModal } from './Actions'
import { ReceivedByChangeModal } from './ReceivedByChange'
import { hasOwner, receiverLabel, receiverOptions } from './receivedBy'

/**
 * ¿Quién recibió el dinero? Nosotros (Parasail Cartagena) o el proveedor (Marine Parasail): en Parasail no hay un dueño aparte que reciba
 * pagos, así que siempre son dos opciones. Y el pago total: antes de aprobar el pago que deja la reserva pagada, el administrador decide si
 * el cliente recibe el «pago recibido».
 */

let calls: { url: string; body: Record<string, unknown> }[]
let closes: Record<string, unknown> | null

beforeEach(() => {
  calls = []
  closes = null
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    calls.push({ url: u, body })
    if (u.endsWith('rpc/report_manual_payment')) return new Response(JSON.stringify({ ok: true, result: 'pay1' }), { status: 200 })
    if (u.endsWith('rpc/payment_closes_sale')) return new Response(JSON.stringify({ ok: true, result: closes }), { status: 200 })
    return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`rpc/${name}`)).map((c) => c.body)

describe('quién recibió: Nosotros · el proveedor (sin dueño aparte)', () => {
  it('las opciones y los nombres', () => {
    expect(receiverOptions('parasail', 'Marine Parasail').map(([, l]) => l)).toEqual(['Nosotros', 'Proveedor · Marine Parasail'])
    expect(receiverOptions('parasail').map(([, l]) => l)).toEqual(['Nosotros', 'El proveedor'])
    expect(receiverOptions('parasail', 'Marine Parasail').map(([k]) => k)).toEqual(['us', 'provider'])
    expect(hasOwner('parasail')).toBe(false)
    expect(receiverLabel('provider', 'parasail', 'Marine Parasail')).toBe('Proveedor · Marine Parasail')
    expect(receiverLabel('us', 'parasail', 'Marine Parasail')).toBe('Nosotros')
    expect(receiverLabel(null, 'parasail')).toBe('Nosotros')
  })

  it('registrar pago: dos opciones, por defecto el proveedor, y se puede marcar que lo recibimos nosotros', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<ManualPaymentModal bookingId="b1" name="Vera" balance={200000} isAdmin={false} providerName="Marine Parasail" experienceId="parasail" onClose={() => {}} onDone={onDone} />)
    const form = screen.getByRole('dialog', { name: /Registrar pago · Vera/ })
    const group = within(form).getByRole('group', { name: '¿Quién recibió el dinero?' })
    expect(within(group).getAllByRole('radio').map((r) => r.closest('label')!.textContent!.trim())).toEqual(['Nosotros', 'Proveedor · Marine Parasail'])
    expect(within(group).getByRole('radio', { name: 'Proveedor · Marine Parasail' })).toBeChecked()
    await user.click(within(group).getByRole('radio', { name: 'Nosotros' }))
    await user.click(within(form).getByRole('button', { name: /^Registrar/ }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(rpc('report_manual_payment')[0]).toMatchObject({ p_booking: 'b1', p_amount: 200000, p_received_by: 'us' })
  })

  it('corregir quién recibió un pago anterior (con motivo)', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<ReceivedByChangeModal paymentId="p9" amount={150000} current="us" experienceId="parasail" providerName="Marine Parasail" onClose={() => {}} onDone={onDone} />)
    const form = screen.getByRole('dialog', { name: /¿Quién recibió \$\s?150\.000\?/ })
    expect(within(form).getAllByRole('radio')).toHaveLength(2)
    expect(within(form).getByRole('radio', { name: 'Nosotros' })).toBeChecked()
    const save = within(form).getByRole('button', { name: 'Guardar' })
    expect(save).toBeDisabled()
    await user.click(within(form).getByRole('radio', { name: 'Proveedor · Marine Parasail' }))
    expect(save).toBeDisabled() // falta el motivo
    await user.type(within(form).getByLabelText('Motivo del cambio'), 'Lo recibió el piloto')
    await user.click(save)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(rpc('set_payment_received_by')).toEqual([{ p_id: 'p9', p_received_by: 'provider', p_reason: 'Lo recibió el piloto' }])
  })
})

describe('pago total: ¿le enviamos el mensaje al cliente?', () => {
  const info = { booking_id: 'b1', holder_name: 'Olga Vieja', plan_name: null, experience_id: 'parasail', date: '2026-10-01', amount: 200000, old: true }

  it('si el pago deja la reserva pagada, pregunta antes de aprobar; «No enviar» aprueba sin escribirle al cliente', async () => {
    closes = info
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<ManualPaymentModal bookingId="b1" name="Olga Vieja" balance={200000} isAdmin providerName="Marine Parasail" experienceId="parasail" onClose={() => {}} onDone={onDone} />)
    await user.click(screen.getByRole('checkbox', { name: /aprobar de una vez/ }))
    await user.click(screen.getByRole('button', { name: /^Registrar/ }))
    const ask = await screen.findByRole('dialog', { name: 'Aprobar pago · reserva pagada' })
    expect(ask).toHaveTextContent(/Olga Vieja.*queda pagada por completo/)
    expect(ask).toHaveTextContent(/más de 3 días/)
    expect(rpc('verify_payment')).toHaveLength(0)
    const approve = within(ask).getByRole('button', { name: 'Aprobar' })
    expect(approve).toBeDisabled() // hay que responder
    await user.click(within(ask).getByRole('radio', { name: 'No enviar' }))
    await user.click(within(ask).getByRole('button', { name: 'Aprobar sin enviar' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(rpc('payment_closes_sale')).toEqual([{ p_id: 'pay1' }])
    expect(rpc('verify_payment')).toEqual([{ p_id: 'pay1', p_approve: true, p_comment: 'Registrado y verificado por el administrador', p_notify: false }])
    expect(rpc('report_manual_payment')).toHaveLength(1)
  })

  it('«Sí, enviar» aprueba y le escribe al cliente', async () => {
    closes = { ...info, old: false }
    const user = userEvent.setup()
    render(<ManualPaymentModal bookingId="b1" name="Olga" balance={200000} isAdmin providerName="Marine Parasail" experienceId="parasail" onClose={() => {}} onDone={() => {}} />)
    await user.click(screen.getByRole('checkbox', { name: /aprobar de una vez/ }))
    await user.click(screen.getByRole('button', { name: /^Registrar/ }))
    const ask = await screen.findByRole('dialog', { name: 'Aprobar pago · reserva pagada' })
    expect(ask).not.toHaveTextContent(/más de 3 días/)
    await user.click(within(ask).getByRole('radio', { name: 'Sí, enviar' }))
    await user.click(within(ask).getByRole('button', { name: 'Aprobar y enviar' }))
    await waitFor(() => expect(rpc('verify_payment')).toHaveLength(1))
    expect(rpc('verify_payment')[0]).toMatchObject({ p_id: 'pay1', p_notify: true })
  })

  it('un abono que no completa el total se aprueba directo, sin preguntar (como siempre)', async () => {
    closes = null
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<ManualPaymentModal bookingId="b1" name="Ana" balance={200000} isAdmin providerName="Marine Parasail" experienceId="parasail" onClose={() => {}} onDone={onDone} />)
    await user.click(screen.getByRole('checkbox', { name: /aprobar de una vez/ }))
    await user.click(screen.getByRole('button', { name: /^La mitad/ }))
    await user.click(screen.getByRole('button', { name: /^Registrar/ }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(screen.queryByRole('dialog', { name: 'Aprobar pago · reserva pagada' })).not.toBeInTheDocument()
    expect(rpc('verify_payment')).toEqual([{ p_id: 'pay1', p_approve: true, p_comment: 'Registrado y verificado por el administrador' }])
  })
})
