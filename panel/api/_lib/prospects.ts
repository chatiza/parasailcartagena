import { env } from './env.js'
import { ApiError } from './http.js'
import { logIntegration } from './integration-log.js'
import { rest } from './store.js'
import { fetchContact, listContactConversations, type ContactAttribute, type SuperchatContact } from './superchat.js'
import { syncProspectOwner } from './prospectOwners.js'
import { suggestRecontact } from '../../src/lib/recontact.js'
import { todayInColombia } from './validate.js'

/**
 * Clientes potenciales desde Superchat. El asesor llena atributos del contacto en Superchat («Potencial: SI», «Fecha Xperiences»,
 * «Pasajeros», «Documento»); al guardar, Superchat avisa a /api/superchat-webhook y aquí el contacto se convierte en una fila de `prospects`
 * (agenda de seguimientos del panel). El disparador es «Potencial» = SI: sin eso no se guarda nada.
 */

export const CONTACT_ID = /^ct_[A-Za-z0-9]{1,64}$/

/** «Fecha  del Plan» → «fecha del plan» (sin tildes, mayúsculas ni espacios de más). */
export const normName = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** ¿Es un id de atributo de Superchat? (en la cuenta son `ca_…`; la documentación muestra `cat_…`). */
const ATTR_ID = /^cat?_[A-Za-z0-9]+$/

/** Busca el atributo por id (`ca_…`) o por nombre. */
export function findAttr(attrs: ContactAttribute[] | undefined, wanted: string): ContactAttribute | undefined {
  const list = attrs ?? []
  if (ATTR_ID.test(wanted)) return list.find((a) => a.id === wanted)
  const w = normName(wanted)
  return list.find((a) => typeof a.name === 'string' && normName(a.name) === w)
}

/** Texto de un atributo: texto o selección → tal cual; selección múltiple → «A, B»; número → «3». */
export function textValue(v: unknown): string {
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()).join(', ')
  return ''
}

const validYmd = (y: number, m: number, d: number): string | null => {
  if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const t = new Date(`${iso}T00:00:00Z`)
  return t.getUTCFullYear() === y && t.getUTCMonth() + 1 === m && t.getUTCDate() === d ? iso : null
}

/**
 * Fecha de un atributo, en día de Colombia (AAAA-MM-DD). Acepta los tipos de Superchat «Solo fecha» (2026-12-20) y «Fecha y hora»
 * (se pasa a la hora de Colombia), y también texto escrito a mano: 20/12/2026, 20-12-26 o 20/12 (la próxima vez que llegue ese día).
 */
export function parseDate(v: unknown, today: string = todayInColombia()): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) return validYmd(+m[1]!, +m[2]!, +m[3]!)
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const t = Date.parse(s)
    return Number.isNaN(t) ? null : new Date(t - 5 * 3_600_000).toISOString().slice(0, 10)
  }
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s)
  if (!m) return null
  const d = +m[1]!
  const mo = +m[2]!
  if (m[3]) return validYmd(m[3].length === 2 ? 2000 + +m[3] : +m[3], mo, d)
  const y = +today.slice(0, 4)
  const same = validYmd(y, mo, d)
  return same && same >= today ? same : validYmd(y + 1, mo, d)
}

/** «SI», «Sí», «si», «yes», true → sí (el disparador «Potencial»). */
export function isYes(v: unknown): boolean {
  if (v === true) return true
  const t = normName(textValue(v))
  return t === 'si' || t === 'yes' || t === 'true' || t === '1'
}

/** Pasajeros: número entero de 1 a 999 (acepta «4» escrito como texto). */
export function paxValue(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseInt(v.replace(/\D/g, ''), 10) : Number.NaN
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null
}

export interface ProspectData {
  contactId: string
  name: string
  phone: string
  waUser: string
  plan: string
  planDate: string | null
  pax: number | null
  followup: string | null
  notes: string
  /** Mejor día para volver a escribirle según la fecha de la EXPERIENCIA y el calendario de Colombia (src/lib/recontact.ts). */
  suggested: string
  /** Id del handle de WhatsApp del contacto en Superchat (`ch_…`): destino de plantillas cuando no se ve el número. */
  waHandleId: string | null
  /** Nombre y apellido tal como están en Superchat, y el documento si lo tiene. */
  firstName: string
  lastName: string
  document: string
}

