import { timingSafeEqual } from 'node:crypto'
import { ApiError, handle, json } from './_lib/http.js'
import { buildProviderSnapshot, isSheetProduct, sheetSecret } from './_lib/provider-sheet.js'

/**
 * Respaldo de solo lectura para el proveedor de un producto (hoy: el parasail, de Marine Parasail). Lo pide el Apps Script de su hoja de Google
 * (`google-apps-script/RespaldoProveedor.gs`) cada 15 minutos:
 *   GET /api/provider-sheet?product=parasail   ·   Authorization: Bearer <PROVIDER_SHEET_SECRET_PARASAIL>
 * Devuelve todas las reservas reales de ese producto y las ventas de los aliados. No escribe nada en la base.
 * Cada producto tiene su propio secreto: con el de uno no se puede leer otro.
 */
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const product = new URL(request.url).searchParams.get('product') ?? ''
    if (!isSheetProduct(product)) throw new ApiError(400, 'product')
    const secret = sheetSecret(product)
    if (!secret) throw new ApiError(503, 'not_configured')
    const a = Buffer.from(`Bearer ${secret}`)
    const b = Buffer.from(request.headers.get('authorization') ?? '')
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ApiError(401, 'unauthorized')
    return json(await buildProviderSnapshot(product))
  })
}
