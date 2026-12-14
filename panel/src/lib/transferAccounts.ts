import { TRANSFER_AFTER_TEXT } from './payPlans.js'

/**
 * Finanzas → Cuentas para recibir: las cuentas a las que el cliente transfiere cuando toca «Transferencia» en la cotización. El
 * administrador las agrega, las cambia y las prende o apaga en el panel; el cliente recibe las ACTIVAS, en orden: un mensaje con los datos
 * de todas (fácil de copiar), la imagen de cada una (el QR) y el mensaje de cierre. Este archivo arma ese texto: lo usan el panel (la vista
 * previa) y el servidor (lo que sale), así se ve exactamente lo que le llega al cliente.
 */

export interface TransferAccount {
  id: string
  bank: string
  account_type: string
  number: string
  bre_key: string
  holder: string
  holder_id: string
  note: string
  image_path: string | null
  active: boolean
  position: number
}

export const DEFAULT_TRANSFER_INTRO = '¡Listo! Te dejo los datos 👇'
export const DEFAULT_TRANSFER_CLOSING = TRANSFER_AFTER_TEXT

/** Topes de cada campo (los mismos de la base). */
export const TRANSFER_LIMITS = { bank: 60, account_type: 40, number: 30, bre_key: 60, holder: 80, holder_id: 40, note: 200, intro: 500, closing: 500 } as const

/** Número de cuenta o celular: dígitos, espacios y guiones. */
export const ACCOUNT_NUMBER = /^[0-9 -]{0,30}$/

/** Una línea sin saltos ni espacios de más. */
const line = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()

/** Los datos de una cuenta, en negrita lo que el cliente busca: «*Ahorros Bancolombia:* 554…», «*Llave:* 009…», titular, documento y nota. */
export function transferAccountBlock(a: Pick<TransferAccount, 'bank' | 'account_type' | 'number' | 'bre_key' | 'holder' | 'holder_id' | 'note'>): string {
  const name = [line(a.account_type), line(a.bank)].filter(Boolean).join(' ')
  const number = line(a.number)
  const lines = [number ? `*${name}:* ${number}` : `*${name}*`]
  if (line(a.bre_key)) lines.push(`*Llave:* ${line(a.bre_key)}`)
  const holder = [line(a.holder), line(a.holder_id)].filter(Boolean).join(' · ')
  if (holder) lines.push(`*Titular:* ${holder}`)
  if (line(a.note)) lines.push(line(a.note))
  return lines.join('\n')
}

/** El mensaje con los datos de las cuentas activas (en su orden), después del saludo. '' si no hay ninguna activa. */
export function transferAccountsText(intro: string, accounts: readonly TransferAccount[]): string {
  const active = accounts.filter((a) => a.active)
  if (!active.length) return ''
  const head = intro.trim() || DEFAULT_TRANSFER_INTRO
  return [head, ...active.map(transferAccountBlock)].join('\n\n')
}

/** Orden de las cuentas: por posición; a igual posición queda el orden en que vienen (la base las trae por fecha de creación). */
export const sortAccounts = <T extends { position: number }>(list: readonly T[]): T[] => [...list].sort((a, b) => a.position - b.position)
