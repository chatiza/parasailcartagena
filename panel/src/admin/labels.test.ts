import { describe, expect, it } from 'vitest'
import { APPROVAL, ATTENDANCE, BOOKING_STATUS, COMMISSION_STATUS, LEDGER_STATUS, PAYMENT_STATUS, QUOTE_STATE, SETTLEMENT_STATUS, VISIT_NOTIFICATION_STATUS, VISIT_STATUS, type Tone } from './labels'

/** La regla de colores de los estados (ver el comentario de `Tone` en labels.ts): un color = un significado, en todos los módulos. */
const DICTS = { APPROVAL, ATTENDANCE, BOOKING_STATUS, COMMISSION_STATUS, LEDGER_STATUS, PAYMENT_STATUS, QUOTE_STATE, SETTLEMENT_STATUS, VISIT_NOTIFICATION_STATUS, VISIT_STATUS }

describe('colores de los estados', () => {
  it('la misma palabra lleva el mismo color en todos los módulos', () => {
    const seen = new Map<string, { tone: Tone; where: string }>()
    for (const [name, dict] of Object.entries(DICTS)) {
      for (const { label, tone } of Object.values(dict)) {
        const before = seen.get(label)
        if (before) expect(tone, `«${label}» es ${before.tone} en ${before.where} y ${tone} en ${name}`).toBe(before.tone)
        else seen.set(label, { tone, where: name })
      }
    }
  })

  it('verde = listo · amarillo = esperando · rojo = urgente o atrasado · azul = para saber · gris = cerrado', () => {
    const tone = (d: Record<string, { tone: Tone }>, k: string) => d[k]!.tone
    // Listo
    expect([tone(BOOKING_STATUS, 'confirmed'), tone(PAYMENT_STATUS, 'paid'), tone(ATTENDANCE, 'attended'), tone(QUOTE_STATE, 'sold'), tone(VISIT_STATUS, 'confirmed')]).toEqual(Array(5).fill('success'))
    // Esperando a alguien (el cliente debe plata, falta aprobar o confirmar)
    expect([tone(BOOKING_STATUS, 'pending_confirmation'), tone(PAYMENT_STATUS, 'pending'), tone(PAYMENT_STATUS, 'partial'), tone(QUOTE_STATE, 'open'), tone(APPROVAL, 'pending'), tone(LEDGER_STATUS, 'pending_verification'), tone(BOOKING_STATUS, 'reschedule_requested')]).toEqual(Array(7).fill('warning'))
    // Urgente o atrasado
    expect([tone(QUOTE_STATE, 'expired'), tone(QUOTE_STATE, 'paid'), tone(ATTENDANCE, 'no_show'), tone(VISIT_STATUS, 'no_show')]).toEqual(Array(4).fill('danger'))
    // Cerrado
    expect([tone(BOOKING_STATUS, 'cancelled'), tone(BOOKING_STATUS, 'completed'), tone(QUOTE_STATE, 'cancelled'), tone(PAYMENT_STATUS, 'refunded')]).toEqual(Array(4).fill('neutral'))
  })
})
