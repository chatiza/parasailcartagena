import { timingSafeEqual } from 'node:crypto'
import { requireCronAuth } from './_lib/auth.js'
import { env } from './_lib/env.js'
import { ApiError, handle, json } from './_lib/http.js'
import { CONTACT_ID, findAttr, syncProspect } from './_lib/prospects.js'
import { createWebhook, listCustomAttributes, listWebhooks } from './_lib/superchat.js'

/** Eventos de Superchat que pueden traer un potencial nuevo o cambiado. */
const EVENTS = ['contact_created', 'contact_updated'] as const
const PATH = '/api/superchat-webhook'
const MAX_BODY = 256_000

/** La clave va en la URL que se registra en Superchat (`?token=…`). Comparación en tiempo constante. */
function requireWebhookToken(request: Request): void {
  const secret = env.superchatWebhookToken()
  if (!secret || secret.length < 16) throw new ApiError(503, 'webhook_not_configured')
  const got = new URL(request.url).searchParams.get('token') ?? request.headers.get('x-webhook-token') ?? ''
  const a = Buffer.from(secret)
  const b = Buffer.from(got)
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ApiError(401, 'unauthorized')
}

const mask = (url: string): string => url.replace(/token=[^&]+/, 'token=***')

/**
 * Aviso de Superchat (webhook): cuando se crea o se edita un contacto, se lee de nuevo en Superchat y, si su atributo «Potencial» dice SI,
 * queda en el panel → Reservas → Potenciales (con experiencia, fecha y pasajeros). Lo demás se ignora con 200 (para que Superchat no reintente).
 */
export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    requireWebhookToken(request)
    const text = await request.text()
    if (text.length > MAX_BODY) throw new ApiError(413, 'too_large')
    let body: { event?: unknown; contact?: { id?: unknown } }
    try {
      body = JSON.parse(text) as typeof body
    } catch {
      throw new ApiError(400, 'invalid_body')
    }
    const event = typeof body?.event === 'string' ? body.event : ''
    if (!(EVENTS as readonly string[]).includes(event)) return json({ ok: true, action: 'ignored', reason: 'event' })
    const id = typeof body.contact?.id === 'string' ? body.contact.id : ''
    if (!CONTACT_ID.test(id)) return json({ ok: true, action: 'ignored', reason: 'invalid_contact' })
    return json(await syncProspect(id))
  })
}

/**
 * Puesta en marcha y diagnóstico (protegido con CRON_SECRET):
 *  - GET /api/superchat-webhook → ¿está la clave?, ¿existen en Superchat los atributos (y de qué tipo)? y ¿está registrado el webhook?
 *  - GET /api/superchat-webhook?setup=1 → registra el webhook en Superchat (contact_created y contact_updated) si aún no existe.
 *  - GET /api/superchat-webhook?sync=ct_… → trae ese contacto ahora mismo (para probar sin esperar el aviso).
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    const p = new URL(request.url).searchParams
    const sync = p.get('sync')
    if (sync) {
      if (!CONTACT_ID.test(sync)) return json({ error: 'sync debe ser el id del contacto (ct_…)' }, 400)
      return json(await syncProspect(sync))
    }

    const token = env.superchatWebhookToken()
    const site = env.siteUrl()
    const target = token && site ? `${site}${PATH}?token=${encodeURIComponent(token)}` : null
    const hooks = await listWebhooks()
    const ours = Array.isArray(hooks) ? hooks.filter((h) => h.target_url.startsWith(`${site ?? '-'}${PATH}`)) : []

    if (p.get('setup')) {
      if (!token || token.length < 16) return json({ error: 'Falta SUPERCHAT_WEBHOOK_TOKEN (mínimo 16 caracteres) en Vercel' }, 400)
      if (!target) return json({ error: 'Falta SITE_URL en Vercel' }, 400)
      if (!Array.isArray(hooks)) return json({ error: `No se pudo leer Superchat (${hooks.error})` }, 502)
      const same = ours.find((h) => h.target_url === target)
      if (same) return json({ ok: true, already: true, id: same.id, events: same.events.map((e) => e.type), delivery: same.delivery })
      const made = await createWebhook(target, [...EVENTS])
      if ('error' in made) return json({ error: `Superchat no creó el webhook (${made.error})`, detail: made.detail }, 502)
      return json({ ok: true, created: true, id: made.id, target_url: mask(made.target_url), events: made.events.map((e) => e.type) })
    }

    const defs = await listCustomAttributes()
    const attributes = Object.fromEntries(
      (['trigger', 'plan', 'date', 'pax', 'followup', 'note', 'document'] as const).map((kind) => {
        const wanted = env.superchatAttr(kind)
        if (!Array.isArray(defs)) return [kind, { wanted, found: null }]
        const def = findAttr(defs.map((d) => ({ id: d.id, name: d.name })), wanted)
        const full = def ? defs.find((d) => d.id === def.id) : undefined
        return [kind, { wanted, found: full ?? null, required: kind === 'trigger' ? 'sí (disparador: Potencial = SI)' : 'opcional' }]
      }),
    )
    return json({
      token: !!token && token.length >= 16,
      siteUrl: site ?? null,
      attributes,
      ...(Array.isArray(defs) ? {} : { attributesError: defs.error }),
      webhooks: Array.isArray(hooks)
        ? ours.map((h) => ({ id: h.id, target_url: mask(h.target_url), current: h.target_url === target, events: h.events.map((e) => e.type), delivery: h.delivery }))
        : { error: hooks.error },
      next: !token ? 'Crea SUPERCHAT_WEBHOOK_TOKEN en Vercel y redespliega' : ours.some((h) => h.target_url === target) ? 'Listo' : 'Llama a ?setup=1 para registrar el webhook',
    })
  })
}
