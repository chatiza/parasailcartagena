import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { serviceFetch, userRpc } from './supabase.js'
import { closeConversation, listLabels } from '../superchat.js'
import { logIntegration } from '../integration-log.js'

/**
 * RADAR DE CHATS en el panel:
 *  - POST /api/admin/chat-radar/dismiss { id } · «Ya no importa»: lo saca del radar (la base revisa que sea de quien lo pide), CIERRA la
 *    conversación en la bandeja de Superchat, le QUITA todas las etiquetas y le pone la de «No compró» (si el administrador la eligió).
 *    Responde lo que se LEYÓ en Superchat después del cambio, no lo que se pidió.
 *  - GET  /api/admin/chat-radar/labels · las etiquetas de Superchat por carpeta y la elegida (administrador).
 *  - POST /api/admin/chat-radar/label { label_id } · elegir la etiqueta de «No compró» (administrador; vacío = ninguna).
 */

interface Settings { lost_label_id: string | null; lost_label_name: string | null }

const bad = (code: string) => new ApiError(400, code)

export async function chatRadarDismiss(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const id = typeof body.id === 'string' ? body.id : ''
  if (!isUuid(id)) throw bad('invalid_data')
  const t = session.token
  const done = await userRpc<{ conversation_id: string }>(t, 'chat_radar_dismiss', { p_id: id })
  const settings = await userRpc<Settings>(t, 'chat_radar_settings_get', {}).catch(() => null)
  const label = settings?.lost_label_id ?? null
  const want = label ? [label] : []
  const res = await closeConversation(done.conversation_id, want, env.superchatOwnChannelIds())
  const labelsOk = !res.error && res.labels.length === want.length && want.every((l) => res.labels.includes(l))
  const result = res.error
    ? `No se pudo cerrar en Superchat (${res.error})`
    : [res.closed ? 'Cerrada en Superchat' : 'Superchat no la dejó cerrada', labelsOk ? (label ? `solo con «${settings?.lost_label_name ?? 'No compró'}»` : 'sin etiquetas') : `quedaron ${res.labels.length} etiquetas`].join(' · ')
  await serviceFetch('/rest/v1/rpc/chat_radar_closed', { method: 'POST', body: JSON.stringify({ p_id: id, p_closed: res.closed, p_result: result }) }).catch(() => undefined)
  if (res.error || !res.closed || !labelsOk) {
    await logIntegration('superchat', 'warning', `Radar de chats: «Ya no importa» no quedó completo en Superchat (${result})`, { detail: { conversation: done.conversation_id, error: res.error, closed: res.closed, labels: res.labels.length } })
  }
  return json({ ok: true, closed: res.closed, labels_cleared: labelsOk, label_name: label ? settings?.lost_label_name ?? null : null, error: res.error ?? null, result })
}

export async function chatRadarLabels(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const [labels, settings] = await Promise.all([listLabels(), userRpc<Settings>(session.token, 'chat_radar_settings_get', {})])
  if ('error' in labels) throw new ApiError(502, 'superchat_failed')
  // Superchat no da el nombre de cada carpeta: se muestra con las etiquetas que tiene, para reconocer la de la marca.
  const folders = new Map<string, { folder_id: string; labels: { id: string; name: string; color?: string }[] }>()
  for (const l of labels) {
    const f = l.folder_id ?? 'sin_carpeta'
    if (!folders.has(f)) folders.set(f, { folder_id: f, labels: [] })
    folders.get(f)!.labels.push({ id: l.id, name: l.name, color: l.color })
  }
  return json({ current: settings, folders: [...folders.values()] })
}

export async function chatRadarSetLabel(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const id = typeof body.label_id === 'string' ? body.label_id.trim() : ''
  if (id && !/^la_[A-Za-z0-9]{1,64}$/.test(id)) throw bad('invalid_label')
  let name: string | null = null
  if (id) {
    const labels = await listLabels()
    if ('error' in labels) throw new ApiError(502, 'superchat_failed')
    const found = labels.find((l) => l.id === id)
    if (!found) throw bad('label_not_found')
    name = found.name
  }
  return json(await userRpc(session.token, 'chat_radar_set_label', { p_label: id || null, p_name: name }))
}
