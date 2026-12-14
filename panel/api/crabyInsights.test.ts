// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './_lib/http.js'
import { CrabyCtx } from './_lib/craby.js'
import { buildInsightTools } from './_lib/crabyInsights.js'
import { todayInColombia } from './_lib/validate.js'
import { addDaysISO } from '../src/lib/dates.js'
import type { Session } from './_lib/admin/session.js'

/**
 * Copiloto · el resto del panel: cada herramienta llama a la MISMA función de su pantalla (aquí falsas, para ver qué se les pide y cómo se
 * resume lo que devuelven), con la sesión de quien pregunta. Las del administrador ni se le ofrecen a un asesor.
 */

const h = vi.hoisted(() => {
  const state = { calls: [] as { fn: string; token: string; p: Record<string, string> }[], data: {} as Record<string, unknown>, fail: {} as Record<string, unknown> }
  const fake = (fn: string) => async (s: { token: string }, p?: URLSearchParams) => {
    state.calls.push({ fn, token: s.token, p: Object.fromEntries(p ?? []) })
    if (state.fail[fn]) throw state.fail[fn]
    return new Response(JSON.stringify(state.data[fn] ?? {}), { status: 200 })
  }
  const list = async (s: { token: string }, resource: string, p: URLSearchParams) => {
    state.calls.push({ fn: `list:${resource}`, token: s.token, p: Object.fromEntries(p) })
    if (state.fail[`list:${resource}`]) throw state.fail[`list:${resource}`]
    return state.data[`list:${resource}`] ?? { rows: [], total: 0, page: 1, size: 25 }
  }
  return { state, fake, list }
})
vi.mock('./_lib/admin/meta-ads.js', () => ({ metaAds: h.fake('metaAds'), metaAdsDaily: h.fake('metaAdsDaily') }))
vi.mock('./_lib/admin/attribution.js', () => ({ adAttribution: h.fake('adAttribution'), adsSummary: h.fake('adsSummary'), adsLeads: h.fake('adsLeads') }))
vi.mock('./_lib/admin/crmFunnel.js', () => ({ crmFunnel: h.fake('crmFunnel') }))
vi.mock('./_lib/admin/reviews.js', async (orig) => ({ ...(await orig<object>()), reviewsSummary: h.fake('reviewsSummary') }))
vi.mock('./_lib/admin/crmToday.js', async (orig) => ({ ...(await orig<object>()), referralsBoard: h.fake('referralsBoard') }))
vi.mock('./_lib/admin/customers.js', async (orig) => ({ ...(await orig<object>()), customerSegments: h.fake('customerSegments') }))
vi.mock('./_lib/admin/campaigns.js', async (orig) => ({ ...(await orig<object>()), campaignsOverview: h.fake('campaignsOverview') }))
vi.mock('./_lib/admin/handlers.js', async (orig) => ({
  ...(await orig<object>()),
  dashboard: h.fake('dashboard'), teamKpis: h.fake('teamKpis'), monthReport: h.fake('monthReport'), opsSummary: h.fake('opsSummary'),
  providerSummary: h.fake('providerSummary'), listRows: h.list,
}))

