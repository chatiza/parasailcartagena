import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema'
import { addDaysISO } from '../../src/lib/dates.js'
import { renderTemplate } from '../../src/lib/campaigns.js'
import { ApiError, json } from './http.js'
import { isIsoDate, isUuid } from './admin/lists.js'
import { prospectSend } from './admin/prospects.js'
import { templateViews, type TemplateView } from './admin/campaigns.js'
import { requireRole, type Session } from './admin/session.js'
import { serviceFetch, userRest, userRpc } from './admin/supabase.js'
import { money } from './aiAssist.js'
import { ToolInputError, day, need, type CrabyCtx } from './craby.js'
import { buildChangeTool, buildTaskTool, executeOp, type OpenLink } from './crabyOps.js'

/**
 * Cometa · Etapa 2: acciones con confirmación.
 *
 * Cometa PREPARA la acción con una herramienta `prepare_*` (valida los datos con la sesión de quien pregunta y la deja pendiente en la base:
 * craby_action_propose). El asesor la ve con un botón «Confirmar»; NADA se hace antes. Al confirmar, la base la toma una sola vez
 * (craby_action_claim) y aquí se ejecuta con las MISMAS funciones del panel y la misma sesión: los permisos, las reglas y la Auditoría de
 * siempre. El resultado lo anota el servidor (craby_action_finish) y es lo que ve el asesor: Cometa nunca dice que algo se hizo.
 */

export type ActionKind = 'prospect_followup' | 'prospect_reminder' | 'prospect_take' | 'prospect_lost' | 'prospect_assign' | 'quote_reminder' | 'quote_send' | 'prospect_template' | 'platform_op'

export interface ProposedAction {
  id: string
  kind: ActionKind
  summary: string
  details: string[]
  /** Texto del botón y si sale un mensaje al cliente (el panel lo pinta distinto). */
  confirm: string
  tone: 'normal' | 'send' | 'danger'
  expires_at: string
}

type Row = Record<string, unknown>
const s = (v: unknown, n = 80): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')

export const LOST_REASONS = { precio: 'Precio', fechas: 'Fechas', no_respondio: 'No respondió', otro_proveedor: 'Otro proveedor', cambio_plan: 'Cambió de plan', otro: 'Otro' } as const
const QNUM = (n: unknown) => `COT-${String(typeof n === 'number' ? n : Number(n) || 0).padStart(4, '0')}`

async function prospectOf(t: string, id: unknown): Promise<Row> {
  need(isUuid(id as string), 'prospect_id no es un id válido: búscalo con search_clients o get_today_agenda.')
  const { data } = await userRest<Row[]>(t, `prospects?id=eq.${id as string}&select=id,holder_name,holder_phone,wa_handle_id,status,owner_id,plan,plan_date,followup_date`)
  const p = data[0]
  if (!p) throw new ToolInputError('Ese potencial no existe o no está a la vista de esta persona.')
  return p
}

async function quoteOf(t: string, id: unknown): Promise<Row> {
  need(isUuid(id as string), 'quote_id no es un id válido: búscala con search_clients o get_today_agenda.')
  const { data } = await userRest<Row[]>(t, `quotes?id=eq.${id as string}&select=id,number,first_name,last_name,phone,wa_username,status,valid_until,total_cop,online_paid_cop,remind_expiry,sent_at`)
  const q = data[0]
  if (!q) throw new ToolInputError('Esa cotización no existe o no está a la vista de esta persona.')
  return q
}

/** Fecha de un seguimiento: de hoy a un año. */
function followupDate(c: CrabyCtx, v: unknown, field: string): string {
  need(typeof v === 'string' && isIsoDate(v), `${field} debe ser una fecha AAAA-MM-DD.`)
  need((v as string) >= c.today, `${field} no puede ser en el pasado (hoy es ${c.today}).`)
  need((v as string) <= addDaysISO(c.today, 366), `${field} puede ser hasta un año adelante.`)
  return v as string
}

