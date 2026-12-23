import { DEFAULT_TRANSFER_CLOSING, DEFAULT_TRANSFER_INTRO, sortAccounts, type TransferAccount } from '../../src/lib/transferAccounts.js'
import { uploadedPublicUrl } from './admin/product-photos.js'
import { serviceFetch } from './admin/supabase.js'
import { env } from './env.js'
import { uploadFile } from './superchat.js'

/**
 * Finanzas → Cuentas para recibir, del lado del envío: las cuentas ACTIVAS y los textos, leídos con la llave de servicio cuando el cliente
 * toca «Transferencia», y el archivo de Superchat de la imagen de cada cuenta (se sube una vez y se guarda su `fi_…`).
 */

export interface StoredTransferAccount extends TransferAccount {
  /** La imagen ya subida a Superchat (`fi_…`), para mandarla sin volver a subirla. */
  superchat_file_id: string | null
}

export interface TransferConfig {
  accounts: StoredTransferAccount[]
  intro: string
  closing: string
}

export const ACCOUNT_COLUMNS = 'id,bank,account_type,number,bre_key,holder,holder_id,note,image_path,superchat_file_id,active,position'

/** Nombre del archivo de la imagen en Superchat (el cliente lo ve si la descarga): «cuenta-bancolombia.jpg». */
export const accountImageName = (bank: string): string =>
  `cuenta-${bank.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'banco'}.jpg`

/**
 * Las cuentas activas (en su orden) y los textos. `null` si no se pueden leer (falta aplicar la migración o la base falla): entonces sale
 * la plantilla de Superchat del panel, como antes. Nunca lanza.
 */
export async function loadActiveTransferAccounts(): Promise<TransferConfig | null> {
  try {
    const [a, s] = await Promise.all([
      serviceFetch(`/rest/v1/transfer_accounts?active=is.true&select=${ACCOUNT_COLUMNS}&order=position.asc,created_at.asc`),
      serviceFetch('/rest/v1/transfer_message_settings?select=intro,closing&limit=1'),
    ])
    if (!a.ok) return null
    const accounts = ((await a.json().catch(() => [])) as StoredTransferAccount[] | null) ?? []
    const row = s.ok ? (((await s.json().catch(() => [])) as { intro?: string; closing?: string }[] | null) ?? [])[0] : undefined
    return {
      accounts: sortAccounts(accounts.filter((x) => x && x.active)),
      intro: row?.intro?.trim() || DEFAULT_TRANSFER_INTRO,
      closing: row?.closing?.trim() || DEFAULT_TRANSFER_CLOSING,
    }
  } catch (e) {
    console.error('[cuentas para recibir] no se pudieron leer', e)
    return null
  }
}

/**
 * El archivo de Superchat de la imagen de la cuenta: el guardado o, si no hay (la subida falló al guardarla, o `fresh` porque el guardado
 * ya no sirve), la baja de Storage, la sube a Superchat y la anota. `null` si la cuenta no tiene imagen o no se pudo. Nunca lanza.
 */
export async function accountFileId(a: Pick<StoredTransferAccount, 'id' | 'bank' | 'image_path' | 'superchat_file_id'>, fresh = false): Promise<string | null> {
  if (a.superchat_file_id && !fresh) return a.superchat_file_id
  const url = a.image_path ? uploadedPublicUrl(a.image_path) : null
  if (!url) return null
  try {
    let res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    // La imagen de pago de la marca no está en Storage: viene con el sitio (public/fotos/).
    const site = env.siteUrl()
    if (!res.ok && site) res = await fetch(`${site}${a.image_path}`, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    const up = await uploadFile({ bytes: new Uint8Array(await res.arrayBuffer()), filename: accountImageName(a.bank), mimeType: 'image/jpeg' })
    if (!up.ok) return null
    await serviceFetch(`/rest/v1/transfer_accounts?id=eq.${encodeURIComponent(a.id)}`, {
      method: 'PATCH',
      headers: { prefer: 'return=minimal' },
      body: JSON.stringify({ superchat_file_id: up.id }),
    }).catch(() => undefined)
    return up.id
  } catch (e) {
    console.error('[cuentas para recibir] no se pudo subir la imagen a Superchat', e)
    return null
  }
}