const admin = { token: 'jwt-admin', me: { id: 'u1', role: 'admin', full_name: 'Jaider Sánchez', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const advisor = { token: 'jwt-asesor', me: { id: 'u2', role: 'advisor', full_name: 'Laura Asesora', provider_id: null, provider_name: null }, setCookies: [] } as unknown as Session
const today = todayInColombia()
const monthStart = `${today.slice(0, 8)}01`

type Tool = { name: string; run: (input: Record<string, unknown>) => Promise<string> }
const toolsFor = (s: Session) => {
  const ctx = new CrabyCtx(s, Date.now() + 30_000)
  return { ctx, tools: buildInsightTools(ctx) as unknown as Tool[] }
}
const call = async (s: Session, name: string, input: Record<string, unknown> = {}) => {
  const { ctx, tools } = toolsFor(s)
  const t = tools.find((x) => x.name === name)
  if (!t) throw new Error(`no hay ${name}`)
  return { out: await t.run(input), ctx }
}
const calls = (fn: string) => h.state.calls.filter((c) => c.fn === fn)

const META = {
  currency: 'COP', truncated: false,
  totals: { spend: 6_000_000, impressions: 900_000, reach: 300_000, clicks: 9_000, conversations: 400 },
  ads: [
    { campaign_id: 'c1', campaign: 'Ventas WA Nov', adset_id: 's1', adset: 'Parasail', ad_id: 'x1', ad: 'PC-AD112 | Parasail | Vuelo doble', spend: 2_500_000, impressions: 400_000, clicks: 4_000, conversations: 200 },
    { campaign_id: 'c1', campaign: 'Ventas WA Nov', adset_id: 's1', adset: 'Parasail', ad_id: 'x2', ad: 'PC-AD113 | Parasail | Atardecer', spend: 1_500_000, impressions: 200_000, clicks: 2_000, conversations: 100 },
    { campaign_id: 'c1', campaign: 'Ventas WA Nov', adset_id: 's2', adset: 'Parasail bahía', ad_id: 'x3', ad: 'PC-AD122 | Parasail bahía', spend: 1_000_000, impressions: 200_000, clicks: 2_000, conversations: 60 },
    { campaign_id: 'c2', campaign: 'Tráfico IG', adset_id: 's3', adset: 'Perfil', ad_id: 'x4', ad: 'Video sin código', spend: 1_000_000, impressions: 100_000, clicks: 1_000, conversations: 40 },
  ],
}
const ATTR = {
  by_code: [
    { code: 'PC-AD112', leads: 40, sales: 6, revenue_cop: 4_800_000 },
    { code: 'PC-AD113', leads: 10, sales: 1, revenue_cop: 600_000 },
    { code: 'PC-AD131', leads: 5, sales: 2, revenue_cop: 900_000 },
  ],
  attributable: { count: 20, revenue_cop: 9_000_000 }, attributed: { count: 9, revenue_cop: 6_300_000 },
  unattributed: { no_phone: 1, no_lead: 6, no_code: 3, late: 1 },
}
const SUMMARY = {
  sales: { count: 30, revenue_cop: 15_000_000 }, from_ads: { count: 9, revenue_cop: 6_300_000 },
  by_origin: [{ origin: 'ad', sales: 9, revenue_cop: 6_300_000 }, { origin: 'whatsapp', sales: 15, revenue_cop: 6_000_000 }, { origin: 'web', sales: 6, revenue_cop: 2_700_000 }, { origin: 'call', sales: 0, revenue_cop: 0 }],
  by_day: [{ day: today, sales: 2, revenue_cop: 800_000 }],
}

beforeEach(() => {
  h.state.calls = []
  h.state.data = { metaAds: META, adAttribution: ATTR, adsSummary: SUMMARY }
  h.state.fail = {}
})

describe('qué herramientas tiene cada quien', () => {
  it('el administrador: anuncios, negocio, mes, pagos, proveedores, embudo, postventa, referidos, campañas y lo de todos', () => {
    expect(toolsFor(admin).tools.map((t) => t.name)).toEqual([
      'get_ads_performance', 'get_ads_leads', 'get_business_report', 'get_month_overview', 'get_payments', 'get_providers_balance', 'get_sales_funnel',
      'get_reviews', 'get_referrals', 'get_whatsapp_campaigns', 'get_operations_summary', 'list_quotes', 'get_pending_changes', 'get_customer_segments',
    ])
  })

  it('un asesor solo lo que también ve en el panel (nada de anuncios, pagos ni proveedores)', () => {
    expect(toolsFor(advisor).tools.map((t) => t.name)).toEqual(['get_operations_summary', 'list_quotes', 'get_pending_changes', 'get_customer_segments'])
  })
})

describe('anuncios de Meta con las ventas del panel', () => {
  it('por campaña: inversión, conversaciones, ventas atribuidas por código, costo por venta y ROAS (con la sesión del administrador, el mes en curso)', async () => {
    const { out } = await call(admin, 'get_ads_performance')
    for (const fn of ['metaAds', 'adAttribution', 'adsSummary']) expect(calls(fn)).toEqual([{ fn, token: 'jwt-admin', p: { from: monthStart, to: today } }])
    expect(calls('metaAdsDaily')).toHaveLength(0)
    expect(out).toContain('Meta: inversión $6.000.000 · 900.000 impresiones · alcance 300.000 · 9.000 clics (CTR 1,00 %)')
    expect(out).toContain('400 conversaciones ($15.000 c/u) · ROAS 1,05.')
    // Ventas WA Nov: 5M de inversión; AD112 + AD113 = 7 ventas por 5,4M → ROAS 1,08; el AD122 no tiene ventas.
    expect(out).toContain('- Ventas WA Nov: $5.000.000 · 800.000 impr · CTR 1,00 % · 360 conv ($13.889 c/u) · 50 leads con código, 7 ventas atribuidas por $5.400.000 (costo por venta $714.286), ROAS 1,08')
    expect(out).toContain('- Tráfico IG: $1.000.000 · 100.000 impr · CTR 1,00 % · 40 conv ($25.000 c/u) · sin código PC-AD en el nombre (no se le pueden atribuir ventas)')
    expect(out).toContain('Ventas atribuidas a códigos sin inversión en este periodo (anuncios apagados o renombrados): PC-AD131 2 ventas $900.000.')
    expect(out).toContain('de anuncios 9 por $6.300.000 (42 % de los ingresos)')
    expect(out).toContain('Por origen: anuncios 9 ($6.300.000) · WhatsApp sin anuncio 15 ($6.000.000) · web 6 ($2.700.000).')
    expect(out).toContain('Atribución: 9 de 20 ventas atribuibles tienen anuncio (45 %); sin atribuir: 6 sin lead en Superchat, 3 sin código')
  })

  it('por anuncio: con su código y producto', async () => {
    const { out } = await call(admin, 'get_ads_performance', { group_by: 'ad' })
    expect(out).toContain('- PC-AD112 | Parasail | Vuelo doble (Ventas WA Nov › Parasail) [PC-AD112, parasail]: $2.500.000')
    expect(out).toContain('6 ventas atribuidas por $4.800.000 (costo por venta $416.667), ROAS 1,92')
    expect(out).toContain('[PC-AD122, parasail]: $1.000.000 · 200.000 impr · CTR 1,00 % · 60 conv ($16.667 c/u) · 0 leads con código, 0 ventas atribuidas por $0')
  })

  it('día por día (inversión de Meta y ventas del panel), máximo 31 días', async () => {
    h.state.data.metaAdsDaily = { days: [addDaysISO(today, -1), today], ads: [{ spend: [100_000, 200_000] }, { spend: [50_000, 0] }] }
    const r = await call(admin, 'get_ads_performance', { date_from: addDaysISO(today, -1), daily: true })
    expect(r.out).toContain('Día por día (inversión en Meta · ventas del panel):')
    expect(r.out).toMatch(/: \$150\.000 · 0 ventas \$0/)
    expect(r.out).toMatch(/: \$200\.000 · 2 ventas \$800\.000/)
    const long = await call(admin, 'get_ads_performance', { date_from: addDaysISO(today, -40), daily: true })
    expect(long.out).toBe('Error: El detalle por día es de máximo 31 días.')
  })

  it('Meta sin conectar: lo dice y muestra igual las ventas atribuidas del panel (no inventa métricas)', async () => {
    h.state.fail.metaAds = new ApiError(503, 'meta_not_configured')
    const { out } = await call(admin, 'get_ads_performance')
    expect(out).toContain('Meta Ads no está conectado al panel')
    expect(out).toContain('- PC-AD112: 40 leads, 6 ventas, $4.800.000')
    expect(out).not.toContain('ROAS')
  })

  it('cuenta de Meta en otra moneda: no mezcla monedas para el ROAS', async () => {
    h.state.data.metaAds = { ...META, currency: 'USD', totals: { ...META.totals, spend: 1500 } }
    const { out } = await call(admin, 'get_ads_performance')
    expect(out).toContain('inversión USD 1.500')
    expect(out).toContain('no se calcula ROAS mezclando monedas')
    expect(out).not.toMatch(/ROAS \d/)
  })

  it('valida las fechas que manda el modelo (sin futuros para anuncios)', async () => {
    expect((await call(admin, 'get_ads_performance', { date_from: today, date_to: addDaysISO(today, 3) })).out).toMatch(/^Error: Estos datos llegan hasta hoy/)
    expect((await call(admin, 'get_ads_performance', { date_from: 'ayer' })).out).toBe('Error: date_from debe ser una fecha AAAA-MM-DD.')
    expect(calls('metaAds')).toHaveLength(0)
  })

  it('leads de anuncios: por etapa, por código (con calientes) y lo que se vendió', async () => {
    h.state.data.adsLeads = {
      total: 50, with_code: 40, stage_known: 45,
      by_stage: [{ stage: 'frios', leads: 10 }, { stage: 'calientes', leads: 8 }, { stage: 'cierre', leads: 5 }],
      by_origin: [{ origin: 'PC-AD112', leads: 30 }, { origin: 'Web', leads: 10 }],
      by_origin_stage: [{ origin: 'PC-AD112', stage: 'calientes', leads: 6 }, { origin: 'PC-AD112', stage: 'cierre', leads: 3 }, { origin: 'PC-AD112', stage: 'frios', leads: 9 }],
      closed: { sales: 12, from_period_leads: 8, from_earlier_leads: 3, without_lead: 1 },
      by_day: [{ day: today, leads: 4 }],
    }
    const { out } = await call(admin, 'get_ads_leads')
    expect(out).toContain('Leads')
    expect(out).toContain('Por etapa: fríos 10 · calientes 8 · cierre 5.')
    expect(out).toContain('- PC-AD112: 30 leads, 9 calientes o en cierre')
    expect(out).toContain('Ventas cerradas en el periodo: 12 (8 de leads de este periodo, 3 de leads anteriores, 1 sin lead).')
  })
})

describe('el resto del panel (administrador)', () => {
  it('resumen del negocio: por fecha de venta o de la actividad, con totales, desgloses y alertas', async () => {
    h.state.data.dashboard = {
      commercial: { bookings_total: 40, bookings_new: 35, confirmed: 30, pending: 5, cancelled: 2, abandoned: 3, rescheduled: 1, passengers: 110, gross_sales_cop: 20_000_000, discounts_cop: 1_000_000, net_sales_cop: 19_000_000 },
      financial: { received_in_range_cop: 12_000_000, refunds_in_range_cop: 200_000, collected_on_these_bookings_cop: 11_000_000, balance_pending_cop: 8_000_000, unverified_n: 2, unverified_cop: 300_000, commission_generated_cop: 2_000_000 },
      // Una venta de un plan «Otro» (sin experiencia de la web) sale como «otro».
      by_experience: [{ experience_id: null, bookings: 10, passengers: 30, sales_cop: 8_000_000 }, { experience_id: 'parasail', bookings: 20, passengers: 60, sales_cop: 9_000_000 }],
      by_advisor: [{ advisor_name: 'Laura Asesora', bookings: 15, sales_cop: 7_000_000 }],
      by_provider: [], by_origin: [],
      alerts: { pending_changes: 2, pending_verification: 2, attendance_pending_past: 4 },
    }
    const { out } = await call(admin, 'get_business_report', { date_from: '2026-11-01', date_to: '2026-11-15', basis: 'activity' })
    expect(calls('dashboard')[0]).toEqual({ fn: 'dashboard', token: 'jwt-admin', p: { from: '2026-11-01', to: '2026-11-15', basis: 'activity' } })
    expect(out).toContain('(por fecha de la actividad)')
    expect(out).toContain('Ventas: brutas $20.000.000, descuentos $1.000.000, netas $19.000.000.')
    expect(out).toContain('saldo por cobrar $8.000.000, 2 pagos por verificar ($300.000)')
    expect(out).toContain('Por producto: parasail 20 reservas, 60 pax, $9.000.000 · otro 10 reservas, 30 pax, $8.000.000.')
    expect(out).toContain('Alertas: 2 novedades por aprobar · 2 pagos por verificar · 4 asistencias sin marcar')
  })

  it('el mes: metas frente al mes anterior y el cierre', async () => {
    h.state.data.teamKpis = { days_elapsed: 19, days_in_month: 30, goal: { sales_cop: 40_000_000 }, team: { sales_cop: 22_000_000, bookings: 50, passengers: 140 }, previous: { sales_cop: 20_000_000, bookings: 45, until: '2026-10-19' }, by_advisor: [{ name: 'Laura Asesora', sales_cop: 9_000_000, bookings: 20 }], daily: [] }
    h.state.data.monthReport = { totals: { sales_created_n: 50, sales_created_cop: 22_000_000, activities_n: 60, attended_n: 50, no_show_n: 3, cash_in_cop: 18_000_000 }, by_experience: [], blockers: { payments_pending_verification: 2, changes_pending_approval: 1 }, warnings: { attendance_pending: 4 } }
    const { out } = await call(admin, 'get_month_overview', { month: '2026-11' })
    expect(calls('teamKpis')[0]!.p).toEqual({ month: '2026-11' })
    expect(calls('monthReport')[0]!.p).toEqual({ period: '2026-11' })
    expect(out).toContain('Ventas del equipo: $22.000.000 en 50 reservas (140 pax); meta $40.000.000 (55 %).')
    expect(out).toContain('$20.000.000 en 45 reservas (+10 %)')
    expect(out).toContain('Antes de cerrar falta: 2 pagos por verificar, 1 novedades por aprobar; avisos: 4 asistencias sin marcar')
    expect((await call(admin, 'get_month_overview', { month: 'noviembre' })).out).toBe('Error: month debe ser AAAA-MM (por ejemplo 2026-11).')
  })

  it('pagos por verificar: con el filtro del panel y quién lo recibió', async () => {
    h.state.data['list:payments'] = { total: 3, page: 1, size: 50, rows: [
      { id: 'p1', occurred_at: '2026-11-18T15:00:00Z', amount_cop: 200_000, kind: 'manual', status: 'pending_verification', method: 'transferencia', received_by: 'provider', reported_by_name: 'Laura Asesora', booking_id: 'b1', booking: { holder_name: 'Ana Ruiz', experience_id: 'parasail', date: '2026-11-21' } },
      { id: 'p2', occurred_at: '2026-11-17T15:00:00Z', amount_cop: 100_000, kind: 'manual', status: 'pending_verification', method: 'nequi', booking_id: 'b2', booking: { holder_name: 'Luis Paz' } },
      // 7:36 p. m. del 21 en Colombia = 00:36 del 22 en UTC: es un pago del 21
      { id: 'p3', occurred_at: '2026-11-22T00:36:00Z', amount_cop: 168_000, kind: 'manual', status: 'pending_verification', method: 'transferencia', booking_id: 'b3', booking: { holder_name: 'Sofia Fonseca', experience_id: 'parasail', date: '2026-11-20' } },
    ] }
    const { out } = await call(admin, 'get_payments', { status: 'pending_verification' })
    expect(calls('list:payments')[0]).toEqual({ fn: 'list:payments', token: 'jwt-admin', p: { status: 'pending_verification', size: '50', sort: 'occurred.desc' } })
    expect(out).toContain('3 pagos por verificar; los 3 más recientes suman $468.000:')
    // el id de cada pago: sin él Copiloto no puede preparar «Verificar un abono» (verify_payment)
    expect(out).toContain('- id p1 · mié 18 nov (2026-11-18) · $200.000 · manual · por verificar · transferencia · lo recibió el proveedor · Ana Ruiz (parasail sáb 21 nov) · reportó Laura Asesora')
    expect(out).toContain('- id p3 · sáb 21 nov (2026-11-21) · $168.000')
    expect(out).not.toContain('2026-11-22')
  })

  it('proveedores, embudo, postventa, referidos y campañas: cada una con su función del panel', async () => {
    h.state.data.providerSummary = [{ name: 'Marine Parasail', bookings: 10, passengers: 30, sales_cop: 8_000_000, commission_generated_cop: 1_600_000, commission_paid_cop: 0, commission_pending_cop: 1_600_000, provider_collected_cop: 500_000, net_owed_now_cop: 1_100_000 }, { name: 'Sin movimiento', bookings: 0 }]
    h.state.data.crmFunnel = { prospects: { created: 100, contacted: 80, quoted: 40, won: 20, lost: 10, open: 70, lost_reasons: { precio: 6 } }, quotes: { created: 40, sold: 12 }, leads: {}, web_sales: {}, cross_sell: {}, pending: { unowned: 3, overdue: 5 }, by_advisor: [{ name: 'Laura Asesora', sales: 9, sales_cop: 7_000_000 }] }
    h.state.data.reviewsSummary = { kpis: { sent: 20, answered: 10, avg: 4.6, google: 4, low: 1 }, distribution: { 5: 7, 4: 2, 1: 1 }, by_plan: [], by_provider: [], pending: [{ id: 'r1', rating: 1, name: 'Pedro', plans: 'Parasail', comment: 'Llegó tarde' }], comments: [] }
    h.state.data.referralsBoard = { settings: { enabled: true, friend_percent: 10, reward_cop: 30_000 }, totals: { codes: 12, friends: 4, sold_cop: 2_000_000, to_pay: 2, to_pay_cop: 60_000 }, codes: [], referrals: [] }
    h.state.data.campaignsOverview = { settings: { enabled: true, daily_cap: 200, monthly_cap: 3000 }, usage: { today: 50, month: 900, month_delivered: 850 }, campaigns: [{ name: 'Recompra nov', status: 'running', template_name: 'recompra', total: 300, stats: { sent: 200, delivered: 190, read: 120, replied: 19, clicked: 5, failed: 10 } }] }
    expect((await call(admin, 'get_providers_balance')).out).toContain('- Marine Parasail: 10 reservas, 30 pax, ventas $8.000.000 · comisión generada $1.600.000, pagada $0, pendiente $1.600.000 · cobró directo $500.000 · saldo neto hoy $1.100.000')
    expect((await call(admin, 'get_sales_funnel')).out).toContain('Potenciales: 100 creados → 80 contactados → 40 cotizados → 20 ganados (20 %); 10 perdidos (precio 6)')
    expect((await call(admin, 'get_reviews')).out).toContain('- id r1 · 1★ Pedro (Parasail): «Llegó tarde»')
    expect((await call(admin, 'get_referrals')).out).toContain('2 recompensas por pagar ($60.000)')
    expect((await call(admin, 'get_whatsapp_campaigns')).out).toContain('- Recompra nov · running · plantilla recompra · 300 contactos: 200 enviados, 190 entregados (95 %), 120 leídos, 19 respondieron (10,0 %)')
    for (const fn of ['providerSummary', 'crmFunnel', 'reviewsSummary']) expect(calls(fn)[0]!.p).toEqual({ from: monthStart, to: today })
  })

  it('si el panel le dice que no (permisos), Copiloto lo dice sin inventar', async () => {
    h.state.fail.dashboard = new ApiError(403, 'forbidden')
    expect((await call(admin, 'get_business_report')).out).toBe('Error: esta persona no tiene permiso para consultar eso en el panel.')
  })
})

describe('para todos (con la sesión del asesor)', () => {
  it('operación: hoy, 7 días y lo que falta por cobrar, con tarjetas de las reservas', async () => {
    h.state.data.opsSummary = { today_n: 5, today_pax: 14, next7_n: 20, next7_pax: 60, attendance_pending_past: 1, with_pending_changes: 2, to_collect_n: 3, to_collect_cop: 900_000, today_to_collect_cop: 300_000,
      to_collect: [{ id: 'b0000000-0000-4000-8000-000000000001', holder_name: 'Ana Ruiz', plan_name: 'Parasail', date: today, start_time: '05:30', pax: 3, payable_cop: 480_000, paid_cop: 100_000, balance_due_cop: 380_000 }] }
    const { out, ctx } = await call(advisor, 'get_operations_summary')
    expect(calls('opsSummary')[0]!.token).toBe('jwt-asesor')
    expect(out).toContain('Por cobrar: 3 reservas, $900.000 (de hoy: $300.000).')
    expect(out).toContain('05:30 · Parasail · Ana Ruiz · 3 pers · saldo $380.000 de $480.000')
    expect([...ctx.cards.values()][0]).toMatchObject({ kind: 'reserva', badge: 'Saldo $380.000', href: '#/admin/consulta/b0000000-0000-4000-8000-000000000001' })
  })

  it('cotizaciones vencidas: las que ve en el panel, con tarjetas', async () => {
    h.state.data['list:quotes'] = { total: 1, page: 1, size: 25, rows: [{ id: 'd0000000-0000-4000-8000-000000000001', number: 12, first_name: 'Luis', last_name: 'Paz', total_cop: 300_000, valid_until: addDaysISO(today, -2), sent_at: '2026-11-10', views: 3, last_viewed_at: '2026-11-12T10:00:00Z', items: [{ name: 'Parasail', date: '2026-11-20' }] }] }
    const { out, ctx } = await call(advisor, 'list_quotes', { status: 'expired' })
    expect(calls('list:quotes')[0]).toEqual({ fn: 'list:quotes', token: 'jwt-asesor', p: { status: 'expired', size: '25', sort: 'created_at.desc' } })
    expect(out).toContain('COT-0012 · Luis Paz · $300.000')
    expect(out).toContain('la vio 3 veces')
    expect([...ctx.cards.values()][0]).toMatchObject({ kind: 'cotizacion', href: '#/admin/cotizaciones/d0000000-0000-4000-8000-000000000001' })
  })

  it('novedades por aprobar y grupos de clientes', async () => {
    h.state.data['list:changes'] = { total: 1, page: 1, size: 30, rows: [{ id: 'c1', holder_name: 'Ana Ruiz', experience_id: 'parasail', booking_date: '2026-11-21', kind: 'weather_reschedule', new_date: '2026-11-23', reason: 'Mar picado', reported_at: '2026-11-20T02:00:00Z', booking_id: 'b1' }] }
    h.state.data.customerSegments = { counts: { en_isla_sin_plan: 4, recompra: 10 } }
    const chg = (await call(advisor, 'get_pending_changes')).out
    expect(chg).toContain('- id c1 · Ana Ruiz · parasail sáb 21 nov · Fecha u horario · por clima · nueva fecha')
    expect(chg).toContain('reportada jue 19 nov (2026-11-19)')
    expect(calls('list:changes')[0]!.p).toEqual({ status: 'pending', size: '30' })
    const seg = (await call(advisor, 'get_customer_segments')).out
    expect(seg).toContain('- 4 están en Cartagena sin nada comprado para estos días')
    expect(seg).toContain('- 10 ya compraron y pueden volver a comprar')
  })
})
