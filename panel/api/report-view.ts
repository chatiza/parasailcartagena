import { clientIp } from './_lib/abuse.js'
import { serviceFetch } from './_lib/admin/supabase.js'
import { systemCustomData, tokenMatches, tokenRecipientId } from './_lib/custom-report.js'
import { ApiError, handle } from './_lib/http.js'
import { todayInColombia } from './_lib/validate.js'

/**
 * Enlace en vivo de un reporte a la medida (el botón «Ver en vivo» del PDF): los mismos datos del reporte, al día, para UN contacto.
 *   GET /api/report-view?t=<enlace>[&day=AAAA-MM-DD]
 *
 * No hay usuario ni contraseña: el enlace ES la llave (id del contacto + firma del servidor). Abre solo si el contacto sigue activo, su
 * reporte tiene el enlace en vivo encendido y la firma es la de su versión actual; si no, responde lo mismo que a un enlace inventado.
 * Devuelve lo que ya trae el PDF (ventas, pasajeros, valores si el reporte los muestra y próximas salidas): nunca nombres, celulares ni
 * de dónde salió una venta. Solo lectura, de hoy hasta 62 días atrás.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/
const BACK_DAYS = 62
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Freno por IP (por instancia, en memoria): un contacto real abre su reporte unas pocas veces; esto corta a quien lo martille. */
const hits = new Map<string, { n: number; until: number }>()
const MAX_HITS = 120
const WINDOW_MS = 10 * 60_000
function throttle(key: string, now = Date.now()): void {
  const e = hits.get(key)
  if (e && e.until > now) {
    if (e.n >= MAX_HITS) throw new ApiError(429, 'too_many_requests')
    e.n++
  } else {
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k)
    hits.set(key, { n: 1, until: now + WINDOW_MS })
  }
}

interface Row {
  id: string
  name: string
  link_version: number
  report: { id: string; live_link: boolean } | null
}

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' },
  })

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    throttle(clientIp(request) ?? 'desconocida')
    const p = new URL(request.url).searchParams
    const token = p.get('t') ?? ''
    // El mismo «no existe» para un enlace mal formado, uno inventado, un contacto pausado y un reporte sin enlace en vivo.
    const gone = new ApiError(404, 'link_not_active')
    const id = tokenRecipientId(token)
    if (!id) throw gone
    const res = await serviceFetch(`/rest/v1/custom_report_recipients?id=eq.${id}&active=eq.true&select=id,name,link_version,report:custom_reports(id,live_link)&limit=1`)
    if (res.status === 404) throw new ApiError(503, 'migration_pending')
    if (!res.ok) throw new ApiError(502, 'storage_error')
    const row = ((await res.json()) as Row[])[0]
    if (!row || !row.report?.live_link || !tokenMatches(token, row)) throw gone

    const today = todayInColombia()
    const yesterday = addDays(today, -1)
    const min = addDays(today, -BACK_DAYS)
    const asked = p.get('day')
    const day = asked && DAY.test(asked) && asked >= min && asked <= today ? asked : yesterday
    return reply({ contact: row.name, today, yesterday, min, data: await systemCustomData(row.report.id, day) })
  })
}
