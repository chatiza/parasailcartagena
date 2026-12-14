export type WhatsAppResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'not_configured' }

/** Deja solo dígitos; válido si tiene entre 8 y 15 (E.164). `null` si falta o es inválido. */
export function normalizeWhatsAppNumber(raw: string | undefined | null): string | null {
  if (!raw) return null
  const digits = raw.replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : null
}

/** Enlace oficial wa.me con el mensaje codificado. */
export function buildWhatsAppUrl(number: string | null, message?: string): WhatsAppResult {
  const n = normalizeWhatsAppNumber(number)
  if (!n) return { ok: false, reason: 'not_configured' }
  const text = message ? `?text=${encodeURIComponent(message)}` : ''
  return { ok: true, url: `https://wa.me/${n}${text}` }
}
