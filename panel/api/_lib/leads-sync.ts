import { env } from './env.js'
import { ApiError } from './http.js'
import { mapPgError, serviceFetch, type PgError } from './admin/supabase.js'
import { fetchContact, fetchConversation, listConversations, listMessages, type ScFail, type SuperchatContact, type SuperchatConversation } from './superchat.js'
import { extractAdCode } from '../../src/lib/adCodes.js'
import { titleKey } from '../../src/lib/adTitles.js'
import { furthest, isStoredStage, stageOfLabels, type StoredStage } from '../../src/lib/funnel.js'

/**
 * Sincronización de clientes de Superchat → `superchat_leads` (solo la línea de WhatsApp de Parasail Cartagena) para saber de qué anuncio vino cada venta.
 *
 * El workspace de Superchat es COMPARTIDO con otras marcas y la API no filtra por canal. Por eso:
 *  1. AVANCE: camina /conversations de la más vieja a la más nueva con un CURSOR guardado (`superchat_sync_state`). La primera vez arranca en
 *     la primera conversación de Parasail Cartagena y se salta las ~132.000 anteriores, que son de otras marcas. De cada página solo se toman las de
 *     la línea de Parasail Cartagena; de las demás NO se guarda nada. Resumible: cada página procesada avanza el cursor.
 *  2. REPASO: el origen del lead («Origen del Lead») puede quedar anotado horas o días después de que el cliente escribe, y el cursor solo avanza.
 *     Por eso se releen (GET por id): primero los clientes cuyo CELULAR es el de una venta reciente (por WhatsApp o llamada; aunque hayan escrito hace
 *     más de 45 días: así se lee la conversación del número que registró la venta), y luego los que llegaron en los últimos 45 días, del menos
 *     recientemente repasado al más, con tope por corrida. A quien se leyó hace menos de 20 minutos no se le vuelve a leer.
 *
 * CÓDIGO POR TÍTULO: si el cliente trae el título del anuncio pero el equipo/flujo no le puso código, se deduce del título con la tabla
 * `ads_title_codes` (la llena `admin/ad-titles.ts` leyendo los anuncios de Meta): solo si el título corresponde a UN solo anuncio, solo a quien
 * tiene origen «Otro» y nunca encima de un código anotado (el del equipo manda y desmarca `code_inferred`).
 *
 * Privacidad: de cada cliente se guarda SOLO el celular (últimos 10 dígitos), cuándo escribió, el origen/código/título de anuncio (el título del
 * anuncio no es un dato personal) y la ETAPA del funnel que dan las etiquetas de su conversación (frío, en proceso…; nunca las etiquetas mismas).
 * Ni nombre, ni mensajes (solo se mira cuándo se envió cada uno), ni correo.
 * Solo LEE Superchat (GET): nunca envía ni cambia nada allá. Un fallo deja el cursor donde estaba, así la próxima corrida reintenta.
 */

/**
 * Atributos de contacto de Superchat (ids ca_… del workspace de Parasail Cartagena; se copian de Superchat → Ajustes → Atributos):
 *  · SUPERCHAT_ATTR_LEAD_ORIGIN: «Origen del Lead» (selección múltiple: llega como lista, p. ej. ["AD111"]).
 *  · SUPERCHAT_ATTR_AD_ID: «ID_ANUNCIO» (texto).
 * Sin configurar, no se lee el código de anuncio de los contactos (los demás datos sí).
 */
export const attrOrigin = (): string => env.superchatAttrLeadOrigin() ?? ''
export const attrAdId = (): string => env.superchatAttrAdId() ?? ''
/**
 * Primera conversación de la línea en el workspace (SUPERCHAT_FIRST_CONVERSATION, opcional): si el workspace ya tenía muchas conversaciones de
 * otras marcas, se arranca AQUÍ en vez de recorrerlo todo. Esta misma se lee aparte (`after` la excluye). Sin configurar, se recorre desde el inicio.
 */
export const firstConversation = (): string | null => env.superchatFirstConversation() ?? null
const CURSOR = 'conversations_cursor'
const LOCK = 'running_since'
const REVIEW_DAYS = 45
/** Ventas (por WhatsApp o llamada) de los últimos días: sus celulares se repasan primero. */
const SALES_DAYS = 60
/** A quien se leyó hace menos de esto no se le vuelve a leer. */
const RECENT_MS = 20 * 60_000
const LOCK_MS = 90_000
const PARALLEL = 4

