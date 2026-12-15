import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
const IMAGE = join(ROOT, 'public', 'og-parasail-cotizacion-v2.jpg')

/** Ancho y alto de un JPEG, leídos de su marcador SOF. */
function jpegInfo(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null
    const marker = bytes[i + 1]!
    if (marker === 0xff) {
      i += 1
      continue
    }
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!
    // SOF0–SOF15 salvo DHT (C4), JPG (C8) y DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! }
    }
    i += 2 + length
  }
  return null
}

describe('vista previa al compartir la cotización', () => {
  const doc = new DOMParser().parseFromString(readFileSync(join(ROOT, 'cotizacion.html'), 'utf8'), 'text/html')
  const meta = (key: string) => doc.head.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute('content')

  it('cotizacion.html trae los textos de Open Graph y Twitter, iguales para todas las cotizaciones', () => {
    expect(meta('og:type')).toBe('website')
    expect(meta('og:site_name')).toBe('Parasail Cartagena')
    expect(meta('og:locale')).toBe('es_CO')
    expect(meta('og:title')).toBe('Tu vuelo | Parasail Cartagena')
    expect(meta('og:description')).toBe('Cartagena se vive desde el cielo.')
    expect(meta('og:image:type')).toBe('image/jpeg')
    expect(meta('og:image:width')).toBe('600')
    expect(meta('og:image:height')).toBe('600')
    expect(meta('og:image:alt')).toBeTruthy()
    expect(meta('twitter:card')).toBe('summary')
    expect(meta('twitter:title')).toBe(meta('og:title'))
    expect(meta('twitter:description')).toBe(meta('og:description'))
  })

  it('no fija og:url (una sola página sirve cada /cot/<código>) y sigue sin indexarse', () => {
    expect(doc.head.querySelector('meta[property="og:url"]')).toBeNull()
    expect(doc.head.querySelector('link[rel="canonical"]')).toBeNull()
    expect(meta('robots')).toContain('noindex')
  })

  it('la imagen existe, es un JPEG cuadrado de 600×600 (WhatsApp la muestra en un cuadro pequeño) y pesa menos de 300 KB', () => {
    expect(existsSync(IMAGE)).toBe(true)
    expect(statSync(IMAGE).size).toBeLessThanOrEqual(300 * 1024)
    const info = jpegInfo(new Uint8Array(readFileSync(IMAGE)))
    expect(info).toEqual({ width: 600, height: 600 })
  })
})
