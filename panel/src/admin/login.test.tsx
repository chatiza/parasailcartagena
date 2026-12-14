import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AdminApp from './AdminApp'

/** Inicio de sesión en el celular: estático, sin teclado automático y sin el zoom de iOS al tocar un campo. */
const matchMedia = (coarse: boolean) => (query: string) => ({
  matches: coarse && query.includes('coarse'), media: query, onchange: null,
  addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
})

describe('inicio de sesión del panel en el celular', () => {
  beforeEach(() => {
    window.location.hash = '#/admin'
    vi.stubGlobal('fetch', async () => new Response('{"error":"unauthorized"}', { status: 401 }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    window.location.hash = ''
  })

  it('en una pantalla táctil no abre el teclado solo (iOS movía la página y hacía zoom apenas cargaba)', async () => {
    vi.stubGlobal('matchMedia', matchMedia(true))
    render(<AdminApp />)
    expect(await screen.findByLabelText('Correo')).not.toHaveFocus()
  })

  it('con ratón y teclado sí deja el cursor en el correo', async () => {
    vi.stubGlobal('matchMedia', matchMedia(false))
    render(<AdminApp />)
    expect(await screen.findByLabelText('Correo')).toHaveFocus()
  })

  it('los campos escriben a 16 px en el celular (con menos, iOS hace zoom al tocarlos)', async () => {
    render(<AdminApp />)
    for (const label of ['Correo', 'Contraseña']) {
      const cls = (await screen.findByLabelText(label)).className.split(/\s+/)
      expect(cls).toContain('text-base')
      expect(cls).not.toContain('text-sm')
    }
  })

  it('la pantalla va fija: no se arrastra ni rebota', async () => {
    render(<AdminApp />)
    const form = (await screen.findByRole('button', { name: 'Entrar' })).closest('form')!
    expect(form.parentElement).toHaveClass('fixed', 'inset-0', 'overscroll-none')
    // centrado (en el celular también): el recuadro se centra con `m-auto` y no se pega arriba
    expect(form).toHaveClass('m-auto')
    expect(form.parentElement?.className).not.toMatch(/pt-\[/)
  })
})
