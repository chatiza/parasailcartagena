import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildSaleReport, phoneText, type ReportBooking, type ReportPayment } from './saleReport'
import { CopyReportButton } from './CopyReport'

/** El reporte de la venta para el grupo de WhatsApp: corto y ordenado, y un botón que lo copia sin mostrarlo. */

const B = (o: Partial<ReportBooking> = {}): ReportBooking => ({
  id: 'b0000001-aaaa-4000-8000-000000000001', holder_name: 'Ana Pérez', holder_phone: '+573001234567', experience_id: 'parasail', plan_name: null, hotel_name: null,
  lodging: 'Hotel Decameron', date: '2026-11-21', slot_id: 'manual', start_time: '17:00', adults: 2, children: 1, infants: 0, payable_cop: 390_000,
  advisor_name: 'Laura Vende', sale_channel: 'whatsapp', notes: 'Celebran aniversario', ...o,
})
const P = (o: Partial<ReportPayment> = {}): ReportPayment => ({ kind: 'manual', status: 'approved', amount_cop: 100_000, method: 'nequi', ...o })

describe('el reporte de la venta', () => {
  it('con abono: corto, sin etiquetas de más, sin operador y con el pago en tres renglones', () => {
    const t = buildSaleReport({ bookings: [B()], payments: [P({ status: 'pending_verification' })], document: '1020304050' })
    // El año solo sale si no es el de hoy.
    const day = new Date().getFullYear() === 2026 ? 'Sábado 21 de noviembre' : 'Sábado 21 de noviembre de 2026'
    expect(t).toBe([
      '🪂 *NUEVA RESERVA*',
      '',
      '👤 *Ana Pérez*',
      '📱 +57 300 123 4567',
      '🪪 1.020.304.050',
      '🏨 Hotel Decameron',
      '',
      '🎯 *Parasail · 5:00 p. m.*',
      `📅 ${day}`,
      '👥 2 adultos · 1 niño',
      '',
      '💰 Total: $ 390.000',
      'Abono: $ 100.000 · Nequi (por verificar)',
      '*Saldo: $ 290.000*',
      '',
      '🧑‍💼 Laura Vende · WhatsApp',
      '📝 Celebran aniversario',
      '🔖 B0000001',
    ].join('\n').replace(/\$ /g, '$\u00a0'))
    expect(t).not.toMatch(/Operador|Marine Parasail|recogida|por cobrar|Abonado|CON ABONO/)
  })

  it('pago total: saldo en cero con ✅', () => {
    const t = buildSaleReport({ bookings: [B()], payments: [P({ amount_cop: 390_000, method: 'transferencia' })] })
    expect(t).toMatch(/^Abono: \$\s390\.000 · Transferencia$/m)
    expect(t).toMatch(/^\*Saldo: \$\s0\* ✅$/m)
  })

  it('sin abono: abono en cero y todo el valor de saldo', () => {
    const t = buildSaleReport({ bookings: [B()], payments: [] })
    expect(t).toMatch(/^Abono: \$\s0$/m)
    expect(t).toMatch(/^\*Saldo: \$\s390\.000\*$/m)
  })

  it('reserva de la web pagada en línea, rechazados que no cuentan y un reembolso', () => {
    const t = buildSaleReport({
      bookings: [B({ advisor_name: null, sale_channel: 'web', notes: null })],
      payments: [P({ kind: 'online', method: 'bold', amount_cop: 78_000 }), P({ status: 'rejected', amount_cop: 50_000 }), P({ kind: 'refund', amount_cop: 8_000, method: null })],
    })
    expect(t).toMatch(/^Abono: \$\s78\.000 · Bold$/m)
    expect(t).toMatch(/^Reembolso: −\$\s8\.000$/m)
    expect(t).toMatch(/^\*Saldo: \$\s320\.000\*$/m)
    expect(t).not.toMatch(/50\.000/)
    expect(t).toContain('🧑‍💼 Web')
    expect(t).not.toContain('📝')
  })

  it('una venta manual con su hora escrita y un producto propio', () => {
    const t = buildSaleReport({ bookings: [B({ experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', slot_id: 'manual', start_time: '07:00', children: 0, infants: 1 })], payments: [] })
    expect(t).toContain('🎯 *Tour Cabo de la Vela · 7:00 a. m.*')
    expect(t).toContain('👥 2 adultos · 1 infante')
  })

  it('el año sale solo cuando la fecha no es de este año', () => {
    const next = `${new Date().getFullYear() + 1}-01-10`
    const t = buildSaleReport({ bookings: [B({ date: next })], payments: [] })
    expect(t).toContain(`de enero de ${new Date().getFullYear() + 1}`)
  })

  it('una cotización vendida con varias actividades: numeradas, cada una con su valor, y un solo pago', () => {
    const t = buildSaleReport({
      bookings: [B({ id: 'b0000002-bbbb-4000-8000-000000000002', experience_id: 'otro', plan_name: 'Tour Islas del Rosario', start_time: '08:00', date: '2026-11-22', payable_cop: 300_000 }), B({ payable_cop: 390_000 })],
      payments: [P({ amount_cop: 200_000 })],
      quoteCode: 'COT-0012',
    })
    expect(t).toMatch(/^🎯 \*1\. Parasail · .+\*$/m)
    expect(t).toMatch(/^🎯 \*2\. Tour Islas del Rosario · .+\*$/m)
    expect(t.indexOf('1. Parasail')).toBeLessThan(t.indexOf('2. Tour Islas del Rosario'))
    expect(t).toMatch(/^💵 \$\s390\.000$/m)
    expect(t).toMatch(/^💰 Total: \$\s690\.000$/m)
    expect(t).toMatch(/^\*Saldo: \$\s490\.000\*$/m)
    expect(t).toContain('🔖 COT-0012 · B0000001, B0000002')
  })

  it('celulares colombianos con formato; otros tal cual', () => {
    expect(phoneText('3001234567')).toBe('+57 300 123 4567')
    expect(phoneText('+57 300 123 4567')).toBe('+57 300 123 4567')
    expect(phoneText('+1 305 555 0101')).toBe('+1 305 555 0101')
  })
})

describe('el botón «Copiar reporte»', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('arma el reporte con lo que ve la persona en el panel y lo copia SIN mostrar el texto', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url))
      return new Response(JSON.stringify({ booking: B(), payments: [P()], changes: [] }), { status: 200 })
    })
    const user = userEvent.setup()
    render(<CopyReportButton ids={['b0000001-aaaa-4000-8000-000000000001']} label="Copiar reporte para el grupo" />)
    const btn = await screen.findByRole('button', { name: /Copiar reporte para el grupo/ })
    await waitFor(() => expect(btn).toBeEnabled())
    expect(calls[0]).toContain('/api/admin/ops-bookings/b0000001-aaaa-4000-8000-000000000001')
    // El texto no está en la pantalla.
    expect(screen.queryByText(/NUEVA RESERVA/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Ana Pérez/)).not.toBeInTheDocument()
    await user.click(btn)
    // (user-event pone un portapapeles de prueba en el navegador falso)
    const copied = await navigator.clipboard.readText()
    expect(copied).toMatch(/^\*Saldo: \$\s290\.000\*$/m)
    expect(copied).toContain('Ana Pérez')
    expect(await screen.findByText('Listo: pégalo en el grupo de WhatsApp.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /¡Copiado!/ })).toBeInTheDocument()
  })

  it('si la reserva no se puede leer, lo dice y no copia nada', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 }))
    render(<CopyReportButton ids={['b0000001-aaaa-4000-8000-000000000001']} />)
    expect(await screen.findByText(/no|No/, { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Copiar reporte/ })).toBeDisabled()
  })
})
