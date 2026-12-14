import { describe, expect, it } from 'vitest'
import { adCodeOf, experienceOfCode, extractAdCode } from './adCodes'

describe('códigos de anuncio', () => {
  it('«PC-AD111», «pc ad 111», «AD111» y «PC_AD-111» son el mismo código', () => {
    for (const t of ['PC-AD111', 'pc ad 111', 'AD111', 'PC_AD-111', 'ad-111', '  AD111  ']) expect(adCodeOf(t), t).toBe('PC-AD111')
  })
  it('lo saca del nombre completo de un anuncio de Meta', () => {
    expect(adCodeOf('PC-AD112 | Parasail | Skyline | P2')).toBe('PC-AD112')
    expect(adCodeOf('Parasail - AD121 - atardecer')).toBe('PC-AD121')
  })
  it('los anuncios de tráfico a Instagram son de otro tipo', () => {
    expect(extractAdCode('PC-TR01 | Visita al perfil')).toEqual({ code: 'PC-TR01', kind: 'trafico' })
    expect(extractAdCode('pc tr 07')).toEqual({ code: 'PC-TR07', kind: 'trafico' })
    expect(extractAdCode('AD112')).toEqual({ code: 'PC-AD112', kind: 'venta' })
  })
  it('no inventa códigos: sin tres dígitos, con letras pegadas o con más dígitos no hay código', () => {
    for (const t of ['AD11', 'AD1112', 'xAD111', 'LOAD111', 'TR01', 'pc-ad', 'Otro', 'Web', '', '   ']) expect(adCodeOf(t), t).toBeNull()
    expect(adCodeOf(null)).toBeNull()
    expect(adCodeOf(undefined)).toBeNull()
  })
  it('con varios códigos de venta toma el primero; si hay uno de tráfico, ese manda (igual que en el panel original)', () => {
    expect(adCodeOf('AD111 y AD222')).toBe('PC-AD111')
    expect(adCodeOf('AD111 PC-TR02')).toBe('PC-TR02')
  })
})

describe('experienceOfCode', () => {
  it('todo anuncio de venta es de Parasail; tráfico, vacío o raro no tienen', () => {
    for (const c of ['PC-AD111', 'PC-AD122', 'PC-AD131', 'PC-AD141']) expect(experienceOfCode(c), c).toBe('parasail')
    for (const c of ['PC-TR01', 'AD131', 'PC-AD13', null, undefined, '']) expect(experienceOfCode(c as string | null | undefined), String(c)).toBeNull()
  })
})
