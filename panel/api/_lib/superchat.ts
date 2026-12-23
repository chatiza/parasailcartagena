import { env } from './env.js'

const API = 'https://api.superchat.com/v1.0'

export interface SendResult {
  ok: boolean
  /** Motivo si no se envió (configuración incompleta o respuesta de error de Superchat). */
  reason?: string
  /** Código HTTP de Superchat y un fragmento de su respuesta (id del mensaje o motivo del rechazo), para diagnóstico. */
  status?: number
  detail?: string
  /** Conversación de Superchat a la que quedó el mensaje (`cv_…`), para moverla de buzón o etiquetarla. */
  conversationId?: string
  /** Identificador del mensaje en Superchat (`mr_…`), para trazar cada envío. */
  messageId?: string
}

/** "+57 3001234567" → "+573001234567" (formato E.164 que exige Superchat). `null` si no parece un número válido. */
export function toE164(phone: string): string | null {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null
}

/**
 * POST /messages: un mensaje a un contacto por el canal de WhatsApp. Devuelve si Superchat lo aceptó, con su id y su conversación.
 * Nunca lanza: un fallo de WhatsApp no debe afectar al pago, al webhook ni al panel.
 *
 * `to` es el celular (`+57…`) o, si el cliente solo dejó su usuario de WhatsApp, su chat `ch_…`. Superchat NO acepta el `ch_…` como
 * destino (responde 400 «El identificador To no es un teléfono, email o contact_id válido»): a ese cliente se le escribe a su contacto
 * (`ct_…`), y Superchat lo entrega por su usuario. Sin contacto conocido: `no_whatsapp_chat`, sin llamar a Superchat.
 */
async function postMessage(to: string, content: Record<string, unknown>, what: string): Promise<SendResult> {
  const key = env.superchatApiKey()
  const channelId = env.superchatChannelId()
  if (!key || !channelId) return { ok: false, reason: 'superchat_not_configured' }
  const identifier = to.startsWith('ch_') ? await contactOfHandle(to).catch(() => null) : to
  if (!identifier) return { ok: false, reason: 'no_whatsapp_chat' }
  try {
    const res = await fetch(`${API}/messages`, {
      method: 'POST',
      headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
      body: JSON.stringify({ to: [{ identifier }], from: { channel_id: channelId }, content }),
      signal: AbortSignal.timeout(15_000),
    })
    const text = await res.text().catch(() => '')
    const detail = text.slice(0, 400)
    if (!res.ok) {
      console.error('[superchat] envío rechazado', res.status, what, detail)
      return { ok: false, reason: `http_${res.status}`, status: res.status, detail }
    }
    let conversationId: string | undefined
    let messageId: string | undefined
    let msgStatus: string | undefined
    try {
      const body = JSON.parse(text) as { conversation_id?: unknown; id?: unknown; status?: unknown }
      if (typeof body.conversation_id === 'string' && body.conversation_id) conversationId = body.conversation_id
      if (typeof body.id === 'string' && body.id) messageId = body.id
      if (typeof body.status === 'string') msgStatus = body.status
    } catch {
      /* respuesta sin JSON: se envió, pero no se puede mover la conversación */
    }
    const ids = { ...(conversationId ? { conversationId } : {}), ...(messageId ? { messageId } : {}) }
    // Superchat responde 200 aunque el mensaje ya haya fallado («sending_failed»: p. ej. la plantilla no existe o WhatsApp lo rechazó).
    // Eso NO es un envío: se devuelve como fallo para que la bitácora diga «NO enviado» y lo que se reintenta se reintente.
    if (msgStatus && /fail/i.test(msgStatus)) {
      console.error('[superchat] mensaje fallido', msgStatus, what, detail)
      return { ok: false, reason: msgStatus, status: res.status, detail, ...ids }
    }
    return { ok: true, status: res.status, detail, ...ids }
  } catch (e) {
    console.error('[superchat] envío fallido', e)
    return { ok: false, reason: 'network_error' }
  }
}

/**
 * Envía una plantilla de WhatsApp (categoría Utilidad) con Superchat.
 * `variables` van en el orden de las posiciones de la plantilla: 1…n (cuerpo) y, si la plantilla tiene un botón de enlace
 * dinámico, el valor de ese botón en la posición siguiente.
 * Nunca lanza: un fallo de WhatsApp no debe afectar al pago ni al webhook.
 */
export async function sendTemplate(input: { to: string; templateId: string | undefined; variables: string[]; fileId?: string }): Promise<SendResult> {
  if (!env.superchatApiKey() || !env.superchatChannelId()) return { ok: false, reason: 'superchat_not_configured' }
  if (!input.templateId) return { ok: false, reason: 'template_not_configured' }
  return postMessage(input.to, {
    type: 'whats_app_template',
    template_id: input.templateId,
    variables: input.variables.map((value, i) => ({ position: i + 1, value })),
    // Plantilla con encabezado de documento (PDF): el archivo se sube antes con `uploadFile` y aquí va su id.
    ...(input.fileId ? { file: { id: input.fileId } } : {}),
  }, input.templateId)
}

/**
 * Mensaje LIBRE (sin plantilla) en la conversación con el cliente: un texto o un archivo subido antes con `uploadFile`.
 * Regla de WhatsApp: solo llega si el cliente escribió en las últimas 24 h (la conversación está abierta). Fuera de esa ventana Superchat
 * lo acepta pero WhatsApp lo rechaza después (el mensaje pasa a «sending_failed»): por eso quien envía revisa luego con `messageStatus`.
 */
export const sendText = (to: string, body: string): Promise<SendResult> => postMessage(to, { type: 'text', body }, 'texto')
export const sendMedia = (to: string, fileId: string): Promise<SendResult> => postMessage(to, { type: 'media', file_id: fileId }, 'archivo')

/** Espera entre consultas del estado de un mensaje (las pruebas la ponen en 0). */
export const DELIVERY_POLL = { ms: 1_000 }

/**
 * Espera a que WhatsApp confirme un mensaje (sent, received o read) antes de mandar el siguiente: una imagen tarda más en subir que un
 * texto y, sin esperar, el texto que va después le gana. Como mucho `maxMs`; si no confirma, sigue igual (nunca se queda sin enviar).
 */
export async function waitSent(messageId: string | undefined, maxMs: number): Promise<void> {
  if (!messageId) return
  const until = Date.now() + maxMs
  for (;;) {
    await new Promise((r) => setTimeout(r, DELIVERY_POLL.ms))
    const s = await messageStatus(messageId)
    if ('status' in s && /^(sent|received|read)$|fail/i.test(s.status)) return
    if (Date.now() >= until) return
  }
}

/**
 * Estado de un mensaje enviado (GET /messages/:id): processed, sent, received, read o sending_failed, y su conversación (`cv_…`).
 * Nunca lanza.
 */