export interface SyncSummary {
  /** Si otra corrida estaba en marcha, esta no hizo nada. */
  skipped?: 'busy'
  pages: number
  seen: number
  ours: number
  saved: number
  reviewed: number
  changed: number
  /** Clientes a los que en esta corrida se les dedujo el código del anuncio por su título. */
  titled: number
  /** Llegó al final de la lista de conversaciones (ya está al día). */
  done: boolean
  /** Código del fallo del repaso, si lo hubo (el avance salió bien). */
  review_error?: string
  ms: number
}

/* ---------- Lectura de un contacto ---------- */

const attrText = (c: SuperchatContact, id: string): string | null => {
  const v = c.custom_attributes?.find((a) => a.id === id)?.value
  const parts = (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '')).filter(Boolean)
  return parts.join(' | ') || null
}

/** Últimos 10 dígitos del celular del contacto, o null (un usuario de WhatsApp sin número no se puede enlazar con una venta). */
export function phone10Of(c: SuperchatContact): string | null {
  const digits = (c.handles?.find((h) => h.type === 'phone')?.value ?? '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : null
}

/**
 * Título del anuncio por el que entró el cliente (atributo ID_ANUNCIO), limpio: sin saltos ni caracteres de control, espacios sencillos, máx. 200.
 * Es texto que no controlamos: nunca se interpreta, solo se guarda y se muestra como texto.
 */
export function adTitleOf(c: SuperchatContact): string | null {
  // eslint-disable-next-line no-control-regex
  const t = (attrText(c, attrAdId()) ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
  return t || null
}

/**
 * El «Origen del Lead» tal como está en Superchat (las opciones marcadas, separadas por coma; máx. 120): «Web 2», «Instagram, Linktree»…
 * Es una categoría (no un dato personal): con ella el panel muestra de dónde vino una venta que no es de un anuncio.
 */
export function originLabelOf(c: SuperchatContact): string | null {
  const v = c.custom_attributes?.find((a) => a.id === attrOrigin())?.value
  const parts = (Array.isArray(v) ? v : [v])
    .map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : x && typeof x === 'object' && typeof (x as { value?: unknown }).value === 'string' ? (x as { value: string }).value : ''))
    // eslint-disable-next-line no-control-regex
    .map((t) => t.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const label = [...new Set(parts)].join(', ').slice(0, 120).trim()
  return label || null
}

/** Origen, código y título de anuncio con lo que dice el contacto hoy (y el origen tal cual, `label`). */
export function originOf(c: SuperchatContact): { origin: string; adCode: string | null; adTitle: string | null; label: string | null } {
  const raw = attrText(c, attrOrigin())
  const code = extractAdCode(raw) ?? extractAdCode(attrText(c, attrAdId()))
  return { adCode: code?.code ?? null, origin: code?.code ?? (/\bweb\b/i.test(raw ?? '') ? 'Web' : 'Otro'), adTitle: adTitleOf(c), label: originLabelOf(c) }
}

/**
 * El administrador cambió el «Origen del Lead» del contacto desde el panel (Anuncios → Ventas): su fila toma YA lo que dice el contacto ahora,
 * con las mismas reglas de `originOf` (así la próxima sincronización no lo cambia), aunque baje de un código a «Web» u «Otro»: es una corrección
 * a mano, no una lectura más. Si el cliente aún no está en superchat_leads, no hace nada (la sincronización lo trae con su origen).
 */
export async function setLeadOriginFromContact(c: SuperchatContact): Promise<{ origin: string; ad_code: string | null; label: string | null; updated: boolean }> {
  const o = originOf(c)
  const [inferred, labels, titles] = await Promise.all([hasColumn('code_inferred'), hasColumn('origin_label'), hasColumn('ad_title')])
  const rows = await db<{ contact_id: string }[]>(`superchat_leads?contact_id=eq.${encodeURIComponent(c.id)}&select=contact_id`, {
    method: 'PATCH',
    headers: { prefer: 'return=representation' },
    body: JSON.stringify({
      origin: o.origin.slice(0, 200),
      ad_code: o.adCode,
      reviewed_at: new Date().toISOString(),
      ...(inferred ? { code_inferred: false } : {}),
      ...(labels ? { origin_label: o.label } : {}),
      // Lo escogió el administrador: el título de antes (quizá de un anuncio de otra marca) ya no cuenta.
      ...(titles ? { ad_title: null } : {}),
    }),
  })
  return { origin: o.origin, ad_code: o.adCode, label: o.label, updated: (rows ?? []).length > 0 }
}

/**
 * El origen solo mejora: un código nuevo o corregido por el equipo manda; «Web» reemplaza a «Otro»; y NUNCA se baja de un código o de «Web» a
 * «Otro» (si el equipo borra el atributo, no se pierde lo que ya se sabía).
 */
export function improveOrigin(prev: { origin: string; ad_code: string | null }, fresh: { origin: string; adCode: string | null }): { origin: string; ad_code: string | null } {
  if (fresh.adCode) return { origin: fresh.origin, ad_code: fresh.adCode }
  if (prev.origin === 'Otro' && fresh.origin !== 'Otro') return { origin: fresh.origin, ad_code: null }
  return prev
}

/**
 * Sobre el resultado de `improveOrigin`: si el cliente sigue SIN código y su título corresponde a un único anuncio, el código se deduce del título.
 *  · Un código anotado hoy por el equipo o el flujo manda y deja `code_inferred` en false.
 *  · Un código que ya había (anotado o deducido) no se toca; un código deducido sigue marcado como deducido.
 *  · Solo se deduce a quien tiene origen «Otro»: si el equipo anotó «Web», se respeta.
 */
export function withTitleCode(
  best: { origin: string; ad_code: string | null },
  fresh: { adCode: string | null },
  prevInferred: boolean,
  title: string | null | undefined,
  codes: Map<string, string> | null,
): { origin: string; ad_code: string | null; code_inferred: boolean } {
  if (fresh.adCode) return { ...best, code_inferred: false }
  if (best.ad_code) return { ...best, code_inferred: prevInferred }
  const key = titleKey(title)
  const hit = key && best.origin === 'Otro' ? codes?.get(key) : undefined
  return hit ? { origin: hit, ad_code: hit, code_inferred: true } : { ...best, code_inferred: false }
}

/* ---------- Solo los anuncios de Parasail Cartagena ---------- */

/** Los anuncios de la cuenta publicitaria de Parasail Cartagena (tabla ads_title_codes): título normalizado → código (null: lo comparten varios anuncios). */
export type OwnAds = Map<string, string | null>
type Fresh = ReturnType<typeof originOf>
interface PrevAd { origin: string; ad_code: string | null; ad_title?: string | null; origin_label?: string | null }

/** ¿Ese código/título es de un anuncio de la cuenta de Parasail Cartagena? Con título manda el título: las marcas repiten códigos (todas tienen un AD121). */
export function isOwnAd(own: OwnAds, code: string | null | undefined, title: string | null | undefined): boolean {
  const known = (c: string): boolean => c.startsWith('PC-TR') || [...own.values()].includes(c)
  // Hay equipos que anotan el código en el lugar del título («PC-AD131»): eso no es un título.
  if (title && !extractAdCode(title)) {
    const key = titleKey(title)
    return !!key && own.has(key) && (!code || known(code) || own.get(key) === null)
  }
  const c = code ?? extractAdCode(title)?.code
  return !!c && known(c)
}

const withoutAdCodes = (label: string | null | undefined): string | null =>
  (label ?? '').split(',').map((t) => t.trim()).filter((t) => t && !extractAdCode(t)).join(', ') || null

/**
 * El contacto de Superchat es UNO para todas las marcas del workspace: quien entró por un anuncio de otra marca (Volar…) y después le escribe a
 * Parasail Cartagena trae anotado ESE anuncio. Aquí se descarta lo que no sea de la cuenta de Parasail Cartagena, tanto en lo que dice hoy el contacto como en
 * lo ya guardado; un anuncio propio que ya se sabía se conserva. Sin la lista de anuncios (Meta sin conectar) no se descarta nada.
 */
export function onlyOwnAds<P extends PrevAd | undefined>(own: OwnAds | null, prev: P, fresh: Fresh): { prev: P; fresh: Fresh } {
  if (!own?.size) return { prev, fresh }
  let f = fresh
  if ((fresh.adCode || fresh.adTitle) && !isOwnAd(own, fresh.adCode, fresh.adTitle)) {
    const titled = !!fresh.adTitle && isOwnAd(own, null, fresh.adTitle)
    const label = withoutAdCodes(fresh.label)
    f = { origin: /\bweb\b/i.test(label ?? '') ? 'Web' : 'Otro', adCode: null, adTitle: titled ? fresh.adTitle : null, label }
  }
  return { prev: (prev ? { ...prev, ...ownPrev(own, prev) } : prev) as P, fresh: f }
}

/** Lo guardado, sin el anuncio de otra marca (`{}` si no hay nada que quitar). */
function ownPrev(own: OwnAds, prev: PrevAd): Partial<PrevAd> {
  if ((!prev.ad_code && !prev.ad_title) || isOwnAd(own, prev.ad_code, prev.ad_title)) return {}
  const label = withoutAdCodes(prev.origin_label)
  return {
    ad_code: null,
    origin: /\bweb\b/i.test(label ?? '') ? 'Web' : 'Otro',
    ...('ad_title' in prev ? { ad_title: null } : {}),
    ...('origin_label' in prev ? { origin_label: label } : {}),
  }
}

/* ---------- Acceso a la base (llave de servicio; solo este servidor escribe estas tablas) ---------- */

async function db<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await serviceFetch(`/rest/v1/${path}`, init)
  if (!res.ok) throw mapPgError(res.status, (await res.json().catch(() => null)) as PgError | null)
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

const getState = async (key: string): Promise<string | null> =>
  (await db<{ value: string }[]>(`superchat_sync_state?key=eq.${encodeURIComponent(key)}&select=value`))[0]?.value ?? null

const setState = async (key: string, value: string): Promise<void> => {
  await db('superchat_sync_state?on_conflict=key', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) })
}

