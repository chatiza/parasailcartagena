import { requireCronAuth } from './_lib/auth.js'
import { authorizeHook, handleCampaignWebhook, runCampaignTick, syncCampaignStatuses } from './_lib/campaigns.js'
import { runAutoCrossSell, runAutoRebuy } from './_lib/autoCrossSell.js'
import { ApiError, handle, json } from './_lib/http.js'

/**
 * Comunicación → Campañas (servidor):
 *  - GET  /api/campaigns?task=send  → tarea de Vercel Cron CADA MINUTO: envía el siguiente lote (ver `runCampaignTick`). Con CRON_SECRET.
 *  - GET  /api/campaigns?task=sync  → tarea cada 10 min: trae de Superchat entregados, leídos, fallidos, respuestas y clics. Con CRON_SECRET.
 *  - GET  /api/campaigns?task=auto  → tarea cada 15 min: la venta cruzada y la recompra automáticas del día (cada una una vez al día,
 *    desde su hora; ver `runAuto`). Apagadas mientras no se enciendan en Campañas → Automática. Con CRON_SECRET.
 *  - POST /api/campaigns?hook=<clave> → avisos de Superchat (fallos y respuestas «BAJA»). La clave y el secreto de la firma los crea el panel
 *    (Campañas → Ajustes → «Conectar avisos de Superchat») y solo los lee el servidor.
 */

const MAX_BODY = 256_000

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    const task = new URL(request.url).searchParams.get('task')
    if (task === 'send') return json(await runCampaignTick())
    if (task === 'sync') return json(await syncCampaignStatuses())
    if (task === 'auto') {
      // Una no frena a la otra: si la venta cruzada falla, la recompra igual se arma (y al revés).
      const [crossSell, rebuy] = await Promise.all([
        runAutoCrossSell().catch((e: unknown) => ({ error: String(e) })),
        runAutoRebuy().catch((e: unknown) => ({ error: String(e) })),
      ])
      return json({ ...crossSell, rebuy })
    }
    throw new ApiError(404, 'not_found')
  })
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > MAX_BODY) throw new ApiError(413, 'too_large')
    const raw = await request.text()
    if (raw.length > MAX_BODY) throw new ApiError(413, 'too_large')
    await authorizeHook(request, raw)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      throw new ApiError(400, 'invalid_body')
    }
    if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_body')
    return json({ ok: true, ...(await handleCampaignWebhook(body as Parameters<typeof handleCampaignWebhook>[0])) })
  })
}
