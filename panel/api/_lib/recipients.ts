import { env } from './env.js'
import { logIntegration } from './integration-log.js'

/**
 * Los avisos de WhatsApp cuyos destinatarios se administran en el panel («Avisos WhatsApp»): `paidAdvisor` ✅ venta pagada
 * (plantilla `alerta_venta_pagada`) y `pendingAdvisor` ⏳ pago pendiente (`alerta_venta_sin_pago`).
 */
export type AlertKind = 'paidAdvisor' | 'pendingAdvisor'
export type SalesAlertKind = 'paidAdvisor' | 'pendingAdvisor'

/**
 * De dónde sale cada aviso: la tabla de destinatarios de su módulo, la tabla de ajustes con la bandera `managed` (¿la lista ya se
 * administra en el panel?), la columna que el número debe tener activada (solo ventas: cada número elige) y la variable de Vercel de
 * antes. Las listas y las banderas son independientes: pasar las ventas al panel no cambia a dónde van las alertas de visitas.
 */
const SOURCE = {
  paidAdvisor: { table: 'whatsapp_recipients', settings: 'whatsapp_report_settings', flag: 'notify_paid', legacy: () => env.advisorWhatsapp() },
  pendingAdvisor: { table: 'whatsapp_recipients', settings: 'whatsapp_report_settings', flag: 'notify_pending', legacy: () => env.advisorWhatsapp() },
} as const

const E164 = /^\+[1-9]\d{7,14}$/

const read = (url: string, key: string, path: string): Promise<Response> =>
  fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5_000) })

/** La tabla aún no existe (falta aplicar la migración): estado conocido, no es un error que alertar. */
const notReady = (res: Response): boolean => res.status === 404

/** Productos con columna propia en la matriz de avisos (Configuración → Notificaciones). */
export const NOTIFY_PRODUCTS = ['parasail'] as const

/**
 * La columna de la matriz que le toca a un producto: la suya, o «otro» (Otros productos) para cualquier otro plan vendido como
 * «Otro producto o plan…». Así quien solo debe ver el parasail puede apagar los demás.
 */
export const matrixKey = (experienceId: string): string => ((NOTIFY_PRODUCTS as readonly string[]).includes(experienceId) ? experienceId : 'otro')

/** Producto de un texto libre (plan de un potencial de Superchat): «Parasail al atardecer» → parasail. */
export function productOfText(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase()
  if (/parasail|parasailing|paracaidas|paracaídas/.test(t)) return 'parasail'
  return null
}

/**
 * Un número que recibe un aviso de venta y QUÉ productos de esa venta le tocan (`null` = todos: no apagó ninguno de la venta).
 * `providerId`: el número es de un proveedor u operador (p. ej. un guía de Marine Parasail; migración 20270221000000). Vacío = administración, finanzas…
 */
export interface AlertRecipient {
  phone: string
  products: string[] | null
  providerId?: string | null
}

/** Lo que dice quién opera una reserva: capacidad habitual o un operador alternativo, y su proveedor y operador. */
export interface OperatedRow {
  experience_id: string
  fulfillment?: string | null
  provider_id?: string | null
  operator_id?: string | null
}

/**
 * ¿Le toca esta reserva al número de un proveedor u operador? Las reservas habituales le llegan como siempre (lo decide la matriz por
 * producto). Una reserva con operador ALTERNATIVO solo le llega si es de su proveedor o de su operador: así el proveedor habitual no recibe la
 * confirmación de una reserva que opera otro. Los números sin ligar a un proveedor reciben todo.
 */
export function involvesRecipient(row: OperatedRow, providerId: string | null | undefined): boolean {
  if (!providerId || row.fulfillment !== 'alternative') return true
  return row.provider_id === providerId || row.operator_id === providerId
}