export async function messageStatus(messageId: string): Promise<{ status: string; conversationId?: string } | { error: string }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}/messages/${encodeURIComponent(messageId)}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return { error: `http_${res.status}` }
    const body = (await res.json().catch(() => ({}))) as { status?: unknown; conversation_id?: unknown }
    if (typeof body.status !== 'string') return { error: 'bad_response' }
    return { status: body.status, ...(typeof body.conversation_id === 'string' && body.conversation_id ? { conversationId: body.conversation_id } : {}) }
  } catch {
    return { error: 'network_error' }
  }
}

/**
 * Sube un archivo a Superchat (POST /files, multipart con el campo «file») para usarlo como encabezado de una plantilla.
 * Devuelve el id (`fi_…`) o el motivo del fallo. Nunca lanza.
 */
export async function uploadFile(input: { bytes: Uint8Array; filename: string; mimeType: string }): Promise<{ ok: true; id: string } | { ok: false; reason: string; status?: number; detail?: string }> {
  const key = env.superchatApiKey()
  if (!key) return { ok: false, reason: 'superchat_not_configured' }
  try {
    const form = new FormData()
    form.append('file', new Blob([input.bytes as BlobPart], { type: input.mimeType }), input.filename)
    const res = await fetch(`${API}/files`, { method: 'POST', headers: { 'X-API-KEY': key }, body: form, signal: AbortSignal.timeout(30_000) })
    const text = await res.text().catch(() => '')
    if (!res.ok) {
      console.error('[superchat] archivo rechazado', res.status, text.slice(0, 300))
      return { ok: false, reason: `http_${res.status}`, status: res.status, detail: text.slice(0, 300) }
    }
    const id = (JSON.parse(text) as { id?: unknown }).id
    return typeof id === 'string' && id ? { ok: true, id } : { ok: false, reason: 'bad_response' }
  } catch (e) {
    console.error('[superchat] subida de archivo fallida', e)
    return { ok: false, reason: 'network_error' }
  }
}

/**
 * Mueve una conversación a otro buzón (inbox), le AGREGA etiquetas sin quitar las demás, le QUITA las de `removeLabelIds` (p. ej. al
 * confirmarse la venta sale «Cotizacion») y, si se pide, la asigna a un usuario de Superchat (`assignUserId`: reemplaza al asignado anterior).
 * Superchat no documenta si `labels` del PATCH reemplaza o suma, así que primero se leen las actuales y se envía la lista completa.
 * Nunca lanza: si falla, el mensaje ya se envió y solo queda en el buzón original.
 */
export async function routeConversation(input: { conversationId: string; inboxId?: string; addLabelIds?: string[]; removeLabelIds?: string[]; assignUserId?: string }): Promise<SendResult> {
  const key = env.superchatApiKey()
  if (!key) return { ok: false, reason: 'superchat_not_configured' }
  const addLabels = [...new Set((input.addLabelIds ?? []).filter(Boolean))]
  // Lo que se agrega gana: una etiqueta pedida en las dos listas se queda.
  const removeLabels = new Set((input.removeLabelIds ?? []).filter((l) => l && !addLabels.includes(l)))
  if (!input.inboxId && addLabels.length === 0 && removeLabels.size === 0 && !input.assignUserId) return { ok: false, reason: 'nothing_to_do' }
  const url = `${API}/conversations/${encodeURIComponent(input.conversationId)}`
  try {
    const patch: { inbox_id?: string; labels?: string[]; assigned_users?: string[] } = {}
    if (input.inboxId) patch.inbox_id = input.inboxId
    if (input.assignUserId) patch.assigned_users = [input.assignUserId]
    if (addLabels.length > 0 || removeLabels.size > 0) {
      const cur = await fetch(url, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
      if (!cur.ok) {
        const detail = (await cur.text().catch(() => '')).slice(0, 400)
        console.error('[superchat] no se pudo leer la conversación', cur.status, detail)
        return { ok: false, reason: `read_http_${cur.status}`, status: cur.status, detail }
      }
      const existing = (((await cur.json().catch(() => ({}))) as { labels?: { id?: string }[] }).labels ?? []).flatMap((l) => (l.id ? [l.id] : []))
      const next = [...new Set([...existing.filter((l) => !removeLabels.has(l)), ...addLabels])]
      // Ya está como se pide (nada que agregar ni quitar): no se reescriben sus etiquetas.
      if (next.length !== existing.length || next.some((l) => !existing.includes(l))) patch.labels = next
      else if (!input.inboxId && !input.assignUserId) return { ok: true, reason: 'unchanged' }
    }
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(15_000),
    })
    const detail = (await res.text().catch(() => '')).slice(0, 400)
    if (!res.ok) {
      console.error('[superchat] no se pudo mover/etiquetar la conversación', res.status, detail)
      return { ok: false, reason: `http_${res.status}`, status: res.status, detail }
    }
    return { ok: true, status: res.status, detail }
  } catch (e) {
    console.error('[superchat] mover conversación falló', e)
    return { ok: false, reason: 'network_error' }
  }
}

/* ---------- Radar de chats: «Ya no importa» cierra la conversación ---------- */

export interface SuperchatLabel { id: string; name: string; color?: string; folder_id?: string }

/** Todas las etiquetas del workspace (todas las marcas; cada una tiene su carpeta `folder_id`). Solo lectura. */
export async function listLabels(): Promise<SuperchatLabel[] | ScFail> {
  const out: SuperchatLabel[] = []
  let after: string | null = null
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ limit: '100' })
    if (after) q.set('after', after)
    const page = await scGet<Page<SuperchatLabel>>(`/labels?${q}`)
    if ('error' in page) return page
    for (const l of page.results ?? []) if (typeof l.id === 'string' && /^la_[A-Za-z0-9]{1,64}$/.test(l.id)) out.push({ id: l.id, name: String(l.name ?? '').slice(0, 80), color: l.color, folder_id: l.folder_id })
    after = page.pagination?.next_cursor ?? null
    if (!after) break
  }
  return out
}

export interface CloseResult {
  /** La conversación quedó cerrada («done») en Superchat. */
  closed: boolean
  /** Las etiquetas que tiene DESPUÉS (leídas de nuevo): deberían ser solo la de «No compró», o ninguna. */
  labels: string[]
  /** Si algo falló: el código (sin textos de Superchat ni la llave). */
  error?: string
  /** Canal de la conversación (para comprobar que es de la marca). */
  channel?: string
}

/**
 * Cierra una conversación en la bandeja de Superchat y le deja SOLO las etiquetas `labels` (vacío = sin etiquetas): PATCH con
 * `status: done` y la lista completa de etiquetas. Después la vuelve a leer para comprobar cómo quedó (la API no documenta si `labels`
 * reemplaza o suma: lo que se informa es lo que se leyó, no lo que se pidió). `onlyChannels`: si la conversación es de otro canal (el
 * workspace es compartido con otras marcas), no se toca. Nunca lanza.
 */
