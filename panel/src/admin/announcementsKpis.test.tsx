import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickDate } from '../test/pickDate'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'
import type { Kpis } from './pages/AnnouncementsKpis'
import type { AdAttribution, MetaAdsData, MetaAdsDaily } from './pages/MetaAds'
import type { AdsLeads, AdsSales, AdsSummary, Changelog } from './pages/ads/types'

type Role = 'admin' | 'advisor' | 'provider'
const MONTH = todayIso().slice(0, 7)
const prevMonth = (() => {
  const [y, m] = MONTH.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
})()

const kpis = (over: Partial<Kpis> = {}): Kpis => ({
  month: `${MONTH}-01`, today: todayIso(), is_current: true, is_future: false, days_in_month: 30, days_elapsed: 10, days_left: 21,
  goal: { sales_cop: 80_000_000, bookings: 200 },
  team: { sales_cop: 30_000_000, bookings: 60, passengers: 150 },
  previous: { sales_cop: 25_000_000, bookings: 50, until: `${MONTH}-01` },
  by_advisor: [{ name: 'Asesora Uno', sales_cop: 20_000_000, bookings: 40 }, { name: 'Web (sin asesor)', sales_cop: 10_000_000, bookings: 20 }],
  daily: Array.from({ length: 10 }, (_, i) => ({ day: `${MONTH}-${String(i + 1).padStart(2, '0')}`, sales_cop: 3_000_000, bookings: 6 })),
  ...over,
})

/** Gasto de 6 millones, 400 conversaciones, 900 mil impresiones, 300 mil de alcance y 9 mil clics: cuentas redondas. */
const metaData = (over: Partial<MetaAdsData> = {}): MetaAdsData => ({
  month: `${MONTH}-01`, from: `${MONTH}-01`, to: todayIso(), currency: 'COP',
  totals: { spend: 6_000_000, impressions: 900_000, reach: 300_000, clicks: 9_000, conversations: 400 },
  ads: [
    { campaign_id: 'c1', campaign: 'Ventas WA Nov-26', adset_id: 's1', adset: 'Atardecer', ad_id: 'x1', ad: 'PC-AD112', spend: 2_500_000, impressions: 400_000, clicks: 4_000, conversations: 200 },
    { campaign_id: 'c1', campaign: 'Ventas WA Nov-26', adset_id: 's1', adset: 'Atardecer', ad_id: 'x2', ad: 'PC-AD113', spend: 1_500_000, impressions: 200_000, clicks: 2_000, conversations: 100 },
    { campaign_id: 'c1', campaign: 'Ventas WA Nov-26', adset_id: 's2', adset: 'Skyline', ad_id: 'x3', ad: 'PC-AD122', spend: 1_000_000, impressions: 200_000, clicks: 2_000, conversations: 60 },
    { campaign_id: 'c2', campaign: 'Tráfico IG', adset_id: 's3', adset: 'Perfil', ad_id: 'x4', ad: 'PC-TR01', spend: 1_000_000, impressions: 100_000, clicks: 1_000, conversations: 40 },
  ],
  truncated: false, fetched_at: new Date().toISOString(),
  ...over,
})

/** Meta día por día: los 4 anuncios gastan parejo durante 5 días; alcance y frecuencia por conjunto y campaña. */
const DAYS = [1, 2, 3, 4, 5].map((d) => `${MONTH}-0${d}`)
const metaDaily = (over: Partial<MetaAdsDaily> = {}): MetaAdsDaily => ({
  from: `${MONTH}-01`, to: todayIso(), days: DAYS,
  ads: metaData().ads.map((a) => ({ ad_id: a.ad_id, ad: a.ad, adset_id: a.adset_id, campaign_id: a.campaign_id, spend: DAYS.map(() => a.spend / DAYS.length) })),
  adsets: [{ id: 's1', reach: 4_772, frequency: 1.78 }, { id: 's2', reach: 2_000, frequency: 1.5 }],
  campaigns: [{ id: 'c1', reach: 9_000, frequency: 2.04 }],
  truncated: false, fetched_at: new Date().toISOString(),
  ...over,
})

/**
 * 60 ventas en el mes: 24 de la WEB (ya registradas como web, por 7,2 millones) y 36 por WhatsApp o llamada (por 22,8 millones), de las que 9 se
 * enlazan con un anuncio (AD112 5 ventas, AD113 1, AD122 2 y AD131 —que ya no aparece en Meta— 1) y 27 no: 15 sin cliente de Superchat con ese
 * celular, 8 con cliente pero sin origen, 3 que escribió después de la venta y 1 sin celular válido.
 */
const attribution = (over: Partial<AdAttribution> = {}): AdAttribution => ({
  month: `${MONTH}-01`, from: `${MONTH}-01`, to: todayIso(),
  sales: { count: 60, revenue_cop: 30_000_000 },
  web: { count: 24, revenue_cop: 7_200_000 },
  attributable: { count: 36, revenue_cop: 22_800_000 },
  attributed: { count: 9, revenue_cop: 5_100_000 },
  unattributed: { no_lead: 15, no_code: 8, late: 3, no_phone: 1 },
  leads: { total: 40, with_code: 23 },
  by_code: [
    { code: 'PC-AD112', leads: 10, sales: 5, revenue_cop: 3_000_000 },
    { code: 'PC-AD113', leads: 4, sales: 1, revenue_cop: 500_000 },
    { code: 'PC-AD122', leads: 6, sales: 2, revenue_cop: 1_200_000 },
    { code: 'PC-AD131', leads: 1, sales: 1, revenue_cop: 400_000 },
    { code: 'PC-TR01', leads: 2, sales: 0, revenue_cop: 0 },
  ],
  sync: { leads_total: 200, last_run_at: new Date().toISOString(), last_ok_at: new Date().toISOString(), last_ok: true, last_error: null, caught_up: true },
  ...over,
})

/** Lo vendido en el mes: 60 ventas por 30 millones (las del fixture de `kpis`), 9 de ellas de anuncios; 24 de la web. */
const summary = (over: Partial<AdsSummary> = {}): AdsSummary => ({
  from: `${MONTH}-01`, to: todayIso(),
  sales: { count: 60, revenue_cop: 30_000_000, adults: 140, children: 30, infants: 4 },
  from_ads: { count: 9, revenue_cop: 5_100_000 },
  by_origin: [
    { origin: 'ad', sales: 9, revenue_cop: 5_100_000 }, { origin: 'traffic', sales: 0, revenue_cop: 0 }, { origin: 'whatsapp', sales: 20, revenue_cop: 12_000_000 },
    { origin: 'call', sales: 7, revenue_cop: 5_700_000 }, { origin: 'web', sales: 24, revenue_cop: 7_200_000 },
  ],
  by_experience: [{ experience: 'parasail', sales: 58, revenue_cop: 29_500_000, people: 160 }, { experience: 'otro', sales: 2, revenue_cop: 500_000, people: 14 }],
  by_entry: [{ entry: 'parasail', leads: 21, sales: 9, revenue_cop: 5_100_000 }],
  cross: [{ entry: 'parasail', bought: 'parasail', sales: 9, revenue_cop: 5_100_000 }],
  by_day: [{ day: `${MONTH}-01`, sales: 4, revenue_cop: 2_000_000 }, { day: `${MONTH}-02`, sales: 6, revenue_cop: 3_500_000 }],
  ...over,
})
const salesList = (over: Partial<AdsSales> = {}): AdsSales => ({
  from: `${MONTH}-01`, to: todayIso(), total: 3,
  rows: [
    { id: 's1', day: `${MONTH}-02`, channel: 'whatsapp', name: 'Laura Gómez', product: 'parasail', people: 2, net_cop: 480_000, code: 'PC-AD112' },
    { id: 's2', day: `${MONTH}-02`, channel: 'web', name: 'Pedro Ruiz', product: 'parasail', people: 4, net_cop: 600_000, code: null },
    { id: 's3', day: `${MONTH}-01`, channel: 'call', name: 'Ana Torres', product: 'Tour Cabo de la Vela', people: 1, net_cop: 190_000, code: null },
  ],
  ...over,
})

/** 40 clientes del mes (23 con anuncio); 36 con la etapa leída; 5 ya compraron. Las etapas suman 40 y origen × etapa también. */
const leadsData = (over: Partial<AdsLeads> = {}): AdsLeads => ({
  from: `${MONTH}-01`, to: todayIso(), total: 40, with_code: 23, stage_known: 36,
  by_day: [{ day: `${MONTH}-01`, leads: 15, with_code: 9 }, { day: `${MONTH}-02`, leads: 25, with_code: 14 }],
  by_origin: [{ origin: 'PC-AD131', leads: 12 }, { origin: 'Otro', leads: 12 }, { origin: 'PC-AD112', leads: 8 }, { origin: 'Web', leads: 5 }, { origin: 'PC-AD121', leads: 3 }],
  by_stage: [{ stage: 'frios', leads: 6 }, { stage: 'en_proceso', leads: 10 }, { stage: 'calientes', leads: 8 }, { stage: 'cierre', leads: 5 }, { stage: 'rechazada', leads: 2 }, { stage: 'basura', leads: 1 }, { stage: 'otros', leads: 8 }],
  by_origin_stage: [
    { origin: 'PC-AD131', stage: 'frios', leads: 2 }, { origin: 'PC-AD131', stage: 'en_proceso', leads: 4 }, { origin: 'PC-AD131', stage: 'calientes', leads: 3 }, { origin: 'PC-AD131', stage: 'cierre', leads: 3 },
    { origin: 'PC-AD112', stage: 'en_proceso', leads: 3 }, { origin: 'PC-AD112', stage: 'calientes', leads: 2 }, { origin: 'PC-AD112', stage: 'cierre', leads: 2 }, { origin: 'PC-AD112', stage: 'rechazada', leads: 1 },
    { origin: 'PC-AD121', stage: 'frios', leads: 1 }, { origin: 'PC-AD121', stage: 'en_proceso', leads: 1 }, { origin: 'PC-AD121', stage: 'otros', leads: 1 },
    { origin: 'Web', stage: 'frios', leads: 3 }, { origin: 'Web', stage: 'otros', leads: 2 },
    { origin: 'Otro', stage: 'en_proceso', leads: 2 }, { origin: 'Otro', stage: 'calientes', leads: 3 }, { origin: 'Otro', stage: 'rechazada', leads: 1 }, { origin: 'Otro', stage: 'basura', leads: 1 }, { origin: 'Otro', stage: 'otros', leads: 5 },
  ],
  closed: { sales: 7, from_period_leads: 5, from_earlier_leads: 1, without_lead: 1 },
  recent: [{ arrived_at: new Date().toISOString(), origin: 'PC-AD131', stage: 'calientes', phone_tail: '4567' }, { arrived_at: new Date(Date.now() - 3_600_000).toISOString(), origin: 'Otro', stage: 'otros', phone_tail: '0000' }],
  ...over,
})

/** Cambios de la bitácora: uno de Meta comparable (conjunto «Atardecer», hace 10 días), una nota, un cambio de nombre (no comparable) y uno de hoy. */
const at = (daysAgo: number, hhmm = '15:00'): string => `${addDays(todayIso(), -daysAgo)}T${hhmm}:00.000Z`
const changelogData = (over: Partial<Changelog> = {}): Changelog => ({
  from: `${MONTH}-01`, to: todayIso(), total: 4,
  rows: [
    { id: 4, at: new Date().toISOString(), source: 'meta', kind: 'estado', description: 'Estado del anuncio: Activo → Pausado', affected: 'PC-AD132 | Parasail | Amanecer', object_id: null, object_type: 'ad' },
    { id: 2, at: at(2, '20:30'), source: 'note', kind: 'nota', description: 'Subimos el presupuesto del parasail porque AD131 vende', affected: null, object_id: null, object_type: null },
    { id: 3, at: at(5), source: 'meta', kind: 'nombre', description: 'Nombre del anuncio actualizado', affected: 'PC-AD111', object_id: null, object_type: 'ad' },
    { id: 1, at: at(10), source: 'meta', kind: 'presupuesto', description: 'Presupuesto del conjunto de anuncios actualizado: 15000 → 20000', affected: 'Atardecer', object_id: 's1', object_type: 'adset' },
  ],
  ...over,
})

/** El recuadro de un indicador (la etiqueta y su valor). */
const tile = (label: string): HTMLElement => {
  // (algunas palabras también son encabezados de la tabla, o títulos del menú, como «Ventas»: la etiqueta del indicador es siempre un <p> de la página)
  const p = within(screen.getByRole('main')).getAllByText(label).find((e) => e.tagName === 'P')
  if (!p) throw new Error(`No hay un indicador «${label}»`)
  return p.closest('div')!.parentElement!
}

