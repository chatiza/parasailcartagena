import { ApiError, json } from '../http.js'
import { GRAPH, metaConfig, metaPage, VERSION } from './meta-ads.js'
import { parsePeriod } from './period.js'
import { requireRole, type Session } from './session.js'
import { mapPgError, serviceFetch, userRpc, type PgError } from './supabase.js'

/**
 * «Bitácora» de «Anuncios»: los cambios de la cuenta publicitaria de Meta (su registro de actividad, SOLO LECTURA) y las notas del equipo, para poder
 * comparar el ANTES y el DESPUÉS de cada cambio.
 *
 * Privacidad: el registro de Meta trae el nombre de la persona que hizo cada cambio; NO se pide (`actor_name` nunca está en los campos) ni se guarda.
 * Solo agrega: la base impide editar o borrar un cambio, y cada cambio de Meta lleva una llave única, así que volver a leerlo no lo duplica.
 */

export type ChangeKind = 'presupuesto' | 'estado' | 'publico' | 'meta_optimizacion' | 'puja' | 'creativo' | 'nombre' | 'creacion' | 'nota' | 'otro'
type ObjectType = 'campaign' | 'adset' | 'ad' | 'account'

/** Primer día con datos de Parasail Cartagena en la cuenta (las campañas arrancaron el 4-nov-2026). */
const FIRST_DAY = '2026-11-01'
const MAX_PAGES = 20
const BUDGET_MS = 40_000
/** Ruido que no es un cambio de campaña: facturación, imágenes de la biblioteca y «anuncio entregado». */
const NOISE = /billing|images?$|_images|first_delivery/i

/** Qué clase de cambio es, por el tipo de evento de Meta. */
export function kindOf(event: string): ChangeKind {
  const e = event.toLowerCase()
  if (/budget|spend_cap|spend_limit/.test(e)) return 'presupuesto'
  if (/run_status|status/.test(e)) return 'estado'
  if (/target/.test(e)) return 'publico'
  if (/optimization_goal|optimization/.test(e)) return 'meta_optimizacion'
  if (/bid/.test(e)) return 'puja'
  if (/creative/.test(e)) return 'creativo'
  if (/name/.test(e)) return 'nombre'
  if (/^create_/.test(e)) return 'creacion'
  return 'otro'
}

/** Los nombres de objeto de la API de actividad de Meta (campaña = CAMPAIGN_GROUP, conjunto = CAMPAIGN, anuncio = ADGROUP). */
const OBJECT: Record<string, ObjectType> = { CAMPAIGN_GROUP: 'campaign', CAMPAIGN: 'adset', ADGROUP: 'ad', AD_ACCOUNT: 'account' }

interface Activity {
  event_time?: string
  event_type?: string
  translated_event_type?: string
  object_id?: string
  object_name?: string
  object_type?: string
  extra_data?: string
}
export interface ChangeRow {
  happened_at: string
  source: 'meta'
  kind: ChangeKind
  description: string
  affected: string | null
  object_id: string | null
  object_type: ObjectType | null
  detail: Record<string, unknown>
  meta_key: string
}

// eslint-disable-next-line no-control-regex
const clean = (v: unknown, max: number): string => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const primitive = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v) : null)

/** El detalle (viejo → nuevo) que Meta manda como texto JSON; si no se entiende, nada. */
function extraOf(text: string | undefined): Record<string, unknown> | null {
  try {
    const parsed: unknown = text ? JSON.parse(text) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Una actividad de Meta → una fila de la bitácora; `null` si es ruido o no se entiende. Todo texto de Meta se trata como no confiable. */
export function parseActivity(a: Activity): ChangeRow | null {
  const event = clean(a.event_type, 120)
  const at = Date.parse(a.event_time ?? '')
  if (!event || Number.isNaN(at) || NOISE.test(event)) return null
  const extra = extraOf(a.extra_data)
  const label = clean(a.translated_event_type, 200) || event
  const before = primitive(extra?.old_value)
  const after = primitive(extra?.new_value)
  const shows = before !== null && after !== null && before.length < 120 && after.length < 120
  const objectId = /^\d{1,30}$/.test(String(a.object_id ?? '')) ? String(a.object_id) : null
  return {
    happened_at: new Date(at).toISOString(),
    source: 'meta',
    kind: kindOf(event),
    description: clean(shows ? `${label}: ${before} → ${after}` : label, 400),
    affected: clean(a.object_name, 200) || null,
    object_id: objectId,
    object_type: OBJECT[a.object_type ?? ''] ?? null,
    detail: { event, ...(extra ? { old: before !== null ? clean(before, 120) : null, new: after !== null ? clean(after, 120) : null } : {}) },
    meta_key: `meta:${new Date(at).toISOString()}|${objectId ?? ''}|${event}`.slice(0, 200),
  }
}

async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await serviceFetch(`/rest/v1/${path}`, init)
  if (!res.ok) throw mapPgError(res.status, (await res.json().catch(() => null)) as PgError | null)
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

export interface ChangelogSync {
  read: number
  added: number
  since: string
}

/**
 * Trae de Meta los cambios nuevos (desde el último guardado, con un día de margen) y los agrega a la bitácora. Idempotente: la llave única de cada
 * cambio evita duplicados. Solo lee de Meta.
 */
export async function syncChangelog(): Promise<ChangelogSync> {
  const { token, account } = metaConfig()
  const last = (await db<{ happened_at: string }[]>('ads_changelog?source=eq.meta&select=happened_at&order=happened_at.desc&limit=1'))[0]?.happened_at
  const sinceMs = last ? Date.parse(last) - 86_400_000 : Date.parse(`${FIRST_DAY}T05:00:00Z`)
  const params = new URLSearchParams({
    fields: 'event_time,event_type,translated_event_type,object_id,object_name,object_type,extra_data',
    since: String(Math.floor(sinceMs / 1000)),
    limit: '200',
  })
  const t0 = Date.now()
  const rows: ChangeRow[] = []
  let read = 0
  let next: string | undefined = `${GRAPH}/${VERSION}/${account}/activities?${params}`
  for (let i = 0; next && i < MAX_PAGES && Date.now() - t0 < BUDGET_MS; i++) {
    const p: Awaited<ReturnType<typeof metaPage<Activity>>> = await metaPage<Activity>(next, token)
    for (const a of p.data ?? []) {
      read++
      const row = parseActivity(a)
      if (row) rows.push(row)
    }
    next = p.paging?.next
    // Solo se sigue a graph.facebook.com: la llave nunca debe viajar a otro destino.
    if (next && new URL(next).origin !== GRAPH) throw new ApiError(502, 'meta_error')
  }
  let added = 0
  for (let i = 0; i < rows.length; i += 200) {
    const saved = await db<{ id: number }[]>('ads_changelog?on_conflict=meta_key&select=id', {
      method: 'POST',
      headers: { prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify(rows.slice(i, i + 200)),
    })
    added += saved?.length ?? 0
  }
  return { read, added, since: new Date(sinceMs).toISOString() }
}

/** GET /api/admin/changelog?month=… | ?from=…&to=… · los cambios del periodo (Meta y notas del equipo), del más reciente al más viejo. Solo el administrador. */
export async function changelog(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin')
  const { from, to } = parsePeriod(p)
  return json(await userRpc<unknown>(session.token, 'ads_changelog_list', { p_from: from, p_to: to }))
}

/** POST /api/admin/changelog/sync · «Actualizar desde Meta»: trae los cambios nuevos. Solo el administrador; solo lee de Meta. */
export async function runChangelogSync(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json(await syncChangelog())
}
