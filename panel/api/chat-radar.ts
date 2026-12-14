import { requireCronAuth } from './_lib/auth.js'
import { handle, json } from './_lib/http.js'
import { runChatRadar } from './_lib/chatRadar.js'

/**
 * Tarea programada (Vercel Cron, cada 15 minutos): el RADAR DE CHATS de Copiloto. Lee en Superchat las conversaciones de la línea que tocan
 * (quién habló de último) y, con IA, clasifica las que tienen mensajes nuevos. SOLO LEE Superchat. Protegida con CRON_SECRET.
 * Detalle y reglas: api/_lib/chatRadar.ts.
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    return json(await runChatRadar({ budgetMs: 45_000 }))
  })
}
