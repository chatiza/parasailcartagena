import { describe, expect, it } from 'vitest'
import { buildTitleMap, creativeTitles, titleKey } from './adTitles'

const HASH = '246a2f79fca313cb8970d20d1bb2a844'

describe('titleKey · la llave con la que se comparan los títulos de Meta y de Superchat', () => {
  it('quita emojis, signos, tildes y mayúsculas', () => {
    expect(titleKey('🌄 Parasail atardecer · Cartagena $150.000')).toBe('parasail atardecer cartagena 150 000')
    expect(titleKey('parasail ATARDECER   cartagena $150.000')).toBe('parasail atardecer cartagena 150 000')
  })

  it('el mismo título escrito con otro emoji, o sin emoji, da la misma llave', () => {
    expect(titleKey('🦺 Parasail en pareja Cartagena · $210.000')).toBe(titleKey('Parasail en pareja Cartagena · $210.000'))
  })

  it('títulos distintos dan llaves distintas (el precio y la experiencia cuentan)', () => {
    expect(titleKey('⛵ Parasail doble · Cartagena $150.000')).not.toBe(titleKey('🌄 Parasail atardecer · Cartagena $150.000'))
    expect(titleKey('🎥 Parasail con drone · Cartagena $210.000')).not.toBe(titleKey('🦺 Parasail en pareja Cartagena · $210.000'))
  })

  it('un título demasiado corto o que no es texto no identifica un anuncio', () => {
    expect(titleKey('Hola')).toBeNull()
    expect(titleKey('🌄🌄🌄')).toBeNull()
    expect(titleKey('')).toBeNull()
    expect(titleKey(null)).toBeNull()
    expect(titleKey(42)).toBeNull()
    expect(titleKey({})).toBeNull()
  })

  it('no revienta con texto raro y limita el largo', () => {
    expect(titleKey('a'.repeat(5000))!.length).toBeLessThanOrEqual(200)
    expect(titleKey('\u0000\u0007 Parasail Cartagena \n $130.000')).toBe('parasail cartagena 130 000')
  })
})

describe('creativeTitles · los títulos con los que un anuncio puede llegar', () => {
  it('toma el título del creativo, los del texto dinámico y el del nombre con su sufijo de fecha y llave', () => {
    const titles = creativeTitles({
      title: '🌅 Vuela sobre el mar · Cartagena $130.000',
      asset_feed_spec: { titles: [{ text: 'Parasail al amanecer · Cartagena' }, { text: 7 }, {}] },
      name: `🌅 Vuela sobre el mar · Cartagena $130.000 2026-11-08-${HASH}`,
    })
    expect(titles).toEqual(['🌅 Vuela sobre el mar · Cartagena $130.000', 'Parasail al amanecer · Cartagena', '🌅 Vuela sobre el mar · Cartagena $130.000'])
  })

  it('el nombre del creativo solo sirve si trae el sufijo de la herramienta de carga', () => {
    expect(creativeTitles({ name: `⛵ Parasail doble · Cartagena $150.000 2026-11-04-${HASH}` })).toEqual(['⛵ Parasail doble · Cartagena $150.000'])
    expect(creativeTitles({ name: 'Creativo de prueba' })).toEqual([])
    expect(creativeTitles({ name: `2026-11-04-${HASH}` })).toEqual([])
  })

  it('sin creativo o con datos que no son texto, nada', () => {
    expect(creativeTitles(null)).toEqual([])
    expect(creativeTitles(undefined)).toEqual([])
    expect(creativeTitles({ title: 5, name: {} as never, asset_feed_spec: { titles: null as never } })).toEqual([])
  })
})

const ad = (name: string, creativeName: string) => ({ name, creative: { name: `${creativeName} 2026-11-04-${HASH}` } })

describe('buildTitleMap · de los anuncios de Meta a «título → código»', () => {
  const ads = [
    ad('PC-AD132 | Parasail | Atardecer | P6', '🌄 Parasail atardecer · Cartagena $150.000'),
    ad('PC-AD131 | Parasail | Doble | P5', '⛵ Parasail doble · Cartagena $150.000'),
    ad('PC-AD122 | Parasail | Drone | P4', '🎥 Parasail con drone · Cartagena $210.000'),
    ad('PC-AD121 | Parasail | Pareja | P3', '🦺 Parasail en pareja Cartagena · $210.000'),
    ad('PC-AD112 | Parasail | Skyline | P2', '🌅 Vuela sobre el mar · Cartagena $130.000'),
    ad('PC-AD111 | Parasail | Recuerdo | P1', '📸 Parasail Cartagena · $130.000 p/p'),
  ]

  it('cada anuncio de venta con título queda con su código', () => {
    const map = buildTitleMap(ads)
    expect(map.ads).toBe(6)
    expect(map.ambiguous).toBe(0)
    const code = (title: string) => map.entries.find((e) => e.key === titleKey(title))?.code
    expect(code('Parasail atardecer · Cartagena $150.000')).toBe('PC-AD132')
    expect(code('🌅 Vuela sobre el mar · Cartagena $130.000')).toBe('PC-AD112')
    expect(code('🎥 Parasail con drone · Cartagena $210.000')).toBe('PC-AD122')
    expect(code('🦺 Parasail en pareja Cartagena · $210.000')).toBe('PC-AD121')
  })

  it('dos anuncios con el mismo título: no se adivina (código nulo)', () => {
    const map = buildTitleMap([...ads, ad('PC-AD133 | Parasail | Atardecer | P7', '🌄 Parasail atardecer · Cartagena $150.000')])
    expect(map.ambiguous).toBe(1)
    expect(map.entries.find((e) => e.key === titleKey('Parasail atardecer · Cartagena $150.000'))?.code).toBeNull()
    expect(map.entries.find((e) => e.key === titleKey('Parasail doble · Cartagena $150.000'))?.code).toBe('PC-AD131')
  })

  it('el mismo título repetido en el MISMO anuncio (varios creativos) no es ambiguo', () => {
    const map = buildTitleMap([ad('PC-AD132 | Parasail | Atardecer | P6', '🌄 Parasail atardecer · Cartagena $150.000'), ad('PC-AD132 | Parasail | Atardecer | P6', '🌄 Parasail atardecer · Cartagena $150.000')])
    expect(map.ambiguous).toBe(0)
    expect(map.entries).toHaveLength(1)
    expect(map.entries[0]!.code).toBe('PC-AD132')
  })

  it('los anuncios de tráfico a Instagram (PC-TR…) y los que no tienen código no cuentan', () => {
    const map = buildTitleMap([
      ad('PC-TR01 | Perfil | Video', '🪂 Síguenos en Instagram · Parasail Cartagena'),
      ad('Anuncio sin código', '🌄 Parasail atardecer · Cartagena $150.000'),
      { name: 'PC-AD132 | Parasail | Atardecer | P6' },
      { name: 12 as never, creative: null },
    ])
    expect(map.entries).toEqual([])
    expect(map.ads).toBe(0)
  })

  it('un título que el equipo no controla (con saltos de línea y caracteres raros) se limpia', () => {
    const map = buildTitleMap([ad('PC-AD132 | Parasail | Atardecer | P6', '🌄 Parasail\n atardecer\u0000 · Cartagena $150.000')])
    expect(map.entries[0]!.title).toBe('🌄 Parasail atardecer · Cartagena $150.000')
  })
})
