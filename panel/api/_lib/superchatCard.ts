import { env } from './env.js'
import { ApiError, json } from './http.js'
import { requireRole, type Session } from './admin/session.js'
import { userRpc } from './admin/supabase.js'
import { ourConversation } from './prospectOwners.js'
import { rest } from './store.js'
import { createNote, deleteCustomAttribute, deleteNote, findContactByPhone, listContactConversations, listCustomAttributes, toE164, type ScFail } from './superchat.js'

/**
 * Ficha del cliente en Superchat: una NOTA INTERNA en su conversación de WhatsApp (en el canal de Parasail Cartagena) con su resumen (compras,
 * próximo viaje con su saldo, estadía, potencial con su asesor, cotización y código de referido) y el enlace a su ficha en el panel. Se
 * lee completa dentro del chat, solo la ve el equipo y NO toca los datos del contacto (escribir en sus campos no sirvió: Superchat
 * reemplaza todos los datos del contacto y no acepta reenviar el usuario de WhatsApp).
 *
 * Una sola nota por cliente: cuando su resumen cambia, se crea la nueva (cerca de los últimos mensajes) y después se borra la anterior.
 * Corre cada 5 minutos (paso 1g de /api/expire-bookings), de a pocos, y para si Superchat pide calma (429).
 */

/** Los dos campos del contacto que creó la versión anterior (para quitarlos de Superchat). */
export const OLD_FIELD_NAMES = ['Parasail Cartagena · Resumen', 'Parasail Cartagena · Ficha']

const link = (customerId: string): string | null => {
  const base = env.siteUrl()
  return base ? `${base}/admin#/admin/clientes/${customerId}` : null
}

/** El texto de la nota: título, el resumen (una línea por dato) y el enlace a la ficha. */
export function noteContent(card: string, customerId: string): string {
  const url = link(customerId)
  return ['🪂 Ficha Parasail Cartagena (se actualiza sola)', card, url ? `Ver ficha completa: ${url}` : ''].filter(Boolean).join('\n')
}

export interface DueRow {
  phone_key: string; phone: string | null; name: string | null; customer_id: string; contact_id: string | null
  conversation_id: string | null; note_id: string | null; card: string; card_hash: string
}
type Outcome = { status: 'ok' | 'no_contact' | 'error'; contact: string | null; conversation?: string | null; note?: string; error?: string; busy?: boolean; content?: string }

const fail = (r: ScFail, contact: string | null, conversation: string | null = null): Outcome => ({ status: 'error', contact, conversation, error: r.error, busy: r.status === 429 })

/** El contacto: el que ya se conoce o, si no, por celular (también con el +57 de Colombia). */
async function contactOf(row: DueRow): Promise<string | null | ScFail> {
  if (row.contact_id) return row.contact_id
  const e164 = toE164(row.phone ?? '') ?? (row.phone_key.length === 10 ? `+57${row.phone_key}` : null)
  if (!e164) return null
  let found = await findContactByPhone(e164)
  if (found && 'error' in found) return found
  if (!found && row.phone_key.length === 10 && e164 !== `+57${row.phone_key}`) {
    found = await findContactByPhone(`+57${row.phone_key}`)
    if (found && 'error' in found) return found
  }
  return found?.id ?? null
}

/** Escribe la nota nueva y, si salió, borra la anterior. Nunca lanza. */
export async function syncCard(row: DueRow): Promise<Outcome> {
  const contact = await contactOf(row)
  if (contact && typeof contact === 'object') return fail(contact, null)
  if (!contact) return { status: 'no_contact', contact: null }
  const convs = await listContactConversations(contact, 8_000)
  if ('error' in convs) return fail(convs, contact)
  const conv = ourConversation(convs.results, env.superchatChannelId())
  if (!conv) return { status: 'no_contact', contact }
  const content = noteContent(row.card, row.customer_id)
  const note = await createNote(conv.id, content)
  if ('error' in note) return { ...fail(note, contact, conv.id), content }
  // La anterior se borra después (si no se pudo, queda: nunca se pierde la ficha).
  if (row.note_id && row.conversation_id) {
    const del = await deleteNote(row.conversation_id, row.note_id)
    if ('error' in del) console.error('[ficha superchat] no se borró la nota anterior', del.error)
  }
  return { status: 'ok', contact, conversation: conv.id, note: note.id, content }
}