export async function closeConversation(conversationId: string, labels: string[], onlyChannels: string[] = []): Promise<CloseResult> {
  const key = env.superchatApiKey()
  if (!key) return { closed: false, labels: [], error: 'superchat_not_configured' }
  if (!/^cv_[A-Za-z0-9]{1,64}$/.test(conversationId)) return { closed: false, labels: [], error: 'invalid_conversation' }
  const ids = (c: SuperchatConversation) => (c.labels ?? []).flatMap((l) => (typeof l.id === 'string' ? [l.id] : []))
  const before = await scGet<SuperchatConversation>(`/conversations/${encodeURIComponent(conversationId)}`, 15_000)
  if ('error' in before) return { closed: false, labels: [], error: before.error }
  const channel = before.channel?.id
  if (onlyChannels.length && channel && !onlyChannels.includes(channel)) return { closed: false, labels: ids(before), error: 'other_channel', channel }
  try {
    const res = await fetch(`${API}/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'done', labels: [...new Set(labels.filter(Boolean))] }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      console.error('[superchat] no se pudo cerrar la conversación', res.status, (await res.text().catch(() => '')).slice(0, 400))
      return { closed: false, labels: ids(before), error: `http_${res.status}`, channel }
    }
  } catch {
    return { closed: false, labels: ids(before), error: 'network_error', channel }
  }
  const after = await scGet<SuperchatConversation>(`/conversations/${encodeURIComponent(conversationId)}`, 15_000)
  if ('error' in after) return { closed: true, labels: labels.filter(Boolean), channel }
  return { closed: after.status === 'done', labels: ids(after), channel }
}

export interface TemplateInfo {
  id: string
  name?: string
  status?: string
  category?: string
  /**
   * El tipo en Superchat: `whats_app_template` (aprobada por Meta: sale como plantilla, aunque la conversación esté cerrada) o
   * `generic_template` (plantilla de texto de Superchat, p. ej. «01: Pago Parasail Cartagena»: Superchat no la deja salir como plantilla;
   * con la conversación abierta se mandan su texto y sus archivos como mensajes normales).
   */
  type?: string
  body?: string
  variables: { position: number; display_name?: string }[]
  buttons: { type: string; title?: string; target?: string }[]
  /**
   * El archivo del ENCABEZADO de la plantilla (imagen, video o documento), si tiene: WhatsApp pide mandarlo en cada envío (`content.file.id`).
   * Es el que quedó guardado en la plantilla en Superchat, así que el mensaje sale con esa misma imagen.
   */
  headerFileId?: string
  /**
   * TODOS los archivos de la plantilla (encabezado y adjuntos, p. ej. la imagen con los datos de la cuenta en una plantilla de Superchat que
   * no es de WhatsApp), en el orden en que aparecen: para mandarlos como mensajes normales cuando la plantilla no se puede enviar como tal.
   */
  fileIds?: string[]
}

/** Los ID de archivo de Superchat (`fi_…`) que haya en cualquier parte de un objeto, sin repetir y en orden. */
export function fileIdsIn(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || value === null || value === undefined) return out
  if (typeof value === 'string') {
    if (/^fi_[A-Za-z0-9_-]{3,80}$/.test(value) && !out.includes(value)) out.push(value)
  } else if (Array.isArray(value)) {
    for (const v of value) fileIdsIn(v, out, depth + 1)
  } else if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) fileIdsIn(v, out, depth + 1)
  }
  return out
}

/** Lee una plantilla de Superchat (estado de aprobación, variables y botones) para comprobar que coincide con el código. */
export async function fetchTemplate(templateId: string): Promise<TemplateInfo | { error: string }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}/templates/${encodeURIComponent(templateId)}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return { error: `http_${res.status}` }
    const t = (await res.json()) as {
      id: string
      name?: string
      status?: string
      content?: {
        body?: string; category?: string; type?: string; variables?: { position: number; display_name?: string }[]; buttons?: { type: string; title?: string; target?: string }[]
        header?: { type?: string; file_id?: string | null } | null
      }
    }
    const h = t.content?.header
    const headerFileId = h && typeof h.file_id === 'string' && h.file_id && ['image', 'video', 'document'].includes(h.type ?? '') ? h.file_id : undefined
    return {
      id: t.id,
      name: t.name,
      status: t.status,
      category: t.content?.category,
      ...(typeof t.content?.type === 'string' ? { type: t.content.type } : {}),
      body: t.content?.body,
      variables: t.content?.variables ?? [],
      buttons: t.content?.buttons ?? [],
      ...(headerFileId ? { headerFileId } : {}),
      fileIds: fileIdsIn([headerFileId, t.content]),
    }
  } catch {
    return { error: 'network_error' }
  }
}

interface Page<T> {
  results?: T[]
  /** Paginación de los listados: `next_cursor` va en `?after=`; null en la última página. */
  pagination?: { next_cursor?: string | null }
}

/** Canales y plantillas de WhatsApp de tu cuenta de Superchat (solo id, nombre y estado), para saber qué IDs configurar. */
export async function listChannelsAndTemplates(): Promise<
  { channels: { id: string; type?: string; name?: string }[]; templates: { id: string; name?: string; status?: string }[] } | { error: string }
> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  // Recorre todas las páginas: el Superchat es compartido con otras marcas y pasa de 100 plantillas (las nuevas quedan al final).
  const get = async <T,>(path: string): Promise<T[] | null> => {
    const all: T[] = []
    let after: string | null = null
    try {
      for (let page = 0; page < 20; page++) {
        const res = await fetch(`${API}${path}${after ? `&after=${encodeURIComponent(after)}` : ''}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
        if (!res.ok) return null
        const body = (await res.json()) as Page<T>
        all.push(...(body.results ?? []))
        const next = body.pagination?.next_cursor
        if (typeof next !== 'string' || !next) break
        after = next
      }
      return all
    } catch {
      return null
    }
  }
  const [channels, templates] = await Promise.all([
    get<{ id: string; type?: string; name?: string; identifier?: string; phone_number?: string }>('/channels?limit=100'),
    get<{ id: string; name?: string; status?: string }>('/templates?limit=100&type=whats_app_template'),
  ])
  if (!channels || !templates) return { error: 'no_se_pudo_leer_superchat' }
  return {
    channels: channels.map((c) => ({ id: c.id, type: c.type, name: c.name ?? c.phone_number ?? c.identifier })),
    templates: templates.map((t) => ({ id: t.id, name: t.name, status: t.status })),
  }
}

/** Atributo personalizado tal como viene en un contacto de Superchat (`custom_attributes[]`). */
export interface ContactAttribute {
  id?: string
  name?: string
  type?: string
  value?: unknown
}

