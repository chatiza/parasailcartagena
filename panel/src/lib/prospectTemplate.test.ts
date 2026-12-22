import { describe, expect, it } from 'vitest'
import { fillProspectVariables, prospectSources } from './prospectTemplate'

const p = { holder_name: 'ANA maría Pérez', plan: 'Cabalgata', plan_date: '2026-12-19', pax: 4 }
const tpl = (body: string, names: (string | undefined)[] = [], buttons = 0) => {
  const n = Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))
  return { body, variables: names.map((display_name, i) => ({ position: i + 1, display_name })), positions: { body: n, buttons, total: n + buttons } }
}

describe('fillProspectVariables', () => {
  it('por el nombre de la variable en Superchat', () => {
    const t = tpl('{{1}} {{2}} {{3}} {{4}}', ['Nombre', 'Experiencia', 'Fecha de llegada', 'Pasajeros'])
    expect(fillProspectVariables(t, p)).toEqual(['Ana', 'Cabalgata', '19 de diciembre', '4'])
  })

  it('por el texto alrededor cuando la variable se llama «Comodín»', () => {
    const t = tpl('Hola {{1}}, ¿sigues interesado en tu plan de {{2}} para el {{3}} con {{4}} personas?', ['Comodín 1', 'Comodín 2', 'Comodín 3', 'Comodín 4'])
    expect(fillProspectVariables(t, p)).toEqual(['Ana', 'Cabalgata', '19 de diciembre', '4'])
  })

  it('lo que no se reconoce y los botones con enlace quedan vacíos para el asesor', () => {
    const t = tpl('Hola {{1}}, mira {{2}}', ['Nombre', 'Comodín'], 1)
    expect(prospectSources(t)).toEqual(['first_name', null, null])
    expect(fillProspectVariables(t, { ...p, plan_date: null, pax: null })).toEqual(['Ana', '', ''])
    expect(fillProspectVariables(tpl('Tu plan de {{1}}', ['Comodín 1']), { ...p, plan: '' })).toEqual(['Parasail'])
  })
})