/**
 * De la lista de ventas, los productos que cada número tiene APAGADOS entre los de esta venta (Configuración → Notificaciones); un plan
 * fuera de la matriz cuenta como «otro» (Otros productos). Sin productos (aviso sin detalle) no hay nada apagado. Si la tabla de la matriz no existe aún (migración pendiente), tampoco: se envía como antes.
 */
async function offByRecipient(url: string, key: string, known: string[]): Promise<Map<string, Set<string>>> {
  const off = new Map<string, Set<string>>()
  if (!known.length) return off
  const res = await read(url, key, `whatsapp_recipient_products?select=recipient_id,experience_id&enabled=eq.false&experience_id=in.(${known.join(',')})`)
  if (notReady(res) || res.status === 400) return off
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  for (const r of (await res.json()) as { recipient_id?: string; experience_id?: string }[]) {
    if (!r.recipient_id || !r.experience_id) continue
    off.set(r.recipient_id, (off.get(r.recipient_id) ?? new Set()).add(r.experience_id))
  }
  return off
}

/**
 * Quién recibe el aviso `kind` y, en los avisos de VENTA, qué productos de la venta le tocan a cada uno.
 *  - Si el administrador ya gestiona esa lista en el panel: solo los números ACTIVOS que tienen ese aviso activado. Una lista vacía
 *    significa que nadie lo recibe (y así debe ser: quitar un número lo quita de verdad). En los avisos de VENTA, además, `products`
 *    (los productos de la venta) se cruza con la matriz persona × producto: quien tiene apagados todos esos productos no lo recibe, y
 *    quien tiene apagados solo algunos lo recibe con `products` = los que sí le tocan (p. ej. quien solo tiene parasail, en una venta de
 *    parasail + otro plan recibe `['parasail']`: su aviso debe hablar solo del parasail).
 *  - Si no (todavía no se ha pasado al panel, la migración no está aplicada o la base no responde): la variable de Vercel de siempre
 *    (ADVISOR_WHATSAPP), con todos los productos, para que un fallo aquí nunca deje un aviso sin enviar.
 * Nunca lanza.
 */
export async function alertRecipients(kind: AlertKind, products: string[] = []): Promise<AlertRecipient[]> {
  const src = SOURCE[kind]
  const all = (phones: string[]): AlertRecipient[] => phones.map((phone) => ({ phone, products: null }))
  const fallback = all(src.legacy())
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) return fallback
  try {
    const listPath = (cols: string) => `${src.table}?select=${cols}&active=eq.true${src.flag ? `&${src.flag}=eq.true` : ''}&order=created_at.asc`
    const [settings, first] = await Promise.all([
      read(url, key, `${src.settings}?select=managed&limit=1`),
      read(url, key, listPath(src.flag ? 'id,phone,provider_id' : 'id,phone')),
    ])
    // Sin la columna provider_id (falta la migración del operador alternativo): la lista de siempre, sin ligar a nadie.
    const rows = src.flag && first.status === 400 ? await read(url, key, listPath('id,phone')) : first
    if (notReady(settings) || notReady(rows)) return fallback
    if (!settings.ok || !rows.ok) throw new Error(`HTTP ${settings.status}/${rows.status}`)
    const managed = ((await settings.json()) as { managed?: boolean }[])[0]?.managed === true
    if (!managed) return fallback
    const known = [...new Set(products.filter((p) => !!p).map(matrixKey))]
    const off = await offByRecipient(url, key, known)
    const out = new Map<string, AlertRecipient>()
    for (const r of (await rows.json()) as { id?: string; phone?: string; provider_id?: string | null }[]) {
      if (typeof r.phone !== 'string' || !E164.test(r.phone) || out.has(r.phone)) continue
      // Solo si el número es de un proveedor u operador (así los demás quedan igual que antes).
      const link = typeof r.provider_id === 'string' && r.provider_id ? { providerId: r.provider_id } : {}
      const offHere = (r.id && off.get(r.id)) || null
      if (!offHere) {
        out.set(r.phone, { phone: r.phone, products: null, ...link })
        continue
      }
      const mine = known.filter((p) => !offHere.has(p))
      // Tiene apagados todos los productos de la venta: no recibe el aviso.
      if (!mine.length) continue
      out.set(r.phone, { phone: r.phone, products: mine, ...link })
    }
    return [...out.values()]
  } catch (e) {
    console.error('[recipients] no se pudo leer la lista de destinatarios; se usa la variable de Vercel', e)
    await logIntegration('whatsapp', 'warning', `No se pudo leer la lista de «Avisos WhatsApp»: el aviso (${kind}) se envió a los números de ADVISOR_WHATSAPP`, { detail: { kind, error: String(e) } })
    return fallback
  }
}