export interface SuperchatContact {
  id: string
  first_name?: string | null
  last_name?: string | null
  /** Superchat lo exige al actualizar el contacto (male, female, diverse, unknown o null). */
  gender?: string | null
  created_at?: string
  handles?: { id?: string; type?: string; value?: string }[]
  custom_attributes?: ContactAttribute[]
}

/** Lee un contacto de Superchat (fuente de verdad: el aviso del webhook solo dice CUÁL contacto cambió). */
export async function fetchContact(contactId: string): Promise<SuperchatContact | { error: string; status?: number }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  // Superchat limita las peticiones (429): se espera lo que pida `Retry-After` (máx. 2 s) y se reintenta hasta 3 veces en total.
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${API}/contacts/${encodeURIComponent(contactId)}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
      if (res.status === 429 && attempt < 3) {
        const asked = Number(res.headers.get('retry-after'))
        await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(asked) && asked > 0 ? asked * 1000 : 500 * attempt, 2_000)))
        continue
      }
      if (!res.ok) return { error: `http_${res.status}`, status: res.status }
      const c = (await res.json()) as SuperchatContact
      if (!c || typeof c.id !== 'string') return { error: 'invalid_contact' }
      return c
    } catch {
      return { error: 'network_error' }
    }
  }
}

/** Definiciones de atributos personalizados de contacto (id, nombre, tipo y opciones), para comprobar la configuración. */
export async function listCustomAttributes(): Promise<{ id: string; name: string; type?: string; options?: string[] }[] | { error: string }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}/custom-attributes?limit=100`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return { error: `http_${res.status}` }
    const body = (await res.json()) as Page<{ id: string; name: string; type?: string; resource?: string; option_values?: { value: string }[] }>
    return (body.results ?? [])
      .filter((a) => !a.resource || a.resource === 'contact')
      .map((a) => ({ id: a.id, name: a.name, type: a.type, ...(a.option_values ? { options: a.option_values.map((o) => o.value) } : {}) }))
  } catch {
    return { error: 'network_error' }
  }
}

export interface WebhookSubscription {
  id: string
  target_url: string
  events: { type: string }[]
  delivery?: { status?: string; reason?: string | null }
}

/** Suscripciones de webhooks de la cuenta de Superchat. */
export async function listWebhooks(): Promise<WebhookSubscription[] | { error: string }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}/webhooks?limit=100`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return { error: `http_${res.status}` }
    return ((await res.json()) as Page<WebhookSubscription>).results ?? []
  } catch {
    return { error: 'network_error' }
  }
}

/** Un evento de webhook, con filtros opcionales (p. ej. solo el canal de WhatsApp de Parasail Cartagena: el workspace es compartido). */
export interface WebhookEvent {
  type: string
  filters?: { type: 'channel' | 'inbox'; ids: string[] }[]
}

/** Crea una suscripción de webhook en Superchat para los eventos indicados. La respuesta trae el `secret` con que Superchat firma cada aviso. */
export async function createWebhook(targetUrl: string, events: (string | WebhookEvent)[]): Promise<(WebhookSubscription & { secret?: string }) | { error: string; detail?: string }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}/webhooks`, {
      method: 'POST',
      headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
      body: JSON.stringify({ target_url: targetUrl, events: events.map((e) => (typeof e === 'string' ? { type: e } : e)) }),
      signal: AbortSignal.timeout(15_000),
    })
    const text = await res.text().catch(() => '')
    if (!res.ok) return { error: `http_${res.status}`, detail: text.slice(0, 400) }
    return JSON.parse(text) as WebhookSubscription & { secret?: string }
  } catch {
    return { error: 'network_error' }
  }
}

/** Borra una suscripción de webhook (para reemplazarla). Un 404 cuenta como borrada. */
export async function deleteWebhook(id: string): Promise<boolean> {
  const key = env.superchatApiKey()
  if (!key) return false
  try {
    const res = await fetch(`${API}/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
    return res.ok || res.status === 404
  } catch {
    return false
  }
}

/* ---------- Lecturas para la sincronización de clientes (SOLO GET: nada de aquí envía ni cambia algo en Superchat) ---------- */

export interface SuperchatConversation {
  id: string
  channel?: { id?: string; type?: string }
  /** El buzón donde está hoy (p. ej. el de ventas, adonde pasan las ventas pagadas). */
  inbox?: { id?: string }
  contacts?: { id?: string }[]
  /** Estado (open, done, snoozed, archived, spam) y a quién está asignada: de ahí sale el dueño del potencial en el panel. */
  status?: string
  assigned_users?: { id?: string; email?: string }[]
  /** Las etiquetas viven en la CONVERSACIÓN (no en el contacto). Solo se usan para sacar la etapa del funnel; nunca se guardan. */
  labels?: { id?: string; name?: string }[]
}
export interface SuperchatMessage {
  direction?: string
  created_at?: string
  /** Lo que dice (texto, pie de un archivo, plantilla…): solo lo lee el asistente de ventas con IA (Paso 10). */
  content?: { type?: string; body?: string; caption?: string; text?: string; template_id?: string; variables?: { position?: number; value?: string }[] }
}
export type ScFail = { error: string; status?: number }