const LABEL: Record<ActionKind, { confirm: string; tone: ProposedAction['tone'] }> = {
  prospect_followup: { confirm: 'Confirmar', tone: 'normal' },
  prospect_reminder: { confirm: 'Confirmar', tone: 'normal' },
  prospect_take: { confirm: 'Tomar', tone: 'normal' },
  prospect_lost: { confirm: 'Marcar perdido', tone: 'danger' },
  prospect_assign: { confirm: 'Asignar', tone: 'normal' },
  quote_reminder: { confirm: 'Confirmar', tone: 'normal' },
  quote_send: { confirm: 'Enviar por WhatsApp', tone: 'send' },
  prospect_template: { confirm: 'Enviar por WhatsApp', tone: 'send' },
  // Etapa 3: un cambio del panel (crabyOps.ts); cada operación trae su propio botón.
  platform_op: { confirm: 'Confirmar', tone: 'normal' },
}

/** La deja pendiente en la base (con la sesión de quien pregunta) y la suma a la respuesta. Devuelve lo que se le dice a Claude. */
async function propose(c: CrabyCtx, kind: ActionKind, target: string | null, params: Record<string, unknown>, summary: string, details: string[] = [],
  label: { confirm: string; tone: ProposedAction['tone'] } = LABEL[kind]): Promise<string> {
  const r = await userRpc<{ id: string; expires_at: string; reused: boolean }>(c.session.token, 'craby_action_propose', { p_kind: kind, p_target: target, p_params: params, p_summary: summary, p_channel: c.channel })
  const shown = details.filter(Boolean).slice(0, kind === 'platform_op' ? 12 : 6)
  if (!c.actions.some((a) => a.id === r.id)) c.actions.push({ id: r.id, kind, summary, details: shown, confirm: label.confirm, tone: label.tone, expires_at: r.expires_at })
  return `Acción PREPARADA, todavía NO hecha: ${summary}.${shown.length ? ` Detalle que ve en la tarjeta: ${shown.join(' · ')}.` : ''} ` +
    `La persona la ve con el botón «${label.confirm}» (vence en 15 minutos). Dile en una frase qué dejaste listo y que la confirme; no digas que ya se hizo.`
}

/** Las plantillas de WhatsApp que se pueden enviar (una consulta a Superchat por pregunta). */
async function templatesOf(c: CrabyCtx): Promise<TemplateView[]> {
  c.templates ??= templateViews().then((r) => {
    if (r.error && !r.templates.length) throw new ApiError(503, r.error)
    return r.templates.filter((t) => !t.blocker)
  })
  return c.templates
}