/** Convierte el fallo de una lectura de Superchat en un error de API con código estable (el texto de Superchat nunca sube). */
function fail(f: ScFail): ApiError {
  console.error('[leads-sync] Superchat respondió con error', f.error)
  if (f.error === 'superchat_not_configured') return new ApiError(503, 'superchat_not_configured')
  if (f.status === 401 || f.status === 403) return new ApiError(502, 'superchat_unauthorized')
  return new ApiError(502, 'superchat_error')
}
function need<T>(r: T | ScFail): T {
  if (r && typeof r === 'object' && 'error' in r) throw fail(r as ScFail)
  return r as T
}
const gone = (r: unknown): boolean => !!r && typeof r === 'object' && 'error' in r && (r as ScFail).status === 404

async function inParallel<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]!)
    }),
  )
}

/* ---------- Avance ---------- */

interface Stored {
  contact_id: string
  arrived_at: string
  origin: string
  ad_code: string | null
  phone10: string | null
  reviewed_at?: string | null
  ad_title?: string | null
  conversation_id?: string
  stage?: string | null
  code_inferred?: boolean
  origin_label?: string | null
}
/**
 * Qué columnas opcionales ya tiene la base (migraciones 20261210, 20261212 y 20261214): sin ellas la sincronización sigue igual, sin guardar eso.
 * `codes` es el mapa «título normalizado → código» (tabla ads_title_codes); null si la base aún no la tiene.
 */
