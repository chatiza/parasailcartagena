import { describe, expect, it } from 'vitest'
import { decide, DEFAULT_RULES } from './decision'
import { evolution, seriesValues } from './evolution'

/* Decisión de Atribución (ROAS fijo: escalar ≥ 8x, optimizar ≥ 4x, pausar por debajo; antes de $80.000 o 3 días, esperar) y la gráfica por código. */
describe('decide', () => {
  const base = { spend: 1_000_000, sales: 5, revenue: 0, days: 7 }
  it('escala desde 8x, optimiza desde 4x y pausa por debajo (los bordes cuentan hacia arriba)', () => {
    expect(decide({ ...base, revenue: 8_000_000 })?.decision).toBe('escalar')
    expect(decide({ ...base, revenue: 7_999_999 })?.decision).toBe('optimizar')
    expect(decide({ ...base, revenue: 4_000_000 })?.decision).toBe('optimizar')
    expect(decide({ ...base, revenue: 3_999_999 })?.decision).toBe('pausar')
  })
  it('sin ventas con gasto suficiente: pausar, y lo dice', () => {
    expect(decide({ ...base, sales: 0 })).toEqual({ decision: 'pausar', why: 'Gastó $1.000.000 sin ventas.' })
  })
  it('con poco gasto o pocos días espera, aunque el ROAS se vea alto', () => {
    expect(decide({ ...base, spend: 79_999, revenue: 5_000_000 })?.decision).toBe('esperar')
    expect(decide({ ...base, days: 2, revenue: 20_000_000 })?.decision).toBe('esperar')
    // Sin datos día por día no se exigen los días.
    expect(decide({ ...base, days: null, revenue: 20_000_000 })?.decision).toBe('escalar')
  })
  it('tráfico no se decide por ROAS; sin gasto no hay decisión', () => {
    expect(decide({ ...base, traffic: true })?.decision).toBe('trafico')
    expect(decide({ ...base, spend: 0 })).toBeNull()
  })
  it('las reglas se pueden cambiar', () => {
    expect(decide({ ...base, revenue: 5_000_000 }, { ...DEFAULT_RULES, scale: 5 })?.decision).toBe('escalar')
  })
})

describe('evolution', () => {
  const days = ['2026-11-01', '2026-11-02', '2026-11-03']
  it('suma por código (dos anuncios con el mismo código son una línea), deja fuera tráfico y ordena por gasto', () => {
    const s = evolution(days, [
      { ad: 'PC-AD112 | A', spend: [100, 0, 100] },
      { ad: 'PC-AD112 | B', spend: [0, 100, 0] },
      { ad: 'PC-AD131 | Velero', spend: [500, 500, 500] },
      { ad: 'PC-TR01 | Perfil', spend: [900, 900, 900] },
      { ad: 'Sin código', spend: [50, 50, 50] },
    ], [{ day: '2026-11-02', code: 'PC-AD112', net_cop: 600 }, { day: '2026-10-30', code: 'PC-AD112', net_cop: 999 }, { day: '2026-11-03', code: null, net_cop: 1 }])
    expect(s.map((x) => x.code)).toEqual(['PC-AD131', 'PC-AD112'])
    expect(s[1]!.spend).toEqual([100, 100, 100])
    expect(s[1]!.revenue).toEqual([0, 600, 0])
  })
  it('ROAS acumulado: lo vendido hasta ese día ÷ lo gastado hasta ese día; vacío antes del primer gasto', () => {
    const [s] = evolution(days, [{ ad: 'PC-AD112', spend: [0, 100, 100] }], [{ day: '2026-11-02', code: 'PC-AD112', net_cop: 600 }])
    expect(seriesValues(s!, 'roas')).toEqual([null, 6, 3])
    expect(seriesValues(s!, 'spend')).toEqual([0, 100, 100])
    expect(seriesValues(s!, 'revenue')).toEqual([0, 600, 0])
  })
  it('máximo 8 líneas', () => {
    const ads = Array.from({ length: 10 }, (_, i) => ({ ad: `PC-AD1${10 + i}`, spend: [i + 1, 0, 0] }))
    expect(evolution(days, ads, [])).toHaveLength(8)
  })
})
