import { ACCOUNT_NUMBER, DEFAULT_TRANSFER_CLOSING, DEFAULT_TRANSFER_INTRO, TRANSFER_LIMITS } from '../../../src/lib/transferAccounts.js'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { logIntegration } from '../integration-log.js'
import { fetchTemplate, uploadFile } from '../superchat.js'
import { ACCOUNT_COLUMNS, accountImageName, type StoredTransferAccount } from '../transferAccounts.js'
import { panelIdsFor, pickTemplate } from '../templates.js'
import { isUuid } from './lists.js'
import { readJpeg, removeUploaded, storeJpeg } from './product-photos.js'
import { requireRole, type Session } from './session.js'
import { userRest } from './supabase.js'

/**
 * Finanzas → Cuentas para recibir (solo administrador): las cuentas a las que transfiere el cliente que toca «Transferencia» en la
 * cotización, con su imagen (el QR), y el saludo y el cierre que las acompañan. Lecturas y escrituras con el JWT del administrador: la RLS
 * de las tablas es la barrera real. La imagen llega como JPG (el panel la convierte), se guarda en Storage como las fotos de los productos
 * y se sube una vez a Superchat para mandarla sin volver a subirla.
 */

const bad = (code = 'invalid_data'): ApiError => new ApiError(400, code)

/** Un texto de una línea, sin espacios de más, con tope. `undefined` si no vino. */
function text(body: Record<string, unknown>, key: keyof typeof TRANSFER_LIMITS): string | undefined {
  const v = body[key]
  if (v === undefined) return undefined
  if (typeof v !== 'string') throw bad()
  const t = v.replace(/\s+/g, ' ').trim()
  if (t.length > TRANSFER_LIMITS[key]) throw bad('text_too_long')
  return t
}

/** Un texto de varias líneas (saludo y cierre): conserva los saltos, quita los espacios de los bordes. */
function longText(body: Record<string, unknown>, key: 'intro' | 'closing'): string | undefined {
  const v = body[key]
  if (v === undefined) return undefined
  if (typeof v !== 'string') throw bad()
  const t = v.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (t.length > TRANSFER_LIMITS[key]) throw bad('text_too_long')
  return t
}

/** Los campos de una cuenta que vinieron, validados. */
function accountPatch(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ['bank', 'account_type', 'number', 'bre_key', 'holder', 'holder_id', 'note'] as const) {
    const v = text(body, key)
    if (v !== undefined) out[key] = v
  }
  if (out.bank !== undefined && !out.bank) throw bad('bank_required')
  if (typeof out.number === 'string' && !ACCOUNT_NUMBER.test(out.number)) throw bad('invalid_account_number')
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw bad()
    out.active = body.active
  }
  if (body.position !== undefined) {
    if (typeof body.position !== 'number' || !Number.isInteger(body.position) || body.position < 0 || body.position > 1000) throw bad()
    out.position = body.position
  }
  return out
}

type Settings = { intro: string; closing: string }

/** Las cuentas (todas, en su orden) y los textos. `null` si las tablas aún no existen (falta aplicar el SQL). */
async function readAll(token: string): Promise<{ accounts: StoredTransferAccount[]; settings: Settings } | null> {
  try {
    const [a, s] = await Promise.all([
      userRest<StoredTransferAccount[]>(token, `transfer_accounts?select=${ACCOUNT_COLUMNS}&order=position.asc,created_at.asc`),
      userRest<Settings[]>(token, 'transfer_message_settings?select=intro,closing&limit=1'),
    ])
    return { accounts: a.data ?? [], settings: { intro: s.data[0]?.intro ?? DEFAULT_TRANSFER_INTRO, closing: s.data[0]?.closing ?? DEFAULT_TRANSFER_CLOSING } }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'migration_pending') return null
    throw e
  }
}

/** Solo UNA cuenta recibe a la vez: al prender esta se apagan las demás (primero se prende esta: nunca quedan todas apagadas). */
async function turnOffOthers(session: Session, id: string): Promise<void> {
  await userRest<unknown[]>(session.token, `transfer_accounts?id=neq.${id}&active=is.true`, {
    method: 'PATCH',
    body: JSON.stringify({ active: false, updated_by: session.me.id }),
    headers: { prefer: 'return=minimal' },
  })
}

async function readAccount(token: string, id: string): Promise<StoredTransferAccount> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const { data } = await userRest<StoredTransferAccount[]>(token, `transfer_accounts?id=eq.${id}&select=${ACCOUNT_COLUMNS}`)
  if (!data[0]) throw new ApiError(404, 'not_found')
  return data[0]
}

/** Lo que sale hoy sin cuentas activas: la plantilla «datos para transferir» del panel (o de Vercel), con su nombre en Superchat. */
async function fallbackTemplate(): Promise<{ id: string; name: string | null } | null> {
  const id = pickTemplate('transferData', await panelIdsFor(['transferData']))
  if (!id) return null
  if (!env.superchatApiKey()) return { id, name: null }
  const info = await fetchTemplate(id)
  return { id, name: 'error' in info ? null : (info.name ?? null) }
}

/** GET /api/admin/transfer-accounts · las cuentas, los textos y la plantilla que sale cuando no hay ninguna activa. */
export async function getTransferAccounts(session: Session): Promise<Response> {
  requireRole(session, 'admin')
  const [all, fallback] = await Promise.all([readAll(session.token), fallbackTemplate().catch(() => null)])
  // El archivo de Superchat no le sirve al panel: solo si la imagen ya está lista para mandarse.
  const accounts = (all?.accounts ?? []).map(({ superchat_file_id, ...a }) => ({ ...a, image_ready: !!superchat_file_id }))
  return json({
    migration_pending: !all,
    accounts,
    settings: all?.settings ?? { intro: DEFAULT_TRANSFER_INTRO, closing: DEFAULT_TRANSFER_CLOSING },
    fallback,
  })
}

