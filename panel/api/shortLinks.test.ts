import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveChannel } from '../src/lib/channel.js'

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { redirects: { source: string; destination: string; permanent: boolean }[] }

describe('enlaces cortos de origen', () => {
  it.each([
    ['/ig', 'instagram'], ['/fb', 'facebook'], ['/tt', 'tiktok'], ['/ficha', 'google_ficha'], ['/ws', 'whatsapp'], ['/wa', 'whatsapp'], ['/ref', 'recomendado'],
  ])('%s cuenta como %s', (path, want) => {
    const r = vercel.redirects.find((x) => x.source === path)!
    expect(r.permanent).toBe(false)
    const origen = new URL(r.destination, 'https://x.co').searchParams.get('origen') ?? undefined
    expect(resolveChannel({ origen })).toBe(want)
  })
  it('/ref/CODIGO lleva el código de quien recomienda', () => {
    expect(vercel.redirects.find((x) => x.source.startsWith('/ref/'))!.destination).toBe('/?ref=:code')
  })
})
