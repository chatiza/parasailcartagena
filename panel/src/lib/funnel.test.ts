import { describe, expect, it } from 'vitest'
import { furthest, isStoredStage, stageOfLabels } from './funnel'

describe('etapa por etiquetas', () => {
  it('cada etiqueta del equipo da su etapa, sin importar mayúsculas ni tildes', () => {
    const cases: [string[], string][] = [
      [['Potencial'], 'calientes'], [['PAGO PENDIENTE'], 'calientes'], [['Confirmada'], 'calientes'], [['Reconfirmada'], 'calientes'], [['abono'], 'calientes'],
      [['Parasail'], 'en_proceso'], [['PARASAIL doble'], 'en_proceso'], [['Seguimiento'], 'en_proceso'], [['Cotizada'], 'en_proceso'],
      [['Sin respuesta'], 'frios'], [['No interesado'], 'frios'], [['Sin interacción'], 'frios'],
      [['Rechazada'], 'rechazada'], [['Devolución'], 'rechazada'], [['Cancelada'], 'rechazada'],
      [['Basura'], 'basura'], [['SPAM'], 'basura'],
    ]
    for (const [labels, stage] of cases) expect(stageOfLabels(labels), labels.join()).toBe(stage)
  })
  it('sin etiqueta, o con etiquetas sin criterio, es «otros»', () => {
    for (const l of [[], [''], [null], [undefined], ['Cliente VIP'], ['  ']]) expect(stageOfLabels(l as string[]), JSON.stringify(l)).toBe('otros')
  })
  it('con varias etiquetas gana la más avanzada; lo terminal (basura, rechazada) gana a todo', () => {
    expect(stageOfLabels(['Parasail', 'Potencial'])).toBe('calientes')
    expect(stageOfLabels(['Sin respuesta', 'Parasail'])).toBe('en_proceso')
    expect(stageOfLabels(['Potencial', 'Basura'])).toBe('basura')
    expect(stageOfLabels(['Confirmada', 'Devolución', 'Basura'])).toBe('rechazada')
  })
  it('furthest e isStoredStage', () => {
    expect(furthest('frios', 'calientes')).toBe('calientes')
    expect(furthest('calientes', 'frios')).toBe('calientes')
    expect(furthest('otros', 'otros')).toBe('otros')
    for (const s of ['frios', 'en_proceso', 'calientes', 'rechazada', 'basura', 'otros']) expect(isStoredStage(s), s).toBe(true)
    for (const s of ['cierre', 'x', '', null, 3]) expect(isStoredStage(s), String(s)).toBe(false)
  })
})
