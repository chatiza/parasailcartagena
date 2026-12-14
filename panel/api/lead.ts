import { assertSameOrigin, clientHash, readJsonBody } from './_lib/abuse.js'
import { ApiError, handle, json } from './_lib/http.js'
import { shortDate, shortExperienceName } from './_lib/whatsapp-notify.js'
import { countRecentLeads, rest, upsertLead, type LeadItem, type LeadRow } from './_lib/store.js'
import { sanitizeAttribution, validateHolder, validateItems, type ItemInput } from './_lib/validate.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Solicitudes NUEVAS por huella de visitante y ventana (reenviar la misma solicitud no cuenta). */
const MAX_NEW_PER_HASH = 20
const WINDOW_MS = 10 * 60_000

const people = (i: ItemInput) =>
  `${i.adults} ${i.adults === 1 ? 'adulto' : 'adultos'}${i.children ? ` + ${i.children} ${i.children === 1 ? 'niño' : 'niños'}` : ''}${i.infants ? ` + ${i.infants} ${i.infants === 1 ? 'infante' : 'infantes'}` : ''}`

/** Un registro «Sin pagar» de hace más de esto ya es otra intención de compra (el recordatorio tampoco va más atrás). */
const SAME_LEAD_WINDOW_MS = 12 * 60 * 60_000

/**
 * Id con el que se guarda la solicitud. Cada visita a la web estrena un id (vive en memoria): si el cliente recarga y vuelve a llenar,
 * antes quedaba dos veces en «Sin pagar» y le llegaban dos recordatorios. Si el mismo celular ya tiene, de las últimas 12 horas, un
 * registro abierto o ya contactado con alguna de estas actividades ese mismo día, se devuelve el id de ese registro (se actualiza con lo
 * último que eligió, sin cambiar su estado ni volver a avisar). Si la base no responde, se usa el id de la web: nunca se pierde un cliente.
 */
export async function sameCustomerLeadId(id: string, phone: string, items: ItemInput[], now = Date.now()): Promise<string> {
  try {
    const since = encodeURIComponent(new Date(now - SAME_LEAD_WINDOW_MS).toISOString())
    const res = await rest(`booking_leads?select=id,status,items&holder_phone=eq.${encodeURIComponent(phone)}&created_at=gte.${since}&order=updated_at.desc&limit=20`)
    const found = (await res.json().catch(() => null)) as unknown
    if (!Array.isArray(found)) return id
    const leads = found as Pick<LeadRow, 'id' | 'status' | 'items'>[]
    if (leads.some((l) => l.id === id)) return id // la misma visita reenviando su solicitud: se actualiza ella misma
    const twin = leads.find(
      (l) =>
        (l.status === 'open' || l.status === 'contacted') &&
        Array.isArray(l.items) &&
        l.items.some((x) => items.some((i) => x.experience_id === i.experience.id && x.date === i.date)),
    )
    return twin?.id ?? id
  } catch {
    return id
  }
}

/** «Parasail · vie 30 oct · 2 adultos» (varias actividades se unen con « + »). Es lo que ve el equipo y lo que lleva el recordatorio. */
export const leadSummary = (items: ItemInput[]): string => items.map((i) => `${shortExperienceName(i.experience.id)} · ${shortDate(i.date)} · ${people(i)}`).join(' + ')

/**
 * El cliente aceptó los términos y llegó al resumen de su reserva: se guarda lo que dejó para que el equipo pueda darle seguimiento si no paga.
 * Reutiliza las mismas validaciones del pago (datos y precio los recalcula el servidor). Lo llama la web sin esperar respuesta: un fallo aquí
 * nunca debe afectar la reserva.
 */
export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request)
    const body = await readJsonBody(request)
    if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_body')
    const b = body as Record<string, unknown>
    const id = typeof b.leadId === 'string' ? b.leadId : ''
    if (!UUID.test(id)) throw new ApiError(400, 'lead_id')
    const items = validateItems(b)
    const holder = validateHolder(b)
    const hash = clientHash(request)
    if ((await countRecentLeads(hash, new Date(Date.now() - WINDOW_MS).toISOString(), MAX_NEW_PER_HASH)) >= MAX_NEW_PER_HASH) throw new ApiError(429, 'rate_limited')

    const rows: LeadItem[] = items.map((i) => ({ experience_id: i.experience.id, date: i.date, slot_id: i.slotId, duration_id: i.durationId, adults: i.adults, children: i.children, infants: i.infants, total_cop: i.total }))
    const total = items.reduce((sum, i) => sum + i.total, 0)
    await upsertLead({
      // Si este cliente ya tiene un registro abierto de esa misma actividad ese día (recargó la página y volvió a llenar), se actualiza
      // ese mismo: en «Sin pagar» aparece una sola vez y recibe un solo recordatorio.
      id: await sameCustomerLeadId(id, holder.phone, items),
      items: rows,
      summary: leadSummary(items),
      activity_date: items.map((i) => i.date).sort()[0] ?? null,
      total_cop: total,
      lang: b.lang === 'en' ? 'en' : 'es',
      holder_name: holder.fullName,
      holder_email: holder.email,
      holder_phone: holder.phone,
      lodging: holder.lodging,
      attribution: sanitizeAttribution(b.attribution),
      client_hash: hash,
    })
    return json({ ok: true })
  })
}