/** Las herramientas para preparar acciones (el administrador también puede reasignar potenciales). */
export function buildActionTools(c: CrabyCtx) {
  const t = c.session.token
  const admin = c.session.me.role === 'admin'

  const followup = betaTool({
    name: 'prepare_followup',
    description:
      'Prepara «ya le escribí»: registra que el asesor contactó a un POTENCIAL (con una nota opcional) y agenda el próximo seguimiento. ' +
      'Úsala cuando el asesor diga que ya le escribió o habló con el cliente.',
    inputSchema: {
      type: 'object',
      properties: {
        prospect_id: { type: 'string', description: 'Id del potencial (de search_clients o get_today_agenda).' },
        next_date: { type: 'string', description: 'Fecha del próximo seguimiento AAAA-MM-DD (hoy o después).' },
        note: { type: 'string', description: 'Nota corta de lo que se habló (opcional, hasta 300 caracteres).' },
      },
      required: ['prospect_id', 'next_date'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_followup', input, async () => {
      const p = await prospectOf(t, input.prospect_id)
      need(p.status === 'open', 'Ese potencial ya está cerrado (vendido o perdido).')
      const next = followupDate(c, input.next_date, 'next_date')
      const note = s(input.note, 300)
      return propose(c, 'prospect_followup', String(p.id), { next, ...(note ? { note } : {}) },
        `Registrar seguimiento de ${s(p.holder_name, 60) || 'el potencial'} y agendar el próximo para el ${day(next).split(' (')[0]}`,
        [note ? `Nota: «${note}»` : '', p.plan ? `Le interesa: ${s(p.plan, 80)}` : ''])
    }),
  })

  const reminder = betaTool({
    name: 'prepare_schedule_followup',
    description:
      'Prepara agendar (o mover) la fecha del próximo seguimiento de un POTENCIAL, sin registrar contacto. Con auto_whatsapp=true, ese día ' +
      'el sistema le envía solo el recordatorio por WhatsApp (plantilla de recordatorio). La fecha no puede ser después de su experiencia.',
    inputSchema: {
      type: 'object',
      properties: {
        prospect_id: { type: 'string', description: 'Id del potencial.' },
        date: { type: 'string', description: 'Fecha AAAA-MM-DD (hoy o después).' },
        auto_whatsapp: { type: 'boolean', description: 'true: ese día se le envía el recordatorio por WhatsApp solo. Por defecto false.' },
      },
      required: ['prospect_id', 'date'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_schedule_followup', input, async () => {
      const p = await prospectOf(t, input.prospect_id)
      need(p.status === 'open', 'Ese potencial ya está cerrado (vendido o perdido).')
      const date = followupDate(c, input.date, 'date')
      need(!(typeof p.plan_date === 'string' && date > p.plan_date), `El seguimiento es antes de la experiencia, que es el ${day(p.plan_date)}.`)
      const auto = input.auto_whatsapp === true
      const who = s(p.holder_name, 60) || 'el potencial'
      return propose(c, 'prospect_reminder', String(p.id), { date, auto },
        auto ? `Programar el recordatorio automático por WhatsApp a ${who} para el ${day(date).split(' (')[0]}` : `Agendar el seguimiento de ${who} para el ${day(date).split(' (')[0]}`,
        [p.followup_date ? `Hoy está agendado para el ${day(p.followup_date).split(' (')[0]}` : 'No tenía seguimiento agendado'])
    }),
  })

  const take = betaTool({
    name: 'prepare_take_prospect',
    description: 'Prepara «Tomar»: un POTENCIAL abierto que nadie tiene a cargo pasa a ser de quien pregunta.',
    inputSchema: { type: 'object', properties: { prospect_id: { type: 'string', description: 'Id del potencial.' } }, required: ['prospect_id'], additionalProperties: false },
    run: (input) => c.run('prepare_take_prospect', input, async () => {
      const p = await prospectOf(t, input.prospect_id)
      need(p.status === 'open', 'Ese potencial ya está cerrado.')
      need(!p.owner_id, p.owner_id === c.session.me.id ? 'Ese potencial ya es tuyo.' : 'Ese potencial ya lo tiene otra persona (solo el administrador lo reasigna).')
      return propose(c, 'prospect_take', String(p.id), {}, `Tomar a ${s(p.holder_name, 60) || 'el potencial'}: queda a tu cargo`, [p.plan ? `Le interesa: ${s(p.plan, 80)}` : ''])
    }),
  })

  const lost = betaTool({
    name: 'prepare_mark_lost',
    description: 'Prepara marcar un POTENCIAL como perdido, con el motivo. Solo si el asesor lo pide.',
    inputSchema: {
      type: 'object',
      properties: {
        prospect_id: { type: 'string', description: 'Id del potencial.' },
        reason: { type: 'string', enum: Object.keys(LOST_REASONS) as (keyof typeof LOST_REASONS)[], description: 'Motivo.' },
        note: { type: 'string', description: 'Detalle (obligatorio si el motivo es «otro»).' },
      },
      required: ['prospect_id', 'reason'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_mark_lost', input, async () => {
      const p = await prospectOf(t, input.prospect_id)
      need(p.status === 'open', 'Ese potencial ya está cerrado.')
      need(Object.hasOwn(LOST_REASONS, input.reason), 'reason no es un motivo válido.')
      const note = s(input.note, 300)
      need(input.reason !== 'otro' || note.length >= 3, 'Con el motivo «otro» hace falta una nota.')
      return propose(c, 'prospect_lost', String(p.id), { reason: input.reason, ...(note ? { note } : {}) },
        `Marcar a ${s(p.holder_name, 60) || 'el potencial'} como perdido (${LOST_REASONS[input.reason as keyof typeof LOST_REASONS]})`, [note ? `Nota: «${note}»` : ''])
    }),
  })

  const assign = betaTool({
    name: 'prepare_assign_prospect',
    description: 'Solo el administrador: prepara reasignar un POTENCIAL a otra persona del equipo comercial (por su nombre).',
    inputSchema: {
      type: 'object',
      properties: {
        prospect_id: { type: 'string', description: 'Id del potencial.' },
        advisor_name: { type: 'string', description: 'Nombre de la persona del equipo (o parte del nombre).' },
      },
      required: ['prospect_id', 'advisor_name'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_assign_prospect', input, async () => {
      const p = await prospectOf(t, input.prospect_id)
      need(p.status === 'open', 'Ese potencial ya está cerrado.')
      const team = await userRpc<{ id: string; name: string }[]>(t, 'crm_team')
      const plain = (x: string) => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
      const q = plain(s(input.advisor_name, 60))
      need(q.length >= 2, 'Escribe el nombre de la persona.')
      const hits = team.filter((m) => plain(m.name).includes(q))
      need(hits.length === 1, hits.length ? `Hay varias personas con ese nombre: ${hits.map((h) => h.name).join(', ')}. ¿Cuál?` : `No hay nadie del equipo con ese nombre. El equipo: ${team.map((m) => m.name).join(', ')}.`)
      return propose(c, 'prospect_assign', String(p.id), { owner: hits[0]!.id, owner_name: hits[0]!.name },
        `Asignar a ${s(p.holder_name, 60) || 'el potencial'} a ${hits[0]!.name}`)
    }),
  })

  const quoteReminder = betaTool({
    name: 'prepare_quote_reminder',
    description: 'Prepara activar o quitar el recordatorio de vencimiento de una COTIZACIÓN abierta (el aviso al cliente antes de que venza).',
    inputSchema: {
      type: 'object',
      properties: { quote_id: { type: 'string', description: 'Id de la cotización.' }, on: { type: 'boolean', description: 'true activar, false quitar.' } },
      required: ['quote_id', 'on'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_quote_reminder', input, async () => {
      const q = await quoteOf(t, input.quote_id)
      need(q.status === 'open', 'Esa cotización ya no está abierta.')
      need(!!q.remind_expiry !== input.on, input.on ? 'Esa cotización ya tiene el recordatorio activado.' : 'Esa cotización no tiene el recordatorio activado.')
      const who = `${s(q.first_name, 40)} ${s(q.last_name, 40)}`.trim()
      return propose(c, 'quote_reminder', String(q.id), { on: input.on },
        `${input.on ? 'Activar' : 'Quitar'} el recordatorio de vencimiento de la ${QNUM(q.number)}${who ? ` (${who})` : ''}`, [`Vence el ${day(q.valid_until).split(' (')[0]}`])
    }),
  })

  const sendQuote = betaTool({
    name: 'prepare_send_quote',
    description:
      'Prepara enviar una COTIZACIÓN abierta al cliente por WhatsApp (4 mensajes: la propuesta con el enlace, el PDF, el valor y los botones para elegir cómo pagar). ' +
      'WhatsApp solo deja enviarla si el cliente escribió en las últimas 24 horas.',
    inputSchema: { type: 'object', properties: { quote_id: { type: 'string', description: 'Id de la cotización.' } }, required: ['quote_id'], additionalProperties: false },
    run: (input) => c.run('prepare_send_quote', input, async () => {
      const q = await quoteOf(t, input.quote_id)
      need(q.status === 'open', 'Esa cotización ya no está abierta.')
      need(q.online_paid_cop === null || q.online_paid_cop === undefined, 'Esa cotización ya se pagó en línea: hay que convertirla en venta, no reenviarla.')
      need(typeof q.valid_until === 'string' && q.valid_until >= c.today, 'Esa cotización está vencida: hay que reabrirla con otra fecha antes de enviarla.')
      need(!!(q.phone || q.wa_username), 'La cotización no tiene celular ni usuario de WhatsApp.')
      const who = `${s(q.first_name, 40)} ${s(q.last_name, 40)}`.trim() || 'el cliente'
      return propose(c, 'quote_send', String(q.id), {}, `Enviar por WhatsApp la ${QNUM(q.number)} a ${who} (${money(Number(q.total_cop) || 0)})`, [
        'Salen 4 mensajes: la propuesta con el enlace, el PDF, el valor y los botones para elegir cómo pagar.',
        q.sent_at ? `Ya se le había enviado el ${day(q.sent_at).split(' (')[0]}.` : '',
      ])
    }),
  })

  const templates = betaTool({
    name: 'get_whatsapp_templates',
    description: 'Las plantillas de WhatsApp aprobadas que se pueden enviar a un potencial, con su texto y sus variables {{1}}, {{2}}…',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (input) => c.run('get_whatsapp_templates', input, async () => {
      const list = await templatesOf(c)
      if (!list.length) return 'No hay plantillas aprobadas para enviar.'
      return list.slice(0, 15).map((tp) => `- id ${tp.id} · «${tp.name}» · ${tp.positions.total} variables${tp.variables.length ? ` (${tp.variables.map((v) => `{{${v.position}}} ${s(v.display_name, 30) || ''}`.trim()).join(', ')})` : ''}\n  Texto: ${s(tp.body, 400)}`).join('\n')
    }),
  })

  const sendTemplate = betaTool({
    name: 'prepare_send_template',
    description:
      'Prepara enviar una plantilla de WhatsApp aprobada a un POTENCIAL (sirve aunque hayan pasado más de 24 horas). Llena las variables con ' +
      'datos reales del cliente, en orden. Consulta antes get_whatsapp_templates.',
    inputSchema: {
      type: 'object',
      properties: {
        prospect_id: { type: 'string', description: 'Id del potencial.' },
        template_id: { type: 'string', description: 'Id de la plantilla (de get_whatsapp_templates).' },
        variables: { type: 'array', items: { type: 'string' }, description: 'El valor de cada variable en orden ({{1}}, {{2}}…).' },
      },
      required: ['prospect_id', 'template_id', 'variables'],
      additionalProperties: false,
    },
    run: (input) => c.run('prepare_send_template', input, async () => {
      const p = await prospectOf(t, input.prospect_id)
      need(p.status === 'open', 'Ese potencial ya está cerrado.')
      need(!!(p.holder_phone || p.wa_handle_id), 'Ese potencial no tiene celular ni chat de WhatsApp.')
      const tp = (await templatesOf(c)).find((x) => x.id === input.template_id)
      need(tp, 'Esa plantilla no existe o no está aprobada: consulta get_whatsapp_templates.')
      const values = (Array.isArray(input.variables) ? input.variables : []).map((v) => s(v, 200))
      need(values.length === tp!.positions.total, `La plantilla lleva ${tp!.positions.total} variables y mandaste ${values.length}.`)
      need(values.every(Boolean), 'Todas las variables necesitan un valor.')
      const text = renderTemplate(tp!.body, values)
      return propose(c, 'prospect_template', String(p.id), { template_id: tp!.id, variables: values },
        `Enviar la plantilla «${s(tp!.name, 60)}» por WhatsApp a ${s(p.holder_name, 60) || 'el potencial'}`, [`Mensaje: «${s(text, 500)}»`])
    }),
  })

  return [followup, reminder, take, lost, ...(admin ? [assign] : []), quoteReminder, sendQuote, templates, sendTemplate, buildChangeTool(c, propose), buildTaskTool(c)]
}

