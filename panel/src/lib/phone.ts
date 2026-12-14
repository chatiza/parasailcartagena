import { COUNTRY_DIAL, DEFAULT_COUNTRY } from '../config/countries.js'

export interface PhoneParts {
  phoneCountry: string
  phone: string
}

export const dialCodeOf = (iso: string): string => COUNTRY_DIAL[iso] ?? COUNTRY_DIAL[DEFAULT_COUNTRY]!

/** Solo dígitos del número nacional. Si el cliente pegó el indicativo ("+57…" o "0057…"), se descarta. */
export function nationalDigits(raw: string, iso: string): string {
  const dial = dialCodeOf(iso)
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (/^(\+|00)/.test(trimmed)) {
    const noZeros = digits.replace(/^00/, '')
    if (noZeros.startsWith(dial)) return noZeros.slice(dial.length)
  }
  return digits
}

/** Colombia: celular de 10 dígitos que inicia en 3. Resto del mundo: 6+ dígitos y máximo 15 en total (E.164). */
export function isValidPhone({ phoneCountry, phone }: PhoneParts): boolean {
  const national = nationalDigits(phone, phoneCountry)
  if (phoneCountry === 'CO') return /^3\d{9}$/.test(national)
  return national.length >= 6 && dialCodeOf(phoneCountry).length + national.length <= 15
}

/** "+57 3001234567": formato internacional que se envía en el mensaje. */
export const formatPhone = ({ phoneCountry, phone }: PhoneParts): string =>
  `+${dialCodeOf(phoneCountry)} ${nationalDigits(phone, phoneCountry)}`
