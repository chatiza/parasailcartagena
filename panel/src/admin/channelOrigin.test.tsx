import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ChannelBadge } from './ui'
import { originLabel } from './pages/ads/Ventas'

describe('origen de la venta web en el panel', () => {
  it('la insignia dice de dónde llegó una venta web', () => {
    render(<ChannelBadge value="web" origin="instagram" />)
    const b = screen.getByText('IG')
    expect(b.getAttribute('title')).toBe('Venta web · Instagram (perfil / publicación)')
  })
  it('una venta por WhatsApp no muestra origen web', () => {
    render(<ChannelBadge value="whatsapp" origin="instagram" />)
    expect(screen.getByText('WhatsApp').textContent).toBe('WhatsApp')
  })
  it('Anuncios → Ventas: la venta web sin anuncio muestra su canal', () => {
    expect(originLabel({ code: null, channel: 'web', lead_origin: null, web_origin: 'instagram' })).toBe('IG')
    expect(originLabel({ code: 'AD12', channel: 'web', lead_origin: null, web_origin: 'meta_ads' })).toBe('AD12')
    expect(originLabel({ code: null, channel: 'web', lead_origin: null })).toBe('Web')
  })
})
