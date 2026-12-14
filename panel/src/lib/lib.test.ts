import { describe, expect, it } from 'vitest'
import type { ExperienceConfig } from '../config/types'
import { es } from '../i18n/es'
import { en } from '../i18n/en'
import { formatDurationWith } from '../i18n'
import { computePricing, priceFromAdult } from './pricing'
import { formatCOP } from './format'
import { COUNTRY_DIAL, countryOptions } from '../config/countries'
import { formatPhone, isValidPhone, nationalDigits } from './phone'
import { buildWhatsAppUrl, normalizeWhatsAppNumber } from './whatsapp'
import { formatTime, addDaysISO, minBookableDate, parseISODate, toISODate } from './dates'
import { experiences } from '../config/experiences'

const priced: ExperienceConfig = {
  id: 'parasail',
  photo: null,
  artPosition: 'center',
  photoPosition: 'center',
  durations: [
    { id: 'h1', minutes: 60, rates: { adult: 100000, child: 60000, group: null } },
    { id: 'h2', minutes: 120, rates: { adult: 150000, child: null, group: null }, slotRates: { sunset: { adult: 170000 } } },
  ],
  slots: [{ id: 'morning', startTime: null }, { id: 'afternoon', startTime: null }],
  maxPassengers: 4,
  childMaxAge: 10,
  extras: [{ id: 'photos', perPerson: false, price: 30000 }],
}

describe('pricing', () => {
  it('calcula total con tarifas configuradas', () => {
    const p = computePricing(priced, { durationId: 'h1', slotId: 'morning', adults: 2, children: 1, extraIds: [] })
    expect(p.complete).toBe(true)
    expect(p.total).toBe(260000)
    expect(p.lines.map((l) => l.subtotal)).toEqual([200000, 60000])
  })
  it('suma extras', () => {
    const p = computePricing(priced, { durationId: 'h1', slotId: '', adults: 1, children: 0, extraIds: ['photos'] })
    expect(p.total).toBe(130000)
  })
  it('aplica tarifa por horario sin tocar la base', () => {
    const base = computePricing(priced, { durationId: 'h2', slotId: 'morning', adults: 1, children: 0, extraIds: [] })
    const sunset = computePricing(priced, { durationId: 'h2', slotId: 'sunset', adults: 1, children: 0, extraIds: [] })
    expect([base.total, sunset.total]).toEqual([150000, 170000])
  })
  it('tarifa de grupo reemplaza adulto/niño', () => {
    const exp: ExperienceConfig = { ...priced, durations: [{ id: 'g', minutes: 180, rates: { adult: null, child: null, group: 900000 } }] }
    const p = computePricing(exp, { durationId: 'g', slotId: '', adults: 5, children: 2, extraIds: [] })
    expect(p.total).toBe(900000)
  })
  it('NO inventa total si falta una tarifa (niño sin precio)', () => {
    const p = computePricing(priced, { durationId: 'h2', slotId: 'morning', adults: 1, children: 1, extraIds: [] })
    expect(p.total).toBeNull()
    expect(p.complete).toBe(false)
    expect(p.lines[1]?.subtotal).toBeNull()
  })
  it('catálogo real: Parasail sin tarifa publicada → no se inventa precio', () => {
    const parasail = experiences.find((e) => e.id === 'parasail')!
    expect(computePricing(parasail, { durationId: 'vuelo', slotId: '', adults: 2, children: 0, extraIds: [] }).total).toBeNull()
    expect(priceFromAdult(parasail)).toBeNull()
  })
  it('sin pasajeros no hay total', () => {
    expect(computePricing(priced, { durationId: 'h1', slotId: '', adults: 0, children: 0, extraIds: [] }).total).toBeNull()
  })
  it('formatea COP al estilo colombiano', () => {
    expect(formatCOP(150000)).toBe('$150.000')
    expect(formatCOP(1250000)).toBe('$1.250.000')
    expect(formatCOP(500)).toBe('$500')
  })
})

describe('whatsapp', () => {
  it('normaliza el número y rechaza inválidos', () => {
    expect(normalizeWhatsAppNumber('+57 300 123 4567')).toBe('573001234567')
    expect(normalizeWhatsAppNumber('123')).toBeNull()
    expect(normalizeWhatsAppNumber(undefined)).toBeNull()
  })
  it('sin número configurado no genera enlace', () => {
    expect(buildWhatsAppUrl(null, 'hola')).toEqual({ ok: false, reason: 'not_configured' })
  })
  it('codifica tildes, saltos de línea y caracteres especiales', () => {
    const r = buildWhatsAppUrl('573001234567', 'Niños & tildes: ñ á\nlínea 2 ¿ok? 100%')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.url.startsWith('https://wa.me/573001234567?text=')).toBe(true)
      expect(decodeURIComponent(r.url.split('?text=')[1]!)).toBe('Niños & tildes: ñ á\nlínea 2 ¿ok? 100%')
      expect(r.url).not.toMatch(/[\s\n]/)
    }
  })
})

