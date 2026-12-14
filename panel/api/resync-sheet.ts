import { requireCronAuth } from './_lib/auth.js'
import { handle, json } from './_lib/http.js'
import { backupToSheet } from './_lib/sheets.js'
import { syncManualToSheet } from './_lib/admin/handlers.js'
import { listBookings, type PaymentStatus } from './_lib/store.js'

const PAGE = 100
const EVENT_BY_STATUS: Record<PaymentStatus, string> = {
  pending_payment: 'created',
  paid: 'SALE_APPROVED',
  payment_failed: 'SALE_REJECTED',
  refunded: 'VOID_APPROVED',
  expired: 'EXPIRED',
}

/**
 * Reconstruye la hoja de Google desde Supabase (la fuente de verdad). Útil tras cambiar el diseño de la hoja.
 * Uso: curl -H "Authorization: Bearer $CRON_SECRET" "https://<dominio>/api/resync-sheet?offset=0"
 * Procesa hasta 100 reservas por llamada (de la más antigua a la más reciente, para que la nueva quede arriba)
 * y devuelve `next` para la siguiente tanda.
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    requireCronAuth(request)
    const offset = Math.max(0, Number(new URL(request.url).searchParams.get('offset')) || 0)
    const rows = await listBookings(PAGE, offset)
    // Las ventas manuales (WhatsApp / llamada) se escriben con su producto, hora y lo cobrado; las de la web, como siempre.
    for (const b of rows) {
      if ((b as { source?: string }).source === 'manual') await syncManualToSheet(b.id)
      else await backupToSheet(b, EVENT_BY_STATUS[b.status] ?? 'created')
    }
    console.info(`[resync-sheet] ${rows.length} reserva(s) enviadas a la hoja (desde ${offset})`)
    return json({ synced: rows.length, next: rows.length === PAGE ? offset + PAGE : null })
  })
}