/** Contacto de Superchat → potencial. `null` si «Potencial» no dice SI (no es un potencial: no se guarda nada). */
export function prospectFromContact(c: SuperchatContact, today: string = todayInColombia()): ProspectData | null {
  const attr = (kind: 'trigger' | 'plan' | 'date' | 'pax' | 'followup' | 'note' | 'document') => findAttr(c.custom_attributes, env.superchatAttr(kind))?.value
  if (!isYes(attr('trigger'))) return null
  const plan = textValue(attr('plan')).slice(0, 200)
  const planDate = parseDate(attr('date'), today)
  // Datos del contacto (documentación de Superchat): first_name, last_name y handles (teléfono `phone`; usuario de WhatsApp
  // `whats_app_username`, para quien escribe sin mostrar su número).
  const handleOf = (type: string) => (c.handles ?? []).find((h) => h.type === type && typeof h.value === 'string' && !!h.value.trim())
  const handle = (type: string) => handleOf(type)?.value?.trim() ?? ''
  const waHandle = handleOf('whats_app_username')?.id
  const digits = handle('phone').replace(/\D/g, '')
  const phone = digits.length >= 7 && digits.length <= 15 ? `+${digits}` : ''
  // Superchat escribe «unknown» cuando no conoce el usuario: no es un usuario al que se le pueda escribir ni buscar (el chat, `waHandle`, sí sirve).
  const rawUser = handle('whats_app_username').slice(0, 100)
  const waUser = /^@?unknown$/i.test(rawUser) ? '' : rawUser
  const part = (x: unknown) => (typeof x === 'string' ? x.trim().slice(0, 120) : '')
  // Mismo criterio que la venta (normalizeDocument, src/admin/format.ts): sin puntos ni espacios; uno que no sirva no se guarda.
  const doc = textValue(attr('document')).replace(/[\s.,-]/g, '').toUpperCase()
  const name = [c.first_name, c.last_name].filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()).join(' ').slice(0, 120)
  return {
    contactId: c.id,
    name: name || phone || waUser || 'Sin nombre',
    phone,
    waUser,
    plan,
    planDate,
    pax: paxValue(attr('pax')),
    followup: parseDate(attr('followup'), today),
    notes: textValue(attr('note')).slice(0, 1000),
    // La fecha es el día de la EXPERIENCIA: el recontacto se calcula a partir de ella.
    suggested: suggestRecontact(planDate, today).date,
    waHandleId: typeof waHandle === 'string' && /^ch_[A-Za-z0-9]{1,64}$/.test(waHandle) ? waHandle : null,
    firstName: part(c.first_name),
    lastName: part(c.last_name),
    document: /^[A-Z0-9]{4,20}$/.test(doc) ? doc : '',
  }
}

export type SyncResult = { ok: true; action: 'created' | 'updated' | 'reopened' | 'ignored'; reason?: string; id?: string }

/**
 * Lee el contacto en Superchat y lo guarda como potencial. Si Superchat o la base fallan lanza 502 (Superchat reintenta el aviso) y
 * queda registrado en Auditoría → Errores de integración (sin datos personales: solo el id del contacto).
 */
export async function syncProspect(contactId: string): Promise<SyncResult> {
  if (!CONTACT_ID.test(contactId)) return { ok: true, action: 'ignored', reason: 'invalid_contact' }
  const c = await fetchContact(contactId)
  if ('error' in c) {
    if (c.status === 404) return { ok: true, action: 'ignored', reason: 'contact_not_found' }
    // 429 = Superchat pide calma: no es un fallo nuestro y Superchat reintenta el aviso solo → aviso, no error.
    await logIntegration('superchat_prospects', c.status === 429 ? 'warning' : 'error', `No se pudo leer el contacto ${contactId} en Superchat (${c.error})`)
    throw new ApiError(c.status === 429 ? 503 : 502, 'superchat_unavailable')
  }
  const data = prospectFromContact(c)
  if (!data) return { ok: true, action: 'ignored', reason: 'not_potential' }
  // La cuenta de Superchat es UNA para todas las marcas y «Potencial» es compartido: solo entra si el contacto tiene conversación en un
  // canal de Parasail Cartagena (WhatsApp o Instagram). Sin `SUPERCHAT_CHANNEL_ID` configurado no se filtra.
  const own = env.superchatOwnChannelIds()
  let convs: Awaited<ReturnType<typeof listContactConversations>> | undefined
  if (own.length) {
    convs = await listContactConversations(contactId, 6_000)
    if ('error' in convs) {
      await logIntegration('superchat_prospects', convs.status === 429 ? 'warning' : 'error', `No se pudieron leer las conversaciones del contacto ${contactId} en Superchat (${convs.error})`)
      throw new ApiError(convs.status === 429 ? 503 : 502, 'superchat_unavailable')
    }
    if (!convs.results.some((cv) => !!cv.channel?.id && own.includes(cv.channel.id))) return { ok: true, action: 'ignored', reason: 'other_channel' }
  }
  try {
    const res = await rest('rpc/upsert_superchat_prospect', {
      method: 'POST',
      body: JSON.stringify({ p_contact: data.contactId, p_name: data.name, p_phone: data.phone, p_wa_user: data.waUser, p_plan: data.plan, p_plan_date: data.planDate, p_pax: data.pax, p_followup: data.followup, p_notes: data.notes, p_suggested: data.suggested, p_handle: data.waHandleId }),
    })
    if (!res.ok) throw new Error(`http_${res.status}`)
    const r = (await res.json()) as { id?: string; action?: SyncResult['action'] }
    // Nombre, apellido y documento: van aparte y nunca hacen fallar el aviso (sin ellos el potencial ya quedó guardado).
    const extra = Object.fromEntries(Object.entries({ first_name: data.firstName, last_name: data.lastName, document: data.document }).filter(([, v]) => v))
    if (Object.keys(extra).length) {
      const ok = await rest(`prospects?superchat_contact_id=eq.${data.contactId}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify(extra) }).then((x) => x.ok, () => false)
      if (!ok) await logIntegration('superchat_prospects', 'warning', `El potencial del contacto ${contactId} quedó guardado, pero sin su documento ni el apellido por separado (¿falta la migración 20270313000000_prospect_document.sql?)`)
    }
    // Su dueño: quien tiene asignada la conversación en Superchat (nunca hace fallar el aviso; la tarea de cada 5 min lo reintenta).
    await syncProspectOwner(data.contactId, convs)
    return { ok: true, action: r.action ?? 'updated', ...(r.id ? { id: r.id } : {}) }
  } catch (e) {
    await logIntegration('superchat_prospects', 'error', `No se pudo guardar el potencial del contacto ${contactId} (¿falta la migración 20270111000000_prospects_v2.sql?)`, { detail: { error: String(e) } })
    throw new ApiError(502, 'storage_error')
  }
}
