import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import TransferAccounts from './pages/TransferAccounts'

/** Finanzas → Cuentas para recibir: con un toque se elige quién recibe (una a la vez) y la vista previa muestra solo esa. */
const base = { bank: 'Bancolombia', account_type: '', number: '', holder_id: '', note: '', image_path: null, image_ready: false }
let accounts: Record<string, unknown>[]
let posts: { url: string; body: unknown }[]

beforeEach(() => {
  posts = []
  accounts = [
    { ...base, id: 'a1', bre_key: '0094077303', holder: 'Parasail Cartagena', active: true, position: 0 },
    { ...base, id: 'a2', bre_key: '@marineparasailct', holder: 'Marine Parasail Ctg', active: false, position: 1 },
  ]
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === 'POST') {
      posts.push({ url: decodeURIComponent(String(url)), body: JSON.parse(init.body ?? '{}') })
      accounts = accounts.map((a) => ({ ...a, active: a.id === 'a2' }))
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    return new Response(JSON.stringify({ migration_pending: false, accounts, settings: { intro: 'Hola', closing: 'Gracias' }, fallback: null }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

it('un toque en el proveedor: pasa a recibir y el cliente solo ve su llave', async () => {
  render(<TransferAccounts />)
  const provider = await screen.findByRole('radio', { name: /Marine Parasail Ctg/ })
  const chat = screen.getByRole('group', { name: 'Vista previa del chat' })
  expect(chat).toHaveTextContent('0094077303')
  await userEvent.setup().click(provider)
  await waitFor(() => expect(screen.getByRole('radio', { name: /Marine Parasail Ctg/ })).toBeChecked())
  expect(screen.getByRole('radio', { name: /Parasail Cartagena/ })).not.toBeChecked()
  expect(posts).toHaveLength(1)
  expect(posts[0]!.body).toEqual({ active: true })
  expect(chat).toHaveTextContent('@marineparasailct')
  expect(chat).not.toHaveTextContent('0094077303')
})
