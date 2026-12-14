import { waDigits } from '../../../src/lib/superchatLinks.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { attrOrigin, setLeadOriginFromContact } from '../leads-sync.js'
import { fetchAttributeDefinition, fetchContact, findContactByPhone, patchContact, type AttributeDefinition, type ScFail, type SuperchatContact } from '../superchat.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch, userRest } from './supabase.js'
import { isUuid } from './lists.js'

/**
 * Anuncios → Ventas: el «Origen del Lead» del cliente (atributo de contacto de Superchat `ca_RKEpYXQG0AaZUoGjNGCSF`, selección múltiple) se ve y
 * se cambia desde el panel, y el panel lo toma de inmediato (superchat_leads), así la venta en «Automático» cuenta para ese anuncio.
 *
 * ⚠ Superchat no tiene cómo cambiar UN atributo: el PATCH del contacto deja SOLO los campos que se le mandan (la lista completa) y exige nombre y
 * género. Por eso: se lee el contacto, se reenvían TODOS sus otros campos tal cual con el origen nuevo (sin `handles`, que no se tocan), y se
 * relee para comprobar que no se perdió nada. Si algo se perdió, se intenta devolver el contacto a como estaba y se FRENA la función para todos
 * (superchat_sync_state `lead_origin_paused`) hasta que alguien lo revise. Un contacto con datos que no se pueden reenviar tal cual se salta.
 */

const PAUSE_KEY = 'lead_origin_paused'
const MAX_VALUES = 20

type Attr = { id: string; value: unknown }
const isEmpty = (v: unknown): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

/** Los valores de un atributo de selección como lista de textos (Superchat lo manda como lista de textos; se aceptan también objetos con `value`). */
export function valuesOf(c: SuperchatContact, attrId: string): string[] {
  const v = c.custom_attributes?.find((a) => a.id === attrId)?.value
  const list = Array.isArray(v) ? v : isEmpty(v) ? [] : [v]
  return list
    .map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : x && typeof x === 'object' && typeof (x as { value?: unknown }).value === 'string' ? (x as { value: string }).value : ''))
    .filter((x) => x.trim() !== '')
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000')

/** El cuerpo del PATCH que cambia UN atributo y reenvía todos los demás tal cual. Sin `handles`: teléfonos, correos y usuario de WhatsApp no se tocan. */
export function buildAttributePatch(c: SuperchatContact, attrId: string, value: unknown): { body: Record<string, unknown>; kept: Attr[] } | { unsafe: string } {
  if (!('first_name' in c) || !('last_name' in c)) return { unsafe: 'sin_nombre' }
  if (!('gender' in c)) return { unsafe: 'sin_genero' }
  const kept: Attr[] = []
  for (const a of c.custom_attributes ?? []) {
    if (typeof a.id !== 'string' || !a.id) return { unsafe: 'campo_sin_id' }
    if (a.id === attrId || isEmpty(a.value)) continue
    kept.push({ id: a.id, value: a.value })
  }
  return { body: { first_name: c.first_name ?? null, last_name: c.last_name ?? null, gender: c.gender ?? null, custom_attributes: [...kept, { id: attrId, value }] }, kept }
}

/** ¿Superchat devolvió el contacto sin alguno de sus teléfonos/correos o de sus otros campos? Si sí, algo se borró. */
export function lostAfterPatch(before: SuperchatContact, after: SuperchatContact, kept: Attr[]): 'handles' | 'fields' | null {
  const handles = new Set((after.handles ?? []).map((h) => h.id))
  if ((before.handles ?? []).some((h) => typeof h.id === 'string' && !handles.has(h.id))) return 'handles'
  const fields = new Map((after.custom_attributes ?? []).map((a) => [a.id, a.value]))
  if (kept.some((k) => isEmpty(fields.get(k.id)))) return 'fields'
  return null
}

/** Intenta dejar el contacto como estaba: todos sus campos (con el origen de antes) y, si se perdieron, sus teléfonos y correos. Nunca lanza. */
async function restore(before: SuperchatContact, lostHandles: boolean): Promise<boolean> {
  const attrs = (before.custom_attributes ?? []).filter((a): a is Attr & { id: string } => typeof a.id === 'string' && !isEmpty(a.value)).map((a) => ({ id: a.id, value: a.value }))
  const handles = (before.handles ?? []).filter((h) => (h.type === 'phone' || h.type === 'mail') && typeof h.value === 'string').map((h) => ({ id: null, type: h.type, value: h.value }))
  const r = await patchContact(before.id, { first_name: before.first_name ?? null, last_name: before.last_name ?? null, gender: before.gender ?? null, custom_attributes: attrs, ...(lostHandles && handles.length ? { handles } : {}) })
  return !('error' in r)
}