/** GET con la llave en la cabecera; nunca lanza: devuelve el código del fallo (sin textos de Superchat ni la llave). */
async function scGet<T>(path: string, timeoutMs = 20_000): Promise<T | ScFail> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}${path}`, { method: 'GET', headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return { error: `http_${res.status}`, status: res.status }
    return (await res.json()) as T
  } catch {
    return { error: 'network_error' }
  }
}

/**
 * Una página de conversaciones del workspace. ⚠ Vienen del MÁS VIEJO al MÁS NUEVO (la documentación dice lo contrario), sin filtros por fecha ni
 * canal; `after` acepta cualquier id de conversación como punto de partida. `next` es null en la última página.
 */
export async function listConversations(after?: string | null): Promise<{ results: SuperchatConversation[]; next: string | null } | ScFail> {
  const q = new URLSearchParams({ limit: '100' })
  if (after) q.set('after', after)
  const body = await scGet<Page<SuperchatConversation>>(`/conversations?${q}`)
  if ('error' in body) return body
  return { results: body.results ?? [], next: body.pagination?.next_cursor ?? null }
}

export async function fetchConversation(id: string): Promise<SuperchatConversation | ScFail> {
  const c = await scGet<SuperchatConversation>(`/conversations/${encodeURIComponent(id)}`)
  if ('error' in c) return c
  return typeof c?.id === 'string' ? c : { error: 'invalid_conversation' }
}

/**
 * Asistente de ventas con IA (Paso 10): las conversaciones de un contacto. Solo lectura. `timeoutMs` corto: el asistente tiene que responder
 * dentro del tiempo de la función.
 */
export async function listContactConversations(contactId: string, timeoutMs = 8_000): Promise<{ results: SuperchatConversation[] } | ScFail> {
  if (!/^ct_[A-Za-z0-9]{1,64}$/.test(contactId)) return { error: 'invalid_contact' }
  const body = await scGet<Page<SuperchatConversation>>(`/contacts/${encodeURIComponent(contactId)}/conversations?limit=20`, timeoutMs)
  if ('error' in body) return body
  return { results: body.results ?? [] }
}

/** Asistente de ventas con IA: los últimos mensajes de una conversación (100 como máximo). */
export async function listRecentMessages(conversationId: string, timeoutMs = 8_000): Promise<{ results: SuperchatMessage[] } | ScFail> {
  const body = await scGet<Page<SuperchatMessage>>(`/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`, timeoutMs)
  if ('error' in body) return body
  return { results: body.results ?? [] }
}

/** Primera página de mensajes de una conversación (el orden no está garantizado). */
export async function listMessages(conversationId: string): Promise<{ results: SuperchatMessage[] } | ScFail> {
  const body = await scGet<Page<SuperchatMessage>>(`/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`)
  if ('error' in body) return body
  return { results: body.results ?? [] }
}

/* ---------- Campañas (Comunicación → Campañas) ---------- */

export interface TemplateFull extends TemplateInfo {
  /** Tipo de encabezado (text, image, video, document) si tiene. */
  header?: string
  channels: string[]
}

/**
 * TODAS las plantillas de WhatsApp de la cuenta (paginando de a 100, máx. 10 páginas), con su estado, categoría, cuerpo, variables, botones y
 * encabezado. Si `channelId` se da, solo las de ese canal (el workspace es compartido con otras marcas).
 */
export async function listTemplatesFull(channelId?: string): Promise<TemplateFull[] | { error: string }> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  type Raw = {
    id: string
    name?: string
    status?: string
    channels?: { id?: string }[]
    content?: { body?: string; category?: string; header?: { type?: string } | null; variables?: { position: number; display_name?: string }[]; buttons?: { type: string; title?: string; text?: string; target?: string }[] }
  }
  const out: TemplateFull[] = []
  let after: string | null = null
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ limit: '100', type: 'whats_app_template' })
    if (channelId) q.set('channel_id', channelId)
    if (after) q.set('after', after)
    try {
      const res = await fetch(`${API}/templates?${q}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(20_000) })
      if (!res.ok) return { error: `http_${res.status}` }
      const body = (await res.json()) as Page<Raw>
      for (const t of body.results ?? []) {
        out.push({
          id: t.id,
          name: t.name,
          status: t.status,
          category: t.content?.category,
          body: t.content?.body,
          variables: t.content?.variables ?? [],
          buttons: (t.content?.buttons ?? []).map((b) => ({ type: b.type, title: b.title ?? b.text, target: b.target })),
          ...(t.content?.header?.type ? { header: t.content.header.type } : {}),
          channels: (t.channels ?? []).flatMap((c) => (c.id ? [c.id] : [])),
        })
      }
      after = body.pagination?.next_cursor ?? null
      if (!after) break
    } catch {
      return { error: 'network_error' }
    }
  }
  return out
}

/** Lo que Superchat sabe de un mensaje enviado: cuándo se entregó, se leyó, falló, le dieron clic o le respondieron. */
export interface MessageAnalytics {
  message_id: string
  delivered: string | null
  read: string | null
  failed: string | null
  replied: string | null
  clicked: string | null
}

/** GET /analytics/messages para hasta 100 mensajes. Con 429 se devuelve el error (el que llama decide esperar). */
export async function messageAnalytics(ids: string[]): Promise<MessageAnalytics[] | ScFail> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  const list = [...new Set(ids)].slice(0, 100)
  if (!list.length) return []
  const q = new URLSearchParams()
  for (const id of list) q.append('message_ids', id)
  type Ts = { timestamp?: string | null } | null | undefined
  type Raw = { message_id: string; delivered?: Ts; read?: Ts; failed?: Ts; freeform_replied?: Ts; clicked?: { buttons?: { timestamp?: string }[] } | null }
  try {
    const res = await fetch(`${API}/analytics/messages?${q}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(20_000) })
    if (!res.ok) return { error: `http_${res.status}`, status: res.status }
    const body = (await res.json()) as { results?: Raw[] }
    const ts = (t: Ts) => (t && typeof t.timestamp === 'string' && t.timestamp ? t.timestamp : null)
    return (body.results ?? []).map((r) => ({
      message_id: r.message_id,
      delivered: ts(r.delivered),
      read: ts(r.read),
      failed: ts(r.failed),
      replied: ts(r.freeform_replied),
      clicked: (r.clicked?.buttons ?? []).map((b) => b.timestamp).filter((x): x is string => !!x).sort()[0] ?? null,
    }))
  } catch {
    return { error: 'network_error' }
  }
}

/* ---------- Buzones (inboxes) ---------- */

export interface SuperchatInbox {
  id: string
  name: string
}

/** Buzones del workspace (de a 100, máx. 5 páginas). */
export async function listInboxes(): Promise<SuperchatInbox[] | ScFail> {
  const out: SuperchatInbox[] = []
  let after: string | null = null
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ limit: '100' })
    if (after) q.set('after', after)
    const body = await scGet<Page<{ id: string; name?: string }>>(`/inboxes?${q}`)
    if ('error' in body) return body
    for (const i of body.results ?? []) if (typeof i.id === 'string') out.push({ id: i.id, name: i.name ?? '' })
    after = body.pagination?.next_cursor ?? null
    if (!after) break
  }
  return out
}

/** Crea un buzón (POST /inboxes). Devuelve su id (`ib_…`) o el fallo. Nunca lanza. */
export async function createInbox(input: { name: string; emoji?: string; description?: string; timezone?: string }): Promise<SuperchatInbox | ScFail> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}/inboxes`, {
      method: 'POST',
      headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
      body: JSON.stringify({ name: input.name, emoji: input.emoji ?? null, description: input.description ?? null, timezone: input.timezone ?? 'America/Bogota' }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      console.error('[superchat] no se creó el buzón', res.status, (await res.text().catch(() => '')).slice(0, 300))
      return { error: `http_${res.status}`, status: res.status }
    }
    const b = (await res.json()) as { id?: unknown; name?: unknown }
    return typeof b.id === 'string' ? { id: b.id, name: typeof b.name === 'string' ? b.name : input.name } : { error: 'bad_response' }
  } catch {
    return { error: 'network_error' }
  }
}

/** ¿Existe esta etiqueta en Superchat? (GET /labels/{id}). Ante una falla de red responde `true` para no bloquear: Superchat dirá si no. */
export async function labelExists(labelId: string): Promise<boolean> {
  const r = await scGet<{ id?: string }>(`/labels/${encodeURIComponent(labelId)}`)
  if ('error' in r) return r.status !== 404
  return r.id === labelId
}

/* ---------- Ficha del cliente en Superchat: una nota interna en la conversación (no toca los datos del contacto) ---------- */

/** Escritura con JSON (POST/PATCH) que nunca lanza: devuelve el cuerpo o el código del fallo. */
async function scWrite<T>(method: 'POST' | 'PATCH', path: string, body: unknown, timeoutMs = 15_000): Promise<T | ScFail> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      console.error('[superchat] escritura rechazada', method, path.split('/').slice(0, 2).join('/'), res.status, (await res.text().catch(() => '')).slice(0, 300))
      return { error: `http_${res.status}`, status: res.status }
    }
    return (await res.json()) as T
  } catch {
    return { error: 'network_error' }
  }
}

