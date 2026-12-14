import { experienceById } from '../src/config/experiences.js'
import { addDaysISO, parseISODate } from '../src/lib/dates.js'
import { clientIp } from './_lib/abuse.js'
import { ApiError, handle, json } from './_lib/http.js'
import { publicAvailability } from './_lib/store.js'
import { todayInColombia } from './_lib/validate.js'

/** Días que la web puede pedir en una sola consulta (el calendario muestra unos meses hacia adelante). */
export const MAX_DAYS = 200

/** Tope por IP y ventana: la web consulta al abrir la reserva y al cambiar de experiencia, no cientos de veces. Se reinicia con cada instancia. */
const HITS = new Map<string, { n: number; until: number }>()
const MAX_HITS = 120
const WINDOW_MS = 5 * 60_000

function tooMany(request: Request, now = Date.now()): boolean {
  const key = clientIp(request) ?? 'desconocida'
  const hit = HITS.get(key)
  if (!hit || hit.until < now) {
    HITS.set(key, { n: 1, until: now + WINDOW_MS })
    if (HITS.size > 1000) for (const [k, v] of HITS) if (v.until < now) HITS.delete(k)
    return false
  }
  hit.n++
  return hit.n > MAX_HITS
}

/**
 * Cupos libres para la web: `GET /api/availability?experience=parasail&from=2026-11-10&to=2026-12-31`.
 * Responde `{ experience, from, to, slots: { "2026-11-20": { "17:30": 5 } } }` SOLO con números (cupos libres por fecha y horario
 * de los horarios con capacidad configurada; un horario que no aparece no tiene límite). Es la misma cuenta que ven el administrador,
 * los asesores y los usuarios de disponibilidad. Sin caché: cada venta, en cualquier canal, se refleja en la siguiente consulta.
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    if (tooMany(request)) throw new ApiError(429, 'rate_limited')
    const p = new URL(request.url).searchParams
    const experience = experienceById((p.get('experience') ?? '') as never)
    if (!experience) throw new ApiError(400, 'experience')
    const today = todayInColombia()
    const fromRaw = p.get('from') ?? today
    if (!parseISODate(fromRaw)) throw new ApiError(400, 'date')
    const from = fromRaw < today ? today : fromRaw
    const toRaw = p.get('to') ?? from
    if (!parseISODate(toRaw) || toRaw < fromRaw) throw new ApiError(400, 'date')
    const last = addDaysISO(from, MAX_DAYS)
    const to = toRaw > last ? last : toRaw < from ? from : toRaw
    const slots = await publicAvailability(experience.id, from, to)
    // Sin respuesta de la base (o sin la migración): sin límites conocidos. La base igual rechaza al guardar lo que no cabe.
    return json({ experience: experience.id, from, to, slots: slots ?? {}, known: slots !== null })
  })
}