export type WriteResult = { ok: true; contact: SuperchatContact } | { error: string; lost?: 'handles' | 'fields'; restored?: boolean; busy?: boolean }

/**
 * Escribe el «Origen del Lead» de un contacto. Primero con los valores tal como se ven en Superchat; si Superchat no los toma (rechazo o no
 * quedaron), con los ids de las opciones. Cada intento se comprueba releyendo el contacto. Nunca lanza.
 */
export async function writeLeadOrigin(contactId: string, values: string[], def: AttributeDefinition): Promise<WriteResult> {
  const before = await fetchContact(contactId)
  if ('error' in before) return { error: before.error }
  const ids = values.map((v) => def.options.find((o) => o.value === v)?.id).filter((x): x is string => !!x)
  const attempts = ids.length === values.length && !sameSet(ids, values) ? [values, ids] : [values]
  let touched = false
  for (const [i, attempt] of attempts.entries()) {
    const plan = buildAttributePatch(before, def.id, attempt)
    if ('unsafe' in plan) return { error: `unsafe_${plan.unsafe}` }
    const patched = await patchContact(contactId, plan.body)
    if ('error' in patched) {
      if (patched.status === 400 && i < attempts.length - 1) continue
      // Si un intento anterior sí cambió el contacto (pero el origen no quedó), se devuelve a como estaba.
      if (touched) await restore(before, false)
      return { error: patched.error, ...(patched.status === 429 ? { busy: true } : {}) }
    }
    touched = true
    // Se comprueba con una lectura nueva (la respuesta del PATCH podría venir resumida); si la lectura falla, con la respuesta.
    const reread = await fetchContact(contactId)
    const after = 'error' in reread ? patched : reread
    const lost = lostAfterPatch(before, after, plan.kept)
    if (lost) return { error: 'superchat_lost_data', lost, restored: await restore(before, lost === 'handles') }
    if (sameSet(valuesOf(after, def.id), values)) return { ok: true, contact: after }
  }
  // Superchat respondió bien pero el origen no quedó: se le devuelve el que tenía.
  await restore(before, false)
  return { error: 'not_saved' }
}

/* ============================== Panel ============================== */

let cachedDef: { at: number; def: AttributeDefinition } | null = null
/** La definición del «Origen del Lead» (con sus opciones). Se guarda 5 minutos por instancia: no cambia seguido. */
async function originDefinition(fresh = false): Promise<AttributeDefinition> {
  if (!fresh && cachedDef && Date.now() - cachedDef.at < 5 * 60_000) return cachedDef.def
  // Sin SUPERCHAT_ATTR_LEAD_ORIGIN no hay a qué atributo escribir: se dice claro en vez de preguntarle a Superchat por un id vacío.
  if (!attrOrigin()) throw new ApiError(503, 'lead_origin_not_configured')
  const def = await fetchAttributeDefinition(attrOrigin())
  if (!def) throw new ApiError(502, 'lead_origin_missing')
  if ('error' in def) throw scError(def)
  cachedDef = { at: Date.now(), def }
  return def
}
/** Solo para las pruebas. */
export const resetLeadOriginCache = () => {
  cachedDef = null
}

function scError(f: ScFail): ApiError {
  if (f.error === 'superchat_not_configured') return new ApiError(503, 'superchat_not_configured')
  if (f.status === 429) return new ApiError(503, 'superchat_busy')
  return new ApiError(502, 'superchat_failed')
}

async function pausedReason(): Promise<string | null> {
  const res = await serviceFetch(`/rest/v1/superchat_sync_state?key=eq.${PAUSE_KEY}&select=value`)
  if (!res.ok) return null
  return ((await res.json()) as { value: string }[])[0]?.value ?? null
}
async function pause(reason: string): Promise<void> {
  await serviceFetch('/rest/v1/superchat_sync_state?on_conflict=key', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ key: PAUSE_KEY, value: reason.slice(0, 200), updated_at: new Date().toISOString() }),
  }).catch(() => undefined)
}