describe('horarios', () => {
  it('formatea horas en es/en', () => {
    expect(formatTime('05:00', 'es')).toBe('5:00 a. m.')
    expect(formatTime('17:00', 'es')).toBe('5:00 p. m.')
    expect(formatTime('06:00', 'en')).toBe('6:00 AM')
    expect(formatTime('12:30', 'en')).toBe('12:30 PM')
    expect(formatTime('00:15', 'en')).toBe('12:15 AM')
  })
  it('catálogo real: Parasail aún sin horarios publicados (se cargan cuando estén confirmados)', () => {
    expect(experiences.map((e) => e.id)).toEqual(['parasail'])
    expect(experiences[0]!.slots).toEqual([])
  })
})

describe('dates', () => {
  const now = new Date(2026, 9, 28, 15, 0)
  it('parsea fechas reales y rechaza inexistentes', () => {
    expect(parseISODate('2026-02-30')).toBeNull()
    expect(parseISODate('2026-10-28')).not.toBeNull()
    expect(parseISODate('28/10/2026')).toBeNull()
  })
  it('primera fecha reservable = hoy + anticipación', () => {
    expect(minBookableDate(now, 0)).toBe('2026-10-28')
    expect(minBookableDate(now, 2)).toBe('2026-10-30')
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01')
    expect(toISODate(now)).toBe('2026-10-28')
  })
})

describe('textos', () => {
  it('i18n: ES y EN tienen las mismas claves', () => {
    const keys = (o: unknown, p = ''): string[] =>
      typeof o === 'object' && o !== null && !Array.isArray(o)
        ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}.${k}`))
        : [p]
    expect(keys(en)).toEqual(keys(es))
  })
})

describe('teléfono con país', () => {
  it('Colombia tiene su indicativo', () => {
    expect(COUNTRY_DIAL.CO).toBe('57')
  })
  it('Colombia exige celular de 10 dígitos que inicia en 3', () => {
    expect(isValidPhone({ phoneCountry: 'CO', phone: '300 123 4567' })).toBe(true)
    expect(isValidPhone({ phoneCountry: 'CO', phone: '+57 300 123 4567' })).toBe(true) // pegó el indicativo
    expect(isValidPhone({ phoneCountry: 'CO', phone: '2001234567' })).toBe(false)
    expect(isValidPhone({ phoneCountry: 'CO', phone: '30012' })).toBe(false)
  })
  it('otros países: mínimo 6 dígitos y máximo 15 con el indicativo', () => {
    expect(isValidPhone({ phoneCountry: 'US', phone: '(305) 555-0100' })).toBe(true)
    expect(isValidPhone({ phoneCountry: 'US', phone: '12345' })).toBe(false)
    expect(isValidPhone({ phoneCountry: 'MX', phone: '55 1234 5678' })).toBe(true)
    expect(isValidPhone({ phoneCountry: 'MX', phone: '5512345678901234' })).toBe(false)
    expect(isValidPhone({ phoneCountry: 'US', phone: 'abc' })).toBe(false)
  })
  it('formatea en internacional y descarta el indicativo pegado', () => {
    expect(formatPhone({ phoneCountry: 'CO', phone: '300 123 4567' })).toBe('+57 3001234567')
    expect(formatPhone({ phoneCountry: 'US', phone: '305 555 0100' })).toBe('+1 3055550100')
    expect(nationalDigits('0057 300 123 4567', 'CO')).toBe('3001234567')
  })
  it('la lista incluye todos los países con nombre en ambos idiomas, sin repetidos', () => {
    for (const lang of ['es', 'en'] as const) {
      const list = countryOptions(lang)
      expect(list.length).toBeGreaterThan(230)
      expect(new Set(list.map((c) => c.iso)).size).toBe(list.length)
      expect(list.every((c) => /^\d{1,4}$/.test(c.dial) && c.name.length > 1)).toBe(true)
    }
    expect(countryOptions('es').find((c) => c.iso === 'MX')?.name).toBe('México')
    expect(countryOptions('en').find((c) => c.iso === 'CO')?.name).toBe('Colombia')
  })
})
