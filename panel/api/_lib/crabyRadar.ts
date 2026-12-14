import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema'
import { userRpc } from './admin/supabase.js'
import { day, need, type CrabyCtx } from './craby.js'
import { RADAR_PLACE } from './chatRadar.js'

/**
 * Copiloto · RADAR DE CHATS: de todos los chats de WhatsApp de la línea, los clientes que todavía pueden comprar — los que dejamos sin
 * responder, los que nos dejaron en visto, los que están en el destino y los que llegan pronto — ordenados por prioridad. Los que ya se
 * fueron, compraron o no tienen interés no salen. Lee lo que dejó listo la tarea del radar (api/_lib/chatRadar.ts) con la sesión de quien
 * pregunta: el asesor ve solo lo asignado a él en Superchat; el administrador, todo (también lo que no tiene asesor).
 */

type Row = Record<string, unknown>
export const RADAR_BUCKETS = ['todos', 'sin_responder', 'me_dejaron', 'en_la_isla', 'llegan'] as const
export type RadarBucket = (typeof RADAR_BUCKETS)[number]
export interface RadarList { counts: Record<string, number>; meta: { tracked?: number; last_scan?: string | null; pending_ai?: number }; today: string; rows: Row[] }

const str = (v: unknown, n = 120): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')
const INTENT: Record<string, string> = { alta: '🔥 intención alta', media: 'intención media', baja: 'intención baja' }

/** «hace 3 h», «hace 2 días». */
export function ago(iso: unknown, now = Date.now()): string {
  if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) return '—'
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `hace ${h} h`
  return `hace ${Math.round(h / 24)} días`
}

/** El celular para mostrar (+57 300 000 0000) y el enlace de WhatsApp. */
export const showPhone = (p10: unknown): string => (typeof p10 === 'string' && /^\d{10}$/.test(p10) ? `+57 ${p10.slice(0, 3)} ${p10.slice(3, 6)} ${p10.slice(6)}` : '')

/** Una línea por cliente, para Claude. */
export function radarLine(r: Row, now = Date.now()): string {
  const who = str(r.name, 60) || showPhone(r.phone10) || 'Sin nombre'
  const tags = [
    r.unanswered ? `🔴 SIN RESPONDER: el cliente escribió ${ago(r.last_in_at, now)} y nadie le contestó` : '',
    r.ghosted ? `🟡 TE DEJÓ EN VISTO: le escribimos ${ago(r.last_out_at, now)} y no respondió` : '',
    r.island ? `🏝️ está en ${RADAR_PLACE.short} ahora` : '',
    r.arriving ? `✈️ llega ${day(r.arrival).split(' (')[0]}` : '',
  ].filter(Boolean)
  const dates = r.arrival ? `${day(r.arrival)}${r.departure ? ` → ${day(r.departure)}` : ''}` : 'sin fechas'
  return [
    `- id ${str(r.id, 40)} · ${who}${r.phone10 ? ` (${showPhone(r.phone10)})` : ''}${r.owner ? ` · asesor ${str(r.owner, 40)}` : ' · sin asesor'}`,
    `  ${tags.join(' · ')}`,
    `  ${INTENT[str(r.intent)] ?? 'sin clasificar aún'} · ${dates}${r.pax ? ` · ${r.pax} personas` : ''}${r.interest ? ` · le interesa: ${str(r.interest, 120)}` : ''}`,
    r.summary ? `  En qué quedó: ${str(r.summary, 240)}${r.objection ? ` · lo frena: ${str(r.objection, 120)}` : ''}` : '',
    r.next_step ? `  Siguiente paso sugerido: ${str(r.next_step, 160)}` : '',
    `  ${r.window_open ? 'Ventana de WhatsApp abierta (puede escribirle normal en Superchat)' : 'Ventana de 24 h cerrada: solo con plantilla'}${r.prospect_id ? ` · es potencial (prospect_id ${str(r.prospect_id, 40)}, ${str(r.prospect_status, 10)})` : ' · no es potencial todavía'}`,
  ].filter(Boolean).join('\n')
}

const LABEL: Record<RadarBucket, string> = {
  todos: 'clientes que pueden comprar',
  sin_responder: 'chats sin responder',
  me_dejaron: 'clientes que te dejaron en visto',
  en_la_isla: `clientes en ${RADAR_PLACE.short} ahora`,
  llegan: 'clientes que llegan pronto',
}