/** La reserva (con la sesión de quien mira) y su contacto en Superchat por el celular, completo. null si no tiene celular o no está en Superchat. */
async function contactOfBooking(session: Session, bookingId: string): Promise<SuperchatContact | null> {
  if (!isUuid(bookingId)) throw new ApiError(400, 'invalid_data')
  const r = await userRest<{ holder_phone: string | null }[]>(session.token, `bookings?id=eq.${bookingId}&select=holder_phone`)
  const b = r.data?.[0]
  if (!b) throw new ApiError(404, 'not_found')
  const digits = waDigits(b.holder_phone)
  if (!digits) return null
  const found = await findContactByPhone(`+${digits}`)
  if (found && 'error' in found) throw scError(found)
  if (!found) return null
  const full = await fetchContact(found.id)
  if ('error' in full) throw scError(full)
  return full
}

/**
 * GET /api/admin/ads-sale-lead/<reserva> · el «Origen del Lead» del cliente de esa venta en Superchat: las opciones del atributo, las que tiene
 * marcadas y si la función está frenada. `contact: false` si el cliente no tiene celular o no está en Superchat. Solo el administrador.
 */
export async function leadOriginGet(session: Session, bookingId: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(bookingId)) throw new ApiError(400, 'invalid_data')
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  const def = await originDefinition()
  const contact = await contactOfBooking(session, bookingId)
  return json({
    attribute: { id: def.id, name: def.name },
    options: def.options.map((o) => o.value),
    contact: !!contact,
    selected: contact ? valuesOf(contact, def.id) : [],
    paused: await pausedReason(),
  })
}

/**
 * POST /api/admin/ads-sale-lead/<reserva> { values: string[] } · cambia el «Origen del Lead» del cliente en Superchat (una o varias opciones del
 * atributo) y el panel lo toma de inmediato. Solo el administrador. Queda en la bitácora de integraciones con quién lo cambió.
 */
export async function leadOriginSave(session: Session, bookingId: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(bookingId)) throw new ApiError(400, 'invalid_data')
  const raw = body.values
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_VALUES || raw.some((v) => typeof v !== 'string' || !v.trim() || v.length > 200)) throw new ApiError(400, 'invalid_data')
  const values = [...new Set(raw as string[])]
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  if (await pausedReason()) throw new ApiError(409, 'lead_origin_paused')
  // Las opciones se releen de Superchat (no de la memoria): solo se escribe lo que hoy existe en el atributo.
  const def = await originDefinition(true)
  if (values.some((v) => !def.options.some((o) => o.value === v))) throw new ApiError(400, 'invalid_option')
  const contact = await contactOfBooking(session, bookingId)
  if (!contact) throw new ApiError(404, 'no_contact')
  const before = valuesOf(contact, def.id)
  const who = session.me.full_name || session.me.id
  const r = await writeLeadOrigin(contact.id, values, def)
  if ('error' in r) {
    if (r.error === 'superchat_lost_data') {
      await pause(`Superchat borró ${r.lost === 'handles' ? 'teléfonos o correos' : 'otros campos'} del contacto ${contact.id} (${new Date().toISOString().slice(0, 10)})`)
    }
    await logIntegration('superchat', 'error', `Origen del Lead: NO se cambió (${r.error}${r.lost ? `, se perdió: ${r.lost}; restaurado: ${r.restored ? 'sí' : 'no'}` : ''})`, {
      bookingId,
      detail: { contact: contact.id, before, wanted: values, by: who },
    })
    if (r.error === 'superchat_lost_data') throw new ApiError(502, 'lead_origin_lost_data')
    if (r.error.startsWith('unsafe_')) throw new ApiError(409, 'lead_origin_unsafe')
    if (r.error === 'not_saved') throw new ApiError(502, 'lead_origin_not_saved')
    throw scError({ error: r.error, ...(r.busy ? { status: 429 } : {}) })
  }
  const lead = await setLeadOriginFromContact(r.contact)
  await logIntegration('superchat', 'info', `Origen del Lead cambiado: ${before.join(', ') || '(vacío)'} → ${values.join(', ')} (cuenta como ${lead.ad_code ?? lead.label ?? lead.origin})`, {
    bookingId,
    detail: { contact: contact.id, before, after: values, by: who, lead },
  })
  return json({ ok: true, selected: valuesOf(r.contact, def.id), origin: lead.origin, ad_code: lead.ad_code, label: lead.label, linked: lead.updated })
}
