import { ApiError } from '../http.js'
import { buildTitleMap, type MetaAdWithCreative } from '../../../src/lib/adTitles.js'
import { GRAPH, metaConfig, metaPage, VERSION } from './meta-ads.js'
import { mapPgError, serviceFetch, type PgError } from './supabase.js'

/**
 * «Título del anuncio → código del anuncio»: el servidor lee de Meta (SOLO LECTURA) los anuncios de venta (PC-AD…) con el título de su creativo y
 * lo guarda en `ads_title_codes`. La sincronización de clientes de Superchat lo usa para deducir el código de un cliente que trae el título pero no
 * el código (el flujo de Superchat no lo escribió). Detalle de la regla: src/lib/adTitles.ts.
 *
 * Seguridad: la llave de Meta solo viaja en la cabecera (la misma ruta de meta-ads.ts), las páginas siguientes solo se siguen si son de
 * graph.facebook.com, y todo texto de Meta es no confiable (se limpia y se guarda como texto). Al navegador solo llegan conteos y códigos estables.
 */

const MAX_PAGES = 10
/** Una misma instancia no vuelve a leer los anuncios de Meta antes de esto (cada pulsación de «Sincronizar ahora» y cada hora lo piden). */
const TTL_MS = 5 * 60_000

export interface TitleSync {
  /** Anuncios de venta (PC-AD…) con título. */
  ads: number
  /** Títulos distintos. */
  titles: number
  /** Títulos compartidos por dos o más anuncios: no se deduce nada con ellos. */
  ambiguous: number
}
export type TitleSyncResult = TitleSync | { error: string }

const FIELDS_FULL = 'name,creative{name,title,asset_feed_spec{titles}}'
/** Por si Meta no deja pedir el texto dinámico: el título del creativo y su nombre bastan para los anuncios de hoy. */
const FIELDS_BASIC = 'name,creative{name,title}'

async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await serviceFetch(`/rest/v1/${path}`, init)
  if (!res.ok) throw mapPgError(res.status, (await res.json().catch(() => null)) as PgError | null)
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

async function readAds(account: string, token: string, fields: string): Promise<MetaAdWithCreative[]> {
  const ads: MetaAdWithCreative[] = []
  let next: string | undefined = `${GRAPH}/${VERSION}/${account}/ads?${new URLSearchParams({ fields, limit: '100' })}`
  for (let i = 0; next; i++) {
    // Con más páginas de las que se leen, el mapa podría quedar incompleto (un título compartido parecería único): mejor no guardar nada.
    if (i >= MAX_PAGES) throw new ApiError(502, 'meta_error')
    const p: Awaited<ReturnType<typeof metaPage<MetaAdWithCreative>>> = await metaPage<MetaAdWithCreative>(next, token)
    ads.push(...(p.data ?? []))
    next = p.paging?.next
    // Solo se sigue a graph.facebook.com: la llave nunca debe viajar a otro destino.
    if (next && new URL(next).origin !== GRAPH) throw new ApiError(502, 'meta_error')
  }
  return ads
}

let last: { at: number; result: TitleSync } | null = null
/** Solo para las pruebas. */
export const clearTitleSyncCache = (): void => {
  last = null
}

/** Lee los anuncios de Meta y guarda «título → código» (agrega o actualiza; nunca borra). Solo lee de Meta. */
export async function syncTitleCodes(): Promise<TitleSync> {
  const { token, account } = metaConfig()
  if (last && Date.now() - last.at < TTL_MS) return last.result
  let ads: MetaAdWithCreative[]
  try {
    ads = await readAds(account, token, FIELDS_FULL)
  } catch (e) {
    // Un error de Meta con el texto dinámico se reintenta sin él; la llave inválida o el límite de uso no se reintentan.
    if (!(e instanceof ApiError) || e.code !== 'meta_error') throw e
    ads = await readAds(account, token, FIELDS_BASIC)
  }
  const map = buildTitleMap(ads)
  const now = new Date().toISOString()
  for (let i = 0; i < map.entries.length; i += 200) {
    await db('ads_title_codes?on_conflict=title_key', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify(map.entries.slice(i, i + 200).map((e) => ({ title_key: e.key, title: e.title, code: e.code, updated_at: now }))),
    })
  }
  const result: TitleSync = { ads: map.ads, titles: map.entries.length, ambiguous: map.ambiguous }
  last = { at: Date.now(), result }
  return result
}

/**
 * Lo mismo, pero sin lanzar: lo usan la tarea programada y «Sincronizar ahora», donde esto es un extra (los clientes se sincronizan igual).
 * Si Meta no está conectada, falla, tarda demasiado o falta la actualización de la base, devuelve el código del fallo. No espera más de `timeoutMs`
 * (la tarea programada tiene un tiempo total limitado y los clientes de Superchat van después).
 */
export async function syncTitleCodesSafely(timeoutMs = 10_000): Promise<TitleSyncResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<TitleSyncResult>((resolve) => {
    timer = setTimeout(() => resolve({ error: 'titles_timeout' }), timeoutMs)
  })
  const work = syncTitleCodes().catch((e: unknown): TitleSyncResult => ({ error: e instanceof ApiError ? e.code : 'titles_failed' }))
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}
