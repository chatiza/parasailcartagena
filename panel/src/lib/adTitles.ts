import { extractAdCode } from './adCodes.js'

/**
 * Del título del anuncio al código del anuncio (PC-AD###).
 *
 * Los anuncios «Click-to-WhatsApp» le entregan a Superchat el TÍTULO del anuncio por el que entró el cliente (atributo ID_ANUNCIO). Si el flujo
 * de Superchat no escribió el código, el título permite deducirlo: en Meta cada anuncio de venta (PC-AD…) tiene su propio título, así que
 * «🌄 Parasail · Cartagena $150.000» solo puede venir de PC-AD132. SOLO se deduce cuando el título corresponde a UN solo anuncio; si dos
 * anuncios comparten título, no se adivina.
 *
 * Los títulos de Meta y los de Superchat no llegan escritos igual (emojis, mayúsculas, espacios, tildes): se comparan por una LLAVE normalizada.
 */

/** Lo mínimo que se lee de un anuncio de Meta (`/act_…/ads?fields=name,creative{…}`). Todo es texto no confiable. */
export interface MetaAdCreative {
  name?: unknown
  title?: unknown
  asset_feed_spec?: { titles?: { text?: unknown }[] } | null
}
export interface MetaAdWithCreative {
  name?: unknown
  creative?: MetaAdCreative | null
}

/** Llave más corta que esto es demasiado genérica para identificar un anuncio. */
const MIN_KEY = 8

/**
 * Llave de comparación de un título: sin tildes ni emojis ni signos, en minúsculas y con espacios sencillos.
 * «🌄 Parasail · Cartagena $150.000» → «parasail cartagena 150 000». `null` si queda demasiado corta para ser un título de anuncio.
 */
export function titleKey(title: unknown): string | null {
  if (typeof title !== 'string') return null
  const key = title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return key.length >= MIN_KEY ? key.slice(0, 200) : null
}

/** El nombre de un creativo lo arma la herramienta de carga: «<título> AAAA-MM-DD-<32 hex>». Solo si trae ese sufijo se usa como título. */
const NAME_SUFFIX = /\s+\d{4}-\d{2}-\d{2}-[0-9a-f]{32}$/

// eslint-disable-next-line no-control-regex
const clean = (v: string): string => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)

/** Los títulos con los que un anuncio puede llegar a Superchat: el título del creativo, los de su texto dinámico y el del nombre del creativo. */
export function creativeTitles(creative: MetaAdCreative | null | undefined): string[] {
  if (!creative) return []
  const found: string[] = []
  if (typeof creative.title === 'string') found.push(creative.title)
  for (const t of creative.asset_feed_spec?.titles ?? []) if (typeof t?.text === 'string') found.push(t.text)
  if (typeof creative.name === 'string' && NAME_SUFFIX.test(creative.name)) found.push(creative.name.replace(NAME_SUFFIX, ''))
  return found.map(clean).filter(Boolean)
}

export interface TitleEntry {
  /** Llave normalizada (única). */
  key: string
  /** Cómo se lee el título en Meta (el primero que se vio). */
  title: string
  /** El código del único anuncio con ese título; `null` si lo comparten dos o más anuncios (no se deduce). */
  code: string | null
}
export interface TitleMap {
  entries: TitleEntry[]
  /** Anuncios de venta (PC-AD…) con título. */
  ads: number
  /** Títulos compartidos por dos o más anuncios. */
  ambiguous: number
}

/**
 * De los anuncios de Meta (con su creativo) a «título → código». Solo cuentan los anuncios de VENTA (PC-AD…); los de tráfico a Instagram (PC-TR…) no
 * traen clientes por WhatsApp.
 */
export function buildTitleMap(ads: MetaAdWithCreative[]): TitleMap {
  const byKey = new Map<string, { title: string; codes: Set<string> }>()
  let count = 0
  for (const ad of ads) {
    const code = extractAdCode(typeof ad.name === 'string' ? ad.name : null)
    if (!code || code.kind !== 'venta') continue
    let had = false
    for (const title of creativeTitles(ad.creative)) {
      const key = titleKey(title)
      if (!key) continue
      had = true
      const seen = byKey.get(key)
      if (seen) seen.codes.add(code.code)
      else byKey.set(key, { title, codes: new Set([code.code]) })
    }
    if (had) count++
  }
  const entries = [...byKey].map(([key, v]) => ({ key, title: v.title, code: v.codes.size === 1 ? [...v.codes][0]! : null })).sort((a, b) => a.key.localeCompare(b.key))
  return { entries, ads: count, ambiguous: entries.filter((e) => e.code === null).length }
}