/** Busca un contacto por celular (POST /contacts/search: un solo criterio por consulta). */
export async function findContactByPhone(phone: string): Promise<SuperchatContact | null | ScFail> {
  const r = await scWrite<{ results?: SuperchatContact[] }>('POST', '/contacts/search?limit=5', { query: { value: [{ field: 'phone', operator: '=', value: phone }] } })
  if ('error' in r) return r
  return (r.results ?? []).find((c) => typeof c.id === 'string') ?? null
}

/**
 * ¿Ese celular tiene chat con Parasail Cartagena? Un cliente que escribe con su usuario de WhatsApp es en Superchat OTRO contacto, sin ese celular:
 * al celular no se le puede mandar un mensaje libre (400 «No se permite iniciar una conversación»). true / false, o undefined si Superchat
 * falla (quien pregunta sigue por el celular, como siempre). Se anota unos minutos: los mensajes de un mismo envío no repiten la consulta.
 */
export async function phoneHasChat(phone: string): Promise<boolean | undefined> {
  const channel = env.superchatChannelId()
  if (!env.superchatApiKey() || !channel) return undefined
  const hit = PHONE_CHAT.get(phone)
  if (hit && hit.until > Date.now()) return hit.has
  const r = await scWrite<{ results?: SuperchatContact[] }>('POST', '/contacts/search?limit=5', { query: { value: [{ field: 'phone', operator: '=', value: phone }] } })
  if ('error' in r) return undefined
  let has = false
  for (const c of r.results ?? []) {
    if (typeof c.id !== 'string') continue
    const conv = await chatOfContact(c.id, channel)
    if (conv && 'error' in conv) return undefined
    if (conv) {
      has = true
      break
    }
  }
  PHONE_CHAT.set(phone, { has, until: Date.now() + 5 * 60_000 })
  return has
}
const PHONE_CHAT = new Map<string, { has: boolean; until: number }>()

/* ---------- El chat de un cliente que solo tiene usuario de WhatsApp (escribe sin mostrar su número) ---------- */

/** Su chat en el canal de WhatsApp de la marca: por dónde se le escribe (el handle `ch_…` de su usuario o su celular). */
export interface WaChat {
  contactId: string
  conversationId: string
  /** Handle de su usuario de WhatsApp (`ch_…`): el destino de los mensajes cuando no hay celular. */
  handleId: string | null
  /** Su usuario de WhatsApp, sin la @. */
  username: string | null
  /** Su celular en E.164, si Superchat lo tiene. */
  phone: string | null
}
export type WaChatFail = { error: 'chat_link_invalid' | 'chat_not_found' | 'chat_other_channel' | 'no_whatsapp_handle'; status?: number } | ScFail

/** «@Ana.Sai » → «ana.sai» (para comparar usuarios). */
export const normUsername = (u: string): string => u.trim().replace(/^@+/, '').toLowerCase()

/**
 * El contacto de Superchat (`ct_…`) de un cliente que solo dejó su usuario de WhatsApp (`ch_…`): el del potencial que tiene ese chat o, si
 * no, se busca en Superchat por el usuario guardado en la cotización. null si no aparece. Solo lee.
 */
export async function contactOfHandle(handle: string): Promise<string | null> {
  if (!/^ch_[A-Za-z0-9]{1,64}$/.test(handle)) return null
  // El contacto de un chat no cambia: se anota para que los mensajes de un mismo envío no repitan la búsqueda.
  const known = HANDLE_CONTACT.get(handle)
  if (known) return known
  const found = await findContactOfHandle(handle)
  if (found) HANDLE_CONTACT.set(handle, found)
  return found
}
const HANDLE_CONTACT = new Map<string, string>()

/** Anota el contacto (`ct_…`) de un chat `ch_…` que se acaba de encontrar o conectar: el envío que sigue ya no lo busca. */
export function rememberContact(handle: string | null | undefined, contactId: string | null | undefined): void {
  if (handle && contactId && /^ch_[A-Za-z0-9]{1,64}$/.test(handle) && /^ct_[A-Za-z0-9]{1,64}$/.test(contactId)) HANDLE_CONTACT.set(handle, contactId)
}

/** Solo para las pruebas: olvida los contactos y los celulares anotados. */
export const resetContactCaches = (): void => {
  HANDLE_CONTACT.clear()
  PHONE_CHAT.clear()
}

async function findContactOfHandle(handle: string): Promise<string | null> {
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) return null
  const read = async <T>(path: string): Promise<T[]> => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5_000) }).catch(() => null)
    return res?.ok ? (((await res.json().catch(() => [])) as T[]) ?? []) : []
  }
  const p = await read<{ superchat_contact_id: string | null }>(`prospects?wa_handle_id=eq.${handle}&select=superchat_contact_id&limit=1`)
  const ct = p[0]?.superchat_contact_id
  if (typeof ct === 'string' && /^ct_[A-Za-z0-9]{1,64}$/.test(ct)) return ct
  const q = await read<{ wa_username: string | null }>(`quotes?wa_handle_id=eq.${handle}&wa_username=not.is.null&select=wa_username&order=created_at.desc&limit=1`)
  const want = normUsername(q[0]?.wa_username ?? '')
  if (!want || /\s/.test(want)) return null
  for (const value of [want, `@${want}`]) {
    const r = await scWrite<{ results?: SuperchatContact[] }>('POST', '/contacts/search?limit=5', { query: { value: [{ field: 'whats_app_username', operator: '=', value }] } })
    if ('error' in r) return null
    const found = (r.results ?? []).find((c) => typeof c.id === 'string' && waHandlesOf(c).handleId === handle)
    if (found) return found.id
  }
  return null
}

/** El handle de usuario de WhatsApp y el celular de un contacto. */
export function waHandlesOf(c: SuperchatContact): { handleId: string | null; username: string | null; phone: string | null } {
  const user = (c.handles ?? []).find((h) => h.type === 'whats_app_username' && typeof h.id === 'string' && /^ch_[A-Za-z0-9]{1,64}$/.test(h.id) && !!h.value?.trim())
  const phone = (c.handles ?? []).find((h) => h.type === 'phone' && typeof h.value === 'string' && !!h.value.trim())?.value
  return { handleId: user?.id ?? null, username: user?.value ? user.value.trim().replace(/^@+/, '').slice(0, 100) : null, phone: phone ? toE164(phone) : null }
}

