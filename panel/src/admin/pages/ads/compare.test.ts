import { describe, expect, it } from 'vitest'
import { accountMetrics, entityMetrics, experienceMetrics, windowsFor, type WindowData } from './compare'
import type { AdAttribution, MetaAdsData } from '../MetaAds'
import type { AdsSummary } from './types'

const ad = (campaign_id: string, adset_id: string, ad_id: string, name: string, spend: number, conversations: number) => ({ campaign_id, campaign: campaign_id, adset_id, adset: adset_id, ad_id, ad: name, spend, impressions: 0, clicks: 0, conversations })
const meta = {
  month: '2026-11-01', from: '2026-11-01', to: '2026-11-09', currency: 'COP', truncated: false, fetched_at: '', totals: { spend: 0, impressions: 0, reach: 0, clicks: 0, conversations: 0 },
  ads: [ad('c1', 's1', 'x1', 'PC-AD112 | Parasail', 2_500_000, 200), ad('c1', 's1', 'x2', 'PC-AD113 | Parasail', 1_500_000, 100), ad('c1', 's2', 'x3', 'PC-AD122 | Parasail', 1_000_000, 60), ad('c2', 's3', 'x4', 'PC-TR01 | Tráfico', 1_000_000, 40)],
} as MetaAdsData
const summary = {
  from_ads: { count: 9, revenue_cop: 5_100_000 },
  by_entry: [{ entry: 'parasail', leads: 21, sales: 9, revenue_cop: 5_100_000 }],
} as AdsSummary
const attribution = {
  by_code: [{ code: 'PC-AD112', leads: 10, sales: 5, revenue_cop: 3_000_000 }, { code: 'PC-AD113', leads: 4, sales: 1, revenue_cop: 500_000 }, { code: 'PC-AD122', leads: 6, sales: 2, revenue_cop: 1_200_000 }, { code: 'PC-TR01', leads: 2, sales: 0, revenue_cop: 0 }],
} as AdAttribution
const w: WindowData = { meta, summary, attribution }

describe('ventanas de comparación', () => {
  it('igual duración a cada lado, sin el día del cambio', () => {
    expect(windowsFor('2026-11-01', 7, '2026-11-20')).toEqual({ before: { from: '2026-10-25', to: '2026-10-31', days: 7 }, after: { from: '2026-11-02', to: '2026-11-08', days: 7 }, complete: true })
    expect(windowsFor('2026-11-10', 3, '2026-11-20')).toMatchObject({ before: { from: '2026-11-07', to: '2026-11-09', days: 3 }, after: { from: '2026-11-11', to: '2026-11-13' }, complete: true })
  })
  it('el «después» no pasa de hoy y entonces la ventana queda incompleta', () => {
    expect(windowsFor('2026-11-06', 7, '2026-11-09')).toEqual({ before: { from: '2026-10-30', to: '2026-11-05', days: 7 }, after: { from: '2026-11-07', to: '2026-11-09', days: 3 }, complete: false })
    expect(windowsFor('2026-11-08', 7, '2026-11-09')?.after).toEqual({ from: '2026-11-09', to: '2026-11-09', days: 1 })
  })
  it('un cambio de hoy no tiene días después: no se puede comparar', () => {
    expect(windowsFor('2026-11-09', 7, '2026-11-09')).toBeNull()
    expect(windowsFor('2026-11-10', 7, '2026-11-09')).toBeNull()
  })
  it('cruza el cambio de mes y el año bisiesto', () => {
    expect(windowsFor('2028-03-02', 3, '2028-03-20')?.before).toEqual({ from: '2028-02-28', to: '2028-03-01', days: 3 })
    expect(windowsFor('2026-12-30', 7, '2027-01-20')?.after).toEqual({ from: '2026-12-31', to: '2027-01-06', days: 7 })
  })
})

describe('métricas de una ventana', () => {
  it('la cuenta es la campaña de ventas: el tráfico no entra al gasto ni a las conversaciones', () => {
    const m = accountMetrics(w)
    expect(m).toMatchObject({ spend: 5_000_000, conversations: 360, leads: 21, sales: 9, revenue: 5_100_000 })
    expect(m.costPerConversation).toBeCloseTo(13_888.89, 1)
    expect(m.cac).toBeCloseTo(555_555.56, 1)
    expect(m.roas).toBeCloseTo(1.02, 5)
  })
  it('sin gasto o sin ventas, los cocientes son null (nunca Infinity ni NaN)', () => {
    const empty: WindowData = { meta: { ...meta, ads: [] }, summary: { ...summary, by_entry: [], from_ads: { count: 0, revenue_cop: 0 } }, attribution: { ...attribution, by_code: [] } }
    expect(accountMetrics(empty)).toEqual({ spend: 0, conversations: 0, costPerConversation: null, leads: 0, sales: 0, revenue: 0, cac: null, roas: null })
  })
  it('el objeto que cambió: un conjunto suma sus anuncios y sus ventas salen de la atribución por código', () => {
    const m = entityMetrics(w, 'adset', 's1')!
    expect(m).toMatchObject({ spend: 4_000_000, conversations: 300, leads: 14, sales: 6, revenue: 3_500_000 })
    expect(m.cac).toBeCloseTo(666_666.67, 1)
    expect(m.roas).toBeCloseTo(0.875, 5)
  })
  it('una campaña y un anuncio también', () => {
    expect(entityMetrics(w, 'campaign', 'c1')).toMatchObject({ spend: 5_000_000, sales: 8 })
    expect(entityMetrics(w, 'ad', 'x3')).toMatchObject({ spend: 1_000_000, conversations: 60, leads: 6, sales: 2, revenue: 1_200_000 })
  })
  it('un objeto que no es de la campaña de ventas, que no tuvo gasto, la cuenta o uno sin id no se comparan', () => {
    expect(entityMetrics(w, 'adset', 's3')).toBeNull() // tráfico
    expect(entityMetrics(w, 'ad', 'no-existe')).toBeNull()
    expect(entityMetrics(w, 'account', '123')).toBeNull()
    expect(entityMetrics(w, null, null)).toBeNull()
    expect(entityMetrics(w, 'adset', null)).toBeNull()
  })
  it('por experiencia: gasto de los anuncios de venta (PC-AD…, sin tráfico); clientes y ventas por el anuncio de entrada', () => {
    const rows = experienceMetrics(w)
    expect(rows.map((r) => [r.id, r.name])).toEqual([['parasail', 'Parasail']])
    expect(rows[0]!.m).toMatchObject({ spend: 5_000_000, conversations: 360, leads: 21, sales: 9, revenue: 5_100_000 })
    // Solo con gasto de tráfico: la experiencia queda sin gasto y sus cocientes en null (nunca Infinity ni NaN).
    const [par] = experienceMetrics({ ...w, meta: { ...meta, ads: meta.ads.filter((a) => a.ad.startsWith('PC-TR')) } })
    expect(par!.m).toMatchObject({ spend: 0, conversations: 0, leads: 21, sales: 9, cac: null, roas: null })
  })
})