interface Caps {
  titles: boolean
  stages: boolean
  inferred: boolean
  /** ¿La base ya guarda el «Origen del Lead» tal cual (origin_label, migración 20270207)? */
  labels: boolean
  codes: Map<string, string> | null
  /** Todos los anuncios de la cuenta de Parasail Cartagena (con los títulos compartidos); null si no se sabe. */
  own: OwnAds | null
}
const cols = (c: Caps): string =>
  `contact_id,arrived_at,origin,ad_code,phone10,reviewed_at,conversation_id${c.titles ? ',ad_title' : ''}${c.stages ? ',stage' : ''}${c.inferred ? ',code_inferred' : ''}${c.labels ? ',origin_label' : ''}`

/** ¿La base ya tiene esta columna de superchat_leads? Otro fallo (red, llaves…) sí se propaga: no se confunde con «falta la migración». */
async function hasColumn(column: string): Promise<boolean> {
  const res = await serviceFetch(`/rest/v1/superchat_leads?select=${column}&limit=1`)
  if (res.ok) return true
  const body = (await res.json().catch(() => null)) as PgError | null
  if (body?.code === '42703' || body?.code === 'PGRST204') return false
  throw mapPgError(res.status, body)
}
/**
 * «Título normalizado → código» que dejó `admin/ad-titles.ts`. Si la tabla aún no existe (falta la migración) devuelve null y no se deduce nada;
 * cualquier otro fallo sí se propaga.
 */
