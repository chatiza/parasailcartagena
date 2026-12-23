import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { ReceiptsPending, type PendingReceipt } from './ReceiptsPending'
import type { Me } from './api'

const ME = { id: 'u1', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null } as Me
const R: PendingReceipt = {
  id: 'r1', created_at: new Date().toISOString(), status: 'pending', phone: '573001110001', customer_name: 'Ana Ruiz', quote_id: 'q1', amount_cop: 117000,
  bank: 'Nequi', paid_at: '22 dic 2026', reference: 'M123', recipient: 'Marine Parasail', ai_error: null, conversation_id: 'cv_1',
}
let rows: PendingReceipt[]
let rpcs: unknown[]
const show = (list: PendingReceipt[]) => {
  rows = list
  rpcs = []
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    if (String(url).includes('rpc/resolve_payment_receipt')) {
      rpcs.push(JSON.parse(init.body ?? '{}'))
      rows = []
      return new Response(JSON.stringify({ ok: true, result: null }))
    }
    return new Response(JSON.stringify({ rows, total: rows.length, page: 1, size: 50 }))
  })
  return render(<AdminProvider me={ME} signOut={() => undefined}><ReceiptsPending /></AdminProvider>)
}
afterEach(() => vi.unstubAllGlobals())

describe('Comprobantes por verificar', () => {
  it('muestra cliente, valor y datos; «Ya lo verifiqué» lo quita de pendientes', async () => {
    show([R])
    expect(await screen.findByText('Ana Ruiz')).toBeInTheDocument()
    expect(screen.getByText(/117\.000/)).toBeInTheDocument()
    expect(screen.getByText(/Nequi · 22 dic 2026 · para Marine Parasail · ref\. M123/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Ya lo verifiqué/ }))
    expect(rpcs).toEqual([{ p_id: 'r1', p_status: 'verified' }])
    await waitFor(() => expect(screen.queryByText('Ana Ruiz')).not.toBeInTheDocument())
  })

  it('si la IA no lo pudo leer, lo dice y no inventa un valor', async () => {
    show([{ ...R, ai_error: 'ai_unavailable', amount_cop: null, bank: null, paid_at: null, reference: null, recipient: null }])
    expect(await screen.findByText(/No se pudo leer/)).toBeInTheDocument()
    expect(screen.queryByText('Valor no legible')).not.toBeInTheDocument()
  })
})