/* ============================== Confirmar y cancelar ============================== */

export interface Claimed { id: string; kind: ActionKind; target_id: string | null; params: Record<string, unknown>; summary: string }
/** El resultado: el texto del panel, el envío de una cotización que sigue en su ficha, o el registro nuevo para abrirlo. */
export interface Outcome { message: string; handoff?: { kind: 'quote_send'; quote_id: string }; open?: OpenLink }

/** Ejecuta la acción con las funciones del panel y la sesión de quien confirma (los permisos y las reglas de siempre). */
async function execute(session: Session, a: Claimed): Promise<Outcome> {
  const t = session.token
  const p = a.params
  if (a.kind === 'platform_op') return executeOp(session, p)
  if (!a.target_id) throw new ApiError(400, 'invalid_data')
  const target = a.target_id
  switch (a.kind) {
    case 'prospect_followup':
      await userRpc(t, 'prospect_followup', { p_id: target, p_next: p.next, p_note: typeof p.note === 'string' ? p.note : null })
      return { message: `Seguimiento registrado. El próximo quedó para el ${day(p.next).split(' (')[0]}.` }
    case 'prospect_reminder':
      await userRpc(t, 'set_prospect_reminder', { p_id: target, p_date: p.date, p_auto: p.auto === true })
      return { message: p.auto === true ? `Recordatorio automático programado para el ${day(p.date).split(' (')[0]}.` : `Seguimiento agendado para el ${day(p.date).split(' (')[0]}.` }
    case 'prospect_take':
      await userRpc(t, 'take_prospect', { p_id: target })
      return { message: 'Listo: el potencial quedó a tu cargo.' }
    case 'prospect_lost':
      await userRpc(t, 'mark_prospect_lost', { p_id: target, p_reason: p.reason, ...(typeof p.note === 'string' ? { p_note: p.note } : {}) })
      return { message: 'El potencial quedó como perdido.' }
    case 'prospect_assign':
      await userRpc(t, 'assign_prospect', { p_id: target, p_owner: p.owner })
      return { message: `Listo: ahora lo tiene ${typeof p.owner_name === 'string' ? p.owner_name : 'esa persona'}.` }
    case 'quote_reminder':
      await userRpc(t, 'set_quote_expiry_reminder', { p_id: target, p_on: p.on === true })
      return { message: p.on === true ? 'Recordatorio de vencimiento activado.' : 'Recordatorio de vencimiento quitado.' }
    case 'quote_send': {
      // El envío son 4 mensajes con su avance en pantalla: se revisa que se pueda y el panel lo arranca con el envío de siempre.
      const { data } = await userRest<Row[]>(t, `quotes?id=eq.${target}&select=status,online_paid_cop,valid_until`)
      const q = data[0]
      if (!q) throw new ApiError(404, 'not_found')
      if (q.status !== 'open') throw new ApiError(409, 'quote_closed')
      if (q.online_paid_cop !== null && q.online_paid_cop !== undefined) throw new ApiError(409, 'quote_paid_online')
      return { message: 'Envío iniciado: sigue su avance en la cotización.', handoff: { kind: 'quote_send', quote_id: target } }
    }
    case 'prospect_template': {
      const r = (await (await prospectSend(session, target, { template_id: p.template_id, variables: p.variables })).json()) as { ok: boolean; reason: string | null }
      // El detalle de Superchat queda en la bitácora de integraciones (prospectSend); al asesor, en palabras.
      if (!r.ok) throw new ApiError(502, r.reason === 'superchat_not_configured' ? 'superchat_not_configured' : 'wa_not_sent')
      return { message: 'Plantilla enviada por WhatsApp (Superchat la aceptó).' }
    }
  }
}

