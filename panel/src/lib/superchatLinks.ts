/** Enlaces a la app de Superchat (los usan el panel y el servidor). */

export const SUPERCHAT_APP = 'https://app.superchat.de'

/** El número para WhatsApp en formato internacional, solo dígitos (un celular colombiano sin indicativo recibe el 57 adelante). */
export const waDigits = (phone: string | null | undefined): string | null => {
  const raw = (phone ?? '').replace(/\D/g, '')
  const d = /^3\d{9}$/.test(raw) && !(phone ?? '').trim().startsWith('+') ? `57${raw}` : raw
  return d.length >= 8 && d.length <= 15 ? d : null
}

/**
 * Enlace de Superchat al cliente («Superchat Link»): abre SU conversación en la bandeja de Superchat y, si no hay, la empieza.
 * Nombre y apellido van solo si son letras simples (Superchat no acepta espacios ni caracteres especiales en ellos) y solo se guardan si el
 * contacto no tenía nombre. No admite mensaje escrito: quien lo usa copia el mensaje sugerido (ver ChatLink).
 * ⚠ No deja elegir el buzón: si el cliente tiene varias conversaciones, Superchat escoge cuál abre. Para una conversación exacta, ver
 * `superchatConversationLink`.
 */
export const superchatLink = (phone: string | null | undefined, name?: string | null): string | null => {
  const d = waDigits(phone)
  if (!d) return null
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '')
  const [first = '', ...rest] = plain(name ?? '').trim().split(/\s+/)
  const last = rest.join('-')
  const ok = (s: string) => /^[A-Za-z][A-Za-z-]{0,39}$/.test(s)
  return `${SUPERCHAT_APP}/inbox/find/?wa=${d}${ok(first) ? `&firstname=${first}` : ''}${ok(first) && ok(last) ? `&lastname=${last}` : ''}`
}

/** Una conversación exacta de Superchat (`cv_…`), en el buzón donde esté: `https://app.superchat.de/inbox/cv_…`. */
export const superchatConversationLink = (conversationId: string | null | undefined): string | null =>
  conversationId && /^cv_[A-Za-z0-9]{1,64}$/.test(conversationId) ? `${SUPERCHAT_APP}/inbox/${conversationId}` : null