/** POST /api/admin/transfer-accounts · agrega una cuenta (al final). Necesita banco y número o llave; la imagen se agrega después. */
export async function createTransferAccount(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const patch = accountPatch(body)
  if (!patch.bank) throw bad('bank_required')
  if (!patch.number && !patch.bre_key) throw bad('number_or_key_required')
  const all = await readAll(session.token)
  if (!all) throw new ApiError(503, 'migration_pending')
  // Una cuenta nueva no cambia quién recibe: queda guardada y se elige después. Si no hay ninguna recibiendo, recibe esta.
  patch.active = !all.accounts.some((a) => a.active)
  if (patch.position === undefined) {
    patch.position = Math.min(1000, all.accounts.reduce((m, a) => Math.max(m, a.position + 1), 0))
  }
  const { data } = await userRest<StoredTransferAccount[]>(session.token, `transfer_accounts?select=${ACCOUNT_COLUMNS}`, {
    method: 'POST',
    body: JSON.stringify({ ...patch, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!data[0]) throw new ApiError(502, 'storage_error')
  return json({ ok: true, id: data[0].id })
}

/** POST /api/admin/transfer-accounts/:id · cambia los datos de la cuenta o la pone a recibir (`active: true` apaga las demás). */
export async function updateTransferAccount(session: Session, id: string, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const before = await readAccount(session.token, id)
  const patch = accountPatch(body)
  if (!Object.keys(patch).length) throw bad()
  const number = (patch.number ?? before.number) as string
  const key = (patch.bre_key ?? before.bre_key) as string
  if (!number && !key && !before.image_path) throw bad('number_or_key_required')
  await userRest<unknown[]>(session.token, `transfer_accounts?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...patch, updated_by: session.me.id }),
    headers: { prefer: 'return=minimal' },
  })
  if (patch.active === true) await turnOffOthers(session, id)
  return json({ ok: true })
}

/** POST /api/admin/transfer-accounts/:id/delete · borra la cuenta y su imagen. */
export async function deleteTransferAccount(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  const before = await readAccount(session.token, id)
  await userRest<unknown[]>(session.token, `transfer_accounts?id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } })
  await removeUploaded(before.image_path)
  return json({ ok: true })
}

/**
 * POST /api/admin/transfer-accounts/:id/image (cuerpo: el JPG) · pone o cambia la imagen de la cuenta (el QR). Se guarda en Storage (el
 * panel la muestra) y se sube a Superchat (así sale al instante). Si Superchat falla, se sube la primera vez que un cliente la pida.
 */
export async function uploadTransferAccountImage(session: Session, id: string, request: Request): Promise<Response> {
  requireRole(session, 'admin')
  const before = await readAccount(session.token, id)
  const bytes = await readJpeg(request)
  const path = await storeJpeg(bytes, 'cuenta')
  const up = env.superchatApiKey() ? await uploadFile({ bytes, filename: accountImageName(before.bank), mimeType: 'image/jpeg' }) : null
  if (up && !up.ok) await logIntegration('whatsapp', 'warning', `No se pudo subir a Superchat la imagen de la cuenta ${before.bank} (${up.reason}): se intentará de nuevo cuando un cliente pida los datos`, { detail: { account: id } })
  try {
    await userRest<unknown[]>(session.token, `transfer_accounts?id=eq.${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ image_path: path, superchat_file_id: up?.ok ? up.id : null, updated_by: session.me.id }),
      headers: { prefer: 'return=minimal' },
    })
  } catch (e) {
    await removeUploaded(path)
    throw e
  }
  await removeUploaded(before.image_path)
  return json({ ok: true, image_path: path, image_ready: !!up?.ok })
}

/** POST /api/admin/transfer-accounts/:id/image/delete · quita la imagen (la cuenta debe quedar con número o llave). */
export async function deleteTransferAccountImage(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  const before = await readAccount(session.token, id)
  if (!before.number && !before.bre_key) throw bad('number_or_key_required')
  await userRest<unknown[]>(session.token, `transfer_accounts?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ image_path: null, superchat_file_id: null, updated_by: session.me.id }),
    headers: { prefer: 'return=minimal' },
  })
  await removeUploaded(before.image_path)
  return json({ ok: true })
}

/** POST /api/admin/transfer-accounts/settings · el saludo antes de los datos y el mensaje de cierre. Vacío = el texto de siempre. */
export async function saveTransferSettings(session: Session, body: Record<string, unknown>): Promise<Response> {
  requireRole(session, 'admin')
  const patch: Partial<Settings> = {}
  const intro = longText(body, 'intro')
  const closing = longText(body, 'closing')
  if (intro !== undefined) patch.intro = intro || DEFAULT_TRANSFER_INTRO
  if (closing !== undefined) patch.closing = closing || DEFAULT_TRANSFER_CLOSING
  if (!Object.keys(patch).length) throw bad()
  const { data } = await userRest<unknown[]>(session.token, 'transfer_message_settings?singleton=eq.true', {
    method: 'PATCH',
    body: JSON.stringify({ ...patch, updated_by: session.me.id }),
    headers: { prefer: 'return=representation' },
  })
  if (!data.length) throw new ApiError(503, 'migration_pending')
  return json({ ok: true })
}
