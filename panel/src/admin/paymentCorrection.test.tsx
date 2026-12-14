import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PaymentCorrectionModal, canCorrectPayment } from './PaymentCorrection'

/**
 * «Corregir pago» (migración 20270305000000, correct_payment): el medio (quedó en efectivo y fue por transferencia), el valor (p. ej.
 * $128.000 que no era, con motivo) y la referencia.
 */

let calls: { url: string; body: Record<string, unknown> }[]

beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    calls.push({ url: String(url), body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} })
    return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const rpc = (name: string) => calls.filter((c) => c.url.endsWith(`rpc/${name}`)).map((c) => c.body)

describe('corregir un pago', () => {
  it('cambia el medio (efectivo → transferencia) con la referencia, sin motivo', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<PaymentCorrectionModal paymentId="p1" kind="manual" amount={200000} current="efectivo" onClose={() => {}} onDone={onDone} />)
    const form = screen.getByRole('dialog', { name: /Corregir pago de \$\s?200\.000/ })
    expect(form).toHaveTextContent(/Ahora dice \$\s?200\.000 · Efectivo/)
    const save = within(form).getByRole('button', { name: 'Guardar' })
    expect(save).toBeDisabled()
    await user.click(within(form).getByRole('radio', { name: 'Transferencia' }))
    await user.type(within(form).getByLabelText('Referencia (opcional)'), 'TR-55')
    await user.click(save)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(rpc('correct_payment')).toEqual([{ p_id: 'p1', p_method: 'transferencia', p_reference: 'TR-55' }])
  })

  it('corrige el valor: pide el motivo', async () => {
    const user = userEvent.setup()
    render(<PaymentCorrectionModal paymentId="p2" kind="manual" amount={128000} current="transferencia" onClose={() => {}} onDone={() => {}} />)
    const form = screen.getByRole('dialog', { name: /Corregir pago de \$\s?128\.000/ })
    const value = within(form).getByLabelText(/Valor \(COP\)/)
    expect(value).toHaveValue('128.000')
    await user.clear(value)
    await user.type(value, '88000')
    expect(value).toHaveValue('88.000')
    const save = within(form).getByRole('button', { name: 'Guardar' })
    expect(save).toBeDisabled() // falta el motivo
    await user.type(within(form).getByLabelText(/Motivo \(obligatorio si cambias el valor\)/), 'Era $88.000, se registró mal')
    await user.click(save)
    await waitFor(() => expect(rpc('correct_payment')).toEqual([{ p_id: 'p2', p_method: 'transferencia', p_amount: 88000, p_reason: 'Era $88.000, se registró mal' }]))
  })

  it('si la reserva ya está liquidada, el valor no se cambia (el medio sí)', () => {
    render(<PaymentCorrectionModal paymentId="p3" kind="manual" amount={50000} current="efectivo" settled onClose={() => {}} onDone={() => {}} />)
    expect(screen.queryByLabelText(/Valor \(COP\)/)).not.toBeInTheDocument()
    expect(screen.getByText(/ya está en una liquidación/)).toBeInTheDocument()
  })

  it('en un reembolso solo el medio', () => {
    render(<PaymentCorrectionModal paymentId="p4" kind="refund" amount={20000} current="efectivo" onClose={() => {}} onDone={() => {}} />)
    expect(screen.queryByLabelText(/Valor \(COP\)/)).not.toBeInTheDocument()
  })

  it('si la base lo rechaza, lo dice', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'period_closed' }), { status: 400 }))
    const user = userEvent.setup()
    render(<PaymentCorrectionModal paymentId="p5" kind="manual" amount={50000} current="efectivo" onClose={() => {}} onDone={() => {}} />)
    await user.click(screen.getByRole('radio', { name: 'Transferencia' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText(/Ese mes está cerrado/)).toBeInTheDocument()
  })

  it('los pagos en línea y los rechazados no se corrigen', () => {
    expect(canCorrectPayment({ kind: 'manual', status: 'approved' })).toBe(true)
    expect(canCorrectPayment({ kind: 'manual', status: 'pending_verification' })).toBe(true)
    expect(canCorrectPayment({ kind: 'refund', status: 'approved' })).toBe(true)
    expect(canCorrectPayment({ kind: 'online', status: 'approved' })).toBe(false)
    expect(canCorrectPayment({ kind: 'manual', status: 'rejected' })).toBe(false)
  })
})
