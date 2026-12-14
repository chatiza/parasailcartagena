/**
 * Códigos de anuncio de Parasail Cartagena: normalizador ÚNICO (lo usan la sincronización con Superchat, la API y la pantalla «Anuncios»).
 *
 * Formato del nombre en Meta: «PC-AD111 | Parasail | Skyline | P2».
 *  · PC-AD<campaña><conjunto><anuncio>: 1.er dígito = campaña, 2.º = conjunto, 3.º = número del anuncio.
 *  · PC-TR<2 dígitos>: anuncio de tráfico a Instagram.
 * «PC-AD111», «pc ad 111», «AD111» y «PC_AD-111» son el mismo código. En Superchat el equipo anota solo «AD111» en «Origen del Lead».
 */
export type AdCodeKind = 'venta' | 'trafico'
export interface AdCode {
  /** Forma canónica: «PC-AD111» o «PC-TR01». */
  code: string
  kind: AdCodeKind
}

const SALE = /(?:^|[^a-z0-9])(?:pc[\s_-]*)?ad[\s_-]*(\d{3})(?!\d)/i
const TRAFFIC = /(?:^|[^a-z0-9])pc[\s_-]*tr[\s_-]*(\d{2})(?!\d)/i

/** Extrae y normaliza el código de un nombre de anuncio o de un origen de cliente; `null` si no trae ninguno. */
export function extractAdCode(text: string | null | undefined): AdCode | null {
  if (!text) return null
  const t = String(text)
  const tr = TRAFFIC.exec(t)
  if (tr) return { code: `PC-TR${tr[1]}`, kind: 'trafico' }
  const ad = SALE.exec(t)
  return ad ? { code: `PC-AD${ad[1]}`, kind: 'venta' } : null
}

/** Atajo: solo el código canónico. */
export const adCodeOf = (text: string | null | undefined): string | null => extractAdCode(text)?.code ?? null

/** Experiencia de un anuncio de venta: hoy todos los anuncios de venta (PC-AD…) son de Parasail. Tráfico o sin código: null. */
export function experienceOfCode(code: string | null | undefined): 'parasail' | null {
  return /^PC-AD\d{3}$/.test(code ?? '') ? 'parasail' : null
}