/** La conversación del contacto en el canal (la que no es spam), o null. */
async function chatOfContact(contactId: string, channelId: string): Promise<{ id: string } | null | ScFail> {
  const convs = await listContactConversations(contactId, 10_000)
  if ('error' in convs) return convs
  return convs.results.find((c) => c.channel?.id === channelId && c.status !== 'spam' && typeof c.id === 'string') ?? null
}

/**
 * Busca en Superchat al cliente por su usuario de WhatsApp (con o sin @) y devuelve su chat en el canal `channelId`. null si no aparece o
 * si nunca le escribió a ese canal (el workspace es compartido con otras marcas). Ojo: la búsqueda de Superchat por usuario no siempre
 * encuentra al contacto; si no, el asesor conecta el chat pegando su enlace (`chatFromSuperchatRef`). Nunca lanza.
 */
export async function findChatByWaUsername(username: string, channelId: string): Promise<WaChat | null | ScFail> {
  const want = normUsername(username)
  if (!want || /\s/.test(want)) return null
  const seen = new Set<string>()
  for (const value of [want, `@${want}`]) {
    const r = await scWrite<{ results?: SuperchatContact[] }>('POST', '/contacts/search?limit=5', { query: { value: [{ field: 'whats_app_username', operator: '=', value }] } })
    if ('error' in r) return r
    for (const c of r.results ?? []) {
      if (typeof c.id !== 'string' || seen.has(c.id)) continue
      seen.add(c.id)
      const h = waHandlesOf(c)
      if (!h.handleId || normUsername(h.username ?? '') !== want) continue
      const conv = await chatOfContact(c.id, channelId)
      if (conv && 'error' in conv) return conv
      if (conv) return { contactId: c.id, conversationId: conv.id, ...h }
    }
  }
  return null
}

/**
 * El chat de un cliente a partir del enlace de su conversación en Superchat (o cualquier texto con el id `cv_…` de la conversación o `ct_…`
 * del contacto). Solo vale si es del canal `channelId` (el WhatsApp de la marca) y el contacto tiene usuario de WhatsApp o celular. Nunca lanza.
 */
export async function chatFromSuperchatRef(text: string, channelId: string): Promise<WaChat | WaChatFail> {
  const conv = /\bcv_[A-Za-z0-9]{1,64}\b/.exec(text)?.[0]
  const contactRef = /\bct_[A-Za-z0-9]{1,64}\b/.exec(text)?.[0]
  let conversationId: string
  let contactId: string
  if (conv) {
    const c = await fetchConversation(conv)
    if ('error' in c) return c.status === 404 ? { error: 'chat_not_found' } : c
    if (c.channel?.id !== channelId) return { error: 'chat_other_channel' }
    const ct = c.contacts?.[0]?.id
    if (typeof ct !== 'string' || !/^ct_[A-Za-z0-9]{1,64}$/.test(ct)) return { error: 'chat_not_found' }
    conversationId = c.id
    contactId = ct
  } else if (contactRef) {
    const c = await chatOfContact(contactRef, channelId)
    if (c && 'error' in c) return c.status === 404 ? { error: 'chat_not_found' } : c
    if (!c) return { error: 'chat_other_channel' }
    conversationId = c.id
    contactId = contactRef
  } else {
    return { error: 'chat_link_invalid' }
  }
  const contact = await fetchContact(contactId)
  if ('error' in contact) return contact.status === 404 ? { error: 'chat_not_found' } : { error: contact.error, ...(contact.status ? { status: contact.status } : {}) }
  const h = waHandlesOf(contact)
  if (!h.handleId && !h.phone) return { error: 'no_whatsapp_handle' }
  return { contactId, conversationId, ...h }
}

/** Nota interna en una conversación (solo la ve el equipo en Superchat). Devuelve su id. */
export async function createNote(conversationId: string, content: string): Promise<{ id: string } | ScFail> {
  const r = await scWrite<{ id?: unknown }>('POST', `/conversations/${encodeURIComponent(conversationId)}/notes`, { content })
  if ('error' in r) return r
  return typeof r.id === 'string' ? { id: r.id } : { error: 'bad_response' }
}

/** DELETE sin cuerpo; nunca lanza. Un 404 cuenta como hecho (ya no estaba). */
async function scDelete(path: string): Promise<{ ok: true } | ScFail> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  try {
    const res = await fetch(`${API}${path}`, { method: 'DELETE', headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
    if (res.ok || res.status === 404) return { ok: true }
    return { error: `http_${res.status}`, status: res.status }
  } catch {
    return { error: 'network_error' }
  }
}

export const deleteNote = (conversationId: string, noteId: string) => scDelete(`/conversations/${encodeURIComponent(conversationId)}/notes/${encodeURIComponent(noteId)}`)
export const deleteCustomAttribute = (id: string) => scDelete(`/custom-attributes/${encodeURIComponent(id)}`)

/* ---------- Origen del Lead: un atributo de selección múltiple del contacto ---------- */

/** Definición de un atributo personalizado de contacto, con sus opciones (id y valor que se ve en Superchat). */
export interface AttributeDefinition {
  id: string
  name: string
  type?: string
  options: { id: string; value: string }[]
}

/** Busca la definición de UN atributo de contacto por su id (recorre las páginas de GET /custom-attributes). null si no existe. Nunca lanza. */
export async function fetchAttributeDefinition(id: string): Promise<AttributeDefinition | null | ScFail> {
  let after: string | null = null
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ limit: '100' })
    if (after) q.set('after', after)
    const body = await scGet<Page<{ id?: unknown; name?: unknown; type?: unknown; resource?: unknown; option_values?: { id?: unknown; value?: unknown }[] }>>(`/custom-attributes?${q}`)
    if ('error' in body) return body
    const hit = (body.results ?? []).find((a) => a.id === id && (!a.resource || a.resource === 'contact'))
    if (hit) {
      const options = (hit.option_values ?? [])
        .filter((o): o is { id: string; value: string } => typeof o.id === 'string' && typeof o.value === 'string' && o.value.trim() !== '')
        .map((o) => ({ id: o.id, value: o.value }))
      return { id, name: typeof hit.name === 'string' ? hit.name : id, ...(typeof hit.type === 'string' ? { type: hit.type } : {}), options }
    }
    after = body.pagination?.next_cursor ?? null
    if (!after) return null
  }
  return null
}