async function loadTitleCodes(): Promise<OwnAds | null> {
  const res = await serviceFetch('/rest/v1/ads_title_codes?select=title_key,code&limit=2000')
  if (res.ok) return new Map(((await res.json()) as { title_key: string; code: string | null }[]).map((r) => [r.title_key, r.code]))
  const body = (await res.json().catch(() => null)) as PgError | null
  if (res.status === 404 || body?.code === 'PGRST205' || body?.code === '42P01') return null
  throw mapPgError(res.status, body)
}
async function capabilities(): Promise<Caps> {
  const inferred = await hasColumn('code_inferred')
  const own = inferred ? await loadTitleCodes() : null
  const codes = own && new Map([...own].filter((e): e is [string, string] => !!e[1]))
  return { own, codes, titles: await hasColumn('ad_title'), stages: await hasColumn('stage'), inferred, labels: await hasColumn('origin_label') }
}

/** Primer mensaje del cliente (entrante); si no hay, el más viejo de cualquier lado. La API no garantiza el orden. */
function arrival(messages: { direction?: string; created_at?: string }[]): string | null {
  const times = (list: typeof messages) => list.map((m) => m.created_at).filter((t): t is string => typeof t === 'string' && !Number.isNaN(Date.parse(t))).sort()
  return times(messages.filter((m) => m.direction === 'inbound'))[0] ?? times(messages)[0] ?? null
}

/** Guarda (o actualiza) a los clientes de estas conversaciones de la línea de Parasail Cartagena. Cualquier fallo de lectura aborta SIN avanzar el cursor. */
async function saveConversations(convs: SuperchatConversation[], channel: string, summary: SyncSummary, caps: Caps): Promise<void> {
  const read: { contact: SuperchatContact; conversation: string; arrived: string | null; stage: StoredStage }[] = []
  await inParallel(convs, PARALLEL, async (cv) => {
    const contactId = cv.contacts?.[0]?.id
    if (!contactId) return
    const [contact, messages] = await Promise.all([fetchContact(contactId), listMessages(cv.id)])
    // Un contacto o chat que ya no existe no se puede leer nunca: se omite para no trabar la sincronización para siempre.
    if (gone(contact) || gone(messages)) return
    const c = need(contact)
    const m = need(messages)
    read.push({ contact: c, conversation: cv.id, arrived: arrival(m.results) ?? c.created_at ?? null, stage: stageOfLabels((cv.labels ?? []).map((l) => l.name)) })
  })
  if (read.length === 0) return

  const ids = [...new Set(read.map((r) => r.contact.id))]
  const stored = new Map((await db<Stored[]>(`superchat_leads?contact_id=in.(${ids.join(',')})&select=contact_id,arrived_at,origin,ad_code,phone10${caps.titles ? ',ad_title' : ''}${caps.stages ? ',stage' : ''}${caps.inferred ? ',code_inferred' : ''}${caps.labels ? ',origin_label' : ''}`)).map((s) => [s.contact_id, s]))
  const rows = new Map<string, Record<string, unknown>>()
  const now = new Date().toISOString()
  for (const r of read) {
    const { prev, fresh } = onlyOwnAds(caps.own, (rows.get(r.contact.id) as Stored | undefined) ?? stored.get(r.contact.id), originOf(r.contact))
    const improved = improveOrigin({ origin: (prev?.origin as string | undefined) ?? 'Otro', ad_code: (prev?.ad_code as string | null | undefined) ?? null }, fresh)
    // Sin código anotado pero con el título del anuncio, el código se deduce del título (solo si la base ya lo permite).
    const title = fresh.adTitle ?? (prev?.ad_title as string | null | undefined) ?? null
    const best = caps.inferred ? withTitleCode(improved, fresh, prev?.code_inferred === true, title, caps.codes) : { ...improved, code_inferred: false }
    if (caps.inferred && best.code_inferred && prev?.code_inferred !== true) summary.titled++
    // La llegada es la MÁS TEMPRANA entre los chats del cliente; sin ninguna fecha, la de hoy.
    const arrived = [r.arrived, prev?.arrived_at as string | undefined].filter((t): t is string => !!t).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? now
    rows.set(r.contact.id, {
      contact_id: r.contact.id,
      conversation_id: (rows.get(r.contact.id)?.conversation_id as string | undefined) ?? r.conversation,
      channel_id: channel,
      phone10: phone10Of(r.contact) ?? (prev?.phone10 as string | null | undefined) ?? null,
      arrived_at: new Date(arrived).toISOString(),
      origin: best.origin,
      ad_code: best.ad_code,
      ...(caps.inferred ? { code_inferred: best.code_inferred } : {}),
      // El título más reciente que se leyó; si el equipo lo borra, no se pierde el que ya se sabía.
      ...(caps.titles ? { ad_title: fresh.adTitle ?? (prev?.ad_title as string | null | undefined) ?? null } : {}),
      // La etapa: la más avanzada entre lo que ya se sabía y lo que dicen las etiquetas de esta conversación (un cliente puede tener varias).
      ...(caps.stages ? { stage: furthest(isStoredStage(prev?.stage) ? prev.stage : 'otros', r.stage) } : {}),
      // El «Origen del Lead» tal cual: el que se lee hoy; si el equipo lo borra, no se pierde el que ya se sabía.
      ...(caps.labels ? { origin_label: fresh.label ?? (prev?.origin_label as string | null | undefined) ?? null } : {}),
      reviewed_at: now,
    })
  }
  // Todas las filas llevan las mismas columnas (PostgREST lo exige en un lote).
  await db('superchat_leads?on_conflict=contact_id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([...rows.values()]) })
  summary.saved += rows.size
}

/* ---------- Código por título (retrocarga) ---------- */

/**
 * A los clientes que ya están guardados con el título del anuncio pero sin código y con origen «Otro», se les deduce el código de su título.
 * No lee Superchat (solo la base): así los clientes de antes de que el flujo escribiera códigos se asignan de una vez, sin esperar al repaso.
 * Nunca toca a quien ya tiene código (el filtro `ad_code=is.null` también va en la actualización: si el equipo lo anota mientras, gana el equipo).
 */
async function applyTitleCodes(caps: Caps, summary: SyncSummary): Promise<void> {
  if (!caps.inferred || !caps.titles || !caps.codes?.size) return
  const rows = await db<{ contact_id: string; ad_title: string }[]>('superchat_leads?ad_code=is.null&origin=eq.Otro&ad_title=not.is.null&select=contact_id,ad_title&limit=1000')
  const byCode = new Map<string, string[]>()
  for (const r of rows) {
    const code = caps.codes.get(titleKey(r.ad_title) ?? '')
    if (code) byCode.set(code, [...(byCode.get(code) ?? []), r.contact_id])
  }
  for (const [code, ids] of byCode) {
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100)
      const done = await db<{ contact_id: string }[]>(`superchat_leads?contact_id=in.(${part.map(encodeURIComponent).join(',')})&ad_code=is.null&select=contact_id`, {
        method: 'PATCH',
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({ ad_code: code, origin: code, code_inferred: true }),
      })
      summary.titled += done?.length ?? 0
    }
  }
}

