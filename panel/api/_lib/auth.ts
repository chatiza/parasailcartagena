import { timingSafeEqual } from 'node:crypto'
import { env } from './env.js'
import { ApiError } from './http.js'

/** Exige `Authorization: Bearer <CRON_SECRET>` (lo envía Vercel Cron; también sirve para tareas manuales con curl). */
export function requireCronAuth(request: Request): void {
  const secret = env.cronSecret()
  if (!secret) throw new ApiError(503, 'cron_not_configured')
  const header = request.headers.get('authorization')
  const a = Buffer.from(`Bearer ${secret}`)
  const b = Buffer.from(header ?? '')
  if (!header || a.length !== b.length || !timingSafeEqual(a, b)) throw new ApiError(401, 'unauthorized')
}