const enabled = async (): Promise<boolean> => {
  const res = await rest('sc_card_settings?select=enabled')
  if (!res.ok) return false
  return !!((await res.json()) as { enabled: boolean }[])[0]?.enabled
}

const done = (row: DueRow, o: Outcome) =>
  rest('rpc/sc_card_done', {
    method: 'POST',
    body: JSON.stringify({ p_key: row.phone_key, p_contact: o.contact, p_hash: row.card_hash, p_status: o.status, p_error: o.error ?? null, p_conversation: o.conversation ?? null, p_note: o.note ?? null }),
  })

/** La tarea de cada 5 minutos: escribe las fichas que cambiaron (hasta `limit`), de a una. */
export async function runSuperchatCards(limit = 8): Promise<{ written: number; checked: number; stopped?: 'busy' | 'off' }> {
  if (!env.superchatApiKey()) return { written: 0, checked: 0, stopped: 'off' }
  if (!(await enabled())) return { written: 0, checked: 0, stopped: 'off' }
  const res = await rest('rpc/sc_cards_due', { method: 'POST', body: JSON.stringify({ p_limit: limit }) })
  if (!res.ok) return { written: 0, checked: 0 }
  const due = (await res.json()) as DueRow[]
  let written = 0
  let checked = 0
  for (const row of due) {
    const o = await syncCard(row)
    if (o.busy) return { written, checked, stopped: 'busy' }
    checked++
    await done(row, o)
    if (o.status === 'ok') written++
  }
  return { written, checked }
}

/* ============================== Ajustes (administrador) ============================== */

/** GET /api/admin/sc-card · estado de la ficha, cuentas, si quedan los campos viejos y si Superchat y la dirección del sitio están. */
export async function cardSummary(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const s = await userRpc<Record<string, unknown>>(session.token, 'sc_card_summary')
  return json({ ...s, superchat: !!env.superchatApiKey(), site: !!env.siteUrl() })
}

/**
 * POST /api/admin/sc-card/remove-old-fields · borra de Superchat los dos campos que creó la versión anterior («Parasail Cartagena · Resumen» y
 * «Parasail Cartagena · Ficha»). Solo esos: los busca por su id guardado Y su nombre exacto (nunca un campo de otra marca).
 */
export async function cardRemoveOldFields(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  const res = await rest('sc_card_settings?select=summary_attr,link_attr')
  const s = res.ok ? ((await res.json()) as { summary_attr: string | null; link_attr: string | null }[])[0] : undefined
  const ids = [s?.summary_attr, s?.link_attr].filter((x): x is string => !!x)
  const list = await listCustomAttributes()
  if ('error' in list) throw new ApiError(502, 'superchat_failed')
  let removed = 0
  for (const a of list) {
    if (!ids.includes(a.id) || !OLD_FIELD_NAMES.includes(a.name.trim())) continue
    const r = await deleteCustomAttribute(a.id)
    if ('error' in r) throw new ApiError(502, 'superchat_failed')
    removed++
  }
  await userRpc(session.token, 'sc_card_clear_attrs')
  return json({ ok: true, removed })
}

/**
 * POST /api/admin/sc-card/test { phone } · escribe AHORA la nota de un cliente (aunque la ficha esté apagada) y muestra el texto: para
 * verla en Superchat antes de encenderla.
 */
export async function cardTest(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  if (!env.superchatApiKey()) throw new ApiError(503, 'superchat_not_configured')
  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 30) : ''
  const p = await userRpc<{ text: string; customer_id: string; phone: string; name: string; phone_key: string; hash: string; contact_id: string | null; conversation_id: string | null; note_id: string | null }>(
    session.token, 'sc_card_preview', { p_phone: phone })
  const row: DueRow = { phone_key: p.phone_key, phone: p.phone, name: p.name, customer_id: p.customer_id, contact_id: p.contact_id, conversation_id: p.conversation_id, note_id: p.note_id, card: p.text, card_hash: p.hash }
  const o = await syncCard(row)
  if (!o.busy) await done(row, o)
  return json({ status: o.status, error: o.error ?? null, contact_id: o.contact, conversation_id: o.conversation ?? null, note: o.content ?? noteContent(p.text, p.customer_id) })
}
