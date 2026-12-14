import { env } from '../env.js'
import { ApiError } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { todayInColombia } from '../validate.js'
import type { Session } from './session.js'
import { serviceFetch } from './supabase.js'

/**
 * Importa a Supabase lo único que hoy vive SOLO en Google Sheets: la casilla "Saldo cobrado ☑", el método de cobro y las notas
 * del equipo (ver docs/dashboard/01-diagnostico.md). Conciliación, no migración ciega:
 *  - La clave es el ID de reserva (columna "ID de reserva"). Nunca se crean reservas desde la hoja: las filas con un ID que no
 *    existe en Supabase se reportan como huérfanas.
 *  - Cada saldo cobrado entra al ledger como pago MANUAL "pendiente de verificación" (el administrador lo aprueba), con
 *    `source_key = sheet:<id>:saldo`: repetir la importación no duplica nada.
 *  - Con `dryRun` (por defecto) solo se calcula el informe; no se escribe nada.
 *  - La respuesta cruda de la hoja se guarda en la bitácora como copia de seguridad antes de escribir.
 */

interface SheetRow {
  id: string
  cobrado: boolean
  metodo: string
  notas: string
}

interface BookingLite {
  id: string
  date: string
  online_status: string
  booking_status: string
  payable_cop: number
  net_paid_cop: number
  unverified_cop: number
  notes: string | null
}

export interface ImportReport {
  dryRun: boolean
  sheetRows: number
  matched: number
  orphans: string[]
  notChecked: number
  toCreate: { id: string; amountCop: number; method: string }[]
  skipped: { id: string; reason: string }[]
  created: number
  notesImported: number
}

const METHODS: Record<string, string> = { efectivo: 'efectivo', transferencia: 'transferencia', nequi: 'nequi', datafono: 'datafono', 'datáfono': 'datafono' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parseSheet(raw: unknown): SheetRow[] {
  const rows = (raw as { rows?: unknown })?.rows
  if (!Array.isArray(rows)) throw new ApiError(502, 'sheets_bad_response')
  return rows
    .map((r) => r as Record<string, unknown>)
    .filter((r) => typeof r.id === 'string' && r.id.trim())
    .map((r) => ({ id: String(r.id).trim(), cobrado: r.cobrado === true, metodo: String(r.metodo ?? '').trim(), notas: String(r.notas ?? '').trim().slice(0, 500) }))
}

export async function importSheetCollections(session: Session, dryRun: boolean): Promise<ImportReport> {
  const url = env.sheetsUrl()
  const secret = env.sheetsSecret()
  if (!url || !secret) throw new ApiError(503, 'sheets_not_configured')

  let sheet: SheetRow[]
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret, action: 'export' }),
      signal: AbortSignal.timeout(40_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    sheet = parseSheet(await res.json())
  } catch (e) {
    await logIntegration('sheets', 'error', 'No se pudo leer la hoja para importar saldos cobrados', { detail: { error: String(e) } })
    throw e instanceof ApiError ? e : new ApiError(502, 'sheets_unavailable')
  }

  const report: ImportReport = { dryRun, sheetRows: sheet.length, matched: 0, orphans: [], notChecked: 0, toCreate: [], skipped: [], created: 0, notesImported: 0 }
  const valid = sheet.filter((r) => UUID.test(r.id))
  report.orphans.push(...sheet.filter((r) => !UUID.test(r.id)).map((r) => r.id))

  const found = new Map<string, BookingLite>()
  for (let i = 0; i < valid.length; i += 50) {
    const ids = valid.slice(i, i + 50).map((r) => r.id)
    const res = await serviceFetch(`/rest/v1/admin_bookings?select=id,date,online_status,booking_status,payable_cop,net_paid_cop,unverified_cop,notes&id=in.(${ids.join(',')})`)
    if (!res.ok) throw new ApiError(502, 'storage_error')
    for (const b of (await res.json()) as BookingLite[]) found.set(b.id, b)
  }
  const already = new Set<string>()
  for (let i = 0; i < valid.length; i += 50) {
    const keys = valid.slice(i, i + 50).map((r) => `sheet:${r.id}:saldo`)
    const res = await serviceFetch(`/rest/v1/payments?select=source_key&source_key=in.(${keys.map((k) => `"${k}"`).join(',')})`)
    if (res.ok) for (const p of (await res.json()) as { source_key: string }[]) already.add(p.source_key)
  }

  for (const row of valid) {
    const b = found.get(row.id)
    if (!b) {
      report.orphans.push(row.id)
      continue
    }
    report.matched++
    if (!row.cobrado) {
      report.notChecked++
      continue
    }
    if (already.has(`sheet:${row.id}:saldo`)) {
      report.skipped.push({ id: row.id, reason: 'ya_importado' })
      continue
    }
    if (b.online_status !== 'paid') {
      report.skipped.push({ id: row.id, reason: 'sin_pago_en_linea' })
      continue
    }
    const amount = b.payable_cop - b.net_paid_cop - b.unverified_cop
    if (amount <= 0) {
      report.skipped.push({ id: row.id, reason: 'saldo_ya_registrado' })
      continue
    }
    report.toCreate.push({ id: row.id, amountCop: amount, method: METHODS[row.metodo.toLowerCase()] ?? 'otro' })
  }

  if (!dryRun) {
    // Copia de seguridad de lo que dijo la hoja ANTES de escribir.
    await logIntegration('import', 'info', `Importación de saldos desde Google Sheets (${report.toCreate.length} pagos por verificar)`, {
      detail: { by: session.me.id, backup: sheet, report: { ...report, toCreate: report.toCreate.length } },
    })
    const today = todayInColombia()
    for (const item of report.toCreate) {
      const b = found.get(item.id)!
      const res = await serviceFetch('/rest/v1/payments', {
        method: 'POST',
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify({
          booking_id: item.id,
          kind: 'manual',
          status: 'pending_verification',
          amount_cop: item.amountCop,
          method: item.method,
          reference: 'Hoja de Google',
          note: 'Importado de Google Sheets: el equipo marcó "Saldo cobrado". Verificar contra caja/banco.',
          occurred_at: b.date <= today ? `${b.date}T12:00:00-05:00` : new Date().toISOString(),
          reported_by: session.me.id,
          source: 'sheet_import',
          source_key: `sheet:${item.id}:saldo`,
        }),
      })
      if (res.ok) report.created++
      else if (res.status === 409) report.skipped.push({ id: item.id, reason: 'ya_importado' })
      else await logIntegration('import', 'error', 'No se pudo importar un saldo cobrado', { bookingId: item.id, detail: { status: res.status } })
    }
    // Las notas del equipo se importan solo donde la reserva aún no tiene notas (nunca se pisa lo escrito en el dashboard).
    for (const row of valid) {
      const b = found.get(row.id)
      if (!b || !row.notas || b.notes) continue
      const n = await serviceFetch(`/rest/v1/bookings?id=eq.${row.id}&notes=is.null`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ notes: `[Hoja de Google] ${row.notas}` }) })
      if (n.ok) report.notesImported++
    }
  }
  return report
}
