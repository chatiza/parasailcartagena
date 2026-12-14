import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { NAV } from './Shell'

/**
 * Finanzas → Cuentas para recibir: la lista de cuentas (prender, apagar, ordenar, editar, borrar), la vista previa de lo que le llega al
 * cliente al tocar «Transferencia» y el alta de una cuenta con su imagen. Solo el administrador.
 */

vi.mock('./photo', () => ({
  CROP_SIDE: 2400,
  MAX_SIDE: 1200,
  toJpeg: vi.fn(async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' })),
  cropToJpeg: vi.fn(),
}))

const BANCOLOMBIA = { id: 'a1', bank: 'Bancolombia', account_type: 'Ahorros', number: '55400011978', bre_key: '0093611201', holder: 'Parasail Cartagena SAS', holder_id: '', note: '', image_path: '/fotos/cuenta-aaaaaaaaaaaa.jpg', active: true, position: 0, image_ready: true }
const NEQUI = { id: 'a2', bank: 'Nequi', account_type: '', number: '300 123 4567', bre_key: '', holder: '', holder_id: '', note: '', image_path: null, active: false, position: 1, image_ready: false }
let accounts: Record<string, unknown>[]
let pending: boolean
let posts: { url: string; type: string | null; body: unknown }[]

beforeEach(() => {
  accounts = [BANCOLOMBIA, NEQUI]
  pending = false
  posts = []
  window.location.hash = '#/admin/cuentas-para-recibir'
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null } }), { status: 200 })
    if (init.method === 'POST') {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
      posts.push({ url: u, type: init.headers?.['content-type'] ?? null, body })
      if (u.endsWith('/api/admin/transfer-accounts')) return new Response(JSON.stringify({ ok: true, id: 'a3' }), { status: 200 })
      if (u.endsWith('/image')) return new Response(JSON.stringify({ ok: true, image_path: '/fotos/cuenta-bbbbbbbbbbbb.jpg', image_ready: true }), { status: 200 })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (u.includes('/api/admin/transfer-accounts')) {
      return new Response(JSON.stringify({
        migration_pending: pending,
        accounts: pending ? [] : accounts,
        settings: { intro: '¡Listo! Te dejo los datos 👇', closing: '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' },
        fallback: { id: 'tn_FHcb4CtIjHsrMGEsQjEjo', name: '01: Pago Parasail Cartagena' },
      }), { status: 200 })
    }
    return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25 }), { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const preview = () => screen.findByRole('group', { name: 'Vista previa del chat' })

describe('Cuentas para recibir', () => {
  it('está en Finanzas, solo para el administrador', () => {
    expect(NAV.find((n) => n.page === 'cuentas-para-recibir')).toMatchObject({ roles: ['admin'], group: 'finanzas' })
  })

  it('lista las cuentas y la vista previa muestra solo las activas, con su imagen y el cierre', async () => {
    render(<AdminApp />)
    expect(await screen.findByText('Ahorros Bancolombia')).toBeInTheDocument()
    expect(screen.getByText('Activa')).toBeInTheDocument()
    expect(screen.getByText('Apagada')).toBeInTheDocument()
    const box = await preview()
    expect(within(box).getByText('Ahorros Bancolombia:')).toBeInTheDocument()
    expect(within(box).queryByText(/300 123 4567/)).not.toBeInTheDocument()
    expect(within(box).getByRole('img', { name: 'Imagen de Bancolombia' })).toHaveAttribute('src', '/fotos/cuenta-aaaaaaaaaaaa.jpg')
    expect(within(box).getByText(/Realiza tu pago/)).toBeInTheDocument()
  })

  it('prender, mover y borrar una cuenta', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await screen.findByText('Ahorros Bancolombia')
    await user.click(screen.getByRole('button', { name: 'Prender' }))
    await waitFor(() => expect(posts.at(-1)).toMatchObject({ url: '/api/admin/transfer-accounts/a2', body: { active: true } }))
    await user.click(screen.getByRole('button', { name: 'Subir Nequi' }))
    await waitFor(() => expect(posts.slice(-2).map((p) => [p.url, p.body])).toEqual([
      ['/api/admin/transfer-accounts/a2', { position: 0 }],
      ['/api/admin/transfer-accounts/a1', { position: 1 }],
    ]))
    await user.click(screen.getByRole('button', { name: 'Borrar Nequi' }))
    await waitFor(() => expect(posts.at(-1)!.url).toBe('/api/admin/transfer-accounts/a2/delete'))
  })

  it('agregar una cuenta: se guarda y después se le sube la imagen', async () => {
    const user = userEvent.setup()
    accounts = []
    render(<AdminApp />)
    expect(await screen.findByText('Aún no hay cuentas')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Agregar cuenta' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nueva cuenta' })
    const save = within(dialog).getByRole('button', { name: 'Guardar cuenta' })
    expect(save).toBeDisabled()
    await user.type(within(dialog).getByLabelText('Banco o billetera'), 'Davivienda')
    await user.type(within(dialog).getByLabelText('Número de cuenta o celular'), '0123-4567')
    expect(within(dialog).getByText('Ahorros Davivienda:')).toBeInTheDocument()
    await user.click(save)
    await waitFor(() => expect(posts[0]).toMatchObject({ url: '/api/admin/transfer-accounts', body: { bank: 'Davivienda', account_type: 'Ahorros', number: '0123-4567', position: 0 } }))
    const next = await screen.findByRole('dialog', { name: 'Cuenta guardada · agrega la imagen' })
    await user.upload(within(next).getByLabelText('Elegir la imagen de la cuenta'), new File(['x'], 'qr.png', { type: 'image/png' }))
    await waitFor(() => expect(posts.at(-1)).toMatchObject({ url: '/api/admin/transfer-accounts/a3/image', type: 'image/jpeg' }))
    expect(await within(next).findByRole('img', { name: 'Imagen de la cuenta' })).toHaveAttribute('src', '/fotos/cuenta-bbbbbbbbbbbb.jpg')
  })

  it('el número solo lleva números, espacios y guiones', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Agregar cuenta' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nueva cuenta' })
    await user.type(within(dialog).getByLabelText('Banco o billetera'), 'Nequi')
    await user.type(within(dialog).getByLabelText('Número de cuenta o celular'), '300abc')
    expect(within(dialog).getByText('Solo números, espacios y guiones.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Guardar cuenta' })).toBeDisabled()
  })

  it('cambiar el cierre: la vista previa lo muestra al instante y se guarda', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const closing = await screen.findByLabelText('Cierre (después de las imágenes)')
    await user.clear(closing)
    await user.type(closing, 'Mándanos el comprobante 🙌')
    expect(within(await preview()).getByText('Mándanos el comprobante 🙌')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar mensajes' }))
    await waitFor(() => expect(posts.at(-1)).toMatchObject({ url: '/api/admin/transfer-accounts/settings', body: { closing: 'Mándanos el comprobante 🙌' } }))
  })

  it('sin la migración: avisa qué aplicar y que sigue saliendo la plantilla', async () => {
    pending = true
    render(<AdminApp />)
    expect(await screen.findByText(/aplicar-cuentas-para-recibir\.sql/)).toBeInTheDocument()
    expect(screen.getByText('«01: Pago Parasail Cartagena»')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Agregar cuenta' })).not.toBeInTheDocument()
  })
})