describe('Anuncios', () => {
  let role: Role
  let k: Kpis | { error: string }
  let meta: MetaAdsData | { error: string; status: number }
  let daily: MetaAdsDaily | { error: string; status: number }
  let attr: AdAttribution | { error: string; status: number }
  let sum: AdsSummary | { error: string; status: number }
  let list: AdsSales | { error: string; status: number }
  let leadsRes: AdsLeads | { error: string; status: number }
  let chg: Changelog | { error: string; status: number }
  let syncChg: { status: number; body: unknown }
  let override: ((url: string) => Response | null) | null
  let syncReply: { status: number; body: unknown }
  /** Respuesta forzada de la base al marcar o deshacer una venta como «otros» (null = bien). */
  let markReply: { status: number; body: unknown } | null
  let gets: string[]
  let posts: { url: string; body: Record<string, unknown> }[]

  beforeEach(() => {
    role = 'admin'
    k = kpis()
    meta = metaData()
    daily = metaDaily()
    attr = attribution()
    sum = summary()
    list = salesList()
    leadsRes = leadsData()
    chg = changelogData()
    syncChg = { status: 200, body: { read: 12, added: 3, since: '2026-11-01T05:00:00.000Z' } }
    override = null
    syncReply = { status: 200, body: { saved: 3, reviewed: 5, changed: 1, done: true } }
    markReply = null
    gets = []
    posts = []
    window.location.hash = '#/admin/anuncios'
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = String(url)
      if (init.method === 'POST') {
        posts.push({ url: u, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} })
        if (u.endsWith('/leads-sync/run')) return new Response(JSON.stringify(syncReply.body), { status: syncReply.status })
        if (markReply && (u.endsWith('/rpc/ads_mark_sale') || u.endsWith('/rpc/ads_unmark_sale'))) return new Response(JSON.stringify(markReply.body), { status: markReply.status })
        if (u.endsWith('/changelog/sync')) return new Response(JSON.stringify(syncChg.body), { status: syncChg.status })
        if (u.includes('/ads-sale-lead/')) {
          const values = (JSON.parse(init.body ?? '{}') as { values: string[] }).values
          return new Response(JSON.stringify({ ok: true, selected: values, origin: 'PC-AD212', ad_code: 'PC-AD212', linked: true }), { status: 200 })
        }
        return new Response(JSON.stringify({ ok: true, result: null }), { status: 200 })
      }
      gets.push(u)
      const forced = override?.(u)
      if (forced) return forced
      if (u.includes('/changelog')) return 'error' in chg ? new Response(JSON.stringify({ error: chg.error }), { status: chg.status }) : new Response(JSON.stringify(chg), { status: 200 })
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role, full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('/ads-summary')) return 'error' in sum ? new Response(JSON.stringify({ error: sum.error }), { status: sum.status }) : new Response(JSON.stringify(sum), { status: 200 })
      if (u.includes('/ads-leads')) return 'error' in leadsRes ? new Response(JSON.stringify({ error: leadsRes.error }), { status: leadsRes.status }) : new Response(JSON.stringify(leadsRes), { status: 200 })
      if (u.includes('/ads-sales')) return 'error' in list ? new Response(JSON.stringify({ error: list.error }), { status: list.status }) : new Response(JSON.stringify(list), { status: 200 })
      if (u.includes('/ad-attribution')) return 'error' in attr ? new Response(JSON.stringify({ error: attr.error }), { status: attr.status }) : new Response(JSON.stringify(attr), { status: 200 })
      if (u.includes('/meta-ads-daily')) return 'error' in daily ? new Response(JSON.stringify({ error: daily.error }), { status: daily.status }) : new Response(JSON.stringify(daily), { status: 200 })
      if (u.includes('/meta-ads')) return 'error' in meta ? new Response(JSON.stringify({ error: meta.error }), { status: meta.status }) : new Response(JSON.stringify(meta), { status: 200 })
      if (u.includes('/kpis')) return 'error' in k ? new Response(JSON.stringify(k), { status: 503 }) : new Response(JSON.stringify(k), { status: 200 })
      if (u.includes('ops-summary')) return new Response(JSON.stringify({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] }), { status: 200 })
      if (u.includes('/leads')) return new Response(JSON.stringify({ rows: [], total: 4, page: 1, size: 1 }), { status: 200 })
      if (u.includes('/prospects')) return new Response(JSON.stringify({ rows: [], total: 2, page: 1, size: 1 }), { status: 200 })
      return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25 }), { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
  })

  it('muestra el avance de la meta con el ritmo que pide', async () => {
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Anuncios', level: 1 })).toBeInTheDocument()
    const goal = (await screen.findByRole('heading', { name: 'Meta del mes' })).closest('section')!
    const [sales, bookings] = within(goal).getAllByRole('progressbar')
    expect(sales).toHaveAttribute('aria-valuenow', '38') // 30 de 80 millones
    expect(bookings).toHaveAttribute('aria-valuenow', '30') // 60 de 200 reservas
    expect(goal).toHaveTextContent(/Faltan\s+\$\s?50\.000\.000/)
    expect(goal).toHaveTextContent(/quedan 21 días/)
    expect(goal).toHaveTextContent(/hay que vender\s+\$\s?2\.380\.953 al día/)
  })

  it('ya no hay anuncios internos del equipo: los anuncios son los de Meta', async () => {
    window.location.hash = '#/admin/anuncios/atribucion'
    render(<AdminApp />)
    await screen.findByRole('heading', { name: 'Atribución por anuncio' })
    expect(screen.queryByRole('button', { name: /Nuevo anuncio/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Anuncios del equipo/)).not.toBeInTheDocument()
    expect(gets.some((g) => g.includes('/announcements'))).toBe(false)
  })

  it('los indicadores de ventas: ventas, reservas, pasajeros y ticket promedio, comparados con el mes anterior a la misma fecha', async () => {
    render(<AdminApp />)
    const ventas = (await screen.findByText('Ventas del mes')).closest('div')!.parentElement!
    expect(ventas).toHaveTextContent(/\$\s?30\.000\.000/)
    expect(ventas).toHaveTextContent(/\+20 % vs\. mes anterior/) // 30 millones contra 25 millones
    expect(tile('Reservas vendidas')).toHaveTextContent('60')
    expect(tile('Reservas vendidas')).toHaveTextContent(/\+20 % vs\. mes anterior/)
    expect(tile('Pasajeros')).toHaveTextContent(/150/)
    expect(tile('Ticket promedio')).toHaveTextContent(/\$\s?500\.000/)
  })

  it('las ventas que bajan frente al mes anterior se marcan con signo menos', async () => {
    k = kpis({ previous: { sales_cop: 60_000_000, bookings: 120, until: `${MONTH}-10` } })
    render(<AdminApp />)
    expect(await screen.findByText('Ventas del mes')).toBeInTheDocument()
    expect(tile('Ventas del mes')).toHaveTextContent(/−50 %/)
  })

  it('los dos pendientes del día (sin pagar y seguimientos) llevan a su pantalla', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const sinPagar = await screen.findByRole('button', { name: /Clientes sin pagar/ })
    await waitFor(() => expect(sinPagar).toHaveTextContent('4'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Seguimientos para hoy/ })).toHaveTextContent('2'))
    await user.click(sinPagar)
    await waitFor(() => expect(window.location.hash).toBe('#/admin/seguimiento'))
  })

  it('la gráfica cuenta ventas por día y «Ventas por asesor» sale del desglose', async () => {
    render(<AdminApp />)
    const asesores = (await screen.findByRole('heading', { name: 'Ventas por asesor' })).closest('section')!
    expect(within(asesores).getByText('Asesora Uno')).toBeInTheDocument()
    expect(within(asesores).getByText('Web (sin asesor)')).toBeInTheDocument()
    const grafica = screen.getByRole('heading', { name: 'Ventas por día' }).closest('section')!
    // La leyenda suma cada serie: por día (no acumulado), el total de «Ventas» es lo vendido (10 días × 3 millones).
    expect(grafica).toHaveTextContent(/Ventas:\s*\$\s?30\.000\.000/)
  })

  describe('meta del mes', () => {
    it('sin meta, el mes lo dice y ofrece fijarla', async () => {
      k = kpis({ goal: null })
      render(<AdminApp />)
      expect(await screen.findByText('Este mes todavía no tiene meta')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Fijar meta/ })).toBeInTheDocument()
    })

    it('con una sola meta (reservas), habla en reservas y no en pesos', async () => {
      k = kpis({ goal: { sales_cop: null, bookings: 200 } })
      render(<AdminApp />)
      const goal = (await screen.findByRole('heading', { name: 'Meta del mes' })).closest('section')!
      expect(within(goal).getAllByRole('progressbar')).toHaveLength(1)
      expect(goal).toHaveTextContent(/Faltan\s+140 reservas/)
      expect(goal).toHaveTextContent(/hay que cerrar\s+7 reservas al día/)
    })

    it('al cumplir la meta lo dice, y deja de pedir ritmo', async () => {
      k = kpis({ team: { sales_cop: 85_000_000, bookings: 210, passengers: 400 } })
      render(<AdminApp />)
      const goal = (await screen.findByRole('heading', { name: 'Meta del mes' })).closest('section')!
      expect(within(goal).getByText('Meta cumplida')).toBeInTheDocument()
      expect(goal).not.toHaveTextContent(/Faltan/)
    })

    it('por debajo del ritmo: avisa cuando el avance va más lento que los días del mes', async () => {
      k = kpis({ days_elapsed: 20, days_left: 11, team: { sales_cop: 10_000_000, bookings: 20, passengers: 40 } })
      render(<AdminApp />)
      expect(await screen.findByText('Por debajo del ritmo')).toBeInTheDocument()
    })

    it('fija la meta del mes: pesos y reservas, y deja vacío lo que no se quiere', async () => {
      const user = userEvent.setup()
      k = kpis({ goal: null })
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Fijar meta/ }))
      const dialog = await screen.findByRole('dialog', { name: /^Meta de / })
      await user.type(within(dialog).getByLabelText(/Meta de ventas/), '90.000.000')
      expect(within(dialog).getByText(/\$\s?90\.000\.000/)).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
      await waitFor(() => expect(posts).toHaveLength(1))
      expect(posts[0]!.url).toMatch(/rpc\/admin_save_goal$/)
      expect(posts[0]!.body).toEqual({ p_month: `${MONTH}-01`, p_sales: 90_000_000, p_bookings: null })
    })

    it('al editar la meta trae lo guardado, y vaciar los dos campos manda null (quita la meta)', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Editar meta/ }))
      const dialog = await screen.findByRole('dialog', { name: /^Meta de / })
      expect(within(dialog).getByLabelText(/Meta de ventas/)).toHaveValue('80000000')
      expect(within(dialog).getByLabelText(/Meta de reservas/)).toHaveValue('200')
      await user.clear(within(dialog).getByLabelText(/Meta de ventas/))
      await user.clear(within(dialog).getByLabelText(/Meta de reservas/))
      await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
      await waitFor(() => expect(posts).toHaveLength(1))
      expect(posts[0]!.body).toEqual({ p_month: `${MONTH}-01`, p_sales: null, p_bookings: null })
    })

    it('un error de la base se muestra en el formulario en palabras, no como código', async () => {
      const user = userEvent.setup()
      const base = globalThis.fetch
      vi.stubGlobal('fetch', async (url: string, init: { method?: string } = {}) =>
        init.method === 'POST' ? new Response(JSON.stringify({ error: 'invalid_amount' }), { status: 400 }) : base(url, init as never))
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Editar meta/ }))
      const dialog = await screen.findByRole('dialog', { name: /^Meta de / })
      await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
      expect(await within(dialog).findByText('El valor no es válido.')).toBeInTheDocument()
    })
  })

  describe('anuncios de Meta', () => {
    beforeEach(() => { window.location.hash = '#/admin/anuncios/atribucion' })
    it('ya no repite las tarjetas de Meta (gasto, alcance, clics…): Atribución es la tabla y la gráfica', async () => {
      render(<AdminApp />)
      await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      for (const label of ['Gasto en Meta', 'Costo por conversación', 'Alcance', 'Impresiones', 'Clics']) expect(screen.queryByText(label)).not.toBeInTheDocument()
    })

    it('la tabla se despliega: al entrar, la campaña que más gastó muestra sus conjuntos; un clic abre los anuncios', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'Decisión' })
      const nombres = () => within(tabla).getAllByRole('rowheader').map((h) => h.getAttribute('aria-label'))
      expect(nombres().slice(0, 4)).toEqual(['Ventas WA Nov-26', 'Atardecer', 'Skyline', 'Tráfico IG'])
      expect(within(tabla).getByRole('button', { name: 'Ventas WA Nov-26' })).toHaveAttribute('aria-expanded', 'true')
      await user.click(within(tabla).getByRole('button', { name: 'Atardecer' }))
      expect(nombres().slice(0, 5)).toEqual(['Ventas WA Nov-26', 'Atardecer', 'PC-AD112', 'PC-AD113', 'Skyline'])
      await user.click(within(tabla).getByRole('button', { name: 'Ventas WA Nov-26' }))
      expect(nombres().slice(0, 2)).toEqual(['Ventas WA Nov-26', 'Tráfico IG'])
      await user.click(screen.getByRole('button', { name: 'Contraer todo' }))
      expect(within(tabla).getByRole('button', { name: 'Ventas WA Nov-26' })).toHaveAttribute('aria-expanded', 'false')
    })

    it('cada fila trae su decisión (escalar, optimizar, pausar o esperar) con el porqué, y días, frecuencia y alcance', async () => {
      const user = userEvent.setup()
      attr = attribution({ by_code: [
        { code: 'PC-AD112', leads: 10, sales: 9, revenue_cop: 25_000_000 }, // 25 M ÷ 2,5 M = 10× → escalar
        { code: 'PC-AD113', leads: 4, sales: 3, revenue_cop: 7_500_000 }, // 7,5 M ÷ 1,5 M = 5× → optimizar
        { code: 'PC-AD122', leads: 6, sales: 0, revenue_cop: 0 }, // 1 M sin ventas → pausar
        { code: 'PC-TR01', leads: 2, sales: 0, revenue_cop: 0 },
      ] })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'Decisión' })
      await user.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      const decision = (name: string) => within(within(tabla).getByRole('rowheader', { name }).closest('tr')!).getAllByRole('cell').at(-1)!
      expect(decision('PC-AD112')).toHaveTextContent('Escalar')
      expect(within(decision('PC-AD112')).getByText('Escalar')).toHaveAttribute('title', expect.stringMatching(/ROAS 10x/))
      expect(decision('PC-AD113')).toHaveTextContent('Optimizar')
      expect(decision('PC-AD122')).toHaveTextContent('Pausar')
      expect(within(decision('PC-AD122')).getByText('Pausar')).toHaveAttribute('title', expect.stringMatching(/sin ventas/))
      expect(decision('PC-TR01')).toHaveTextContent('Tráfico')
      // Días activos (Meta día por día), frecuencia y alcance del conjunto.
      expect(within(tabla).getByRole('rowheader', { name: 'Atardecer' })).toHaveTextContent('5 días · frecuencia 1,78 · alcance 4.772')
    })

    it('con poco gasto o pocos días la decisión es «Esperar datos»', async () => {
      const user = userEvent.setup()
      daily = metaDaily({ days: DAYS.slice(0, 2), ads: metaDaily().ads.map((a) => ({ ...a, spend: [a.spend[0]! * 2.5, a.spend[1]! * 2.5] })) })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'Decisión' })
      await user.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      const decision = (name: string) => within(within(tabla).getByRole('rowheader', { name }).closest('tr')!).getAllByRole('cell').at(-1)!
      await waitFor(() => expect(decision('PC-AD112')).toHaveTextContent('Esperar'))
      expect(within(decision('PC-AD112')).getByText('Esperar')).toHaveAttribute('title', expect.stringMatching(/2 días/))
    })

    it('la gráfica «Evolución por código» cambia entre ROAS acumulado, gasto y revenue, y se puede leer como tabla', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      const graf = (await screen.findByRole('heading', { name: 'Evolución por código de anuncio' })).closest('section')!
      expect(within(graf).getByRole('button', { name: 'ROAS acumulado' })).toHaveAttribute('aria-pressed', 'true')
      await user.click(within(graf).getByRole('button', { name: 'Gasto diario' }))
      expect(within(graf).getByRole('img')).toHaveAccessibleName(/Gasto diario/)
      // Solo anuncios de venta: el de tráfico (PC-TR01) no está.
      const leyenda = within(graf).getAllByRole('button', { pressed: true }).map((b) => b.textContent)
      expect(leyenda).toEqual(expect.arrayContaining(['PC-AD112', 'PC-AD113', 'PC-AD122']))
      expect(leyenda).not.toContain('PC-TR01')
      // AD112: gastó 2,5 M y vendió 480 mil (la venta de Laura) → 0,19x.
      const fila = within(within(graf).getByRole('table', { name: /por código de anuncio/ })).getByRole('rowheader', { name: 'PC-AD112' }).closest('tr')!
      expect(fila).toHaveTextContent(/\$\s?2\.500\.000.*\$\s?480\.000.*0,19x.*5/)
    })

    it('si Meta día por día falla, la tabla sigue (sin gráfica ni días) y lo avisa', async () => {
      daily = { error: 'meta_rate_limited', status: 429 }
      render(<AdminApp />)
      expect(await screen.findByText(/No se pudo traer de Meta el gasto día por día/)).toBeInTheDocument()
      expect(screen.getByRole('table', { name: /campaña, conjunto y anuncio/i })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Evolución por código de anuncio' })).not.toBeInTheDocument()
    })

    it('pide a Meta el mismo mes que la pantalla', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('heading', { name: 'Atribución por anuncio' })
      // El título puede aparecer antes de que salga la petición a Meta: se espera a que salga (con carga en el equipo fallaba a veces).
      await waitFor(() => expect(gets.some((g) => g.includes(`/meta-ads?month=${MONTH}`))).toBe(true))
      meta = metaData({ month: `${prevMonth}-01`, from: `${prevMonth}-01`, to: `${prevMonth}-30` })
      k = kpis({ month: `${prevMonth}-01`, is_current: false, days_left: 0, days_elapsed: 30 })
      await user.click(screen.getByRole('button', { name: 'Mes anterior' }))
      await waitFor(() => expect(gets.some((g) => g.includes(`/meta-ads?month=${prevMonth}`))).toBe(true))
    })

    it('el árbol campaña → conjunto → anuncio suma cada nivel y ordena del que más gastó al que menos', async () => {
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'ROAS' })
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      const fila = (name: string | RegExp) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
      // Campaña: 2,5 + 1,5 + 1 millones = 5 millones y 360 conversaciones.
      expect(fila('Ventas WA Nov-26')).toHaveTextContent(/\$\s?5\.000\.000.*360/)
      expect(fila('Atardecer')).toHaveTextContent(/\$\s?4\.000\.000.*300/)
      expect(fila('PC-AD112')).toHaveTextContent(/\$\s?2\.500\.000.*200/)
      expect(fila('Tráfico IG')).toHaveTextContent(/\$\s?1\.000\.000/)
      const nombres = within(tabla).getAllByRole('rowheader').map((h) => h.getAttribute('aria-label'))
      expect(nombres).toEqual(['Ventas WA Nov-26', 'Atardecer', 'PC-AD112', 'PC-AD113', 'Skyline', 'PC-AD122', 'Tráfico IG', 'Perfil', 'PC-TR01', 'PC-AD131 (ya no aparece en Meta este mes)', 'Sin anuncio identificado', 'Ventas de la web'])
    })

    it('cada anuncio trae sus clientes, sus ventas, el costo por reserva y el ROAS (lo vendido ÷ lo gastado en ese anuncio)', async () => {
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'Leads' })
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      const fila = (name: string | RegExp) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
      const celdas = (name: string | RegExp) => within(fila(name)).getAllByRole('cell').map((c) => c.textContent)
      // Columnas: gasto, conv., leads, ventas, revenue, CAC, ROAS, decisión.
      // AD112: gastó 2,5 millones; 10 leads; 5 ventas por 3 millones → CAC 500.000 y ROAS 1,2×.
      expect(fila('PC-AD112')).toHaveTextContent(/10.*5.*\$\s?3\.000\.000.*\$\s?500\.000.*1,2×/)
      // AD122: 1 millón; 6 leads; 2 ventas por 1,2 millones → 500.000 y 1,2×.
      expect(fila('PC-AD122')).toHaveTextContent(/6.*2.*\$\s?1\.200\.000.*\$\s?500\.000.*1,2×/)
      // La campaña suma sus anuncios: 20 leads, 8 ventas por 4,7 millones; 5 millones gastados → 625.000 por venta y 0,94×.
      expect(fila('Ventas WA Nov-26')).toHaveTextContent(/20.*8.*\$\s?4\.700\.000.*\$\s?625\.000.*0,94×/)
      // Un anuncio de tráfico no busca ventas: sin CAC y sin ROAS («—», no «0×»).
      expect(celdas('PC-TR01').slice(-3, -1)).toEqual(['—', '—'])
      // Un código que ya no está en Meta conserva sus ventas, pero no tiene gasto con qué comparar.
      expect(fila(/PC-AD131/)).toHaveTextContent(/1.*\$\s?400\.000/)
      expect(fila(/PC-AD131/)).not.toHaveTextContent(/×/)
      // Lo que no tiene anuncio de origen se ve aparte, para que las cuentas cuadren: 36 por WhatsApp/llamada − 9 = 27 ventas por 17,7 millones.
      expect(celdas('Sin anuncio identificado').slice(3, 5)).toEqual(['27', expect.stringMatching(/\$\s?17\.700\.000/)])
      // Las ventas de la web ya se registran como web: van en su propia fila (24 por 7,2 millones), sin leads de Superchat.
      expect(celdas('Ventas de la web').slice(2, 5)).toEqual(['—', '24', expect.stringMatching(/\$\s?7\.200\.000/)])
      // Sin gasto no hay CAC, ROAS ni decisión: «—» (nunca «$ 0»).
      for (const name of ['Sin anuncio identificado', 'Ventas de la web', /PC-AD131/]) expect(celdas(name).slice(-3)).toEqual(['—', '—', '—'])
    })

    it('los anuncios de tráfico a Instagram (PC-TR) no buscan ventas: su ROAS sale «—», no «0×»; uno de ventas sin ventas sí marca 0×', async () => {
      attr = attribution({ by_code: [{ code: 'PC-AD112', leads: 10, sales: 5, revenue_cop: 3_000_000 }, { code: 'PC-AD113', leads: 4, sales: 0, revenue_cop: 0 }, { code: 'PC-TR01', leads: 2, sales: 0, revenue_cop: 0 }] })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'ROAS' })
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      const roas = (name: string) => within(within(tabla).getByRole('rowheader', { name }).closest('tr')!).getAllByRole('cell').at(-2)!
      // Ventas gastando sin vender: 0×. Tráfico (el anuncio, su conjunto y su campaña): «—».
      expect(roas('PC-AD113')).toHaveTextContent('0×')
      for (const name of ['PC-TR01', 'Perfil', 'Tráfico IG']) expect(roas(name), name).toHaveTextContent(/^—$/)
      expect(roas('PC-TR01')).toHaveAttribute('title', expect.stringMatching(/tráfico/i))
      // Una campaña mezclada (tráfico + ventas) no se considera de tráfico.
      expect(roas('Atardecer')).toHaveTextContent(/×/)
    })

    it('si Meta todavía no está conectada lo dice con los pasos y el resto de la pantalla sigue funcionando', async () => {
      meta = { error: 'meta_not_configured', status: 503 }
      render(<AdminApp />)
      const card = (await screen.findByRole('heading', { name: 'Atribución por anuncio' })).closest('section')!
      expect(await within(card).findByText(/Falta conectar Meta/)).toBeInTheDocument()
      expect(card).toHaveTextContent('META_ACCESS_TOKEN')
      expect(card).toHaveTextContent('META_AD_ACCOUNT_ID')
      expect(card).toHaveTextContent(/Sensitive/)
      // No es una falla: sin botón de «Reintentar» ni mensaje de error rojo.
      expect(within(card).queryByRole('button', { name: /Reintentar/ })).not.toBeInTheDocument()
    })

    it('si Meta falla, el error se queda en su tarjeta (con «Reintentar») y no tumba las ventas', async () => {
      meta = { error: 'meta_token_invalid', status: 502 }
      render(<AdminApp />)
      const card = (await screen.findByRole('heading', { name: 'Atribución por anuncio' })).closest('section')!
      expect(await within(card).findByText(/Meta rechazó la llave/)).toBeInTheDocument()
      expect(within(card).getByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
    })

    it('una cuenta de Meta en otra moneda lo avisa y no calcula el ROAS ni el costo por reserva', async () => {
      meta = metaData({ currency: 'USD', totals: { spend: 1_500, impressions: 900_000, reach: 300_000, clicks: 9_000, conversations: 400 }, ads: [] })
      render(<AdminApp />)
      expect(await screen.findByText(/no se calculan para no mezclar monedas/)).toBeInTheDocument()
      expect(screen.queryByRole('columnheader', { name: 'Decisión' })).not.toBeInTheDocument()
    })

    it('un mes sin gasto no es un error: lo dice', async () => {
      meta = metaData({ totals: { spend: 0, impressions: 0, reach: 0, clicks: 0, conversations: 0 }, ads: [], currency: null })
      render(<AdminApp />)
      expect(await screen.findByText('Meta no registra gasto en este periodo')).toBeInTheDocument()
    })

    it('sin conversaciones ni reservas los costos salen «—» (nunca «Infinity» ni «NaN»)', async () => {
      attr = attribution({ by_code: [] })
      meta = metaData({ ads: metaData().ads.map((a) => ({ ...a, conversations: 0 })) })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'ROAS' })
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      expect(within(within(tabla).getByRole('rowheader', { name: 'PC-AD112' }).closest('tr')!).getAllByRole('cell')[5]!.textContent).toBe('—') // CAC sin ventas
      expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
    })

    it('un mes por venir no se pide a Meta ni muestra tarjeta', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('heading', { name: 'Atribución por anuncio' })
      // El pedido a Meta del mes en curso sale un instante después de que aparece el título: se espera antes de contar.
      await waitFor(() => expect(gets.some((g) => g.includes('/meta-ads?'))).toBe(true))
      const before = gets.filter((g) => g.includes('/meta-ads?')).length
      k = kpis({ is_current: false, is_future: true, days_elapsed: 0, days_left: 30, daily: [], team: { sales_cop: 0, bookings: 0, passengers: 0 } })
      await user.click(screen.getByRole('button', { name: 'Mes siguiente' }))
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Atribución por anuncio' })).not.toBeInTheDocument())
      expect(gets.filter((g) => g.includes('/meta-ads?'))).toHaveLength(before)
    })
  })

  describe('de qué anuncio vino cada venta', () => {
    beforeEach(() => { window.location.hash = '#/admin/anuncios/atribucion' })
    it('la cobertura se calcula solo sobre las ventas por WhatsApp y llamada; las de la web ya son «web»', async () => {
      render(<AdminApp />)
      expect(await screen.findByText(/9 de 36 ventas/)).toBeInTheDocument()
      expect(screen.getByText(/por WhatsApp y llamada del mes tienen anuncio de origen \(25 %\)/)).toBeInTheDocument()
      expect(screen.getByText(/Además, 24 ventas de la web \(ya registradas como web\)/)).toBeInTheDocument()
    })

    it('con buena cobertura el porcentaje sube y solo explica las que faltan', async () => {
      attr = attribution({ attributed: { count: 30, revenue_cop: 20_000_000 }, unattributed: { no_lead: 6, no_code: 0, late: 0, no_phone: 0 } })
      render(<AdminApp />)
      expect(await screen.findByText(/30 de 36 ventas/)).toBeInTheDocument()
      expect(screen.getByText(/\(83 %\)/)).toBeInTheDocument()
      expect(screen.getByText(/Sin anuncio \(6\):/)).toBeInTheDocument()
    })

    it('explica por qué las demás no tienen anuncio, en las cuatro causas, y suman las que faltan', async () => {
      render(<AdminApp />)
      const why = (await screen.findByText(/Sin anuncio \(27\):/)).closest('p')!
      expect(why).toHaveTextContent('15 sin ningún cliente de Superchat con ese celular')
      expect(why).toHaveTextContent('8 con cliente, pero sin origen de anuncio')
      expect(why).toHaveTextContent('3 con un cliente que escribió después de la venta')
      expect(why).toHaveTextContent('1 sin un celular válido')
    })

    it('una causa en cero no se menciona, y sin ventas sin anuncio no hay explicación', async () => {
      attr = attribution({ unattributed: { no_lead: 27, no_code: 0, late: 0, no_phone: 0 } })
      const { unmount } = render(<AdminApp />)
      const why = (await screen.findByText(/Sin anuncio \(27\):/)).closest('p')!
      expect(why).toHaveTextContent('27 sin ningún cliente de Superchat')
      expect(why).not.toHaveTextContent(/con cliente, pero|después de la venta|celular válido/)
      unmount()
      attr = attribution({ attributed: { count: 36, revenue_cop: 22_800_000 }, unattributed: { no_lead: 0, no_code: 0, late: 0, no_phone: 0 } })
      render(<AdminApp />)
      expect(await screen.findByText(/36 de 36 ventas/)).toBeInTheDocument()
      expect(screen.queryByText(/Sin anuncio \(/)).not.toBeInTheDocument()
      expect(screen.queryByRole('rowheader', { name: 'Sin anuncio identificado' })).not.toBeInTheDocument()
    })

    describe('«Ver cuáles»: las ventas sin anuncio, una por una', () => {
      const day = `${MONTH}-05`
      const sale = (over: Partial<NonNullable<AdAttribution['unattributed_sales']>[number]> = {}) => ({ id: 'b1', date: day, channel: 'whatsapp', net_cop: 480_000, name: 'Laura Gómez', phone: '3001234567', product: 'parasail', reason: 'no_lead' as const, ...over })
      const three = () => attribution({
        attributed: { count: 33, revenue_cop: 20_000_000 }, unattributed: { no_lead: 2, no_code: 1, late: 0, no_phone: 0 },
        unattributed_sales: [
          sale(),
          sale({ id: 'b2', channel: 'call', net_cop: 300_000, name: 'Pedro Ruiz', phone: '+57 311 222 3344', product: 'Tour Cabo de la Vela' }),
          sale({ id: 'b3', channel: 'whatsapp', net_cop: 150_000, name: 'Ana Torres', phone: '3205550000', product: 'parasail', reason: 'no_code' }),
        ],
      })

      it('lista cada venta con fecha, cliente, celular, producto, canal, valor y la causa, para buscarla en Superchat', async () => {
        attr = three()
        render(<AdminApp />)
        const resumen = await screen.findByText(/Ver cuáles ventas son \(3\)/)
        await userEvent.click(resumen)
        const lista = screen.getByRole('table', { name: /sin anuncio de origen/i })
        const fila = (name: string) => within(lista).getByText(name).closest('tr')!
        expect(fila('Laura Gómez')).toHaveTextContent(/3001234567.*Parasail.*WhatsApp.*\$\s?480\.000.*Sin cliente de Superchat con ese celular/)
        // El producto manual lleva su propio nombre; la venta por llamada se ve como llamada.
        expect(fila('Pedro Ruiz')).toHaveTextContent(/\+57 311 222 3344.*Tour Cabo de la Vela.*Llamada.*\$\s?300\.000.*Sin cliente de Superchat con ese celular/)
        expect(fila('Ana Torres')).toHaveTextContent(/Parasail.*Cliente sin origen de anuncio/)
        expect(within(lista).getAllByRole('row')).toHaveLength(4)
        // Todas están a la vista (3 de 3): no hay nota de «las más recientes».
        expect(screen.queryByText(/Se muestran las/)).not.toBeInTheDocument()
      })

      it('las cuatro causas tienen su frase', async () => {
        attr = attribution({
          attributed: { count: 32, revenue_cop: 20_000_000 }, unattributed: { no_lead: 1, no_code: 1, late: 1, no_phone: 1 },
          unattributed_sales: [sale({ id: 'a', name: 'Uno', reason: 'no_lead' }), sale({ id: 'b', name: 'Dos', reason: 'no_code' }), sale({ id: 'c', name: 'Tres', reason: 'late' }), sale({ id: 'd', name: 'Cuatro', reason: 'no_phone', phone: '12345' })],
        })
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(4\)/))
        const lista = screen.getByRole('table', { name: /sin anuncio de origen/i })
        const fila = (name: string) => within(lista).getByText(name).closest('tr')!
        expect(fila('Uno')).toHaveTextContent('Sin cliente de Superchat con ese celular')
        expect(fila('Dos')).toHaveTextContent('Cliente sin origen de anuncio')
        expect(fila('Tres')).toHaveTextContent('El cliente escribió después de la venta')
        expect(fila('Cuatro')).toHaveTextContent('Celular no válido')
      })

      it('si hay más ventas que las de la lista, dice cuántas se muestran de cuántas', async () => {
        attr = attribution({ attributed: { count: 6, revenue_cop: 3_000_000 }, unattributed: { no_lead: 30, no_code: 0, late: 0, no_phone: 0 }, unattributed_sales: [sale(), sale({ id: 'b2', name: 'Pedro Ruiz' })] })
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(30\)/))
        expect(screen.getByText('Se muestran las 2 más recientes de 30.')).toBeInTheDocument()
      })

      it('un nombre o producto con código no se interpreta: sale como texto', async () => {
        attr = attribution({ attributed: { count: 35, revenue_cop: 22_000_000 }, unattributed: { no_lead: 1, no_code: 0, late: 0, no_phone: 0 }, unattributed_sales: [sale({ name: '<img src=x onerror=alert(1)>', product: '<b>otro</b>' })] })
        const { container } = render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(1\)/))
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
        expect(container.querySelector('img[src="x"]')).toBeNull()
      })

      it('con una base sin la actualización «detalle» (no devuelve la lista) no hay botón, y la explicación de causas sigue igual', async () => {
        render(<AdminApp />)
        await screen.findByText(/Sin anuncio \(27\):/)
        expect(screen.queryByText(/Ver cuáles/)).not.toBeInTheDocument()
      })

      it('sin ventas sin anuncio no hay botón', async () => {
        attr = attribution({ attributed: { count: 36, revenue_cop: 22_800_000 }, unattributed: { no_lead: 0, no_code: 0, late: 0, no_phone: 0 }, unattributed_sales: [] })
        render(<AdminApp />)
        await screen.findByText(/36 de 36 ventas/)
        expect(screen.queryByText(/Ver cuáles/)).not.toBeInTheDocument()
      })
    })

    describe('ventas «otros»: las que no vienen de anuncios', () => {
      const day = `${MONTH}-03`
      const sale = (over: Partial<NonNullable<AdAttribution['unattributed_sales']>[number]> = {}) => ({ id: 'b1', date: day, channel: 'whatsapp', net_cop: 230_000, name: 'Valentina Cove', phone: '3147183183', product: 'Parasail', reason: 'no_code' as const, ...over })
      const before = () => attribution({
        attributable: { count: 11, revenue_cop: 7_000_000 }, attributed: { count: 8, revenue_cop: 3_100_000 }, unattributed: { no_lead: 2, no_code: 1, late: 0, no_phone: 0 },
        unattributed_sales: [sale(), sale({ id: 'b2', name: 'Daniel Vega', phone: '3175923084', product: 'Parasail', net_cop: 260_000, reason: 'no_lead' }), sale({ id: 'b3', name: 'Daniel Castaño', phone: '3124261851', product: 'Parasail', net_cop: 480_000, reason: 'no_lead', date: `${MONTH}-02` })],
      })
      const after = (marked = 3) => attribution({
        attributable: { count: 11 - marked, revenue_cop: 7_000_000 - 970_000 }, attributed: { count: 8, revenue_cop: 3_100_000 }, unattributed: { no_lead: 0, no_code: 0, late: 0, no_phone: 0 },
        unattributed_sales: [],
        other: { count: marked, revenue_cop: 970_000 },
        other_sales: [sale({ reason: 'other' }), sale({ id: 'b2', name: 'Daniel Vega', product: 'Parasail', net_cop: 260_000, reason: 'other' }), sale({ id: 'b3', name: 'Daniel Castaño', product: 'Parasail', net_cop: 480_000, reason: 'other', date: `${MONTH}-02` })],
      })
      const marks = () => posts.filter((p) => p.url.endsWith('/rpc/ads_mark_sale'))
      const undos = () => posts.filter((p) => p.url.endsWith('/rpc/ads_unmark_sale'))

      it('cada venta de «Ver cuáles ventas son» tiene su botón «Marcar como otros», pensado para quien lee la pantalla', async () => {
        attr = before()
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(3\)/))
        const lista = screen.getByRole('table', { name: /sin anuncio de origen/i })
        expect(within(lista).getAllByRole('button', { name: /^Marcar como otros la venta del/ })).toHaveLength(3)
        expect(within(lista).getByRole('button', { name: /de Valentina Cove/ })).toHaveTextContent('Marcar como otros')
        expect(screen.getByText(/márcala como «otros»: deja de contarse como «sin anuncio»\. La venta no cambia en Reservas y se puede deshacer/)).toBeInTheDocument()
      })

      it('«Marcar como otros» manda el id de la venta a la base y vuelve a pedir la atribución', async () => {
        attr = before()
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(3\)/))
        const pedidos = gets.filter((g) => g.includes('/ad-attribution')).length
        attr = after(1)
        await userEvent.click(within(screen.getByRole('table', { name: /sin anuncio de origen/i })).getByRole('button', { name: /de Valentina Cove/ }))
        await waitFor(() => expect(marks()).toHaveLength(1))
        expect(marks()[0]!.body).toEqual({ p_booking: 'b1' })
        await waitFor(() => expect(gets.filter((g) => g.includes('/ad-attribution')).length).toBeGreaterThan(pedidos))
        expect(undos()).toHaveLength(0)
      })

      it('«Asignar anuncio» abre el diálogo de cambiar el origen y guarda el código para esa venta', async () => {
        attr = before()
        const user = userEvent.setup()
        render(<AdminApp />)
        await user.click(await screen.findByText(/Ver cuáles ventas son \(3\)/))
        const lista = screen.getByRole('table', { name: /sin anuncio de origen/i })
        expect(within(lista).getAllByRole('button', { name: /^Asignar anuncio \(/ })).toHaveLength(3)
        await user.click(within(lista).getByRole('button', { name: /^Asignar anuncio \(Valentina Cove/ }))
        const dialog = screen.getByRole('dialog', { name: 'Cambiar el origen' })
        await user.type(within(dialog).getByLabelText('Código del anuncio'), 'ad131')
        await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
        await waitFor(() => expect(posts.find((p) => p.url.endsWith('/rpc/ads_set_sale_origin'))?.body).toEqual({ p_booking: 'b1', p_code: 'PC-AD131' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(marks()).toHaveLength(0)
      })

      it('después de marcar, la tabla tiene su fila «Otros», el texto de cobertura la cuenta aparte y deja de decir que faltan', async () => {
        attr = after()
        render(<AdminApp />)
        const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
        expect(within(tabla).getByText('Otros (no vienen de anuncios)').closest('tr')).toHaveTextContent(/3.*\$\s?970\.000/)
        // 8 de 8: la cobertura real, sin las ventas que no pueden venir de un anuncio.
        expect(await screen.findByText(/8 de 8 ventas/)).toBeInTheDocument()
        expect(screen.getByText(/100 %/)).toBeInTheDocument()
        expect(screen.getByText(/Y 3 ventas marcadas como otros \(no vienen de anuncios\)/)).toBeInTheDocument()
        expect(screen.queryByText(/Ver cuáles ventas son/)).not.toBeInTheDocument()
        expect(screen.queryByText(/Sin anuncio \(/)).not.toBeInTheDocument()
      })

      it('las ventas sin anuncio con su «Origen del Lead» anotado en Superchat tienen su propia fila (no cuentan como otros ni como sin anuncio)', async () => {
        attr = attribution({
          attributable: { count: 8, revenue_cop: 3_100_000 }, attributed: { count: 8, revenue_cop: 3_100_000 }, unattributed: { no_lead: 0, no_code: 0, late: 0, no_phone: 0 },
          unattributed_sales: [],
          by_origin: [{ origin: 'Web 2', sales: 2, revenue_cop: 520_000 }, { origin: 'Instagram', sales: 1, revenue_cop: 130_000 }],
        })
        render(<AdminApp />)
        const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
        expect(within(tabla).getByText('Web 2 (origen anotado en Superchat)').closest('tr')).toHaveTextContent(/2.*\$\s?520\.000/)
        expect(within(tabla).getByText('Instagram (origen anotado en Superchat)').closest('tr')).toHaveTextContent(/1.*\$\s?130\.000/)
        expect(screen.getByText(/3 ventas vienen de otro origen anotado en Superchat \(Web 2, Instagram\)/)).toBeInTheDocument()
        expect(within(tabla).queryByText('Sin anuncio identificado')).not.toBeInTheDocument()
      })

      it('«Ver las marcadas como otros» las lista con «Deshacer», que manda su id a la base', async () => {
        attr = after()
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver las marcadas como otros \(3\)/))
        const lista = screen.getByRole('table', { name: /marcadas como otros/i })
        const fila = (name: string) => within(lista).getByText(name).closest('tr')!
        expect(fila('Valentina Cove')).toHaveTextContent(/Parasail.*WhatsApp.*\$\s?230\.000/)
        expect(within(lista).getAllByRole('button', { name: /^Deshacer/ })).toHaveLength(3)
        attr = before()
        await userEvent.click(within(fila('Daniel Vega')).getByRole('button', { name: /Deshacer/ }))
        await waitFor(() => expect(undos()).toHaveLength(1))
        expect(undos()[0]!.body).toEqual({ p_booking: 'b2' })
        expect(marks()).toHaveLength(0)
        // Vuelve a verse en «Ver cuáles ventas son».
        expect(await screen.findByText(/Ver cuáles ventas son \(3\)/)).toBeInTheDocument()
      })

      it('si hay más marcadas que las de la lista, dice cuántas se muestran de cuántas', async () => {
        attr = { ...after(), other: { count: 70, revenue_cop: 9_000_000 } }
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver las marcadas como otros \(70\)/))
        expect(screen.getByText('Se muestran las 3 más recientes de 70.')).toBeInTheDocument()
      })

      it('si la base rechaza (ya tiene anuncio de origen), lo dice en palabras y no cambia nada', async () => {
        attr = before()
        markReply = { status: 400, body: { error: 'already_attributed' } }
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(3\)/))
        await userEvent.click(within(screen.getByRole('table', { name: /sin anuncio de origen/i })).getByRole('button', { name: /de Valentina Cove/ }))
        expect(await screen.findByText(/Esa venta ya tiene anuncio de origen: no se puede marcar como «otros»/)).toBeInTheDocument()
        expect(screen.getByText(/Ver cuáles ventas son \(3\)/)).toBeInTheDocument()
      })

      it('si a la base le falta la actualización de «ventas otros», lo dice', async () => {
        attr = before()
        markReply = { status: 503, body: { error: 'migration_pending' } }
        render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver cuáles ventas son \(3\)/))
        await userEvent.click(within(screen.getByRole('table', { name: /sin anuncio de origen/i })).getByRole('button', { name: /de Valentina Cove/ }))
        expect(await screen.findByText('Falta aplicar una actualización de la base de datos.')).toBeInTheDocument()
      })

      it('con una base sin esa actualización (no devuelve «otros») no hay fila, ni lista, ni texto de más', async () => {
        render(<AdminApp />)
        await screen.findByText(/9 de 36 ventas/)
        expect(screen.queryByText('Otros (no vienen de anuncios)')).not.toBeInTheDocument()
        expect(screen.queryByText(/marcadas? como otros/)).not.toBeInTheDocument()
      })

      it('el nombre de una venta marcada sale como texto, nunca como código', async () => {
        attr = { ...after(), other_sales: [sale({ reason: 'other', name: '<img src=x onerror=alert(1)>' })] }
        const { container } = render(<AdminApp />)
        await userEvent.click(await screen.findByText(/Ver las marcadas como otros/))
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
        expect(container.querySelector('img[src="x"]')).toBeNull()
      })
    })

    describe('anuncios que llegan sin código (les falta su rama en el flujo de Superchat)', () => {
      it('avisa cuántos clientes entraron por un anuncio sin código y de qué títulos', async () => {
        attr = attribution({
          leads: { total: 40, with_code: 23, untagged: 11 },
          untagged_titles: [{ title: 'Parasail atardecer · Cartagena $150.000', leads: 9 }, { title: 'Parasail con drone · Cartagena $210.000', leads: 2 }],
        })
        render(<AdminApp />)
        const aviso = (await screen.findByText(/11 clientes entraron por un anuncio y todavía no tienen código/)).closest('div')!
        expect(aviso).toHaveTextContent('«Parasail atardecer · Cartagena $150.000» (9) · «Parasail con drone · Cartagena $210.000» (2)')
        expect(aviso).toHaveTextContent('le falta la rama en el flujo de Superchat o el título no coincide con el de Meta')
        expect(aviso).not.toHaveTextContent('y otros')
      })

      it('si hay más títulos que los listados, lo dice («y otros»); con un solo cliente habla en singular', async () => {
        attr = attribution({ leads: { total: 40, with_code: 23, untagged: 12 }, untagged_titles: [{ title: 'Parasail atardecer · Cartagena $150.000', leads: 9 }] })
        const { unmount } = render(<AdminApp />)
        expect((await screen.findByText(/12 clientes entraron por un anuncio/)).closest('div')).toHaveTextContent(/\(9\) · y otros\./)
        unmount()
        attr = attribution({ leads: { total: 40, with_code: 23, untagged: 1 }, untagged_titles: [{ title: 'Parasail atardecer · Cartagena $150.000', leads: 1 }] })
        render(<AdminApp />)
        expect(await screen.findByText(/1 cliente entró por un anuncio y todavía no tiene código/)).toBeInTheDocument()
      })

      it('sin clientes sin código, o con una base sin la actualización «detalle», no hay aviso', async () => {
        attr = attribution({ leads: { total: 40, with_code: 23, untagged: 0 }, untagged_titles: [] })
        const { unmount } = render(<AdminApp />)
        await screen.findByText(/9 de 36 ventas/)
        expect(screen.queryByText(/entraron por un anuncio/)).not.toBeInTheDocument()
        unmount()
        attr = attribution() // la base vieja no devuelve ni `untagged` ni `untagged_titles`
        render(<AdminApp />)
        await screen.findByText(/9 de 36 ventas/)
        expect(screen.queryByText(/por un anuncio y todavía no/)).not.toBeInTheDocument()
      })
    })

    describe('clientes a los que se les dedujo el código por el título del anuncio', () => {
      it('avisa cuántos se asignaron por el título y que el código del equipo manda', async () => {
        attr = attribution({ leads: { total: 40, with_code: 23, untagged: 0, inferred: 26 } })
        render(<AdminApp />)
        const aviso = (await screen.findByText(/26 clientes se asignaron a su anuncio por el título/)).closest('p')!
        expect(aviso).toHaveTextContent('el flujo de Superchat no escribió su código')
        expect(aviso).toHaveTextContent('Si el equipo anota el código, ese manda')
      })

      it('con un solo cliente habla en singular; sin ninguno, o con una base sin la actualización, no hay aviso', async () => {
        attr = attribution({ leads: { total: 40, with_code: 23, untagged: 0, inferred: 1 } })
        const { unmount } = render(<AdminApp />)
        expect(await screen.findByText(/1 cliente se asignó a su anuncio por el título/)).toBeInTheDocument()
        unmount()
        attr = attribution({ leads: { total: 40, with_code: 23, untagged: 0, inferred: 0 } })
        const second = render(<AdminApp />)
        await screen.findByText(/9 de 36 ventas/)
        expect(screen.queryByText(/por el título/)).not.toBeInTheDocument()
        second.unmount()
        attr = attribution() // la base vieja no devuelve `inferred`
        render(<AdminApp />)
        await screen.findByText(/9 de 36 ventas/)
        expect(screen.queryByText(/por el título/)).not.toBeInTheDocument()
      })

      it('puede convivir con el aviso de los títulos que no se pudieron asignar', async () => {
        attr = attribution({
          leads: { total: 40, with_code: 23, untagged: 3, inferred: 5 },
          untagged_titles: [{ title: 'Parasail atardecer · Cartagena $150.000', leads: 3 }],
        })
        render(<AdminApp />)
        expect(await screen.findByText(/5 clientes se asignaron a su anuncio por el título/)).toBeInTheDocument()
        expect(screen.getByText(/3 clientes entraron por un anuncio y todavía no tienen código/)).toBeInTheDocument()
      })
    })

    it('si la sincronización todavía se está poniendo al día, lo avisa (así se entiende por qué faltan clientes)', async () => {
      attr = attribution({ sync: { ...attribution().sync, caught_up: false } })
      render(<AdminApp />)
      expect(await screen.findByText(/todavía se está poniendo al día/)).toBeInTheDocument()
    })

    it('ya al día no hay aviso', async () => {
      render(<AdminApp />)
      await screen.findByText(/9 de 36 ventas/)
      expect(screen.queryByText(/todavía se está poniendo al día/)).not.toBeInTheDocument()
    })

    it('sin ventas por WhatsApp o llamada (solo web) no hay porcentaje, y la web sigue a la vista', async () => {
      attr = attribution({ attributable: { count: 0, revenue_cop: 0 }, attributed: { count: 0, revenue_cop: 0 }, unattributed: { no_lead: 0, no_code: 0, late: 0, no_phone: 0 }, web: { count: 60, revenue_cop: 30_000_000 } })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'ROAS' })
      expect(screen.queryByText(/tienen anuncio de origen/)).not.toBeInTheDocument()
      expect(within(tabla).getByRole('rowheader', { name: 'Ventas de la web' }).closest('tr')).toHaveTextContent(/60\$\s?30\.000\.000/)
      expect(within(tabla).queryByRole('rowheader', { name: 'Sin anuncio identificado' })).not.toBeInTheDocument()
    })

    it('si dos anuncios de Meta llevaran el mismo código, las ventas se cuentan una sola vez', async () => {
      meta = metaData({
        ads: [
          { campaign_id: 'c1', campaign: 'Ventas', adset_id: 's1', adset: 'Atardecer', ad_id: 'x1', ad: 'PC-AD112 | A', spend: 1_000_000, impressions: 1, clicks: 1, conversations: 10 },
          { campaign_id: 'c1', campaign: 'Ventas', adset_id: 's1', adset: 'Atardecer', ad_id: 'x2', ad: 'PC-AD112 | B (copia)', spend: 500_000, impressions: 1, clicks: 1, conversations: 5 },
        ],
      })
      attr = attribution({ by_code: [{ code: 'PC-AD112', leads: 10, sales: 5, revenue_cop: 3_000_000 }] })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'Leads' })
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      expect(within(tabla).getByRole('rowheader', { name: 'Ventas' }).closest('tr')).toHaveTextContent(/105\$\s?3\.000\.000/)
      expect(within(tabla).getByRole('rowheader', { name: 'PC-AD112 | B (copia)' }).closest('tr')).toHaveTextContent(/0.*—/)
    })

    it('una cuenta de Meta en otra moneda no calcula el costo por reserva ni el ROAS por anuncio, pero sí muestra las ventas', async () => {
      meta = metaData({ currency: 'USD' })
      render(<AdminApp />)
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await within(tabla).findByRole('columnheader', { name: 'ROAS' })
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      const fila = within(tabla).getByRole('rowheader', { name: 'PC-AD112' }).closest('tr')!
      expect(fila).toHaveTextContent(/105\$\s?3\.000\.000/)
      expect(fila).not.toHaveTextContent(/×/)
    })

    it('muestra cuándo se actualizaron los clientes de Superchat y cuántos hay', async () => {
      render(<AdminApp />)
      expect(await screen.findByText(/Clientes de Superchat al día: actualizado/)).toBeInTheDocument()
      expect(screen.getByText(/200 clientes en total/)).toBeInTheDocument()
    })

    it('si nunca se ha sincronizado, lo dice y ofrece hacerlo', async () => {
      attr = attribution({ sync: { leads_total: 0, last_run_at: null, last_ok_at: null, last_ok: null, last_error: null, caught_up: null }, by_code: [], attributed: { count: 0, revenue_cop: 0 }, unattributed: { no_lead: 36, no_code: 0, late: 0, no_phone: 0 }, leads: { total: 0, with_code: 0 } })
      render(<AdminApp />)
      expect(await screen.findByText(/Todavía no se han traído clientes de Superchat/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Sincronizar ahora/ })).toBeInTheDocument()
    })

    it('si la última sincronización falló, dice por qué en palabras', async () => {
      attr = attribution({ sync: { leads_total: 200, last_run_at: new Date().toISOString(), last_ok_at: new Date(Date.now() - 7_200_000).toISOString(), last_ok: false, last_error: 'superchat_unauthorized', caught_up: true } })
      render(<AdminApp />)
      expect(await screen.findByText(/La última sincronización falló: Superchat rechazó la llave/)).toBeInTheDocument()
    })

    it('«Sincronizar ahora» lanza una corrida, cuenta lo que trajo y vuelve a pedir la atribución', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/Listo: 3 clientes guardados · 5 revisados · 1 cambio/)).toBeInTheDocument()
      expect(posts.filter((p) => p.url.endsWith('/api/admin/leads-sync/run'))).toHaveLength(1)
      await waitFor(() => expect(gets.filter((g) => g.includes('/ad-attribution')).length).toBeGreaterThanOrEqual(2))
    })

    it('«Sincronizar ahora» cuenta también los clientes a los que se les dedujo el código por el título', async () => {
      const user = userEvent.setup()
      syncReply = { status: 200, body: { saved: 0, reviewed: 0, changed: 0, titled: 26, done: true, titles: { ads: 6, titles: 6, ambiguous: 0 } } }
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/Listo: 0 clientes guardados · 0 revisados · 0 cambios · 26 asignados por título\./)).toBeInTheDocument()
      expect(screen.queryByText(/No se pudieron leer los anuncios de Meta/)).not.toBeInTheDocument()
    })

    it('con un solo cliente asignado por título lo dice en singular; sin ninguno no menciona el título', async () => {
      const user = userEvent.setup()
      syncReply = { status: 200, body: { saved: 1, reviewed: 0, changed: 0, titled: 1, done: true } }
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/· 1 asignado por título\./)).toBeInTheDocument()
    })

    it('si Meta no deja leer los anuncios, lo dice en palabras sin frenar la sincronización de clientes', async () => {
      const user = userEvent.setup()
      syncReply = { status: 200, body: { saved: 2, reviewed: 1, changed: 0, titled: 0, done: true, titles: { error: 'meta_token_invalid' } } }
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/Listo: 2 clientes guardados/)).toBeInTheDocument()
      expect(screen.getByText(/No se pudieron leer los anuncios de Meta para deducir códigos por título: Meta rechazó la llave/)).toBeInTheDocument()
    })

    it('si a la base le falta la actualización «código por título», no se muestra ningún error por eso', async () => {
      const user = userEvent.setup()
      syncReply = { status: 200, body: { saved: 2, reviewed: 1, changed: 0, done: true, titles: { error: 'migration_pending' } } }
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/Listo: 2 clientes guardados/)).toBeInTheDocument()
      expect(screen.queryByText(/No se pudieron leer los anuncios de Meta/)).not.toBeInTheDocument()
    })

    it('si ya había una sincronización en marcha, lo dice y no promete nada', async () => {
      const user = userEvent.setup()
      syncReply = { status: 200, body: { skipped: 'busy', saved: 0, reviewed: 0, changed: 0, done: false } }
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/Ya había una sincronización en marcha/)).toBeInTheDocument()
    })

    it('si Superchat no está conectado o rechaza la llave, el error sale en palabras y no se pierde lo demás', async () => {
      const user = userEvent.setup()
      syncReply = { status: 503, body: { error: 'superchat_not_configured' } }
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Sincronizar ahora/ }))
      expect(await screen.findByText(/Falta conectar Superchat/)).toBeInTheDocument()
      expect(screen.getByRole('table', { name: /campaña, conjunto y anuncio/i })).toHaveTextContent(/\$\s?5\.000\.000/)
    })

    it('si falta aplicar la actualización de la base, lo dice y la tabla sigue con los datos de Meta (sin columnas de ventas)', async () => {
      attr = { error: 'migration_pending', status: 503 }
      render(<AdminApp />)
      expect(await screen.findByText(/Falta aplicar una actualización de la base de datos para ver las ventas por anuncio/)).toBeInTheDocument()
      const tabla = await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      expect(within(tabla).queryByRole('columnheader', { name: 'ROAS' })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Desplegar todo' }))
      expect(within(tabla).getByRole('rowheader', { name: 'PC-AD112' })).toBeInTheDocument()
      expect(screen.getByRole('table', { name: /campaña, conjunto y anuncio/i })).toHaveTextContent(/\$\s?5\.000\.000/)
    })

    it('si la atribución falla por otra causa, avisa con «Reintentar» y Meta sigue a la vista', async () => {
      attr = { error: 'storage_error', status: 502 }
      render(<AdminApp />)
      expect(await screen.findByText(/No se pudieron cargar las ventas por anuncio/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
      expect(screen.getByRole('table', { name: /campaña, conjunto y anuncio/i })).toHaveTextContent(/\$\s?5\.000\.000/)
    })

    it('pide la atribución del mismo mes que la pantalla, y no la pide en un mes por venir', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('table', { name: /campaña, conjunto y anuncio/i })
      await waitFor(() => expect(gets.some((g) => g.includes(`/ad-attribution?month=${MONTH}`))).toBe(true))
      const before = gets.filter((g) => g.includes('/ad-attribution')).length
      k = kpis({ is_current: false, is_future: true, days_elapsed: 0, days_left: 30, daily: [], team: { sales_cop: 0, bookings: 0, passengers: 0 } })
      await user.click(screen.getByRole('button', { name: 'Mes siguiente' }))
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Atribución por anuncio' })).not.toBeInTheDocument())
      expect(gets.filter((g) => g.includes('/ad-attribution'))).toHaveLength(before)
    })
  })

  describe('reporte diario (Comunicación → WhatsApp)', () => {
    const info = (over: Record<string, unknown> = {}) => ({
      settings: { enabled: false, send_hour: 7, template_id: 'tn_2qjwHOXmbHUoA9DA9Ce1n', rule_scale: '8.00', rule_optimize: '4.00', rule_min_spend: 80000, rule_min_days: 3, last_sent_on: null, last_result: null, updated_at: '2026-11-09T00:00:00Z', ...over },
      template: { name: 'reporte_diario', status: 'pending' },
      ready: { superchat: true, meta: true, recipients: 1 },
      yesterday: addDays(todayIso(), -1),
    })
    let rep: ReturnType<typeof info>
    beforeEach(() => {
      window.location.hash = '#/admin/avisos/reporte'
      rep = info()
      override = (u) => {
        if (u.includes('/ads-report/rules')) return new Response(JSON.stringify({ scale: 8, optimize: 4, minSpend: 80000, minDays: 3 }), { status: 200 })
        if (u.includes('/ads-report')) return new Response(JSON.stringify(rep), { status: 200 })
        if (u.includes('/report-recipients')) return new Response(JSON.stringify({ managed: true, rows: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Jaider', phone: '+573001112233', active: true, created_at: new Date().toISOString() }], legacy: [], ready: { superchat: true } }), { status: 200 })
        return null
      }
    })

    it('ya no es una sección de «Anuncios»: está con los demás avisos por WhatsApp, y la dirección de antes lleva allá', async () => {
      window.location.hash = '#/admin/anuncios/reporte'
      render(<AdminApp />)
      await waitFor(() => expect(window.location.hash).toBe('#/admin/avisos/reporte'))
      expect(await screen.findByRole('heading', { name: 'Reporte diario por WhatsApp', level: 1 })).toBeInTheDocument()
      const nav = screen.getByRole('navigation', { name: 'Secciones de WhatsApp' })
      expect(within(nav).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['#/admin/avisos', '#/admin/avisos/productos', '#/admin/avisos/reporte', '#/admin/avisos/reportes', '#/admin/avisos/conductores', '#/admin/avisos/plantillas'])
      expect(within(nav).getByRole('link', { name: /Reporte diario/ })).toHaveAttribute('aria-current', 'page')
      expect(screen.queryByRole('navigation', { name: 'Secciones de Anuncios' })).not.toBeInTheDocument()
    })

    it('desde «Anuncios» hay un acceso directo al reporte por WhatsApp', async () => {
      window.location.hash = '#/admin/anuncios'
      render(<AdminApp />)
      expect(await screen.findByRole('link', { name: /Reporte por WhatsApp/ })).toHaveAttribute('href', '#/admin/avisos/reporte')
    })

    it('muestra el envío automático, la plantilla pendiente, los números y la regla (que se cambia en Atribución)', async () => {
      render(<AdminApp />)
      expect(await screen.findByText(/La plantilla aún no está aprobada/)).toBeInTheDocument()
      expect(screen.getByRole('switch', { name: 'Encender el reporte diario' })).toHaveAttribute('aria-checked', 'false')
      expect(screen.getByLabelText('Hora de envío')).toHaveValue('7')
      expect(screen.getByRole('link', { name: /Ver el PDF de ayer/ })).toHaveAttribute('href', `/api/admin/ads-report/pdf?day=${addDays(todayIso(), -1)}`)
      expect(await screen.findByText('Jaider')).toBeInTheDocument()
      const regla = screen.getByRole('heading', { name: 'Regla de decisión del reporte' }).closest('section')!
      expect(regla).toHaveTextContent(/Escalar con ROAS desde 8x · Optimizar desde 4x · Pausar por debajo/)
      expect(regla).toHaveTextContent(/Con menos de \$\s?80\.000 de gasto o 3 días con gasto: Esperar/)
      expect(within(regla).getByRole('link', { name: /Atribución/ })).toHaveAttribute('href', '#/admin/anuncios/atribucion')
      // La regla no se edita aquí: no hay campos.
      expect(screen.queryByLabelText('Escalar desde (ROAS)')).not.toBeInTheDocument()
    })

    it('dice qué trae el PDF, página por página, y a qué hora sale', async () => {
      rep = info({ enabled: true })
      render(<AdminApp />)
      const portada = await screen.findByRole('region', { name: 'Qué trae el reporte' })
      expect(portada).toHaveTextContent(/Sale solo a las 7:00 a\. m\./)
      expect(within(portada).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent?.replace(/^\d/, '').trim())).toEqual(['Portada', '¿Cómo va el mes?', 'Leads'])
      expect(portada).toHaveTextContent(/las jugadas de hoy: qué escalar, qué optimizar y qué pausar/)
    })

    it('encender y cambiar la hora se guarda al momento', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('switch', { name: 'Encender el reporte diario' }))
      await waitFor(() => expect(posts.some((p) => p.url.endsWith('/ads-report/settings') && p.body.enabled === true)).toBe(true))
      await user.selectOptions(screen.getByLabelText('Hora de envío'), '6')
      await waitFor(() => expect(posts.some((p) => p.url.endsWith('/ads-report/settings') && p.body.send_hour === 6)).toBe(true))
    })

    it('la regla se cambia en «Atribución» (donde se usa) y se guarda con los números escritos (coma decimal incluida)', async () => {
      window.location.hash = '#/admin/anuncios/atribucion'
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Cambiar regla/ }))
      const dialog = screen.getByRole('dialog', { name: 'Regla de decisión por anuncio' })
      const escalar = within(dialog).getByLabelText('Escalar desde (ROAS)')
      expect(escalar).toHaveValue('8')
      expect(within(dialog).getByLabelText('Optimizar desde (ROAS)')).toHaveValue('4')
      await user.clear(escalar)
      await user.type(escalar, '7,5')
      const before = gets.filter((g) => g.includes('/ads-report/rules')).length
      await user.click(within(dialog).getByRole('button', { name: 'Guardar regla' }))
      await waitFor(() => expect(posts.find((p) => p.url.endsWith('/ads-report/settings'))?.body).toEqual({ rule_scale: 7.5, rule_optimize: 4, rule_min_spend: 80000, rule_min_days: 3 }))
      // Al guardar se cierra y la tabla vuelve a pedir la regla.
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Regla de decisión por anuncio' })).not.toBeInTheDocument())
      await waitFor(() => expect(gets.filter((g) => g.includes('/ads-report/rules')).length).toBeGreaterThan(before))
    })

    it('muestra el resultado del último envío, número por número', async () => {
      rep = info({ last_sent_on: todayIso(), last_result: { day: addDays(todayIso(), -1), at: new Date().toISOString(), file: { ok: true }, sent: [{ to: '…2233', ok: true }, { to: '…5566', ok: false, reason: 'http_400', detail: 'template not approved' }], meta_error: null } })
      render(<AdminApp />)
      expect(await screen.findByText(/1 de 2 números aceptados por Superchat/)).toBeInTheDocument()
      expect(screen.getByText(/…5566: rechazado \(http_400 · template not approved\)/)).toBeInTheDocument()
    })

    it('un envío anterior que salió bien no se queda pegado en la pantalla', async () => {
      rep = info({ last_sent_on: todayIso(), last_result: { day: addDays(todayIso(), -1), at: new Date().toISOString(), file: { ok: true }, sent: [{ to: '…2233', ok: true }], meta_error: null } })
      render(<AdminApp />)
      await screen.findByRole('button', { name: /Enviar ahora a todos/ })
      expect(screen.queryByText(/aceptados por Superchat/)).not.toBeInTheDocument()
    })
  })

  describe('otros meses y errores', () => {
    it('un mes pasado: sin ritmo ni «al día», solo cuánto faltó', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('heading', { name: 'Meta del mes' })
      k = kpis({ month: `${prevMonth}-01`, is_current: false, days_left: 0, days_elapsed: 30, daily: [] })
      await user.click(screen.getByRole('button', { name: 'Mes anterior' }))
      await waitFor(() => expect(gets.some((g) => g.includes(`kpis?month=${prevMonth}`))).toBe(true))
      expect(await screen.findByText('No se alcanzó')).toBeInTheDocument()
      expect(screen.getByText(/Faltaron/)).toBeInTheDocument()
      expect(screen.queryByText(/hay que vender/)).not.toBeInTheDocument()
      // Los pendientes del día solo tienen sentido en el mes en curso.
      expect(screen.queryByRole('button', { name: /Clientes sin pagar/ })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Este mes' })).toBeEnabled()
    })

    it('si falta aplicar la actualización de la base, lo dice en vez de quedarse en blanco', async () => {
      k = { error: 'migration_pending' }
      render(<AdminApp />)
      expect(await screen.findByText(/Falta aplicar una actualización de la base de datos/)).toBeInTheDocument()
    })
  })

  describe('secciones y periodo', () => {
    const TODAY = todayIso()
    const summaryGets = () => gets.filter((g) => g.includes('/ads-summary'))

    const labels = (nav: HTMLElement) => within(nav).getAllByRole('link').map((l) => l.textContent?.replace(/Pronto$/, ''))
    const sections = () => screen.getByRole('navigation', { name: 'Secciones de Anuncios' })
    const groupLink = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Grupos de Anuncios' })).getByRole('link', { name })

    it('arriba van los cuatro grupos (cada uno con su pregunta) y debajo solo las secciones del grupo abierto; «Resumen» es la de entrada', async () => {
      render(<AdminApp />)
      const groups = await screen.findByRole('navigation', { name: 'Grupos de Anuncios' })
      expect(within(groups).getAllByRole('link').map((l) => l.querySelector('b')?.textContent)).toEqual(['Resultados', 'Leads', 'Cambios', 'Reactivar'])
      expect(groupLink(/Resultados/)).toHaveTextContent('¿Cómo vamos?')
      expect(groupLink(/Resultados/)).toHaveAttribute('aria-current', 'true')
      expect(within(groups).getAllByRole('link').filter((l) => l.hasAttribute('aria-current'))).toHaveLength(1)
      const links = within(sections()).getAllByRole('link')
      expect(labels(sections())).toEqual(['Resumen', 'Atribución', 'Informe', 'Ventas'])
      expect(links[0]).toHaveAttribute('aria-current', 'page')
      expect(links[1]).toHaveAttribute('href', '#/admin/anuncios/atribucion')
      expect(links.filter((l) => l.getAttribute('aria-current') === 'page')).toHaveLength(1)
      // «Reporte diario» ya no es una sección de Anuncios.
      expect(screen.queryByRole('link', { name: 'Reporte diario' })).not.toBeInTheDocument()
    })

    it('cada grupo abre sus secciones, y la sección abierta dice en una frase qué muestra', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('navigation', { name: 'Grupos de Anuncios' })
      expect(screen.getByText(/Lo esencial del periodo/)).toBeInTheDocument()
      for (const [group, hash, expected] of [
        [/Leads/, '#/admin/anuncios/leads', ['Leads', 'Funnel', 'Canales web']],
        [/Cambios/, '#/admin/anuncios/bitacora', ['Bitácora', 'Comparador de cambios', 'A/B Testing']],
        // Las campañas y el remarketing por WhatsApp viven en Comunicación → Campañas: aquí solo queda «Próximas experiencias».
        [/Reactivar/, '#/admin/anuncios/proximas', ['Próximas experiencias']],
        [/Resultados/, '#/admin/anuncios', ['Resumen', 'Atribución', 'Informe', 'Ventas']],
      ] as const) {
        await user.click(groupLink(group))
        await waitFor(() => expect(window.location.hash).toBe(hash))
        await waitFor(() => expect(labels(sections())).toEqual([...expected]))
        expect(groupLink(group)).toHaveAttribute('aria-current', 'true')
      }
    })

    it('al volver a un grupo se abre la última sección que se estaba viendo en él', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(within(await screen.findByRole('navigation', { name: 'Secciones de Anuncios' })).getByRole('link', { name: 'Ventas' }))
      await waitFor(() => expect(window.location.hash).toBe('#/admin/anuncios/ventas'))
      await user.click(groupLink(/Leads/))
      await waitFor(() => expect(window.location.hash).toBe('#/admin/anuncios/leads'))
      await user.click(groupLink(/Resultados/))
      await waitFor(() => expect(window.location.hash).toBe('#/admin/anuncios/ventas'))
    })

    it('el periodo solo se muestra en las secciones que lo usan: el Comparador y las que están en construcción no lo llevan', async () => {
      for (const [id, has] of [['', true], ['atribucion', true], ['funnel', true], ['bitacora', true], ['comparador', false], ['proximas', false], ['ab-testing', false]] as const) {
        window.location.hash = `#/admin/anuncios${id ? `/${id}` : ''}`
        const { unmount } = render(<AdminApp />)
        await screen.findByRole('navigation', { name: 'Secciones de Anuncios' })
        expect(!!screen.queryByRole('region', { name: 'Periodo' }), id || 'resumen').toBe(has)
        unmount()
      }
    })

    it('el periodo es una barra aparte de las secciones: dice qué se está viendo y «Este mes» queda marcado al entrar', async () => {
      render(<AdminApp />)
      const bar = await screen.findByRole('region', { name: 'Periodo' })
      expect(within(bar).getByText('Estás viendo')).toBeInTheDocument()
      expect(within(bar).getByRole('heading', { level: 2 })).toHaveTextContent(new RegExp(TODAY.slice(0, 4)))
      const quick = within(bar).getByRole('group', { name: 'Periodos rápidos' })
      expect(within(quick).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Hoy', 'Ayer', '7 días', '15 días', 'Este mes', 'Mes pasado', 'Personalizado'])
      expect(within(quick).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)).toEqual(['Este mes'])
      // Las secciones no están dentro de la barra del periodo ni al revés.
      expect(within(bar).queryByRole('link')).not.toBeInTheDocument()
      expect(within(screen.getByRole('navigation', { name: 'Secciones de Anuncios' })).queryByRole('button')).not.toBeInTheDocument()
    })

    it('una dirección de sección que no existe cae en «Resumen»', async () => {
      window.location.hash = '#/admin/anuncios/inventada'
      render(<AdminApp />)
      const nav = await screen.findByRole('navigation', { name: 'Secciones de Anuncios' })
      expect(within(nav).getByRole('link', { name: 'Resumen' })).toHaveAttribute('aria-current', 'page')
    })

    it('las secciones que todavía no están construidas lo dicen y explican qué harán, sin pedir datos', async () => {
      for (const [id, name, about] of [['ab-testing', 'A/B Testing', /atributo test_/], ['proximas', 'Próximas experiencias', /ofrecer las otras experiencias/]] as const) {
        window.location.hash = `#/admin/anuncios/${id}`
        const { unmount } = render(<AdminApp />)
        expect(await screen.findByText('En construcción'), name).toBeInTheDocument()
        expect(screen.getByText(about), name).toBeInTheDocument()
        expect(within(screen.getByRole('navigation', { name: 'Secciones de Anuncios' })).getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
        unmount()
      }
      expect(gets.some((g) => g.includes('/ads-summary') || g.includes('/meta-ads') || g.includes('/ads-sales'))).toBe(false)
    })

    it('los periodos rápidos mandan SUS fechas a las tres fuentes y quitan la meta (que es del mes)', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('heading', { name: 'Meta del mes' })
      for (const [name, from, to] of [['Hoy', TODAY, TODAY], ['Ayer', addDays(TODAY, -1), addDays(TODAY, -1)], ['7 días', addDays(TODAY, -6), TODAY], ['15 días', addDays(TODAY, -14), TODAY]] as const) {
        await user.click(screen.getByRole('button', { name }))
        expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
        await waitFor(() => expect(gets.some((g) => g.includes(`/ads-summary?from=${from}&to=${to}`))).toBe(true))
        expect(screen.queryByRole('heading', { name: 'Meta del mes' }), name).not.toBeInTheDocument()
        expect(screen.getByText(/La meta y la comparación con el mes anterior se ven con «Este mes»/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Mes anterior' }), name).not.toBeInTheDocument() // sin flechas de mes
      }
      // «Este mes» no está en los rangos: se vuelve al mes con «Mes pasado» y las flechas.
      await user.click(screen.getByRole('button', { name: 'Mes pasado' }))
      await waitFor(() => expect(gets.some((g) => g.includes(`/ads-summary?month=${prevMonth}`))).toBe(true))
      expect(screen.getByRole('button', { name: 'Mes anterior' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Este mes' }))
      expect(await screen.findByRole('heading', { name: 'Meta del mes' })).toBeInTheDocument()
    })

    it('«Personalizado»: valida las fechas (sin futuro, sin fin antes del inicio) y aplica el rango', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await screen.findByRole('heading', { name: 'Meta del mes' })
      await user.click(screen.getByRole('button', { name: /Personalizado/ }))
      const from = screen.getByRole('button', { name: /^Desde/ })
      const to = screen.getByRole('button', { name: /^Hasta/ })
      const apply = screen.getByRole('button', { name: 'Aplicar' })
      expect(apply).toBeDisabled()
      // El calendario no deja elegir un fin antes del inicio ni días que todavía no llegan.
      pickDate(from, addDays(TODAY, -3))
      expect(pickDate(to, addDays(TODAY, -5))).toHaveAttribute('aria-disabled', 'true')
      expect(apply).toBeDisabled()
      if (addDays(TODAY, 1).slice(0, 7) === TODAY.slice(0, 7)) expect(pickDate(to, addDays(TODAY, 1))).toHaveAttribute('aria-disabled', 'true')
      expect(apply).toBeDisabled()
      pickDate(to, addDays(TODAY, -1))
      await waitFor(() => expect(apply).toBeEnabled())
      await user.click(apply)
      await waitFor(() => expect(gets.some((g) => g.includes(`/ads-summary?from=${addDays(TODAY, -3)}&to=${addDays(TODAY, -1)}`))).toBe(true))
      expect(screen.getByRole('button', { name: /Personalizado/ })).toHaveAttribute('aria-pressed', 'true')
    })

    it('un rango de más de 400 días o de hace más de 24 meses no se puede aplicar', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: /Personalizado/ }))
      pickDate(screen.getByRole('button', { name: /^Desde/ }), addDays(TODAY, -401))
      pickDate(screen.getByRole('button', { name: /^Hasta/ }), TODAY)
      expect(await screen.findByText(/como máximo 400 días/)).toBeInTheDocument()
      pickDate(screen.getByRole('button', { name: /^Desde/ }), addDays(TODAY, -900))
      pickDate(screen.getByRole('button', { name: /^Hasta/ }), addDays(TODAY, -890))
      expect(await screen.findByText(/Solo se consultan los últimos 24 meses/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Aplicar' })).toBeDisabled()
    })

    it('el periodo vale para todas las secciones: Atribución, Informe y Ventas piden el mismo rango', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: '7 días' }))
      const from = addDays(TODAY, -6)
      for (const [link, route] of [['Atribución', '/meta-ads'], ['Atribución', '/ad-attribution'], ['Informe', '/ads-summary'], ['Ventas', '/ads-sales']] as const) {
        await user.click(within(screen.getByRole('navigation', { name: 'Secciones de Anuncios' })).getByRole('link', { name: link }))
        await waitFor(() => expect(gets.some((g) => g.includes(`${route}?from=${from}&to=${TODAY}`)), `${link} ${route}`).toBe(true))
      }
    })

    describe('Resumen', () => {
      it('ROAS de ventas (÷ gasto de la campaña de ventas) y de la cuenta (÷ todo el gasto, con tráfico), gasto, revenue, ventas y ticket', async () => {
        render(<AdminApp />)
        await waitFor(() => expect(tile('ROAS de ventas')).toHaveTextContent(/6×/))
        // Todo lo vendido (30 millones) ÷ gasto de ventas (6 millones − 1 de tráfico = 5) = 6×; ÷ todo el gasto = 5×.
        expect(tile('ROAS de ventas')).toHaveTextContent('ROAS de la cuenta 5× (con tráfico)')
        expect(tile('Gasto (Meta)')).toHaveTextContent(/\$\s?6\.000\.000/)
        expect(tile('Gasto (Meta)')).toHaveTextContent(/Ventas \$\s?5\.000\.000 · Tráfico \$\s?1\.000\.000/)
        expect(tile('Revenue (ventas)')).toHaveTextContent(/\$\s?30\.000\.000/)
        expect(tile('Revenue (ventas)')).toHaveTextContent(/\$\s?5\.100\.000 de anuncios/)
        expect(tile('Ventas')).toHaveTextContent('60')
        expect(tile('Ventas')).toHaveTextContent('9 de anuncios')
        expect(tile('Ticket promedio')).toHaveTextContent(/\$\s?500\.000/)
        expect(await screen.findByText((_, el) => el?.tagName === 'P' && /Por cada \$1 en la campaña de ventas entraron \$6 en ventas/.test(el.textContent ?? ''))).toBeInTheDocument()
      })

      it('«Por experiencia»: gasto y conversaciones de Meta de los anuncios de venta (PC-AD…), clientes y ventas por el anuncio de entrada, CAC y ROAS', async () => {
        const { unmount } = render(<AdminApp />)
        const tabla = await screen.findByRole('table', { name: /por experiencia/i })
        const fila = (name: string) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
        expect(within(tabla).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Parasail'])
        // Parasail: AD112 + AD113 + AD122 = 5 millones, 360 conversaciones (13.889 c/u; el tráfico PC-TR01 no cuenta); 21 clientes, 9 ventas por
        // 5,1 millones; CAC 555.556; ROAS 1,02×.
        expect(fila('Parasail')).toHaveTextContent(/\$\s?5\.000\.000.*360.*\$\s?13\.889.*21.*9.*\$\s?5\.100\.000.*\$\s?555\.556.*1,02×/)
        expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
        unmount()
        // Sin anuncios de venta en Meta este periodo (solo tráfico): sin gasto, sin CAC ni ROAS (nunca $ 0 ni «Infinity»).
        meta = metaData({ ads: metaData().ads.filter((a) => a.ad.startsWith('PC-TR')) })
        render(<AdminApp />)
        const sinGasto = await screen.findByRole('table', { name: /por experiencia/i })
        const parasail = within(sinGasto).getByRole('rowheader', { name: 'Parasail' }).closest('tr')!
        expect(parasail).toHaveTextContent(/21.*9.*\$\s?5\.100\.000/)
        expect(within(parasail).getAllByRole('cell').slice(-2).map((c) => c.textContent)).toEqual(['—', '—'])
        expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
      })

      it('sin ventas en el periodo: los números salen «—» o 0, nunca NaN', async () => {
        sum = summary({ sales: { count: 0, revenue_cop: 0, adults: 0, children: 0, infants: 0 }, from_ads: { count: 0, revenue_cop: 0 }, by_entry: [], cross: [], by_day: [] })
        const user = userEvent.setup()
        render(<AdminApp />)
        await user.click(await screen.findByRole('button', { name: 'Hoy' })) // en un rango el ticket promedio sale aquí (en un mes, en los indicadores)
        await waitFor(() => expect(tile('Ticket promedio')).toHaveTextContent('—'))
        expect(tile('ROAS de ventas')).toHaveTextContent(/0×/)
        expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
        expect(screen.queryByText(/Por cada \$1 en la campaña/)).not.toBeInTheDocument()
      })

      it('si Meta no está conectada, las ventas siguen a la vista y se explica dónde conectar', async () => {
        meta = { error: 'meta_not_configured', status: 503 }
        render(<AdminApp />)
        expect(await screen.findByText(/Falta conectar Meta/)).toBeInTheDocument()
        expect(tile('Revenue (ventas)')).toHaveTextContent(/\$\s?30\.000\.000/)
        expect(tile('ROAS de ventas')).toHaveTextContent('—')
        expect(tile('Gasto (Meta)')).toHaveTextContent('—')
        expect(screen.getByRole('heading', { name: 'Meta del mes' })).toBeInTheDocument()
      })

      it('si Meta falla por otra causa, avisa con «Reintentar» y el resto sigue', async () => {
        meta = { error: 'meta_token_invalid', status: 502 }
        render(<AdminApp />)
        expect(await screen.findByText(/No se pudo leer el gasto de Meta/)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
        expect(tile('Revenue (ventas)')).toHaveTextContent(/\$\s?30\.000\.000/)
      })

      it('una cuenta de Meta en otra moneda no calcula el ROAS ni el CAC', async () => {
        meta = metaData({ currency: 'USD' })
        render(<AdminApp />)
        expect(await screen.findByText(/las ventas en pesos/)).toBeInTheDocument()
        expect(tile('ROAS de ventas')).toHaveTextContent('—')
        const tabla = screen.getByRole('table', { name: /por experiencia/i })
        expect(within(within(tabla).getByRole('rowheader', { name: 'Parasail' }).closest('tr')!).getAllByRole('cell').slice(-2).map((c) => c.textContent)).toEqual(['—', '—'])
      })

      it('si el resumen del periodo falla, lo dice con «Reintentar» y la meta del mes sigue a la vista', async () => {
        sum = { error: 'storage_error', status: 502 }
        render(<AdminApp />)
        expect(await screen.findByRole('heading', { name: 'Meta del mes' })).toBeInTheDocument()
        expect(await screen.findByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
      })

      it('si falta aplicar la actualización de la base, el resumen lo dice en palabras', async () => {
        sum = { error: 'migration_pending', status: 503 }
        render(<AdminApp />)
        expect(await screen.findByText('Falta aplicar una actualización de la base de datos.')).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Meta del mes' })).toBeInTheDocument()
      })

      it('un mes por venir no pide el resumen ni el gasto', async () => {
        const user = userEvent.setup()
        render(<AdminApp />)
        await screen.findByRole('heading', { name: 'Meta del mes' })
        const before = summaryGets().length
        k = kpis({ is_current: false, is_future: true, days_left: 30, days_elapsed: 0 })
        await user.click(screen.getByRole('button', { name: 'Mes siguiente' }))
        await screen.findByText(/Mes por venir/)
        expect(summaryGets()).toHaveLength(before)
        expect(screen.queryByRole('table', { name: /por experiencia/i })).not.toBeInTheDocument()
      })
    })

    describe('Informe', () => {
      const open = async () => {
        window.location.hash = '#/admin/anuncios/informe'
        render(<AdminApp />)
        await screen.findByRole('heading', { name: 'Ventas por origen' })
      }
      it('ventas, de anuncios, personas y ticket, y las ventas por origen sin los orígenes en cero', async () => {
        await open()
        expect(tile('Ventas')).toHaveTextContent(/60.*\$\s?30\.000\.000/)
        expect(tile('De anuncios')).toHaveTextContent(/9.*\$\s?5\.100\.000/)
        expect(tile('Personas')).toHaveTextContent(/174.*140 adultos · 30 niños · 4 infantes/)
        expect(tile('Ticket promedio')).toHaveTextContent(/\$\s?500\.000/)
        const origen = screen.getByRole('heading', { name: 'Ventas por origen' }).closest('section, div')!.parentElement!
        for (const name of ['Anuncios de venta', 'WhatsApp sin anuncio', 'Llamada sin anuncio', 'Web']) expect(within(origen).getByText(name)).toBeInTheDocument()
        expect(within(origen).queryByText('Anuncios de tráfico')).not.toBeInTheDocument() // sin ventas, no aparece
      })
      it('por experiencia comprada, juntando los productos propios en «Otros planes»', async () => {
        sum = summary({ by_experience: [{ experience: 'parasail', sales: 30, revenue_cop: 15_000_000, people: 70 }, { experience: 'Tour Cabo de la Vela', sales: 1, revenue_cop: 200_000, people: 2 }, { experience: 'otro', sales: 1, revenue_cop: 300_000, people: 3 }] })
        await open()
        const card = screen.getByRole('heading', { name: 'Ventas por experiencia comprada' }).closest('section, div')!.parentElement!
        expect(within(card).getByText('Parasail')).toBeInTheDocument()
        expect(within(card).getByText('Otros planes')).toBeInTheDocument()
        expect(card).toHaveTextContent(/2 ventas · 5 personas/)
      })
      it('por experiencia de entrada con la conversión (ventas ÷ clientes), y «—» donde no hay clientes', async () => {
        await open()
        const tabla = screen.getByRole('table', { name: /según el anuncio por el que entró/i })
        const fila = (name: string) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
        // 9 ventas de 21 clientes: 43 %.
        expect(fila('Parasail')).toHaveTextContent(/21.*9.*\$\s?5\.100\.000.*43 %/)
        cleanup()
        sum = summary({ by_entry: [] })
        await open()
        const sin = screen.getByRole('table', { name: /según el anuncio por el que entró/i })
        expect(within(within(sin).getByRole('rowheader', { name: 'Parasail' }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['0', '0', expect.stringMatching(/^\$\s?0$/), '—'])
      })
      it('la venta cruzada: la diagonal es lo que entró y compró lo mismo; lo demás es venta cruzada', async () => {
        await open()
        const tabla = screen.getByRole('table', { name: /experiencia de entrada y experiencia comprada/i })
        const fila = (name: string) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
        const cells = (name: string) => within(fila(name)).getAllByRole('cell').map((c) => c.textContent)
        // Con una sola experiencia, lo que entró por Parasail y compró Parasail es la diagonal; sin productos propios no hay «Otros planes».
        expect(cells('Parasail')).toEqual([expect.stringMatching(/^9\$\s?5\.100\.000$/)])
        expect(within(tabla).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Entró por ↓ / Compró →', 'Parasail'])
      })
      it('con una venta de un producto propio comprada por un cliente de anuncio, aparece la columna «Otros planes» (la venta cruzada)', async () => {
        sum = summary({ cross: [{ entry: 'parasail', bought: 'parasail', sales: 8, revenue_cop: 4_850_000 }, { entry: 'parasail', bought: 'Tour Cabo de la Vela', sales: 1, revenue_cop: 250_000 }] })
        await open()
        const tabla = screen.getByRole('table', { name: /experiencia de entrada y experiencia comprada/i })
        expect(within(tabla).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Entró por ↓ / Compró →', 'Parasail', 'Otros planes'])
        const cells = within(within(tabla).getByRole('rowheader', { name: 'Parasail' }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent)
        expect(cells).toEqual([expect.stringMatching(/^8\$\s?4\.850\.000$/), expect.stringMatching(/^1\$\s?250\.000$/)])
      })
      it('las ventas por día en una gráfica; con un solo día, un texto', async () => {
        await open()
        expect(screen.getByRole('heading', { name: 'Ventas por día' })).toBeInTheDocument()
        expect(screen.queryByText(/La gráfica aparece cuando/)).not.toBeInTheDocument()
      })
      it('un periodo sin ventas lo dice y no inventa números', async () => {
        sum = summary({ sales: { count: 0, revenue_cop: 0, adults: 0, children: 0, infants: 0 }, from_ads: { count: 0, revenue_cop: 0 }, by_origin: [], by_experience: [], by_entry: [], cross: [], by_day: [] })
        window.location.hash = '#/admin/anuncios/informe'
        render(<AdminApp />)
        expect(await screen.findByText('No hay ventas en este periodo')).toBeInTheDocument()
        expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
      })
      it('un mes por venir no pide nada', async () => {
        const user = userEvent.setup()
        window.location.hash = '#/admin/anuncios/informe'
        render(<AdminApp />)
        await screen.findByRole('heading', { name: 'Ventas por origen' })
        const before = summaryGets().length
        await user.click(screen.getByRole('button', { name: 'Mes siguiente' }))
        expect(await screen.findByText('Este mes todavía no empieza.')).toBeInTheDocument()
        expect(summaryGets()).toHaveLength(before)
      })
    })

    describe('Ventas', () => {
      it('cada venta con fecha, cliente, producto, personas, canal, origen y valor, y el total', async () => {
        window.location.hash = '#/admin/anuncios/ventas'
        render(<AdminApp />)
        const tabla = await screen.findByRole('table', { name: /ventas del periodo con su anuncio de origen/i })
        const fila = (name: string) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
        expect(fila('Laura Gómez')).toHaveTextContent(/Parasail.*2.*WhatsApp.*PC-AD112.*\$\s?480\.000/)
        expect(fila('Pedro Ruiz')).toHaveTextContent(/Parasail.*4.*Web.*Web.*\$\s?600\.000/)
        expect(fila('Ana Torres')).toHaveTextContent(/Tour Cabo de la Vela.*1.*Llamada.*Sin anuncio.*\$\s?190\.000/)
        expect(within(tabla).getByRole('row', { name: /Total/ })).toHaveTextContent(/\$\s?1\.270\.000/)
        expect(screen.getByText('Ventas del periodo (3 ventas)')).toBeInTheDocument()
      })
      it('cada venta abre directo la conversación del cliente en Superchat (la del buzón de ventas; también al revisar su origen)', async () => {
        list = salesList({ rows: [
          { id: 'c1', day: `${MONTH}-03`, channel: 'whatsapp', name: 'Fabian Cruz', product: 'Parasail', people: 2, net_cop: 420_000, code: 'PC-AD121', manual: false, lead_code: 'PC-AD121', phone: '+573001112233' },
          { id: 'c2', day: `${MONTH}-03`, channel: 'web', name: 'Sin Celular', product: 'parasail', people: 1, net_cop: 160_000, code: null, manual: false, lead_code: null, phone: null },
        ], total: 2 })
        window.location.hash = '#/admin/anuncios/ventas'
        const user = userEvent.setup()
        render(<AdminApp />)
        const link = await screen.findByRole('link', { name: 'Abrir la conversación de Fabian Cruz en Superchat' })
        // El servidor busca su conversación en el buzón de ventas y redirige a ella (el celular no viaja en el enlace).
        expect(link).toHaveAttribute('href', '/api/admin/ads-sale-chat/c1')
        expect(link).toHaveAttribute('target', '_blank')
        expect(link.getAttribute('href')).not.toContain('3001112233')
        expect(screen.queryByRole('link', { name: /Sin Celular/ })).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: /Cambiar el origen de la venta de Fabian Cruz/ }))
        const dialog = screen.getByRole('dialog', { name: 'Cambiar el origen' })
        const inDialog = within(dialog).getByRole('link', { name: 'Abrir la conversación de Fabian Cruz en Superchat' })
        expect(inDialog).toHaveTextContent('Ver la conversación para revisar el anuncio')
        expect(inDialog).toHaveAttribute('href', '/api/admin/ads-sale-chat/c1')
      })
      it('el «Origen del Lead» del cliente se cambia en Superchat desde la misma ventana (selección múltiple, con buscador)', async () => {
        list = salesList({ rows: [{ id: 'c1', day: `${MONTH}-03`, channel: 'whatsapp', name: 'Fabian Cruz', product: 'Parasail', people: 2, net_cop: 420_000, code: null, manual: false, lead_code: null, phone: '+573001112233' }], total: 1 })
        const options = ['Web', 'Orgánico', 'Referido', 'AD112', 'AD121', 'AD130', 'AD201', 'AD212', 'AD301']
        override = (u) => (u.includes('/ads-sale-lead/c1') ? new Response(JSON.stringify({ attribute: { id: 'ca_RKEpYXQG0AaZUoGjNGCSF', name: 'Origen del Lead' }, options, contact: true, selected: ['Web'], paused: null }), { status: 200 }) : null)
        window.location.hash = '#/admin/anuncios/ventas'
        const user = userEvent.setup()
        render(<AdminApp />)
        await user.click(await screen.findByRole('button', { name: /Cambiar el origen de la venta de Fabian Cruz/ }))
        const dialog = screen.getByRole('dialog', { name: 'Cambiar el origen' })
        const box = await within(dialog).findByRole('region', { name: 'Origen del Lead en Superchat' })
        const save = within(box).getByRole('button', { name: 'Guardar en Superchat' })
        // Lo que tiene hoy el cliente viene marcado; sin cambios no hay nada que guardar.
        expect(within(box).getByRole('checkbox', { name: 'Web' })).toBeChecked()
        expect(within(box).getByRole('button', { name: 'Quitar Web' })).toBeInTheDocument()
        expect(save).toBeDisabled()
        // Buscar y marcar otra opción (selección múltiple), y quitar la que tenía.
        await user.type(within(box).getByRole('searchbox', { name: 'Buscar un origen' }), 'ad21')
        expect(within(box).queryByRole('checkbox', { name: 'AD112' })).not.toBeInTheDocument()
        await user.click(within(box).getByRole('checkbox', { name: 'AD212' }))
        await user.click(within(box).getByRole('button', { name: 'Quitar Web' }))
        expect(save).toBeEnabled()
        await user.click(save)
        await waitFor(() => expect(posts.find((p) => p.url.includes('/ads-sale-lead/c1'))?.body).toEqual({ values: ['AD212'] }))
        expect(await within(box).findByText(/Guardado en Superchat/)).toHaveTextContent('cuenta como PC-AD212')
        // Guardar el origen del lead NO guarda el origen de la venta ni cierra la ventana.
        expect(posts.some((p) => p.url.includes('/rpc/'))).toBe(false)
        expect(screen.getByRole('dialog', { name: 'Cambiar el origen' })).toBeInTheDocument()
      })
      it('si el cliente no está en Superchat, la ventana lo dice y el origen de la venta se cambia igual', async () => {
        list = salesList({ rows: [{ id: 'c2', day: `${MONTH}-03`, channel: 'whatsapp', name: 'Luz Mar', product: 'parasail', people: 1, net_cop: 160_000, code: null, manual: false, lead_code: null, phone: '+573009998877' }], total: 1 })
        override = (u) => (u.includes('/ads-sale-lead/c2') ? new Response(JSON.stringify({ attribute: { id: 'ca_RKEpYXQG0AaZUoGjNGCSF', name: 'Origen del Lead' }, options: ['Web'], contact: false, selected: [], paused: null }), { status: 200 }) : null)
        window.location.hash = '#/admin/anuncios/ventas'
        const user = userEvent.setup()
        render(<AdminApp />)
        await user.click(await screen.findByRole('button', { name: /Cambiar el origen de la venta de Luz Mar/ }))
        const dialog = screen.getByRole('dialog', { name: 'Cambiar el origen' })
        expect(await within(dialog).findByText(/no está en Superchat/)).toBeInTheDocument()
        expect(within(dialog).queryByRole('button', { name: 'Guardar en Superchat' })).not.toBeInTheDocument()
        await user.type(within(dialog).getByLabelText('Código del anuncio'), 'ad130')
        await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
        await waitFor(() => expect(posts.find((p) => p.url.endsWith('/rpc/ads_set_sale_origin'))?.body).toEqual({ p_booking: 'c2', p_code: 'PC-AD130' }))
      })
      it('una venta sin anuncio muestra el «Origen del Lead» anotado en Superchat (Web 2, Instagram…); la de la web sigue diciendo Web', async () => {
        list = salesList({ rows: [
          { id: 'g1', day: `${MONTH}-20`, channel: 'whatsapp', name: 'Jaqueline Zurmuhl', product: 'parasail', people: 2, net_cop: 260_000, code: null, other: true, manual: true, lead_code: null, lead_origin: 'Web 2' },
          { id: 'g2', day: `${MONTH}-19`, channel: 'whatsapp', name: 'Ida Duarte', product: 'parasail', people: 2, net_cop: 320_000, code: null, other: false, manual: false, lead_code: null, lead_origin: 'Instagram, Linktree' },
          { id: 'g3', day: `${MONTH}-19`, channel: 'web', name: 'Renata Woodtli', product: 'parasail', people: 1, net_cop: 130_000, code: null, other: false, manual: false, lead_code: null, lead_origin: 'Web 2' },
          { id: 'g4', day: `${MONTH}-18`, channel: 'call', name: 'Luis Paz', product: 'parasail', people: 1, net_cop: 130_000, code: null, other: false, manual: false, lead_code: null, lead_origin: null },
          { id: 'g5', day: `${MONTH}-18`, channel: 'whatsapp', name: 'Angie Nieto', product: 'parasail', people: 1, net_cop: 160_000, code: 'PC-AD132', other: false, manual: false, lead_code: 'PC-AD132', lead_origin: null },
        ], total: 5 })
        window.location.hash = '#/admin/anuncios/ventas'
        render(<AdminApp />)
        const tabla = await screen.findByRole('table', { name: /ventas del periodo con su anuncio de origen/i })
        const fila = (name: string) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
        expect(fila('Jaqueline Zurmuhl')).toHaveTextContent(/WhatsApp.*Web 2.*a mano/i)
        expect(fila('Jaqueline Zurmuhl')).not.toHaveTextContent('Otros')
        expect(fila('Ida Duarte')).toHaveTextContent(/WhatsApp.*Instagram, Linktree/)
        expect(fila('Renata Woodtli')).not.toHaveTextContent('Web 2')
        expect(fila('Luis Paz')).toHaveTextContent('Sin anuncio')
        expect(fila('Angie Nieto')).toHaveTextContent('PC-AD132')
      })
      it('una venta marcada como «otros» dice «Otros» en el origen (no «Sin anuncio»)', async () => {
        list = salesList({ rows: [{ id: 'o1', day: `${MONTH}-03`, channel: 'whatsapp', name: 'Valentina Cove', product: 'Parasail', people: 2, net_cop: 230_000, code: null, other: true }], total: 1 })
        window.location.hash = '#/admin/anuncios/ventas'
        render(<AdminApp />)
        const fila = (await screen.findByText('Valentina Cove')).closest('tr')!
        expect(fila).toHaveTextContent(/WhatsApp.*Otros.*\$\s?230\.000/)
        expect(fila).not.toHaveTextContent('Sin anuncio')
      })
      it('cambiar el origen: una venta de la web que llegó por un anuncio se asigna a ese anuncio (sugiere el código del cliente)', async () => {
        list = salesList({ rows: [{ id: 'w1', day: `${MONTH}-03`, channel: 'web', name: 'Carlos Mar', product: 'parasail', people: 2, net_cop: 420_000, code: null, manual: false, lead_code: 'PC-AD212' }], total: 1 })
        window.location.hash = '#/admin/anuncios/ventas'
        const user = userEvent.setup()
        render(<AdminApp />)
        await user.click(await screen.findByRole('button', { name: /Origen: Web\. Cambiar el origen de la venta de Carlos Mar/ }))
        const dialog = screen.getByRole('dialog', { name: 'Cambiar el origen' })
        // En una venta de la web no se ofrece «Otros» (la base no lo permite).
        expect(within(dialog).queryByRole('button', { name: 'Otros' })).not.toBeInTheDocument()
        const input = within(dialog).getByLabelText('Código del anuncio')
        expect(input).toHaveValue('PC-AD212')
        await user.clear(input)
        await user.type(input, 'xx')
        expect(within(dialog).getByRole('button', { name: 'Guardar' })).toBeDisabled()
        await user.clear(input)
        await user.type(input, 'ad 213')
        await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
        await waitFor(() => expect(posts.find((p) => p.url.endsWith('/rpc/ads_set_sale_origin'))?.body).toEqual({ p_booking: 'w1', p_code: 'PC-AD213' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      })
      it('una venta con origen puesto a mano dice «a mano» y «Automático» la devuelve a su origen', async () => {
        list = salesList({ rows: [{ id: 'w2', day: `${MONTH}-03`, channel: 'whatsapp', name: 'Sara Lima', product: 'parasail', people: 1, net_cop: 160_000, code: 'PC-AD311', manual: true, lead_code: null }], total: 1 })
        window.location.hash = '#/admin/anuncios/ventas'
        const user = userEvent.setup()
        render(<AdminApp />)
        const btn = await screen.findByRole('button', { name: /Origen: PC-AD311 \(puesto a mano\)/ })
        expect(btn).toHaveTextContent('a mano')
        await user.click(btn)
        const dialog = screen.getByRole('dialog', { name: 'Cambiar el origen' })
        await user.click(within(dialog).getByRole('button', { name: 'Automático' }))
        await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
        await waitFor(() => expect(posts.find((p) => p.url.endsWith('/rpc/ads_unmark_sale'))?.body).toEqual({ p_booking: 'w2' }))
      })
      it('si hay más ventas que las de la lista, dice cuántas se muestran y no inventa un total', async () => {
        list = salesList({ total: 412 })
        window.location.hash = '#/admin/anuncios/ventas'
        render(<AdminApp />)
        expect(await screen.findByText('Se muestran las 3 más recientes de 412.')).toBeInTheDocument()
        expect(screen.queryByRole('row', { name: /Total/ })).not.toBeInTheDocument()
      })
      it('el nombre de un cliente se muestra como texto, nunca como código', async () => {
        list = salesList({ rows: [{ id: 'x', day: `${MONTH}-02`, channel: 'web', name: '<img src=x onerror=alert(1)>', product: 'parasail', people: 1, net_cop: 100_000, code: null }], total: 1 })
        window.location.hash = '#/admin/anuncios/ventas'
        const { container } = render(<AdminApp />)
        expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
        expect(container.querySelector('img[src="x"]')).toBeNull()
      })
      it('sin ventas lo dice; si falla, «Reintentar»', async () => {
        list = salesList({ total: 0, rows: [] })
        window.location.hash = '#/admin/anuncios/ventas'
        const { unmount } = render(<AdminApp />)
        expect(await screen.findByText('No hay ventas en este periodo')).toBeInTheDocument()
        unmount()
        list = { error: 'storage_error', status: 502 }
        render(<AdminApp />)
        expect(await screen.findByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
      })
    })
  })

  describe('Leads y Funnel', () => {
    describe('Leads', () => {
      const open = async () => {
        window.location.hash = '#/admin/anuncios/leads'
        render(<AdminApp />)
        await screen.findByRole('heading', { name: 'Por etapa' })
      }
      it('clientes que escribieron, de anuncios, sin código y los que ya compraron, con su porcentaje', async () => {
        await open()
        expect(tile('Clientes que escribieron')).toHaveTextContent('40')
        expect(tile('De anuncios')).toHaveTextContent(/23.*58 % traen el código de su anuncio/)
        expect(tile('Sin código de anuncio')).toHaveTextContent('17')
        expect(tile('Ya compraron')).toHaveTextContent(/5.*13 % de los clientes del periodo/)
      })
      it('avisa cuántos clientes aún no tienen la etapa leída, y no avisa si ya están todos', async () => {
        await open()
        expect(screen.getByText(/A 4 clientes todavía no se les lee la etapa en Superchat/)).toBeInTheDocument()
      })
      it('con todas las etapas leídas no hay aviso', async () => {
        leadsRes = leadsData({ stage_known: 40 })
        await open()
        expect(screen.queryByText(/todavía no se les lee la etapa/)).not.toBeInTheDocument()
      })
      it('por origen (el código, Web y «Otro (sin anuncio)») y por etapa con los siete grupos', async () => {
        await open()
        const origen = screen.getByRole('group', { name: 'Clientes por origen' })
        for (const name of ['PC-AD131', 'PC-AD112', 'PC-AD121', 'Web', 'Otro (sin anuncio)']) expect(within(origen).getByText(name)).toBeInTheDocument()
        const etapa = screen.getByRole('list', { name: 'Clientes por etapa' })
        for (const name of ['Fríos', 'En proceso', 'Calientes', 'Cierre', 'Rechazada / Devolución', 'Lead basura', 'Otros (fuera del flujo)']) expect(within(etapa).getByText(name), name).toBeInTheDocument()
        expect(etapa).toHaveTextContent(/En proceso.*10 · 25 %/)
      })
      it('los más recientes: cuándo escribió, origen, etapa y solo los últimos 4 dígitos del celular', async () => {
        await open()
        const tabla = screen.getByRole('table', { name: /clientes más recientes/i })
        expect(within(tabla).getAllByRole('row')).toHaveLength(3)
        expect(tabla).toHaveTextContent('…4567')
        expect(tabla).toHaveTextContent('Calientes')
        expect(tabla).toHaveTextContent('Otro (sin anuncio)')
        expect(tabla.textContent).not.toMatch(/\d{7,}/)
      })
      it('un periodo sin clientes lo dice y no inventa números', async () => {
        leadsRes = leadsData({ total: 0, with_code: 0, stage_known: 0, by_day: [], by_origin: [], by_stage: [], by_origin_stage: [], recent: [] })
        window.location.hash = '#/admin/anuncios/leads'
        render(<AdminApp />)
        expect(await screen.findByText('No llegaron clientes en este periodo')).toBeInTheDocument()
        expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
      })
      it('si falla, «Reintentar»; si falta la actualización de la base, lo dice', async () => {
        leadsRes = { error: 'migration_pending', status: 503 }
        window.location.hash = '#/admin/anuncios/leads'
        const { unmount } = render(<AdminApp />)
        expect(await screen.findByText('Falta aplicar una actualización de la base de datos.')).toBeInTheDocument()
        unmount()
        leadsRes = { error: 'storage_error', status: 502 }
        render(<AdminApp />)
        expect(await screen.findByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
      })
      it('pide el periodo elegido y un mes por venir no pide nada', async () => {
        const user = userEvent.setup()
        window.location.hash = '#/admin/anuncios/leads'
        render(<AdminApp />)
        await screen.findByRole('heading', { name: 'Por etapa' })
        await user.click(screen.getByRole('button', { name: '7 días' }))
        await waitFor(() => expect(gets.some((g) => g.includes(`/ads-leads?from=${addDays(todayIso(), -6)}&to=${todayIso()}`))).toBe(true))
        await user.click(screen.getByRole('button', { name: 'Mes pasado' }))
        await user.click(await screen.findByRole('button', { name: 'Este mes' }))
        const before = gets.filter((g) => g.includes('/ads-leads')).length
        await user.click(screen.getByRole('button', { name: 'Mes siguiente' }))
        expect(await screen.findByText('Este mes todavía no empieza.')).toBeInTheDocument()
        expect(gets.filter((g) => g.includes('/ads-leads'))).toHaveLength(before)
      })
    })

    describe('Funnel', () => {
      const open = async () => {
        window.location.hash = '#/admin/anuncios/funnel'
        render(<AdminApp />)
        await screen.findByRole('heading', { name: 'El flujo' })
      }
      it('dice que el mapeo de etiquetas es provisional y que «cierre» es tener una venta', async () => {
        await open()
        expect(screen.getByText(/Mapeo provisional/)).toBeInTheDocument()
        expect(screen.getByText(/«Cierre» no es una etiqueta: es tener una venta/)).toBeInTheDocument()
      })
      it('el flujo: fríos → en proceso → calientes → cierre, cada uno con su cuenta y su porcentaje', async () => {
        await open()
        const flujo = screen.getByRole('list', { name: 'Etapas del flujo' })
        const item = (name: string) => within(flujo).getByText(name).closest('li')!
        expect(item('Fríos')).toHaveTextContent(/6.*15 % de los clientes/)
        expect(item('En proceso')).toHaveTextContent(/10.*25 % de los clientes/)
        expect(item('Calientes')).toHaveTextContent(/8.*20 % de los clientes/)
        expect(item('Cierre')).toHaveTextContent(/5.*13 % de los clientes.*Tiene una venta registrada/)
        expect(within(flujo).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['Fríos', 'En proceso', 'Calientes', 'Cierre'])
      })
      it('las ventas del periodo se reparten entre clientes de este periodo, anteriores y sin cliente en Superchat', async () => {
        await open()
        expect(screen.getByText((_, el) => el?.tagName === 'P' && /7 ventas.*en el periodo \(las mismas del Resumen\).*5 de clientes que escribieron en este periodo.*1 de un cliente anterior.*1 sin cliente en Superchat/.test(el.textContent ?? ''))).toBeInTheDocument()
      })
      it('fuera del flujo: rechazada, basura y otros', async () => {
        await open()
        const fuera = screen.getByRole('list', { name: 'Fuera del flujo' })
        expect(within(fuera).getByText('Rechazada / Devolución').closest('li')).toHaveTextContent(/2.*5 %/)
        expect(within(fuera).getByText('Lead basura').closest('li')).toHaveTextContent(/1.*3 %/)
        expect(within(fuera).getByText('Otros (fuera del flujo)').closest('li')).toHaveTextContent(/8.*20 %/)
      })
      it('por origen × etapa, con totales por fila y por columna que suman todos los clientes', async () => {
        await open()
        const tabla = screen.getByRole('table', { name: /clientes por origen y etapa/i })
        const fila = (name: string) => within(tabla).getByRole('rowheader', { name }).closest('tr')!
        const cells = (name: string) => within(fila(name)).getAllByRole('cell').map((c) => c.textContent)
        // Fríos, En proceso, Calientes, Cierre, Rechazada, Basura, Otros, Total
        expect(cells('PC-AD131')).toEqual(['2', '4', '3', '3', '—', '—', '—', '12'])
        expect(cells('Otro (sin anuncio)')).toEqual(['—', '2', '3', '—', '1', '1', '5', '12'])
        expect(cells('Web')).toEqual(['3', '—', '—', '—', '—', '—', '2', '5'])
        expect(within(tabla).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Otro (sin anuncio)', 'PC-AD131', 'PC-AD112', 'Web', 'PC-AD121', 'Total']) // empate en 12: por nombre
        expect(within(within(tabla).getByRole('rowheader', { name: 'Total' }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['6', '10', '8', '5', '2', '1', '8', '40'])
      })
      it('un periodo sin clientes lo dice; si falla, «Reintentar»', async () => {
        leadsRes = leadsData({ total: 0, with_code: 0, stage_known: 0, by_stage: [], by_origin: [], by_origin_stage: [], recent: [] })
        window.location.hash = '#/admin/anuncios/funnel'
        const { unmount } = render(<AdminApp />)
        expect(await screen.findByText('No llegaron clientes en este periodo')).toBeInTheDocument()
        unmount()
        leadsRes = { error: 'storage_error', status: 502 }
        render(<AdminApp />)
        expect(await screen.findByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
      })
    })
  })

  describe('Bitácora y Comparador', () => {
    const TODAY = todayIso()
    const openLog = async () => {
      window.location.hash = '#/admin/anuncios/bitacora'
      render(<AdminApp />)
      await screen.findByRole('list', { name: 'Cambios por día' })
    }

    describe('Bitácora', () => {
      it('los cambios por día, del más reciente al más viejo, con hora, tipo, qué cambió y sobre qué objeto', async () => {
        await openLog()
        const lista = screen.getByRole('list', { name: 'Cambios por día' })
        const dias = within(lista).getAllByRole('heading', { level: 3 })
        expect(dias).toHaveLength(4)
        const filas = within(lista).getAllByRole('listitem').filter((li) => li.parentElement?.tagName === 'UL')
        expect(filas.map((li) => li.querySelector('.break-words')!.textContent)).toEqual(['Estado del anuncio: Activo → Pausado', 'Subimos el presupuesto del parasail porque AD131 vende', 'Nombre del anuncio actualizado', 'Presupuesto del conjunto de anuncios actualizado: 15000 → 20000'])
        expect(within(lista).getByText('Subimos el presupuesto del parasail porque AD131 vende').closest('li')).toHaveTextContent(/3:30.*Nota del equipo|15:30.*Nota del equipo/)
        expect(within(lista).getByText('Presupuesto del conjunto de anuncios actualizado: 15000 → 20000').closest('li')).toHaveTextContent(/10:00.*Presupuesto.*Atardecer/)
      })
      it('los filtros por tipo muestran solo ese tipo, y «Todos» los vuelve a mostrar', async () => {
        const user = userEvent.setup()
        await openLog()
        const grupo = screen.getByRole('group', { name: 'Tipo de cambio' })
        expect(within(grupo).getAllByRole('button').map((b) => b.textContent)).toEqual(['Todos', 'Estado', 'Nota del equipo', 'Nombre', 'Presupuesto'])
        await user.click(within(grupo).getByRole('button', { name: 'Presupuesto' }))
        const lista = screen.getByRole('list', { name: 'Cambios por día' })
        expect(lista).toHaveTextContent('15000 → 20000')
        expect(lista).not.toHaveTextContent('Subimos el presupuesto del parasail')
        await user.click(within(grupo).getByRole('button', { name: 'Todos' }))
        expect(screen.getByRole('list', { name: 'Cambios por día' })).toHaveTextContent('Subimos el presupuesto del parasail')
      })
      it('«Comparar» solo está en los cambios que pueden mover resultados, y lleva al comparador con ese cambio elegido', async () => {
        const user = userEvent.setup()
        await openLog()
        expect(screen.getAllByRole('button', { name: /^Comparar antes y después/ })).toHaveLength(3) // no el cambio de nombre
        expect(screen.queryByRole('button', { name: /Comparar antes y después: Nombre del anuncio/ })).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: /Comparar antes y después: Presupuesto del conjunto/ }))
        expect(window.location.hash).toBe('#/admin/anuncios/comparador')
        const sel = (await screen.findByLabelText('Cambio')) as HTMLSelectElement
        expect(sel.value).toBe('1')
      })
      it('«Actualizar desde Meta» trae los cambios nuevos, dice cuántos y vuelve a cargar la lista', async () => {
        const user = userEvent.setup()
        await openLog()
        const before = gets.filter((g) => g.includes('/changelog')).length
        await user.click(screen.getByRole('button', { name: /Actualizar desde Meta/ }))
        expect(await screen.findByText('Listo: 3 cambios nuevos (12 leídos de Meta).')).toBeInTheDocument()
        expect(posts.some((p) => p.url.endsWith('/changelog/sync'))).toBe(true)
        await waitFor(() => expect(gets.filter((g) => g.includes('/changelog')).length).toBeGreaterThan(before))
      })
      it('si Meta no está conectada o la base no está actualizada, lo dice en palabras', async () => {
        const user = userEvent.setup()
        syncChg = { status: 503, body: { error: 'meta_not_configured' } }
        await openLog()
        await user.click(screen.getByRole('button', { name: /Actualizar desde Meta/ }))
        expect(await screen.findByText(/Falta conectar Meta/)).toBeInTheDocument()
      })
      it('agregar una nota: no se guarda con menos de 3 letras, y se manda sin espacios sobrantes y con la hora de Colombia', async () => {
        const user = userEvent.setup()
        await openLog()
        await user.click(screen.getByRole('button', { name: /Agregar nota/ }))
        const guardar = screen.getByRole('button', { name: 'Guardar nota' })
        expect(guardar).toBeDisabled()
        const texto = screen.getByLabelText(/Nota del equipo/)
        await user.type(texto, 'ab')
        expect(guardar).toBeDisabled()
        await user.clear(texto)
        await user.type(texto, '  Pausamos AD132 por baja captura  ')
        fireEvent.change(screen.getByLabelText(/Cuándo ocurrió/), { target: { value: `${addDays(TODAY, -1)}T14:30` } })
        await user.click(guardar)
        await waitFor(() => expect(posts.some((p) => p.url.endsWith('/rpc/ads_add_note'))).toBe(true))
        expect(posts.find((p) => p.url.endsWith('/rpc/ads_add_note'))!.body).toEqual({ p_text: 'Pausamos AD132 por baja captura', p_at: `${addDays(TODAY, -1)}T14:30:00-05:00` })
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Guardar nota' })).not.toBeInTheDocument()) // se cierra y vuelve a cargar
      })
      it('una nota sin fecha es de ahora (no manda fecha), y un error de la base se explica en palabras', async () => {
        const user = userEvent.setup()
        await openLog()
        await user.click(screen.getByRole('button', { name: /Agregar nota/ }))
        await user.type(screen.getByLabelText(/Nota del equipo/), 'Nota sin fecha')
        await user.click(screen.getByRole('button', { name: 'Guardar nota' }))
        await waitFor(() => expect(posts.some((p) => p.url.endsWith('/rpc/ads_add_note'))).toBe(true))
        expect(posts.find((p) => p.url.endsWith('/rpc/ads_add_note'))!.body).toEqual({ p_text: 'Nota sin fecha' })
      })
      it('dice que solo se agrega (nada se edita ni se borra) y que no se guarda quién hizo cada cambio; no hay botones de editar ni borrar', async () => {
        await openLog()
        expect(screen.getByText(/Solo se agrega/)).toBeInTheDocument()
        expect(screen.getByText(/No se guarda quién hizo cada cambio en Meta/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /Editar|Borrar|Eliminar/ })).not.toBeInTheDocument()
      })
      it('sin cambios lo dice; si hay más de los que caben, dice cuántos se ven; y si falla, «Reintentar»', async () => {
        chg = changelogData({ rows: [], total: 0 })
        window.location.hash = '#/admin/anuncios/bitacora'
        const { unmount } = render(<AdminApp />)
        expect(await screen.findByText('No hay cambios en este periodo')).toBeInTheDocument()
        unmount()
        chg = changelogData({ total: 730 })
        render(<AdminApp />)
        expect(await screen.findByText('Se muestran los 4 más recientes de 730.')).toBeInTheDocument()
        cleanup()
        chg = { error: 'storage_error', status: 502 }
        render(<AdminApp />)
        expect(await screen.findByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
      })
      it('pide el periodo elegido; un mes por venir no pide nada', async () => {
        const user = userEvent.setup()
        await openLog()
        await user.click(screen.getByRole('button', { name: '7 días' }))
        await waitFor(() => expect(gets.some((g) => g.includes(`/changelog?from=${addDays(TODAY, -6)}&to=${TODAY}`))).toBe(true))
        await user.click(screen.getByRole('button', { name: 'Mes pasado' }))
        await user.click(await screen.findByRole('button', { name: 'Este mes' }))
        const before = gets.filter((g) => g.includes('/changelog?')).length
        await user.click(screen.getByRole('button', { name: 'Mes siguiente' }))
        expect(await screen.findByText('Este mes todavía no empieza.')).toBeInTheDocument()
        expect(gets.filter((g) => g.includes('/changelog?'))).toHaveLength(before)
      })
    })

    describe('Comparador', () => {
      const openCmp = async () => {
        window.location.hash = '#/admin/anuncios/comparador'
        render(<AdminApp />)
        return (await screen.findByLabelText('Cambio')) as HTMLSelectElement
      }
      const pick = async (value: string) => {
        const sel = await openCmp()
        fireEvent.change(sel, { target: { value } })
      }
      const table = (name: RegExp) => screen.findByRole('table', { name })
      const row = (t: HTMLElement, name: string) => within(t).getByRole('rowheader', { name }).closest('tr')!
      /** Las ventas de AD112… duplican en la ventana del «después» (el cambio es de hace 10 días: después = días −9 a −3). */
      const doubleAfter = () => {
        const afterFrom = addDays(TODAY, -9)
        override = (u) => (u.includes('/ads-summary') && u.includes(`from=${afterFrom}`)
          ? new Response(JSON.stringify(summary({ from_ads: { count: 18, revenue_cop: 10_200_000 } })), { status: 200 })
          : null)
      }

      it('solo ofrece los cambios que pueden mover resultados (no un cambio de nombre) y pide elegir uno', async () => {
        const sel = await openCmp()
        expect(within(sel).getAllByRole('option').map((o) => o.textContent)).toEqual([
          'Elige un cambio…', expect.stringMatching(/Estado · PC-AD132/), expect.stringMatching(/Nota del equipo · Subimos el presupuesto/), expect.stringMatching(/Presupuesto · Atardecer/),
        ])
        expect(screen.getByText(/Elige un cambio para ver cómo le fue/)).toBeInTheDocument()
        expect(gets.some((g) => g.includes('/meta-ads') || g.includes('/ads-summary'))).toBe(false) // sin cambio elegido no se pide nada
      })
      it('pide las tres fuentes de cada ventana: 7 días antes y 7 después, sin el día del cambio', async () => {
        await pick('1')
        await table(/la cuenta/i)
        const bFrom = addDays(TODAY, -17), bTo = addDays(TODAY, -11), aFrom = addDays(TODAY, -9), aTo = addDays(TODAY, -3)
        for (const route of ['/meta-ads', '/ads-summary', '/ad-attribution']) {
          expect(gets.some((g) => g.includes(`${route}?from=${bFrom}&to=${bTo}`)), `antes ${route}`).toBe(true)
          expect(gets.some((g) => g.includes(`${route}?from=${aFrom}&to=${aTo}`)), `después ${route}`).toBe(true)
        }
        expect(gets.some((g) => g.includes(`from=${addDays(TODAY, -10)}`))).toBe(false) // el día del cambio no se pide
        expect(screen.getByText((_, el) => el?.tagName === 'P' && /Antes:.*\(7 días\).*Después:.*\(7 días\)/.test(el.textContent ?? ''))).toBeInTheDocument()
      })
      it('con los mismos números antes y después todo da «0 %»; muestra la cuenta, el objeto que cambió y cada experiencia', async () => {
        await pick('1')
        const cuenta = await table(/la cuenta \(campaña de ventas\): antes y después/i)
        expect(row(cuenta, 'Gasto')).toHaveTextContent(/\$\s?5\.000\.000.*\$\s?5\.000\.000.*0 %/)
        expect(row(cuenta, 'Ventas')).toHaveTextContent(/9.*9.*0 %/)
        const obj = await table(/lo que cambió: atardecer: antes y después/i)
        expect(row(obj, 'Gasto')).toHaveTextContent(/\$\s?4\.000\.000/) // los dos anuncios del conjunto «Atardecer»
        expect(row(obj, 'Ventas')).toHaveTextContent(/6.*6/)
        expect(screen.getByRole('table', { name: /^Parasail: antes/i })).toBeInTheDocument()
      })
      it('el cambio de cada número, con porcentaje, signo y flecha: lo que mejora y lo que empeora', async () => {
        doubleAfter()
        await pick('1')
        const cuenta = await table(/la cuenta \(campaña de ventas\): antes y después/i)
        await waitFor(() => expect(row(cuenta, 'Ventas')).toHaveTextContent(/9.*18.*▲ \+100 %/))
        expect(row(cuenta, 'Revenue')).toHaveTextContent(/▲ \+100 %/)
        expect(row(cuenta, 'CAC')).toHaveTextContent(/▼ −50 %/) // el mismo gasto con el doble de ventas: más barato
        expect(row(cuenta, 'ROAS')).toHaveTextContent(/▲ \+100 %/)
        expect(row(cuenta, 'Gasto')).toHaveTextContent(/0 %/)
        // Lo bueno y lo malo no dependen del color: tienen texto; y el color sí marca verde lo que mejoró.
        expect(within(row(cuenta, 'CAC')).getAllByRole('cell').at(-1)!.className).toMatch(/emerald/)
      })
      it('los días a cada lado: con 3 o 14 vuelve a pedir esas ventanas', async () => {
        const user = userEvent.setup()
        await pick('1')
        await table(/la cuenta/i)
        await user.click(screen.getByRole('button', { name: '3' }))
        await waitFor(() => expect(gets.some((g) => g.includes(`/ads-summary?from=${addDays(TODAY, -13)}&to=${addDays(TODAY, -11)}`))).toBe(true))
        await user.click(screen.getByRole('button', { name: '14' }))
        await waitFor(() => expect(gets.some((g) => g.includes(`/ads-summary?from=${addDays(TODAY, -24)}&to=${addDays(TODAY, -11)}`))).toBe(true))
        // Con 14 días el «después» (hasta hoy) no alcanza: ventana incompleta.
        expect(await screen.findByText(/Solo hay 10 días después del cambio \(faltan 4 para completar la ventana\)/)).toBeInTheDocument()
      })
      it('un cambio reciente: el «después» no pasa de hoy, se avisa y se comparan los promedios por día', async () => {
        chg = changelogData({ rows: [{ id: 9, at: at(3), source: 'meta', kind: 'presupuesto', description: 'Presupuesto subió', affected: 'Atardecer', object_id: 's1', object_type: 'adset' }] })
        await pick('9')
        expect(await screen.findByText(/Solo hay 3 días después del cambio \(faltan 4 para completar la ventana\)/)).toBeInTheDocument()
        const cuenta = await table(/la cuenta/i)
        expect(within(cuenta).getByRole('columnheader', { name: 'Por día' })).toBeInTheDocument()
        // 5 millones en 7 días antes (714.286 por día) frente a 5 millones en 3 días después (1.666.667 por día).
        expect(row(cuenta, 'Gasto')).toHaveTextContent(/\$\s?714\.286.*\$\s?1\.666\.667.*▲ \+133 %/)
      })
      it('un cambio de hoy no se puede comparar todavía y no pide datos', async () => {
        await pick('4')
        expect(await screen.findByText(/El cambio es de hoy: todavía no hay días después para comparar/)).toBeInTheDocument()
        expect(gets.some((g) => g.includes('/meta-ads') || g.includes('/ads-summary'))).toBe(false)
      })
      it('una nota (sin objeto de Meta) compara la cuenta y lo dice; un objeto que no es de la campaña de ventas, también', async () => {
        const { unmount } = render(<></>)
        unmount()
        await pick('2')
        expect(await screen.findByText(/El cambio no está ligado a un objeto de Meta: se compara la cuenta/)).toBeInTheDocument()
        cleanup()
        chg = changelogData({ rows: [{ id: 5, at: at(10), source: 'meta', kind: 'creativo', description: 'Creativo cambiado', affected: 'PC-TR01', object_id: 'x4', object_type: 'ad' }] })
        await pick('5')
        expect(await screen.findByText(/no es de la campaña de ventas \(o no tuvo gasto en las ventanas\): se compara la cuenta/)).toBeInTheDocument()
        expect(screen.queryByRole('table', { name: /lo que cambió/i })).not.toBeInTheDocument()
      })
      it('una fuente que falla se explica con «Reintentar»; sin cambios que comparar lo dice', async () => {
        override = (u) => (u.includes('/meta-ads') ? new Response(JSON.stringify({ error: 'meta_token_invalid' }), { status: 502 }) : null)
        await pick('1')
        expect(await screen.findByText(/Meta rechazó la llave/)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /Reintentar/ })).toBeInTheDocument()
        cleanup()
        override = null
        chg = changelogData({ rows: [], total: 0 })
        window.location.hash = '#/admin/anuncios/comparador'
        render(<AdminApp />)
        expect(await screen.findByText('No hay cambios para comparar')).toBeInTheDocument()
      })
      it('sin números (antes sin ventas) el cambio sale «nuevo» o «—», nunca NaN ni Infinity', async () => {
        override = (u) => (u.includes('/ads-summary') && u.includes(`from=${addDays(TODAY, -17)}`) ? new Response(JSON.stringify(summary({ from_ads: { count: 0, revenue_cop: 0 }, by_entry: [] })), { status: 200 }) : null)
        await pick('1')
        const cuenta = await table(/la cuenta \(campaña de ventas\): antes y después/i)
        await waitFor(() => expect(row(cuenta, 'Ventas')).toHaveTextContent(/0.*9.*nuevo/))
        expect(row(cuenta, 'CAC')).toHaveTextContent('—')
        expect(document.body.textContent).not.toMatch(/NaN|Infinity/)
      })
    })
  })

  describe('menú y permisos', () => {
    it('el administrador la tiene en «Clientes y marketing», dentro de «Administración»', async () => {
      render(<AdminApp />)
      const nav = (await screen.findAllByRole('navigation', { name: 'Principal' }))[0]!
      const names = within(nav).getAllByRole('button').map((b) => b.textContent?.trim().replace(/\d+$/, ''))
      expect(names.slice(-3)).toEqual(['Reportes', 'Clientes y marketing', 'Configuración'])
      expect(Array.from(nav.querySelectorAll('p')).map((p) => p.textContent)).toEqual(['Resumen', 'Gestión comercial', 'Operaciones', 'Administración'])
    })

    it('en el celular la barra de abajo lleva Indicadores del negocio, Seguimiento de ventas, Nueva venta y Prospectos, y «Clientes y marketing» (con Anuncios) queda en «Más»', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      const bar = await screen.findByRole('navigation', { name: 'Principal móvil' })
      await waitFor(() => expect(within(bar).getAllByRole('button').length).toBeGreaterThan(3))
      // (el número de pendientes que a veces acompaña a «Reservas» no es parte del nombre)
      const labels = within(bar).getAllByRole('button').map((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '').replace(/^\d+/, ''))
      expect(labels).toEqual(['Indicadores del negocio', 'Seguimiento de ventas', 'Nueva venta', 'Prospectos', 'Más'])
      expect(labels).not.toContain('Anuncios')
      await user.click(within(bar).getByRole('button', { name: 'Más' }))
      const drawer = await screen.findByRole('dialog', { name: 'Menú' })
      await user.click(within(drawer).getByRole('button', { name: 'Clientes y marketing' }))
      await user.click(within(await screen.findByRole('navigation', { name: 'Secciones' })).getByRole('button', { name: /^Anuncios/ }))
      await waitFor(() => expect(window.location.hash).toBe('#/admin/anuncios'))
    })

    it('es solo del administrador: asesor y proveedor no la ven, se les lleva a su pantalla y ni se piden los datos', async () => {
      for (const r of ['advisor', 'provider'] as const) {
        role = r
        window.location.hash = '#/admin/anuncios'
        gets = []
        const { unmount } = render(<AdminApp />)
        await waitFor(() => expect(window.location.hash).not.toBe('#/admin/anuncios'), { timeout: 3000 })
        expect(screen.queryByRole('button', { name: 'Anuncios' }), r).not.toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'Anuncios', level: 1 }), r).not.toBeInTheDocument()
        expect(gets.filter((g) => /\/(kpis|meta-ads)/.test(g)), r).toHaveLength(0)
        unmount()
      }
    })
  })
})
