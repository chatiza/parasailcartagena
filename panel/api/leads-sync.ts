import { requireCronAuth } from './_lib/auth.js'
import { ApiError, handle, json } from './_lib/http.js'
import { syncTitleCodesSafely } from './_lib/admin/ad-titles.js'
import { syncChangelog } from './_lib/admin/changelog.js'
import { syncLeads } from './_lib/leads-sync.js'

/**
 * Tarea programada (Vercel Cron, cada hora): trae a la base los clientes de Superchat que escribieron a la línea de Parasail Cartagena, con su celular y el
 * anuncio de origen, para saber de qué anuncio vino cada venta (pantalla «Anuncios»). SOLO LEE Superchat. Protegida con CRON_SECRET.
 * Detalle y reglas: api/_lib/leads-sync.ts. También se puede lanzar a mano desde el panel («Sincronizar ahora»).
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    // Primero los títulos de los anuncios de Meta (con ellos se deduce el código de los clientes que traen título pero no código). Es un extra:
    // si Meta falla o no está conectada, los clientes se sincronizan igual.
    const titles = await syncTitleCodesSafely()
    const summary = await syncLeads({ budgetMs: 45_000 })
    // De paso (mismo horario) se traen los cambios nuevos de Meta a la bitácora. Si falla o Meta no está conectada, los clientes ya quedaron guardados.
    const changelog = await syncChangelog().then(
      (c) => ({ read: c.read, added: c.added }),
      (e: unknown) => ({ error: e instanceof ApiError ? e.code : 'changelog_failed' }),
    )
    return json({ ...summary, titles, changelog })
  })
}