/** Quita de los clientes ya guardados los anuncios de otras marcas. Solo la base: el panel queda bien de una vez, sin esperar al repaso. */
async function dropForeignAds(caps: Caps): Promise<void> {
  if (!caps.own?.size || !caps.titles) return
  const rows = await db<Stored[]>(`superchat_leads?or=(ad_code.not.is.null,ad_title.not.is.null)&select=${cols(caps)}&limit=2000`)
  await inParallel(rows, PARALLEL, async (l) => {
    const patch = ownPrev(caps.own!, l)
    if (Object.keys(patch).length) await db(`superchat_leads?contact_id=eq.${encodeURIComponent(l.contact_id)}`, { method: 'PATCH', body: JSON.stringify({ ...patch, code_inferred: false }) })
  })
}

/* ---------- Repaso ---------- */

/** Celulares (últimos 10 dígitos) de las ventas por WhatsApp o llamada de los últimos 60 días. Las de la web ya se registran como «web»: no se atribuyen a anuncios. */
async function salePhones(): Promise<string[]> {
  const since = new Date(Date.now() - SALES_DAYS * 86_400_000).toISOString()
  const rows = await db<{ holder_phone: string | null }[]>(
    `bookings?select=holder_phone&sale_channel=neq.web&booking_status=in.(confirmed,rescheduled,reschedule_requested,completed)&created_at=gte.${encodeURIComponent(since)}&limit=2000`,
  )
  return [...new Set(rows.map((r) => (r.holder_phone ?? '').replace(/\D/g, '')).filter((d) => d.length >= 10).map((d) => d.slice(-10)))]
}

