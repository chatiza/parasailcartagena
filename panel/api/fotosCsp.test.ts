// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

/** /fotos/<archivo> redirige a Supabase Storage: si la CSP no deja cargar imágenes de ahí, las fotos subidas se ven rotas. */
it('la CSP del panel permite las fotos subidas (Supabase Storage)', () => {
  const cfg = readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')
  const img = /img-src ([^;]+);/.exec(cfg)![1]!.split(' ')
  expect(img).toContain('https://qatsjosazvpsjzmgkhdw.supabase.co')
})
