import { describe, expect, it } from 'vitest'
import type { SlotOption } from '../config/types'
import { formatCutoff, isDateClosed, isSlotOpen, slotCutoffMs } from './cutoff'

// Horarios de ejemplo (Parasail aún no publica los suyos): la regla de cierre es la misma para cualquier horario.
const EARLY: SlotOption = { id: 'morning', startTime: '05:30', closesHoursBefore: 9.5 }
const EARLY_0630: SlotOption = { id: 'morning', startTime: '06:30', closesHoursBefore: 10.5 }
const AFTERNOON_1600: SlotOption = { id: 'afternoon', startTime: '16:00', closesHoursBefore: 3 }
const AFTERNOON_1730: SlotOption = { id: 'afternoon', startTime: '17:30', closesHoursBefore: 3 }
const WITH_PICKUP: SlotOption = { id: 'night', startTime: '19:00', pickupTime: '17:30', closesHoursBefore: 3 }
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

describe('cierre de reservas por horario (hora de Colombia, UTC−5)', () => {
  it('salida 5:30 a. m. con cierre 9,5 horas antes → 8:00 p. m. del día anterior', () => {
    expect(iso(slotCutoffMs('2026-10-30', EARLY))).toBe('2026-10-30T01:00:00.000Z') // 20:00 del 29
    expect(iso(slotCutoffMs('2026-10-30', EARLY_0630))).toBe('2026-10-30T01:00:00.000Z')
  })
  it('horarios de la tarde: cierran 3 horas antes (4:00 p. m. → 1:00 p. m.; 5:30 p. m. → 2:30 p. m.)', () => {
    expect(iso(slotCutoffMs('2026-10-30', AFTERNOON_1600))).toBe('2026-10-30T18:00:00.000Z') // 13:00 del 30
    expect(iso(slotCutoffMs('2026-10-30', AFTERNOON_1730))).toBe('2026-10-30T19:30:00.000Z') // 14:30 del 30
  })
  it('con recogida: se cuenta desde la recogida (5:30 p. m.) → cierra 2:30 p. m.', () => {
    expect(iso(slotCutoffMs('2026-10-30', WITH_PICKUP))).toBe('2026-10-30T19:30:00.000Z')
  })
  it('el instante exacto del cierre ya no admite reservas; un segundo antes sí', () => {
    const cutoff = slotCutoffMs('2026-10-30', EARLY)!
    expect(isSlotOpen('2026-10-30', EARLY, cutoff - 1000)).toBe(true)
    expect(isSlotOpen('2026-10-30', EARLY, cutoff)).toBe(false)
  })
  it('sin regla de cierre, sin hora o con fecha inválida no se bloquea nada', () => {
    expect(slotCutoffMs('2026-10-30', { id: 'morning', startTime: '05:00' })).toBeNull()
    expect(slotCutoffMs('2026-10-30', { id: 'morning', startTime: null, closesHoursBefore: 9 })).toBeNull()
    expect(slotCutoffMs('fecha', EARLY)).toBeNull()
    expect(isSlotOpen('2026-10-30', { id: 'morning', startTime: '05:00' }, Date.now())).toBe(true)
  })
  it('muestra al cliente cuándo cierra, en hora de Colombia', () => {
    const cutoff = slotCutoffMs('2026-10-30', EARLY)!
    expect(formatCutoff(cutoff, 'es')).toMatch(/8:00\s?p\.\s?m\./i)
    expect(formatCutoff(cutoff, 'en')).toMatch(/8:00\s?PM/)
  })
})

describe('fecha cerrada (todos los horarios ya cerraron)', () => {
  it('la tarde del mismo día aún abre, así que la fecha no está cerrada; pasadas las 2:30 p. m. sí', () => {
    const ms = (h: number, m = 0) => Date.UTC(2026, 9, 30, h + 5, m)
    const slots = [EARLY, AFTERNOON_1730]
    expect(isDateClosed(slots, '2026-10-30', ms(9))).toBe(false)
    expect(isDateClosed(slots, '2026-10-30', ms(14, 30))).toBe(true)
  })
  it('sin horarios no se cierra nada', () => {
    expect(isDateClosed([], '2026-10-30', 0)).toBe(false)
  })
})