/** `salesOnly`: solo los clientes de celulares de ventas (cuando la sincronización todavía se está poniendo al día). */
async function review(budgetMs: number, max: number, summary: SyncSummary, caps: Caps, salesOnly = false): Promise<void> {
  const t0 = Date.now()
  const COLS = cols(caps)
  const stale = new Date(Date.now() - RECENT_MS).toISOString()
  const notRecent = (l: Stored): boolean => !l.reviewed_at || Date.parse(l.reviewed_at) < Date.parse(stale)
  const byAge = (a: Stored, b: Stored): number => (a.reviewed_at ? Date.parse(a.reviewed_at) : -Infinity) - (b.reviewed_at ? Date.parse(b.reviewed_at) : -Infinity)
  // 1) Los clientes con el celular de una venta reciente, sin importar cuándo llegaron: la conversación del número que registró la venta.
  const phones = await salePhones()
  const linked: Stored[] = []
  for (let i = 0; i < phones.length; i += 80) linked.push(...(await db<Stored[]>(`superchat_leads?phone10=in.(${phones.slice(i, i + 80).join(',')})&select=${COLS}`)))
  // 2) Los que llegaron en los últimos 45 días, del menos recientemente repasado al más.
  const since = new Date(Date.now() - REVIEW_DAYS * 86_400_000).toISOString()
  const recent = salesOnly
    ? []
    : await db<Stored[]>(`superchat_leads?arrived_at=gte.${encodeURIComponent(since)}&or=(reviewed_at.is.null,reviewed_at.lt.${encodeURIComponent(stale)})&select=${COLS}&order=reviewed_at.asc.nullsfirst&limit=${max}`)
  const seen = new Set<string>()
  const due = [...linked.filter(notRecent).sort(byAge), ...recent]
    .filter((l) => (seen.has(l.contact_id) ? false : (seen.add(l.contact_id), true)))
    .slice(0, max)
  for (let i = 0; i < due.length; i += PARALLEL * 2) {
    if (Date.now() - t0 > budgetMs) break
    await inParallel(due.slice(i, i + PARALLEL * 2), PARALLEL, async (lead) => {
      // La etapa sale de las etiquetas de la CONVERSACIÓN: se lee junto al contacto (solo si la base ya guarda etapas).
      const [contact, conversation] = await Promise.all([fetchContact(lead.contact_id), caps.stages && lead.conversation_id ? fetchConversation(lead.conversation_id) : Promise.resolve(null)])
      const stamp = new Date().toISOString()
      // Un contacto que ya no existe se marca como repasado para no volver a intentarlo cada hora.
      if (gone(contact)) {
        await db(`superchat_leads?contact_id=eq.${encodeURIComponent(lead.contact_id)}`, { method: 'PATCH', body: JSON.stringify({ reviewed_at: stamp }) })
        summary.reviewed++
        return
      }
      const c = need(contact)
      const { prev: known, fresh } = onlyOwnAds(caps.own, lead, originOf(c))
      const improved = improveOrigin({ origin: known.origin, ad_code: known.ad_code }, fresh)
      // Sin código anotado pero con el título del anuncio, el código se deduce del título (solo si la base ya lo permite).
      const best = caps.inferred ? withTitleCode(improved, fresh, lead.code_inferred === true, fresh.adTitle ?? known.ad_title ?? null, caps.codes) : { ...improved, code_inferred: false }
      const phone = phone10Of(c)
      const changes: Record<string, unknown> = { reviewed_at: stamp }
      if (best.origin !== lead.origin || best.ad_code !== lead.ad_code) Object.assign(changes, { origin: best.origin, ad_code: best.ad_code })
      if (caps.inferred && best.code_inferred !== (lead.code_inferred === true)) {
        changes.code_inferred = best.code_inferred
        if (best.code_inferred) summary.titled++
      }
      // El título del anuncio: el que se lee hoy (uno ya guardado solo se borra si era de otra marca).
      const title = fresh.adTitle ?? known.ad_title ?? null
      if (caps.titles && title !== (lead.ad_title ?? null)) changes.ad_title = title
      // El «Origen del Lead» tal cual (igual: solo se borra el código de otra marca).
      const label = fresh.label ?? known.origin_label ?? null
      if (caps.labels && label !== (lead.origin_label ?? null)) changes.origin_label = label
      // Una conversación que ya no existe no se puede leer: se conserva la etapa que había.
      if (caps.stages && conversation && !gone(conversation)) {
        const stage = stageOfLabels((need(conversation).labels ?? []).map((l) => l.name))
        if (stage !== lead.stage) changes.stage = stage
      }
      // Un celular que aparece tarde se guarda; nunca se borra.
      if (phone && phone !== lead.phone10) changes.phone10 = phone
      await db(`superchat_leads?contact_id=eq.${encodeURIComponent(lead.contact_id)}`, { method: 'PATCH', body: JSON.stringify(changes) })
      summary.reviewed++
      if (Object.keys(changes).length > 1) summary.changed++
    })
  }
}

