import { describe, expect, it } from 'vitest'
import { referrerHost, resolveChannel } from './channel.js'

describe('canal de llegada de una venta web', () => {
  it.each([
    [{ referrer: 'www.google.com' }, 'google_organico'],
    [{ referrer: 'www.google.com.co' }, 'google_organico'],
    [{ referrer: 'maps.google.com' }, 'google_ficha'],
    [{ origen: 'ficha' }, 'google_ficha'],
    [{ utm_source: 'google', utm_medium: 'organic', utm_campaign: 'ficha' }, 'google_ficha'],
    [{ utm_source: 'gbp' }, 'google_ficha'],
    [{ gclid: 'abc', referrer: 'www.google.com' }, 'google_ads'],
    [{ utm_source: 'facebook', utm_medium: 'paid' }, 'meta_ads'],
    [{ referrer: 'l.instagram.com' }, 'instagram'],
    [{ origen: 'instagram' }, 'instagram'],
    [{ fbclid: 'x', referrer: 'l.instagram.com' }, 'instagram'],
    [{ ref: 'ANA7KX' }, 'recomendado'],
    [{ origen: 'recomendado' }, 'recomendado'],
    [{ referrer: 'chatgpt.com' }, 'ia'],
    [{ referrer: 'www.bing.com' }, 'buscador'],
    [{ referrer: 'www.tripadvisor.com' }, 'otro_sitio'],
    [{}, 'directo'],
  ])('%o → %s', (input, want) => {
    expect(resolveChannel(input)).toBe(want)
  })

  it('el link etiquetado gana sobre la página de origen', () => {
    expect(resolveChannel({ origen: 'ficha', referrer: 'www.google.com' })).toBe('google_ficha')
  })

  it('de la página anterior solo guarda el dominio y nunca el propio sitio', () => {
    expect(referrerHost('https://www.google.com/search?q=tour+san+andres', 'parasail.co')).toBe('www.google.com')
    expect(referrerHost('https://www.google.com/maps/place/Mr+Crab', 'parasail.co')).toBe('maps.google.com')
    expect(referrerHost('https://www.parasail.co/tour', 'parasail.co')).toBeUndefined()
    expect(referrerHost('android-app://com.google.android.gm', 'parasail.co')).toBeUndefined()
  })
})

describe('etiqueta corta del panel', () => {
  it('traduce el canal y deja tal cual una fuente propia', async () => {
    const { channelShort } = await import('./channel.js')
    expect(channelShort('google_organico')).toBe('SEO')
    expect(channelShort('google_ficha')).toBe('FICHA')
    expect(channelShort('instagram')).toBe('IG')
    expect(channelShort('verano')).toBe('verano')
    expect(channelShort(null)).toBeNull()
  })
})