/** Solo los números (E.164) que reciben el aviso `kind` (ver `alertRecipients`). Para avisos de un solo producto o sin detalle por producto. */
export const alertNumbers = async (kind: AlertKind, products: string[] = []): Promise<string[]> => (await alertRecipients(kind, products)).map((r) => r.phone)

/**
 * Lo que le toca a un destinatario de una lista de productos: los que tiene encendidos (un plan fuera de la matriz cuenta como «otro») y,
 * si el número es de un proveedor u operador, sin las reservas con operador alternativo que no son suyas (ver `involvesRecipient`).
 */
export function rowsForRecipient<T extends OperatedRow>(rows: T[], products: string[] | null, providerId?: string | null): T[] {
  return rows.filter((r) => (!products || products.includes(matrixKey(r.experience_id))) && involvesRecipient(r, providerId))
}

/** Los números (E.164) que reciben el aviso `kind` de estas reservas: la matriz por producto y quién opera cada una. Nunca lanza. */
export async function bookingAlertNumbers(kind: SalesAlertKind, rows: OperatedRow[]): Promise<string[]> {
  const list = await alertRecipients(kind, rows.map((r) => r.experience_id))
  return list.filter((r) => rowsForRecipient(rows, r.products, r.providerId).length > 0).map((r) => r.phone)
}

/** Cuántos números distintos reciben al menos uno de los avisos de venta (para el diagnóstico de WhatsApp). */
export async function salesAlertCount(): Promise<number> {
  const [paid, pending] = await Promise.all([alertNumbers('paidAdvisor'), alertNumbers('pendingAdvisor')])
  return new Set([...paid, ...pending]).size
}

/**
 * Los potenciales (y sus cotizaciones) son de cada asesor: solo él y el administrador los ven. Por eso los avisos de UN potencial o de UNA
 * cotización no van a la lista de ventas (ahí hay otros asesores), sino al WhatsApp de su dueño (Configuración → Usuarios). Si no tiene
 * dueño, no está activo o no tiene número, a los administradores activos con WhatsApp. Si la base no responde: a nadie del equipo (queda en
 * Errores de integración), nunca a otro asesor. Nunca lanza.
 */
export async function ownerOrAdminNumbers(ownerId: string | null | undefined): Promise<string[]> {
  const url = env.supabaseUrl()
  const key = env.supabaseKey()
  if (!url || !key) return []
  try {
    const res = await read(url, key, 'staff?select=user_id,role,whatsapp&active=eq.true&role=in.(admin,advisor)')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const rows = (await res.json()) as { user_id?: string; role?: string; whatsapp?: string | null }[]
    const ok = (p: unknown): p is string => typeof p === 'string' && E164.test(p)
    const own = ownerId ? rows.find((r) => r.user_id === ownerId)?.whatsapp : null
    if (ok(own)) return [own]
    return [...new Set(rows.filter((r) => r.role === 'admin').map((r) => r.whatsapp).filter(ok))]
  } catch (e) {
    console.error('[recipients] no se pudo leer el WhatsApp del dueño', e)
    await logIntegration('whatsapp', 'warning', 'No se pudo leer el WhatsApp del asesor dueño: el aviso del potencial o la cotización no se envió al equipo', { detail: { owner: ownerId ?? null, error: String(e) } })
    return []
  }
}
