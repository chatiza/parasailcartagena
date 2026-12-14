import { env } from './env.js'
import { rest } from './store.js'
import { listContactConversations, type ScFail, type SuperchatConversation } from './superchat.js'

/**
 * El dueño del potencial = el asesor que tiene asignada la conversación en Superchat (Superchat reparte; el panel solo lo lee).
 *
 * Se lee la conversación del contacto en los canales de Parasail Cartagena, WhatsApp o Instagram (el espacio de Superchat se comparte con otras
 * marcas), y se manda el correo del asignado a la base (`prospect_owner_from_superchat`), que lo cruza con el correo de cada persona del equipo y lo
 * aplica solo si cambió en Superchat (lo reasignado en el panel se respeta hasta que en Superchat lo asignen a otra persona).
 * Pasa al llegar o cambiar el contacto (aviso de Superchat) y cada 5 minutos para los potenciales abiertos.
 */

const ORDER: Record<string, number> = { open: 0, snoozed: 1, done: 2, archived: 3 }

/** La conversación del contacto en el canal de Parasail Cartagena (el espacio se comparte con otras marcas). Con varias, la abierta. */
export function ourConversation(convs: SuperchatConversation[], channelId: string | undefined): SuperchatConversation | undefined {
  return convs
    .filter((c) => c.status !== 'spam' && (channelId ? c.channel?.id === channelId : true))
    .sort((a, b) => (ORDER[a.status ?? ''] ?? 9) - (ORDER[b.status ?? ''] ?? 9))[0]
}

const emailOf = (c: SuperchatConversation): string =>
  (c.assigned_users ?? []).map((u) => (typeof u.email === 'string' ? u.email.trim().toLowerCase() : '')).find(Boolean) ?? ''

/**
 * A quién está asignada la conversación del contacto en los canales de Parasail Cartagena (WhatsApp e Instagram, `env.superchatOwnChannelIds()`):
 * el correo (en minúsculas), `null` si está sin asignar, o `undefined` si el contacto no tiene conversación en ninguno (no se sabe: no se
 * cambia nada). Con varias manda la abierta; con el mismo estado, la que tiene asesor asignado y, si no, la del canal que va primero
 * (WhatsApp). Sin canales configurados no se filtra.
 */
export function assigneeOf(convs: SuperchatConversation[], channelIds: string | string[] | undefined): string | null | undefined {
  const own = (Array.isArray(channelIds) ? channelIds : channelIds ? [channelIds] : []).filter(Boolean)
  const rank = (c: SuperchatConversation) => (own.length ? own.indexOf(c.channel?.id ?? '') : 0)
  const conv = convs
    .filter((c) => c.status !== 'spam' && rank(c) >= 0)
    .sort((a, b) => (ORDER[a.status ?? ''] ?? 9) - (ORDER[b.status ?? ''] ?? 9) || Number(!emailOf(a)) - Number(!emailOf(b)) || rank(a) - rank(b))[0]
  if (!conv) return undefined
  return emailOf(conv) || null
}

export type OwnerResult = 'assigned' | 'unchanged' | 'unassigned' | 'no_staff' | 'closed' | 'same' | 'unknown' | 'ignored' | 'busy' | 'error'

/**
 * Lee el asignado de un contacto en Superchat y lo aplica en la base. Nunca lanza. `busy`: Superchat pidió calma (429). `known`: las
 * conversaciones ya leídas (el aviso de Superchat las lee para revisar el canal), para no pedirlas dos veces.
 */
export async function syncProspectOwner(contactId: string, known?: { results: SuperchatConversation[] } | ScFail): Promise<OwnerResult> {
  try {
    const convs = known ?? (await listContactConversations(contactId, 6_000))
    if ('error' in convs && convs.status === 429) return 'busy'
    const email = 'error' in convs ? undefined : assigneeOf(convs.results, env.superchatOwnChannelIds())
    const res = await rest('rpc/prospect_owner_from_superchat', {
      method: 'POST',
      body: JSON.stringify({ p_contact: contactId, p_email: email ?? null, p_ok: email !== undefined }),
    })
    if (!res.ok) return 'error'
    return (((await res.json()) as { action?: OwnerResult }).action ?? 'error')
  } catch {
    return 'error'
  }
}

/**
 * La tarea de cada 5 minutos: revisa los potenciales abiertos que hace más tiempo no se revisan (hasta `limit`), de a 4 a la vez.
 * Si Superchat pide calma, para y sigue en la próxima vuelta.
 */
export async function runProspectOwners(limit = 20): Promise<{ checked: number; assigned: number; stopped?: 'busy' }> {
  const res = await rest('rpc/prospects_owner_due', { method: 'POST', body: JSON.stringify({ p_limit: limit }) })
  if (!res.ok) return { checked: 0, assigned: 0 }
  const due = ((await res.json()) as { contact_id: string }[]).map((r) => r.contact_id).filter(Boolean)
  let checked = 0
  let assigned = 0
  for (let i = 0; i < due.length; i += 4) {
    const results = await Promise.all(due.slice(i, i + 4).map((c) => syncProspectOwner(c)))
    checked += results.filter((r) => r !== 'busy').length
    assigned += results.filter((r) => r === 'assigned').length
    if (results.includes('busy')) return { checked, assigned, stopped: 'busy' }
  }
  return { checked, assigned }
}
