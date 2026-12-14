import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AdminApp from './AdminApp'
import { ClientCell } from './ui'
import { SLOT_TIME } from './labels'

/**
 * Nombres largos en las tablas: el nombre no debe ensanchar su columna ni empujar a las demás fuera de la pantalla.
 * El ancho real no se puede medir en jsdom (se revisó en navegador); aquí se protege lo que lo hace posible: tope de ancho, corte en
 * 2 líneas con «…», «palabras» larguísimas que se parten, la etiqueta del canal que no se encoge y el nombre completo al pasar el cursor.
 */
const LONG = 'María de los Ángeles Fernanda Rodríguez Hernández de la Torre y Villanueva'
const NO_SPACES = 'Cristobalcolonmagallanessebastiandelcanosuperlargonombresinespaciosnuncaterminadeescribirse'

describe('ClientCell', () => {
  it('limita el ancho de la columna y corta el nombre en 2 líneas, con el nombre completo al pasar el cursor', () => {
    render(<ClientCell name={LONG} extra={<span>WhatsApp</span>} />)
    const name = screen.getByText(LONG)
    expect(name).toHaveAttribute('title', LONG)
    expect(name.className).toMatch(/md:line-clamp-2/)
    expect(name.className).toMatch(/min-w-0/)
    expect(name.parentElement!.className).toMatch(/md:max-w-\[14rem\]/)
    expect(name.parentElement!.className).toMatch(/2xl:max-w-\[20rem\]/) // más holgado en pantallas grandes
  })
  it('una «palabra» larguísima sin espacios también se parte (no se sale de su celda)', () => {
    render(<ClientCell name={NO_SPACES} />)
    expect(screen.getByText(NO_SPACES).className).toMatch(/break-words/)
  })
  it('la etiqueta del canal queda al lado y no se encoge', () => {
    render(<ClientCell name="Ana" extra={<span>Web</span>} />)
    expect(screen.getByText('Web').parentElement!.className).toMatch(/shrink-0/)
  })
  it('sin etiqueta no deja un hueco vacío', () => {
    const { container } = render(<ClientCell name="Ana" />)
    expect(container.firstElementChild!.children).toHaveLength(1)
  })
})

describe('Reservas: la columna «Cliente» usa ese tope', () => {
  const row = (id: string, name: string) => ({
    id, created_at: '2026-11-01T10:00:00Z', date: '2026-11-07', slot_id: 'afternoon', experience_id: 'parasail', pax: 2, holder_name: name, holder_phone: '+573001112233',
    booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'partial', online_status: 'paid', payable_cop: 260000, net_paid_cop: 52000, balance_due_cop: 208000,
    provider_id: null, provider_name: 'Marine Parasail', advisor_name: null, commission_cop: 0, commission_status: 'none', origin: null, is_sale: true, reschedule_count: 0,
    cancel_reason: null, sale_channel: 'whatsapp', plan_name: null, hotel_name: null, check_out: null, start_time: null,
  })
  beforeEach(() => {
    window.location.hash = '#/admin/reservas'
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
      if (u.endsWith('auth/me')) return ok({ me: { id: 'a', role: 'admin', full_name: 'Administrador Prueba', provider_id: null, provider_name: null } })
      if (/\/api\/admin\/bookings(\?|$)/.test(u)) return ok({ rows: [row('b1', LONG), row('b2', NO_SPACES)], total: 2, page: 1, size: 25 })
      return ok({ rows: [], total: 0, page: 1, size: 25 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('los nombres largos salen con el nombre completo al pasar el cursor y con la etiqueta del canal al lado', async () => {
    render(<AdminApp />)
    // La tabla de escritorio y las tarjetas del celular están ambas en el DOM (una se oculta con CSS).
    expect((await screen.findAllByTitle(LONG)).length).toBeGreaterThan(0)
    expect(screen.getAllByTitle(NO_SPACES).length).toBeGreaterThan(0)
    expect(screen.getAllByText('WhatsApp').length).toBeGreaterThan(0)
  })
})

describe('Reservas: una reprogramada sigue «Confirmada» y la marca va junto a la fecha', () => {
  const base = {
    id: 'r1', created_at: '2026-11-01T10:00:00Z', date: '2026-12-01', slot_id: 'afternoon', experience_id: 'parasail', pax: 1, holder_name: 'Annie Peña', holder_phone: '+573001112233',
    booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'partial', online_status: 'paid', payable_cop: 130000, net_paid_cop: 26000, balance_due_cop: 104000,
    provider_id: null, provider_name: 'Marine Parasail', advisor_name: null, commission_cop: 0, commission_status: 'none', origin: null, is_sale: true, reschedule_count: 1,
    cancel_reason: null, sale_channel: 'web', plan_name: null, hotel_name: null, check_out: null, start_time: null,
  }
  beforeEach(() => {
    window.location.hash = '#/admin/reservas'
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
      if (u.endsWith('auth/me')) return ok({ me: { id: 'a', role: 'admin', full_name: 'Administrador Prueba', provider_id: null, provider_name: null } })
      if (/\/api\/admin\/bookings(\?|$)/.test(u)) return ok({ rows: [base, { ...base, id: 'r2', holder_name: 'Laura Orozco', reschedule_count: 0 }], total: 2, page: 1, size: 25 })
      return ok({ rows: [], total: 0, page: 1, size: 25 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('la reprogramada se ve «Confirmada» como las demás y lleva la ficha «reprogramada» junto a la fecha; la otra no', async () => {
    render(<AdminApp />)
    await screen.findAllByText('Annie Peña')
    expect(screen.queryByText('Reprogramada')).not.toBeInTheDocument()
    expect(screen.getAllByText('Confirmada').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('reprogramada')).toHaveLength(screen.getAllByText('Annie Peña').length) // solo la de Annie (escritorio y celular)
  })

  it('la hora sale junto a la fecha también en las reservas de la web (no solo en las ventas manuales)', async () => {
    // Los horarios de la web de Parasail están PENDIENTES (SLOT_TIME.parasail vacío): la prueba pone uno y deja el real al final.
    const real = SLOT_TIME.parasail!
    SLOT_TIME.parasail = { afternoon: '5:00 p. m.' }
    try {
      render(<AdminApp />)
      await screen.findAllByText('Annie Peña')
      // «afternoon» de Parasail = 5:00 p. m.; las dos filas de la prueba son de la web
      expect(screen.getAllByText('5:00 p. m.').length).toBeGreaterThanOrEqual(2)
    } finally {
      SLOT_TIME.parasail = real
    }
  })

  it('el filtro de estado ya no ofrece «Reprogramada»', async () => {
    render(<AdminApp />)
    const select = await screen.findByLabelText('Estado de reserva')
    expect([...(select as HTMLSelectElement).options].map((o) => o.text)).not.toContain('Reprogramada')
    expect([...(select as HTMLSelectElement).options].map((o) => o.text)).toContain('Confirmada')
  })
})

