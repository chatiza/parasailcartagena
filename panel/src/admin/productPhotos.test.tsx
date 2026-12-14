import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { cropToJpeg, toJpeg } from './photo'

/**
 * Productos → foto: desde la miniatura se abre la ventana de la foto; al elegir una foto (o «Ajustar encuadre» de la actual) se abre el
 * recortador cuadrado y se sube el JPG recortado. También se puede quitar. Solo el administrador ve esta pantalla.
 */

// toJpeg: lo que el navegador no logra abrir como imagen (p. ej. un PDF) falla; cualquier foto (PNG, HEIC…) sale como JPG.
vi.mock('./photo', () => ({
  CROP_SIDE: 2400,
  cropToJpeg: vi.fn(async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], { type: 'image/jpeg' })),
  toJpeg: vi.fn(async (f: File) => {
    if (f.type === 'application/pdf') throw new Error('not_image')
    return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' })
  }),
}))

const PRODUCTS = [
  { id: 'p-vel', name: 'Velero al amanecer', price_cop: 150000, duration_min: 180, times: ['05:00'], experience_id: 'velero', active: true, photo_url: '/photos/velero-700.jpg' },
  { id: 'p-tour', name: 'Tour en lancha', price_cop: 90000, duration_min: null, times: [], experience_id: null, active: true, photo_url: null },
  { id: 'p-old', name: 'Buceo viejo', price_cop: 50000, duration_min: null, times: [], experience_id: null, active: false, photo_url: null },
]
let posts: { url: string; type: string | null; body: unknown }[]

beforeEach(() => {
  posts = []
  window.location.hash = '#/admin/productos'
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:foto-local')
  globalThis.URL.revokeObjectURL = vi.fn()
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null } }), { status: 200 })
    if (u.includes('sale-products')) return new Response(JSON.stringify({ rows: PRODUCTS, total: 3, page: 1, size: 100 }), { status: 200 })
    if (init.method === 'POST') {
      posts.push({ url: u, type: init.headers?.['content-type'] ?? null, body: init.body })
      return new Response(JSON.stringify({ ok: true, photo_url: '/fotos/p-tour-abc.jpg' }), { status: 200 })
    }
    return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25 }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('lista compacta de productos', () => {
  it('muestra los activos con su miniatura; el buscador filtra y los inactivos se ven aparte', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByRole('img', { name: 'Foto de Velero al amanecer' })).toHaveAttribute('src', '/photos/velero-700.jpg')
    expect(screen.getByRole('button', { name: 'Subir foto de Tour en lancha' })).toBeInTheDocument()
    expect(screen.queryByText('Buceo viejo')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Buscar producto'), 'LANCHA')
    expect(screen.getByText('Tour en lancha')).toBeInTheDocument()
    expect(screen.queryByText('Velero al amanecer')).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText('Buscar producto'))
    await user.click(screen.getByRole('button', { name: 'Inactivos (1)' }))
    expect(await screen.findByText('Buceo viejo')).toBeInTheDocument()
    expect(screen.queryByText('Tour en lancha')).not.toBeInTheDocument()
  })
})

describe('foto de cada producto', () => {
  it('subir: elige la foto, se encuadra en el recortador y se manda el JPG recortado', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Subir foto de Tour en lancha' }))
    const dialog = await screen.findByRole('dialog', { name: 'Foto · Tour en lancha' })
    expect(within(dialog).getByText('Sin foto')).toBeInTheDocument()
    await user.upload(within(dialog).getByLabelText('Elegir foto de Tour en lancha'), new File(['x'], 'lancha.png', { type: 'image/png' }))
    // El recortador: la foto elegida, el marco cuadrado y el acercamiento.
    const crop = await screen.findByRole('dialog', { name: 'Encuadre de la foto · Tour en lancha' })
    const img = within(crop).getByRole('img', { name: 'Foto a recortar' })
    expect(img).toHaveAttribute('src', 'blob:foto-local')
    expect(within(crop).getByRole('button', { name: 'Guardar foto' })).toBeDisabled()
    // Foto de 2000 × 1000; el marco mide 320 px. Centrada y acercada 2×, el recorte es el cuadrado central de 500 px: desde (750, 250).
    Object.defineProperty(img, 'naturalWidth', { value: 2000 })
    Object.defineProperty(img, 'naturalHeight', { value: 1000 })
    fireEvent.load(img)
    fireEvent.change(within(crop).getByLabelText('Acercar la foto'), { target: { value: '2' } })
    await user.click(within(crop).getByRole('button', { name: 'Guardar foto' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const [, sx, sy, side] = vi.mocked(cropToJpeg).mock.calls.at(-1)!
    expect([sx, sy, side].map((n) => Math.round(n))).toEqual([750, 250, 500])
    expect(posts[0]!.url).toBe('/api/admin/products/p-tour/photo')
    expect(posts[0]!.type).toBe('image/jpeg')
    expect(posts[0]!.body).toBeInstanceOf(Blob)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('un archivo que no es foto se rechaza sin abrir el recortador', async () => {
    const user = userEvent.setup({ applyAccept: false })
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Subir foto de Tour en lancha' }))
    const dialog = await screen.findByRole('dialog', { name: 'Foto · Tour en lancha' })
    await user.upload(within(dialog).getByLabelText('Elegir foto de Tour en lancha'), new File(['x'], 'menu.pdf', { type: 'application/pdf' }))
    expect(await within(dialog).findByText(/No pudimos abrir ese archivo como foto/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: /Encuadre/ })).not.toBeInTheDocument()
  })

  it('acepta fotos HEIC del iPhone (aunque el sistema no diga el tipo): se achican a JPG y se abre el recortador', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Subir foto de Tour en lancha' }))
    const dialog = await screen.findByRole('dialog', { name: 'Foto · Tour en lancha' })
    const input = within(dialog).getByLabelText('Elegir foto de Tour en lancha')
    expect(input).toHaveAttribute('accept', 'image/*,.heic,.heif')
    const heic = new File(['x'], 'IMG_0001.HEIC', { type: '' })
    await user.upload(input, heic)
    expect(await screen.findByRole('dialog', { name: 'Encuadre de la foto · Tour en lancha' })).toBeInTheDocument()
    expect(vi.mocked(toJpeg)).toHaveBeenLastCalledWith(heic, 2400, 0.9, 6_000_000)
  })

  it('ajustar el encuadre de la foto actual', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Foto de Velero al amanecer: cambiar o ajustar' }))
    await user.click(await screen.findByRole('button', { name: /Ajustar encuadre/ }))
    const crop = await screen.findByRole('dialog', { name: 'Encuadre de la foto · Velero al amanecer' })
    const img = within(crop).getByRole('img', { name: 'Foto a recortar' })
    expect(img).toHaveAttribute('src', '/photos/velero-700.jpg')
    fireEvent.load(img)
    await user.click(within(crop).getByRole('button', { name: 'Guardar foto' }))
    await waitFor(() => expect(posts.map((p) => p.url)).toEqual(['/api/admin/products/p-vel/photo']))
  })

  it('quitar la foto', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Foto de Velero al amanecer: cambiar o ajustar' }))
    await user.click(await screen.findByRole('button', { name: /Quitar/ }))
    await waitFor(() => expect(posts.map((p) => p.url)).toEqual(['/api/admin/products/p-vel/photo/delete']))
  })
})
