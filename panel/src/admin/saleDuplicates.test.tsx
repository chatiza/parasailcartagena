import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AdminProvider } from './context'
import { DuplicateHint } from './pages/NewSale'

/** Nueva venta: aviso si el celular ya tiene esa actividad ese día (evita registrar dos veces la misma venta). */

let urls: string[]
const show = (phone: string, rows: unknown[]) => {
  urls = []
  vi.stubGlobal('fetch', async (input: string) => {
    urls.push(String(input))
    return new Response(JSON.stringify({ rows }), { status: 200 })
  })
  render(
    <AdminProvider me={{ id: 'a', role: 'advisor', full_name: 'Asesor', provider_id: null, provider_name: null }} signOut={() => undefined}>
      <DuplicateHint phone={phone} experience="cabalgata" date="2099-01-15" product="Cabalgata" />
    </AdminProvider>,
  )
}
afterEach(() => vi.unstubAllGlobals())

describe('DuplicateHint', () => {
  it('avisa qué reserva ya existe (canal, si está pagada, personas y referencia) sin bloquear la venta', async () => {
    show('300 123 4567', [
      { ref: 'ABCDEF12', channel: 'web', paid: true, pax: 3, time: null },
      { ref: '0011AA22', channel: 'whatsapp', paid: true, pax: 2, time: '17:00' },
    ])
    expect(await screen.findByText(/Este celular ya tiene Cabalgata el/)).toBeInTheDocument()
    expect(screen.getByText(/Web · pagada · 3 personas/)).toBeInTheDocument()
    expect(screen.getByText(/WhatsApp · pagada · 2 personas/)).toBeInTheDocument()
    expect(screen.getByText('(ref. ABCDEF12)')).toBeInTheDocument()
    expect(screen.getByText(/Si es otro grupo, guárdala igual/)).toBeInTheDocument()
    expect(urls[0]).toContain('sale-duplicates')
    expect(decodeURIComponent(urls[0]!)).toContain('experience=cabalgata')
  })
  it('una compra web en curso se nombra como tal', async () => {
    show('3001234567', [{ ref: 'ABCDEF12', channel: 'web', paid: false, pax: 1, time: null }])
    expect(await screen.findByText(/Web · pagando en la web ahora mismo · 1 persona/)).toBeInTheDocument()
  })
  it('no consulta mientras el celular está incompleto', async () => {
    show('300123', [{ ref: 'ABCDEF12', channel: 'web', paid: true, pax: 3, time: null }])
    await new Promise((r) => setTimeout(r, 20))
    expect(urls).toHaveLength(0)
    expect(screen.queryByText(/Este celular ya tiene/)).toBeNull()
  })
  it('sin coincidencias no muestra nada', async () => {
    show('3001234567', [])
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(/Este celular ya tiene/)).toBeNull()
  })
})
