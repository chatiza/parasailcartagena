import { requireCronAuth } from './_lib/auth.js'
import { handle, json } from './_lib/http.js'
import { activeRecipients, claimToday, readSettings, saveResult, sendReport, systemReportData, yesterdayInColombia } from './_lib/ads-report.js'
import { runDueCustomReports, type DueResult } from './_lib/custom-report.js'
import { hourInColombia, todayInColombia } from './_lib/validate.js'

/**
 * Tarea programada (Vercel Cron, cada hora): los reportes por WhatsApp.
 *
 *  · El reporte diario de «Anuncios»: sale UNA vez al día, desde la hora elegida en el panel (hora de Colombia), con lo de AYER. Apagado,
 *    sin números o ya enviado hoy: no hace nada.
 *  · Los reportes a la medida (Comunicación → WhatsApp): cada uno sale una vez en sus días, desde su hora, a sus contactos. Van primero y
 *    nunca frenan al de Anuncios: si fallan (o la base aún no tiene sus tablas) el de Anuncios sale igual.
 *
 * Si una corrida falla a medias no se reintenta ese día (se marca antes de enviar, para no mandar dos veces); el resultado queda a la
 * vista en el panel.
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    const custom: DueResult[] = await runDueCustomReports().catch((e: unknown) => {
      console.error('[ads-report] reportes a la medida', e)
      return []
    })
    // La respuesta solo menciona los reportes a la medida cuando alguno tenía que salir.
    const done = (body: Record<string, unknown>) => json(custom.length ? { ...body, custom } : body)

    const s = await readSettings()
    if (!s.enabled) return done({ skipped: 'disabled' })
    const today = todayInColombia()
    if (hourInColombia() < s.send_hour) return done({ skipped: 'too_early' })
    if (s.last_sent_on && s.last_sent_on >= today) return done({ skipped: 'already_sent' })
    const to = await activeRecipients()
    if (!to.length) return done({ skipped: 'no_recipients' })
    if (!(await claimToday(today))) return done({ skipped: 'already_sent' })
    const day = yesterdayInColombia()
    const outcome = await sendReport({ day, to, settings: s, data: await systemReportData(day) })
    await saveResult(outcome)
    return done({ ok: true, day, sent: outcome.sent.filter((x) => x.ok).length, failed: outcome.sent.filter((x) => !x.ok).length })
  })
}
