import { json } from '../http.js'
import { requireRole, type Session } from './session.js'
import { userRpc } from './supabase.js'

/**
 * Tareas del equipo comercial (Resumen → Hoy): las mías o, para el administrador, las de todo el equipo. Crear, marcar hechas y borrar va
 * por la lista permitida del panel (`rpc/craby_task_*`); Copiloto las prepara con su botón «Confirmar». La base decide quién ve y hace qué.
 */
export async function tasksList(session: Session, p: URLSearchParams): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  const scope = p.get('scope') === 'team' ? 'team' : 'mine'
  return json(await userRpc<unknown>(session.token, 'craby_tasks_list', { p_scope: scope, p_include_done: p.get('done') === '1' }))
}