export function radarText(res: RadarList, bucket: RadarBucket, days: number, now = Date.now()): string {
  const c = res.counts ?? {}
  const head = `Radar de chats: ${c.todos ?? 0} pueden comprar · ${c.sin_responder ?? 0} sin responder · ${c.me_dejaron ?? 0} te dejaron en visto · ${c.en_la_isla ?? 0} en ${RADAR_PLACE.short} · ${c.llegan ?? 0} llegan en ${days} días.`
  const meta = res.meta ?? {}
  const fresh = meta.last_scan ? `Última lectura de Superchat ${ago(meta.last_scan, now)}${meta.pending_ai ? `; ${meta.pending_ai} chats aún sin clasificar con IA` : ''}.` : 'El radar todavía no ha leído Superchat (la tarea corre cada 15 minutos).'
  if (!res.rows?.length) return `${head}\n${fresh}\nNo hay ${LABEL[bucket]} en este momento.`
  return [head, fresh, `${LABEL[bucket][0]!.toUpperCase()}${LABEL[bucket].slice(1)} (${res.rows.length}, de más a menos prioritario):`, ...res.rows.map((r) => radarLine(r, now))].join('\n')
}

export function buildRadarTools(c: CrabyCtx) {
  const radar = betaTool({
    name: 'get_chat_radar',
    description:
      'RADAR DE CHATS: busca en TODOS los chats de WhatsApp de la línea los clientes que todavía pueden comprar, ordenados por prioridad. ' +
      'bucket: «sin_responder» (el cliente escribió de último y nadie le contestó: lo dejamos en visto), «me_dejaron» (le escribimos y no ' +
      `respondió, con interés), «en_la_isla» (está en ${RADAR_PLACE.short} hoy según lo que dijo), «llegan» (llega en los próximos «days» días) o «todos». ` +
      'Trae nombre, celular, asesor, intención, fechas, personas, en qué quedó, el siguiente paso, si la ventana de 24 h está abierta y si ya es potencial. ' +
      'Los que ya se fueron, compraron o no tienen interés no salen. Úsala para «¿a quién dejé en visto?», «¿quién no me ha contestado?», «¿quién llega esta semana?».',
    inputSchema: {
      type: 'object',
      properties: {
        bucket: { type: 'string', enum: [...RADAR_BUCKETS] },
        days: { type: 'integer', minimum: 1, maximum: 60, description: 'Para «llegan»: cuántos días hacia adelante (por defecto 7).' },
        hours: { type: 'integer', minimum: 0, maximum: 72, description: 'Para «sin_responder»: horas sin respuesta (por defecto 2).' },
        limit: { type: 'integer', minimum: 1, maximum: 40, description: 'Cuántos traer (por defecto 15).' },
      },
      additionalProperties: false,
    },
    run: (input) => c.run('get_chat_radar', input, async () => {
      const bucket = (input.bucket ?? 'todos') as RadarBucket
      need((RADAR_BUCKETS as readonly string[]).includes(bucket), 'bucket debe ser todos, sin_responder, me_dejaron, en_la_isla o llegan.')
      const days = typeof input.days === 'number' ? input.days : 7
      const res = await userRpc<RadarList>(c.session.token, 'chat_radar_list', { p_bucket: bucket, p_days: days, p_hours: typeof input.hours === 'number' ? input.hours : 2, p_limit: typeof input.limit === 'number' ? input.limit : 15 })
      for (const r of res.rows ?? []) {
        const id = str(r.id, 40)
        c.card({
          kind: 'chat',
          id,
          title: str(r.name, 60) || showPhone(r.phone10) || 'Sin nombre',
          subtitle: [r.unanswered ? 'Sin responder' : r.ghosted ? 'Te dejó en visto' : r.island ? `En ${RADAR_PLACE.short}` : r.arriving ? `Llega ${day(r.arrival).split(' (')[0]}` : '', str(r.interest, 40)].filter(Boolean).join(' · '),
          badge: r.intent === 'alta' ? 'Alta' : undefined,
          tone: r.unanswered ? 'danger' : r.intent === 'alta' ? 'warn' : 'info',
          href: `#/admin/radar/${id}`,
        })
      }
      return radarText(res, bucket, days)
    }),
  })
  return [radar]
}

/** Para el resumen de la mañana (Telegram / WhatsApp): las cifras del radar de quien lo recibe, o null si no se pudo leer. */
export async function radarCounts(token: string): Promise<{ counts: Record<string, number>; top: Row[] } | null> {
  try {
    const res = await userRpc<RadarList>(token, 'chat_radar_list', { p_bucket: 'todos', p_days: 7, p_hours: 2, p_limit: 3 })
    return { counts: res.counts ?? {}, top: res.rows ?? [] }
  } catch {
    return null
  }
}
