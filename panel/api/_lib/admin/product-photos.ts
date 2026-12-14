import { randomBytes } from 'node:crypto'
import { env } from '../env.js'
import { ApiError, json } from '../http.js'
import { isUuid } from './lists.js'
import { requireRole, type Session } from './session.js'
import { userRest, userRpc } from './supabase.js'

/**
 * Fotos de los productos del catálogo (solo el administrador). El panel convierte la foto a JPG liviano en el navegador y la manda tal
 * cual (cuerpo binario, no JSON); aquí se guarda en Supabase Storage (bucket público «product-photos») con un nombre nuevo y la base
 * apunta a /fotos/<archivo> (vercel.json la sirve desde nuestro dominio). Quién puede cambiarla lo decide la base (admin_set_product_photo).
 */

export const BUCKET = 'product-photos'
const MAX_BYTES = 2 * 1024 * 1024
/** Ruta de una foto subida (las de la web empiezan por /photos/ y no se borran). */
const UPLOADED = /^\/fotos\/([A-Za-z0-9][A-Za-z0-9._-]{0,119}\.jpe?g)$/

const storageUrl = (file: string): string => {
  const url = env.supabaseUrl()
  if (!url) throw new ApiError(503, 'storage_not_configured')
  return `${url}/storage/v1/object/${BUCKET}/${file}`
}
const serviceHeaders = (): Record<string, string> => {
  const key = env.supabaseKey()
  if (!key) throw new ApiError(503, 'storage_not_configured')
  return { apikey: key, authorization: `Bearer ${key}` }
}

/** Dirección pública (para el servidor que arma el PDF) de una foto subida: /fotos/<archivo> → Supabase Storage. */
export const uploadedPublicUrl = (path: string): string | null => {
  const m = UPLOADED.exec(path)
  const url = env.supabaseUrl()
  return m && url ? `${url}/storage/v1/object/public/${BUCKET}/${m[1]}` : null
}

export async function removeUploaded(path: string | null | undefined): Promise<void> {
  const m = path ? UPLOADED.exec(path) : null
  if (!m) return
  await fetch(storageUrl(m[1]!), { method: 'DELETE', headers: serviceHeaders(), signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
}

async function currentPhoto(session: Session, id: string): Promise<string | null> {
  const { data } = await userRest<{ photo_url: string | null }[]>(session.token, `sale_products?id=eq.${id}&select=photo_url`)
  if (!data[0]) throw new ApiError(404, 'not_found')
  return data[0].photo_url
}

/** Lee el cuerpo binario con tope de tamaño (se rechaza por cabecera antes de leer). */
export async function readJpeg(request: Request): Promise<Uint8Array> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) throw new ApiError(413, 'photo_too_large')
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.length > MAX_BYTES) throw new ApiError(413, 'photo_too_large')
  // Solo JPG de verdad (FF D8 FF), sin importar lo que diga la cabecera.
  if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new ApiError(400, 'invalid_photo')
  return bytes
}

/** Guarda un JPG en Storage con nombre nuevo (`<prefijo>-<12 hex>.jpg`) y devuelve su ruta de marca: /fotos/<archivo>. */
export async function storeJpeg(bytes: Uint8Array, prefix: string): Promise<string> {
  const file = `${prefix}-${randomBytes(6).toString('hex')}.jpg`
  const up = await fetch(storageUrl(file), {
    method: 'POST',
    // Nombre nuevo en cada cambio: el navegador y la CDN la pueden guardar para siempre.
    headers: { ...serviceHeaders(), 'content-type': 'image/jpeg', 'cache-control': 'max-age=31536000', 'x-upsert': 'false' },
    body: bytes as BodyInit,
    signal: AbortSignal.timeout(20_000),
  })
  if (!up.ok) {
    console.error('[fotos] Storage rechazó la foto', up.status, await up.text().catch(() => ''))
    throw new ApiError(502, 'photo_upload_failed')
  }
  return `/fotos/${file}`
}

/** POST /api/admin/products/:id/photo (cuerpo: el JPG) · pone o cambia la foto del producto. */
export async function uploadProductPhoto(session: Session, id: string, request: Request): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const before = await currentPhoto(session, id)
  const path = await storeJpeg(await readJpeg(request), id.slice(0, 8))
  try {
    await userRpc(session.token, 'admin_set_product_photo', { p_id: id, p_photo: path })
  } catch (e) {
    await removeUploaded(path)
    throw e
  }
  await removeUploaded(before)
  return json({ ok: true, photo_url: path })
}

/** POST /api/admin/products/:id/photo/delete · quita la foto del producto. */
export async function deleteProductPhoto(session: Session, id: string): Promise<Response> {
  requireRole(session, 'admin')
  if (!isUuid(id)) throw new ApiError(404, 'not_found')
  const before = await currentPhoto(session, id)
  await userRpc(session.token, 'admin_set_product_photo', { p_id: id, p_photo: null })
  await removeUploaded(before)
  return json({ ok: true, photo_url: null })
}

/**
 * POST /api/admin/quote-photos (cuerpo: el JPG) · foto propia de un producto de una cotización (asesor o administrador), subida mientras
 * se arma (la cotización puede no existir todavía). Devuelve la ruta (/fotos/q-…jpg) que el panel manda en save_quote. La foto no se borra
 * al cambiarla: una cotización ya enviada o vendida la sigue mostrando.
 */
export async function uploadQuotePhoto(session: Session, request: Request): Promise<Response> {
  requireRole(session, 'admin', 'advisor')
  return json({ ok: true, photo_url: await storeJpeg(await readJpeg(request), 'q') })
}