/** PATCH /contacts/{id}. ⚠ Superchat deja SOLO los campos que se mandan en `custom_attributes`: usar `buildAttributePatch`, nunca a mano. */
export const patchContact = (contactId: string, body: Record<string, unknown>) =>
  scWrite<SuperchatContact>('PATCH', `/contacts/${encodeURIComponent(contactId)}`, body)

/* ---------- «Completa tu pago» de Wompi: crear la plantilla desde el panel ---------- */

/** Texto de `pago_pendiente` (docs/whatsapp-plantillas.md): el mismo para la versión web, por si la original no se puede leer. */
export const PENDING_BODY = 'Hola {{1}}, tu reserva de {{2}} para el {{3}} aún no tiene el pago confirmado.\n\nPara asegurar tu cupo, completa el pago de {{4}} antes de que venza el link.\n\n¿Tuviste algún inconveniente? Responde este mensaje y te ayudamos.'
/** Con el prefijo de la marca: el Superchat es compartido con otras marcas y Meta no repite nombres en la misma cuenta. */
export const PENDING_SITE_NAME = 'parasail_pago_pendiente_web'

/**
 * Crea en Superchat la plantilla `parasail_pago_pendiente_web` (Utilidad, español): el mismo texto que `pago_pendiente` y el botón «Completar pago»
 * que abre NUESTRA web (`<sitio>/?reserva=<id de la reserva>`), porque el checkout de Wompi no tiene una dirección fija. Superchat la manda a
 * Meta para aprobación. Si ya existe una con ese nombre, devuelve esa (no la duplica). Nunca lanza.
 */
export function createPendingSiteTemplate(site: string, body = PENDING_BODY): Promise<{ id: string; status?: string; existed: boolean } | ScFail> {
  return ensureWaTemplate(PENDING_SITE_NAME, body, [{ type: 'dynamic_url', text: 'Completar pago', target: `${site}/?reserva=`, example_url_suffix: '53c198b6-2d03-4295-8fbe-5aedd31cd361' }])
}

/** La plantilla de forma de pago de las cotizaciones (`parasail_forma_de_pago`). */
export const PAY_CHOICE_NAME = 'parasail_forma_de_pago'
export const PAY_CHOICE_BODY = '¿Cómo prefieres pagar? 👇'

/**
 * Crea en Superchat la plantilla `parasail_forma_de_pago` (Utilidad, español): «¿Cómo prefieres pagar? 👇» con el botón «Pagar en línea» (enlace a
 * `<sitio>/pagar/<código de la cotización>`, que abre el pago) y el botón de respuesta rápida «Transferencia». Superchat la manda a Meta para
 * aprobación. Si ya existe una con ese nombre, devuelve esa. Nunca lanza.
 */
export function createPayChoiceTemplate(site: string): Promise<{ id: string; status?: string; existed: boolean } | ScFail> {
  return ensureWaTemplate(PAY_CHOICE_NAME, PAY_CHOICE_BODY, [
    { type: 'dynamic_url', text: 'Pagar en línea', target: `${site}/pagar/`, example_url_suffix: 'k7p2qx9m' },
    { type: 'quick_reply', text: 'Transferencia' },
  ])
}

/** Crea una plantilla de WhatsApp (Utilidad, español) en la cuenta del canal de Parasail Cartagena, o devuelve la que ya tenga ese nombre. */
async function ensureWaTemplate(name: string, body: string, buttons: Record<string, string>[]): Promise<{ id: string; status?: string; existed: boolean } | ScFail> {
  const key = env.superchatApiKey()
  if (!key) return { error: 'superchat_not_configured' }
  const get = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetch(`${API}${path}`, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15_000) })
      return res.ok ? ((await res.json()) as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  // ¿Ya existe? (p. ej. se pulsó dos veces o se creó a mano). El Superchat es compartido y tiene más de 100 plantillas: se recorren
  // todas las páginas, no solo la primera.
  let after: string | null = null
  for (let page = 0; page < 20; page++) {
    const list = await get(`/templates?limit=100&type=whats_app_template${after ? `&after=${encodeURIComponent(after)}` : ''}`)
    const found = ((list?.results as { id?: string; name?: string; status?: string }[] | undefined) ?? []).find((t) => t.name === name && typeof t.id === 'string')
    if (found) return { id: found.id!, status: found.status, existed: true }
    const next = (list?.pagination as { next_cursor?: unknown } | undefined)?.next_cursor
    if (typeof next !== 'string' || !next) break
    after = next
  }
  // La cuenta de WhatsApp Business (waba_…) del canal de Parasail Cartagena.
  const channelId = env.superchatChannelId()
  if (!channelId) return { error: 'superchat_channel_not_configured' }
  const channel = await get(`/channels/${encodeURIComponent(channelId)}`)
  const waba = typeof channel?.whats_app_business_account_id === 'string' ? channel.whats_app_business_account_id : null
  if (!waba) return { error: 'waba_not_found' }
  const r = await scWrite<{ id?: unknown; status?: unknown }>('POST', '/templates', {
    name,
    whats_app_business_account_id: waba,
    content: { type: 'whats_app_template', category: 'utility', language: 'es', body, variables: [], buttons },
  }, 20_000)
  if ('error' in r) return r
  return typeof r.id === 'string' ? { id: r.id, status: typeof r.status === 'string' ? r.status : undefined, existed: false } : { error: 'bad_response' }
}

/* ---------- Archivos que manda el cliente (comprobantes de pago) ---------- */

/** El archivo de un mensaje (GET /messages/:id), cuando el aviso de Superchat no lo trae. `null` si no tiene o no se puede leer. */
export async function messageFileId(messageId: string): Promise<string | null> {
  const m = await scGet<{ content?: { file_id?: unknown } }>(`/messages/${encodeURIComponent(messageId)}`, 10_000)
  return !('error' in m) && typeof m.content?.file_id === 'string' ? m.content.file_id : null
}

/** Baja un archivo de Superchat (GET /files/:id da un enlace temporal). Nunca lanza. */
export async function downloadFile(fileId: string, maxBytes: number): Promise<{ bytes: Uint8Array; mime: string } | { error: string }> {
  const f = await scGet<{ mime_type?: unknown; link?: { url?: unknown } }>(`/files/${encodeURIComponent(fileId)}`, 10_000)
  if ('error' in f) return { error: f.error }
  const url = f.link?.url
  if (typeof url !== 'string' || !url.startsWith('https://')) return { error: 'no_file' }
  try {
    // El enlace ya viene firmado: la llave de Superchat no viaja a ese servidor.
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return { error: `file_http_${res.status}` }
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) return { error: 'file_too_large' }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length > maxBytes) return { error: 'file_too_large' }
    const mime = String(f.mime_type ?? '').split(';')[0]!.trim().toLowerCase()
    return { bytes, mime: mime === 'image/jpg' ? 'image/jpeg' : mime }
  } catch {
    return { error: 'network_error' }
  }
}