const finish = (id: string, ok: boolean, result: Outcome | null, error: string | null) =>
  serviceFetch('/rest/v1/rpc/craby_action_finish', { method: 'POST', body: JSON.stringify({ p_id: id, p_ok: ok, p_result: result, p_error: error }) }).catch(() => undefined)

/**
 * Confirmar una acción (panel o Telegram): la base la toma una sola vez (solo quien la preparó, sin vencer), se ejecuta con la sesión de
 * quien confirma (permisos y reglas de AHORA, no de cuando se preparó) y se anota el resultado. Si falla, lanza el error y queda anotada
 * como fallida.
 */
export async function confirmAction(session: Session, id: string): Promise<{ action: Claimed; outcome: Outcome }> {
  requireRole(session, 'admin', 'advisor')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const a = await userRpc<Claimed>(session.token, 'craby_action_claim', { p_id: id })
  try {
    const out = await execute(session, a)
    await finish(a.id, true, out, null)
    return { action: a, outcome: out }
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(502, 'action_failed')
    if (!(e instanceof ApiError)) console.error('[craby] la acción falló', a.kind, e instanceof Error ? e.message : e)
    await finish(a.id, false, null, err.code)
    throw err
  }
}

export async function cancelAction(session: Session, id: string): Promise<void> {
  requireRole(session, 'admin', 'advisor')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  await userRpc(session.token, 'craby_action_cancel', { p_id: id })
}

/** POST /api/admin/craby/actions/:id/confirm · el asesor confirma en el panel. Si falla, responde el error (con su texto en el panel). */
export async function crabyActionConfirm(session: Session, id: string): Promise<Response> {
  const { outcome } = await confirmAction(session, id)
  return json({ status: 'done', ...outcome })
}

/** POST /api/admin/craby/actions/:id/cancel */
export async function crabyActionCancel(session: Session, id: string): Promise<Response> {
  await cancelAction(session, id)
  return json({ status: 'cancelled' })
}

/** GET /api/admin/craby/actions · las últimas acciones de Cometa y las cuentas del mes (administrador). */
export async function crabyActionsRecent(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  return json(await userRpc<unknown>(session.token, 'craby_actions_recent', { p_limit: 30 }))
}