/* ---------- Corrida ---------- */

/**
 * Una corrida con presupuesto de tiempo (cabe en una función de Vercel de 60 s). Resumible: si se corta, la próxima sigue donde quedó el cursor.
 * Si otra corrida está en marcha (la tarea programada y el botón del panel), no hace nada.
 */
export async function syncLeads(opts: { budgetMs?: number; maxReview?: number; pauseMs?: number; maxPages?: number } = {}): Promise<SyncSummary> {
  if (!env.superchatApiKey() || !env.superchatChannelId()) throw new ApiError(503, 'superchat_not_configured')
  const channel = env.superchatChannelId()!
  const t0 = Date.now()
  const budget = opts.budgetMs ?? 45_000
  const pause = opts.pauseMs ?? 120
  const summary: SyncSummary = { pages: 0, seen: 0, ours: 0, saved: 0, reviewed: 0, changed: 0, titled: 0, done: false, ms: 0 }

  const since = await getState(LOCK)
  if (since && t0 - Date.parse(since) < LOCK_MS) return { ...summary, skipped: 'busy' }
  await setState(LOCK, new Date(t0).toISOString())
  const run = (await db<{ id: number }[]>('superchat_sync_runs', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({}) }))[0]
  const finish = async (ok: boolean, detail: Record<string, unknown>): Promise<void> => {
    try {
      if (run) await db(`superchat_sync_runs?id=eq.${run.id}`, { method: 'PATCH', body: JSON.stringify({ finished_at: new Date().toISOString(), ok, detail }) })
      await setState(LOCK, '')
    } catch (e) {
      console.error('[leads-sync] no se pudo cerrar la corrida', e instanceof Error ? e.message : 'error')
    }
  }

  try {
    const caps = await capabilities()
    // Primero la retrocarga del código por título (solo base de datos, rápida): los clientes ya guardados quedan asignados de una vez.
    await dropForeignAds(caps)
    await applyTitleCodes(caps, summary)
    let cursor: string | null = await getState(CURSOR)
    const start = firstConversation()
    if (!cursor && start) {
      // Primera corrida: la primera conversación de la línea se lee aparte (`after` la excluye).
      const first = need(await fetchConversation(start))
      summary.seen++
      if (first.channel?.id === channel) {
        summary.ours++
        await saveConversations([first], channel, summary, caps)
      }
      cursor = start
      await setState(CURSOR, cursor)
    }

    // 1) Avance del cursor (deja ~20 % del presupuesto al repaso de los clientes de ventas; si ya llegó al final, todo el tiempo que sobre).
    while (Date.now() - t0 < budget * 0.8 && summary.pages < (opts.maxPages ?? Infinity)) {
      const page: { results: SuperchatConversation[]; next: string | null } = need(await listConversations(cursor))
      summary.pages++
      if (page.results.length === 0) {
        summary.done = true
        break
      }
      summary.seen += page.results.length
      const ours = page.results.filter((c) => c.channel?.id === channel)
      summary.ours += ours.length
      if (ours.length) await saveConversations(ours, channel, summary, caps)
      cursor = page.next ?? page.results[page.results.length - 1]!.id
      await setState(CURSOR, cursor)
      if (!page.next) {
        summary.done = true
        break
      }
      if (pause) await new Promise((r) => setTimeout(r, pause))
    }

    // 2) Repaso con el tiempo que queda. Mientras la sincronización aún se pone al día, solo se repasan los clientes de celulares de ventas
    //    (lo que importa para saber de dónde vino cada venta); ya al día, también los de los últimos 45 días. Si falla, el avance ya quedó guardado:
    //    se anota el código y la corrida sigue contando como buena.
    const left = budget - (Date.now() - t0)
    if (left > 1_500) {
      try {
        await review(left, summary.done ? (opts.maxReview ?? 150) : Math.min(opts.maxReview ?? 150, 40), summary, caps, !summary.done)
      } catch (e) {
        summary.review_error = e instanceof ApiError ? e.code : 'review_failed'
      }
    }
    summary.ms = Date.now() - t0
    await finish(true, { ...summary })
    return summary
  } catch (e) {
    summary.ms = Date.now() - t0
    await finish(false, { ...summary, error: e instanceof ApiError ? e.code : 'sync_failed' })
    throw e
  }
}
