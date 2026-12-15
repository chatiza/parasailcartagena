import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RenewQuote } from './QuoteDetail'
import type { QuoteDetailData } from './model'

/** «Renovar link de pago» desde la ficha: una vencida vuelve a quedar vigente hasta hoy con un toque, mismo enlace (renew_quote). */

const quote = (over: Partial<QuoteDetailData['quote']> = {}) => ({
  id: '0f0e0d0c-0b0a-4908-8706-050403020100', number: 12, slug: 'K7P2QX9M', status: 'open', valid_until: '2026-12-08', online_paid_cop: null,
  first_name: 'Rita', last_name: 'Paz', phone: '3112000001', total_cop: 260000, deposit_cop: 100000, created_at: '2026-12-05T15:00:00Z',
  ...over,
}) as unknown as QuoteDetailData['quote']

let rpcs: { name: string; body: Record<string, unknown> }[]
let reply: { status: number; body: unknown }

beforeEach(() => {
  rpcs = []
  reply = { status: 200, body: { ok: true, result: '2026-12-09' } }
  // 10 a. m. del martes 9 de diciembre en Colombia.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T15:00:00Z'))
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    rpcs.push({ name: String(url).split('/rpc/')[1] ?? String(url), body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
    return new Response(JSON.stringify(reply.body), { status: reply.status })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('«Renovar link de pago»: la deja vigente hasta hoy', () => {
  const button = () => screen.getByRole('button', { name: /Renovar link de pago/ })

  it('vencida: lo dice y con un toque el mismo link queda vigente hasta hoy (como una nueva)', async () => {
    const done = vi.fn()
    render(<RenewQuote q={quote()} items={[{ date: '2026-12-20' }]} onRenewed={done} />)
    expect(screen.getByText(/El link de pago venció el/)).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByText('Queda vigente hasta hoy. Es el mismo link, con los mismos productos y precios.')).toBeInTheDocument()
    fireEvent.click(button())
    await waitFor(() => expect(done).toHaveBeenCalledWith('2026-12-09'))
    expect(rpcs).toEqual([{ name: 'renew_quote', body: { p_id: '0f0e0d0c-0b0a-4908-8706-050403020100', p_until: '2026-12-09' } }])
  })

  it('vencida con la actividad mañana o hoy: también queda hasta hoy', async () => {
    render(<RenewQuote q={quote()} items={[{ date: '2026-12-09' }, { date: null }]} onRenewed={() => {}} />)
    fireEvent.click(button())
    await waitFor(() => expect(rpcs[0]?.body.p_until).toBe('2026-12-09'))
  })

  it('vigente hasta hoy: no hay nada que renovar', () => {
    const { container } = render(<RenewQuote q={quote({ valid_until: '2026-12-09' })} items={[{ date: '2026-12-20' }]} onRenewed={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('vigente hasta otro día (guardada con otra vigencia): no se acorta, no se muestra', () => {
    const { container } = render(<RenewQuote q={quote({ valid_until: '2026-12-11' })} items={[{ date: '2026-12-20' }]} onRenewed={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('si la fecha de un producto ya pasó, no ofrece renovar: lleva a Editar', () => {
    render(<RenewQuote q={quote()} items={[{ date: '2026-12-01' }, { date: '2026-12-20' }]} onRenewed={() => {}} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getByText(/La fecha de la actividad ya pasó: usa «Editar»/)).toBeInTheDocument()
  })

  it('el error de la base se dice en palabras del asesor', async () => {
    reply = { status: 400, body: { error: 'quote_not_yours' } }
    const done = vi.fn()
    render(<RenewQuote q={quote()} items={[{ date: '2026-12-20' }]} onRenewed={done} />)
    fireEvent.click(button())
    expect(await screen.findByRole('alert')).toHaveTextContent('Esta cotización es de otra persona')
    expect(done).not.toHaveBeenCalled()
  })

  it('si el cliente lo pidió desde su enlace, se ve', () => {
    render(<RenewQuote q={quote({ renew_requested_at: '2026-12-09T13:00:00Z' })} items={[]} onRenewed={() => {}} />)
    expect(screen.getByText(/El cliente pidió renovarla/)).toBeInTheDocument()
  })
})
