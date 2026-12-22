import { describe, expect, it } from 'vitest'
import { colombianHolidays, easter, highSeason, holidayName, isRestDay, suggestRecontact } from './recontact'

describe('calendario de Colombia', () => {
  it('Pascua', () => {
    expect(easter(2026)).toBe('2026-04-05')
    expect(easter(2027)).toBe('2027-03-28')
    expect(easter(2025)).toBe('2025-04-20')
  })

  it('los 18 festivos de 2026 (Ley Emiliani y los de Pascua)', () => {
    expect([...colombianHolidays(2026).keys()].sort()).toEqual([
      '2026-01-01', '2026-01-12', '2026-03-23', '2026-04-02', '2026-04-03', '2026-05-01', '2026-05-18', '2026-06-08', '2026-06-15',
      '2026-06-29', '2026-07-20', '2026-08-07', '2026-08-17', '2026-10-12', '2026-11-02', '2026-11-16', '2026-12-08', '2026-12-25',
    ])
    expect(holidayName('2026-11-16')).toBe('Independencia de Cartagena')
    expect(isRestDay('2026-11-15')).toBe(true) // domingo
    expect(isRestDay('2026-11-17')).toBe(false)
  })

  it('temporada alta: Semana Santa, fin y mitad de año, y puentes festivos', () => {
    expect(highSeason('2027-03-25')).toBe('Semana Santa')
    expect(highSeason('2026-12-28')).toBe('temporada de fin de año')
    expect(highSeason('2027-01-10')).toBe('temporada de fin de año')
    expect(highSeason('2027-07-01')).toBe('vacaciones de mitad de año')
    expect(highSeason('2026-11-13')).toBe('puente festivo (Independencia de Cartagena)') // viernes antes del lunes festivo
    expect(highSeason('2026-11-16')).toBe('puente festivo (Independencia de Cartagena)')
    expect(highSeason('2026-11-20')).toBeNull()
    expect(highSeason('2026-11-25')).toBeNull()
  })
})

describe('suggestRecontact', () => {
  const today = '2026-11-17' // martes

  it('sin fecha de experiencia: el próximo día hábil', () => {
    expect(suggestRecontact(null, today).date).toBe('2026-11-18')
    // Sábado 14 nov → domingo 15 y lunes 16 (festivo) se saltan.
    expect(suggestRecontact(null, '2026-11-14').date).toBe('2026-11-17')
  })

  it('llega hoy o mañana: hoy', () => {
    expect(suggestRecontact('2026-11-17', today)).toMatchObject({ date: today, before: 0 })
    expect(suggestRecontact('2026-11-18', today)).toMatchObject({ date: today, before: 1 })
  })

  it('anticipación según la distancia', () => {
    expect(suggestRecontact('2026-11-21', today)).toMatchObject({ date: '2026-11-20', before: 1 }) // 4 días: la víspera
    expect(suggestRecontact('2026-12-04', today)).toMatchObject({ date: '2026-12-01', before: 3 }) // 17 días: 3 antes
    expect(suggestRecontact('2027-01-20', today)).toMatchObject({ date: '2027-01-05', before: 15 }) // 64 días: 15 antes
  })

  it('más de 60 días: 15 antes; entre 22 y 60: 7 antes', () => {
    expect(suggestRecontact('2027-02-25', today)).toMatchObject({ date: '2027-02-10', before: 15 })
    expect(suggestRecontact('2026-12-11', today)).toMatchObject({ date: '2026-12-04', before: 7 })
  })

  it('temporada alta: el doble de anticipación', () => {
    const r = suggestRecontact('2026-12-28', today) // 41 días, fin de año → 14 antes
    expect(r).toMatchObject({ date: '2026-12-14', before: 14, season: 'temporada de fin de año' })
    expect(r.reason).toContain('es en temporada de fin de año')
    // Martes 15 dic: 28 días, temporada → 14 antes = martes 1 dic.
    expect(suggestRecontact('2026-12-15', today).date).toBe('2026-12-01')
  })

  it('domingo o festivo: se adelanta al día hábil anterior', () => {
    // 19 días → 3 antes = domingo 6 dic → sábado 5 dic.
    const r = suggestRecontact('2026-12-09', '2026-11-20')
    expect(r.date).toBe('2026-12-05')
    expect(r.reason).toContain('ser domingo')
    const f = suggestRecontact('2026-11-19', '2026-11-10') // 9 días → 3 antes = lunes 16 nov (festivo) → domingo 15 → sábado 14
    expect(f.date).toBe('2026-11-14')
    expect(f.reason).toContain('Independencia de Cartagena')
  })

  it('nunca en el pasado ni después de la llegada', () => {
    for (let i = 0; i < 400; i += 3) {
      const arrival = new Date(Date.parse('2026-11-17T00:00:00Z') + i * 86_400_000).toISOString().slice(0, 10)
      const r = suggestRecontact(arrival, today)
      expect(r.date >= today).toBe(true)
      expect(r.date <= arrival).toBe(true)
    }
  })
})
