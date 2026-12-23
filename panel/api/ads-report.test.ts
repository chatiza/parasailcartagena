import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as cron } from './ads-report.js'
import { GET as adminGet, POST as adminPost } from './admin.js'
import { PDFDocument } from 'pdf-lib'
import { computeReport, reportMeta, reportOperatorLosses, reportStory, type ReportData } from './_lib/ads-report.js'
import { renderPdf } from './_lib/ads-report-pdf.js'
import { clearMetaDailyCache } from './_lib/admin/meta-ads.js'

/* Reporte diario de Anuncios: la tarea programada (una vez al día, desde la hora elegida, con lo de AYER), el PDF subido a Superchat y
 * enviado con la plantilla, las rutas del panel (solo administrador) y lo que dice el reporte. Base, Superchat y Meta simulados. */

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
const CRON = 'cron-secret-123'

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => `${from.slice(0, 8)}${String(i + 1).padStart(2, '0')}`)
/** 8 de noviembre: 14 ventas por 4,72 M (meta 50 M); octubre vendió 2 M al mismo día y 3 M en total; 92 leads, 67 cualificados. */
const data = (over: Partial<ReportData> = {}): ReportData => ({
  day: '2026-11-08', month_from: '2026-11-01', days_in_month: 30, day_n: 8, goal_cop: 50_000_000,
  sales: {
    month_count: 14, month_revenue: 4_720_000, month_people: 34, day_count: 2, day_revenue: 520_000, from_month_leads: 9,
    by_day: days('2026-11-01', 8).map((day, i) => ({ day, sales: i === 7 ? 2 : 2, revenue: i === 7 ? 520_000 : 600_000 })),
  },
  prev: { month_from: '2026-10-01', days: 31, revenue_same_day: 2_000_000, revenue_total: 3_000_000, leads_total: 62, by_day: days('2026-10-01', 31).map((day, i) => ({ day, revenue: i < 8 ? 250_000 : 1_000_000 / 23 })) },
  leads: {
    month: 92, day: 27, qualified_month: 67, qualified_day: 14,
    by_day: days('2026-11-01', 8).map((day, i) => ({ day, leads: i === 7 ? 27 : 9 })),
    stages: [{ stage: 'frios', month: 10, day: 2 }, { stage: 'en_proceso', month: 51, day: 10 }, { stage: 'calientes', month: 7, day: 3 }, { stage: 'cierre', month: 9, day: 1 }, { stage: 'basura', month: 3, day: 0 }, { stage: 'rechazada', month: 2, day: 0 }, { stage: 'otros', month: 10, day: 11 }],
  },
  ranking: [
    { origin: 'PC-AD131', leads: 18, qualified: 18, sales: 5, revenue: 1_930_000 },
    { origin: 'PC-AD112', leads: 16, qualified: 15, sales: 3, revenue: 1_170_000 },
    { origin: 'WhatsApp', leads: 47, qualified: 24, sales: 3, revenue: 970_000 },
    { origin: 'Web', leads: 2, qualified: 1, sales: 3, revenue: 650_000 },
    { origin: 'PC-AD121', leads: 8, qualified: 8, sales: 0, revenue: 0 },
    { origin: 'PC-AD425', leads: 1, qualified: 1, sales: 0, revenue: 0 },
  ],
  by_experience: [{ experience: 'cabalgata', sales: 9, revenue: 2_820_000, people: 22 }, { experience: 'velero', sales: 4, revenue: 1_670_000, people: 11 }, { experience: 'paddle', sales: 1, revenue: 230_000, people: 1 }],
  ...over,
})

let settings: Record<string, unknown>
let recipients: { phone: string }[]
let calls: { method: string; url: string; body?: unknown }[]
let me: Record<string, unknown>
let uploadReply: { status: number; body: unknown }
let metaUp: boolean

const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-09T12:20:00Z')) // 7:20 a. m. en Colombia
  clearMetaDailyCache()
  settings = { enabled: true, send_hour: 7, template_id: 'tn_2qjwHOXmbHUoA9DA9Ce1n', rule_scale: '8.00', rule_optimize: '4.00', rule_min_spend: 80000, rule_min_days: 3, last_sent_on: '2026-11-08', last_result: null, updated_at: 'x' }
  recipients = [{ phone: '+573001112233' }, { phone: '+573004445566' }]
  calls = []
  me = adminMe
  uploadReply = { status: 200, body: { id: 'fi_123', name: 'r.pdf' } }
  metaUp = true
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', CRON_SECRET: CRON, SUPERCHAT_API_KEY: 'sc-key', SUPERCHAT_CHANNEL_ID: 'mc_1', META_ACCESS_TOKEN: 'EAAB-token', META_AD_ACCOUNT_ID: 'act_956176877232422' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: unknown } = {}) => {
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ method, url, body })
    if (url.startsWith('https://graph.facebook.com')) {
      if (!metaUp) return new Response(JSON.stringify({ error: { code: 190, message: 'x' } }), { status: 400 })
      const u = new URL(url)
      const level = u.searchParams.get('level')
      if (u.pathname.endsWith('/campaigns')) return new Response(JSON.stringify({ data: [{ id: 'c', daily_budget: '30000' }, { id: 'c2' }] }), { status: 200 })
      if (u.pathname.endsWith('/adsets')) return new Response(JSON.stringify({ data: [{ id: 's', campaign_id: 'c', daily_budget: '99999' }, { id: 's2', campaign_id: 'c2', daily_budget: '15000' }] }), { status: 200 })
      if (!u.pathname.endsWith('/insights')) return new Response(JSON.stringify({ currency: 'COP' }), { status: 200 })
      if (level === 'account') return new Response(JSON.stringify({ data: [{ spend: '600000' }] }), { status: 200 })
      return new Response(JSON.stringify({ data: level === 'ad' ? [{ ad_id: '1', ad_name: 'PC-AD131 | Velero', adset_id: 's', campaign_id: 'c', spend: '100000', date_start: '2026-11-08' }] : [] }), { status: 200 })
    }
    if (url === `${SC}/files`) return new Response(JSON.stringify(uploadReply.body), { status: uploadReply.status })
    if (url === `${SC}/messages`) return new Response(JSON.stringify({ id: 'mr_1' }), { status: 200 })
    if (url.startsWith(`${SC}/templates/`)) return new Response(JSON.stringify({ id: 'tn_2qjwHOXmbHUoA9DA9Ce1n', name: 'reporte_diario', status: 'pending', content: {} }), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (url.includes('/rest/v1/rpc/ads_daily_report_data')) return new Response(JSON.stringify(data()), { status: 200 })
    if (url.includes('/rest/v1/ads_report_recipients')) return new Response(JSON.stringify(recipients), { status: 200 })
    if (url.includes('/rest/v1/ads_report_settings')) {
      if (method === 'PATCH') {
        // Turno del día: solo si aún no estaba marcado hoy.
        if (url.includes('last_sent_on.lt.')) {
          const today = /last_sent_on\.lt\.(\d{4}-\d{2}-\d{2})/.exec(url)![1]!
          if (settings.last_sent_on && String(settings.last_sent_on) >= today) return new Response('[]', { status: 200 })
        }
        Object.assign(settings, body)
        return new Response(JSON.stringify([settings]), { status: 200 })
      }
      return new Response(JSON.stringify([settings]), { status: 200 })
    }
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const cronReq = (auth = `Bearer ${CRON}`) => new Request('https://parasailcartagena.com/api/ads-report', { headers: { authorization: auth } })
const sends = () => calls.filter((c) => c.url === `${SC}/messages`)

describe('tarea programada del reporte diario', () => {
  it('sin el secreto de Vercel Cron no hace nada', async () => {
    expect((await cron(cronReq('Bearer otro'))).status).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('a la hora elegida: sube el PDF de AYER a Superchat y manda la plantilla con el archivo y la fecha a cada número activo', async () => {
    const res = await cron(cronReq())
    expect(await res.json()).toMatchObject({ ok: true, day: '2026-11-08', sent: 2, failed: 0 })
    const up = calls.find((c) => c.url === `${SC}/files`)!
    expect(up.body).toBeInstanceOf(FormData)
    const file = (up.body as FormData).get('file') as File
    expect(file.name).toBe('Reporte-Parasail-2026-11-08.pdf')
    expect(file.type).toBe('application/pdf')
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    expect(sends().map((s) => s.body)).toEqual([
      { to: [{ identifier: '+573001112233' }], from: { channel_id: 'mc_1' }, content: { type: 'whats_app_template', template_id: 'tn_2qjwHOXmbHUoA9DA9Ce1n', variables: [{ position: 1, value: 'dom 8 nov' }], file: { id: 'fi_123' } } },
      { to: [{ identifier: '+573004445566' }], from: { channel_id: 'mc_1' }, content: { type: 'whats_app_template', template_id: 'tn_2qjwHOXmbHUoA9DA9Ce1n', variables: [{ position: 1, value: 'dom 8 nov' }], file: { id: 'fi_123' } } },
    ])
    // Queda marcado el día y guardado el resultado (sin celulares completos).
    expect(settings.last_sent_on).toBe('2026-11-09')
    expect(settings.last_result).toMatchObject({ day: '2026-11-08', file: { ok: true }, sent: [{ to: '…2233', ok: true }, { to: '…5566', ok: true }] })
  })

  it('una sola vez al día: la segunda corrida no envía', async () => {
    await cron(cronReq())
    const n = sends().length
    expect(await (await cron(cronReq())).json()).toEqual({ skipped: 'already_sent' })
    expect(sends()).toHaveLength(n)
  })

  it('apagado, antes de la hora o sin números: no envía', async () => {
    settings.enabled = false
    expect(await (await cron(cronReq())).json()).toEqual({ skipped: 'disabled' })
    settings.enabled = true
    settings.send_hour = 9
    expect(await (await cron(cronReq())).json()).toEqual({ skipped: 'too_early' })
    settings.send_hour = 7
    recipients = []
    expect(await (await cron(cronReq())).json()).toEqual({ skipped: 'no_recipients' })
    expect(sends()).toHaveLength(0)
  })

  it('si Superchat no acepta el PDF no manda plantillas sin archivo, y lo deja anotado', async () => {
    uploadReply = { status: 413, body: { errors: [{ title: 'too large' }] } }
    await cron(cronReq())
    expect(sends()).toHaveLength(0)
    expect(settings.last_result).toMatchObject({ file: { ok: false, reason: 'http_413' }, sent: [{ ok: false, reason: 'file_upload_failed' }, { ok: false }] })
  })

  it('si Meta falla el reporte sale igual (sin gasto) y lo anota', async () => {
    metaUp = false
    await cron(cronReq())
    expect(sends()).toHaveLength(2)
    expect(settings.last_result).toMatchObject({ meta_error: 'meta_token_invalid' })
  })
})

const req = (method: 'GET' | 'POST', path: string, body?: unknown) => {
  const [route, qs] = path.split('?')
  const url = new URL('https://parasailcartagena.com/api/admin')
  url.searchParams.set('route', route!)
  for (const [k, v] of new URLSearchParams(qs ?? '')) url.searchParams.set(k, v)
  return new Request(url, {
    method,
    headers: { cookie: 'mc_at=user.jwt', ...(method === 'POST' ? { 'content-type': 'application/json', 'x-requested-with': 'parasail-admin', origin: 'https://parasailcartagena.com' } : {}) },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  })
}

describe('panel · reporte diario', () => {
  it('solo el administrador ve, guarda, descarga o envía', async () => {
    for (const role of ['advisor', 'reception', 'provider']) {
      me = { ...adminMe, role }
      expect((await adminGet(req('GET', 'ads-report'))).status, role).toBe(403)
      expect((await adminGet(req('GET', 'ads-report/pdf'))).status, role).toBe(403)
      expect((await adminPost(req('POST', 'ads-report/settings', { enabled: true }))).status, role).toBe(403)
      expect((await adminPost(req('POST', 'ads-report/send'))).status, role).toBe(403)
    }
    expect(sends()).toHaveLength(0)
  })

  it('dice el estado de la plantilla en Superchat y qué falta', async () => {
    const d = (await (await adminGet(req('GET', 'ads-report'))).json()) as Record<string, unknown>
    expect(d.template).toEqual({ name: 'reporte_diario', status: 'pending' })
    expect(d.ready).toEqual({ superchat: true, meta: true, recipients: 2 })
    expect(d.yesterday).toBe('2026-11-08')
  })

  it('el PDF de ayer se descarga como PDF', async () => {
    const res = await adminGet(req('GET', 'ads-report/pdf'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    expect(calls.find((c) => c.url.includes('rpc/ads_daily_report_data'))!.body).toEqual({ p_day: '2026-11-08' })
  })

  it('valida lo que se guarda: hora 0–23, plantilla tn_…, y escalar mayor que optimizar', async () => {
    expect((await adminPost(req('POST', 'ads-report/settings', { send_hour: 24 }))).status).toBe(400)
    expect((await adminPost(req('POST', 'ads-report/settings', { template_id: 'tn x; drop' }))).status).toBe(400)
    const r = await adminPost(req('POST', 'ads-report/settings', { rule_scale: 3, rule_optimize: 4 }))
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ error: 'invalid_rules' })
    expect((await adminPost(req('POST', 'ads-report/settings', { enabled: true, send_hour: 6, rule_scale: 10 }))).status).toBe(200)
    expect(settings).toMatchObject({ enabled: true, send_hour: 6, rule_scale: 10, updated_by: 'u1' })
  })

  it('«Enviar ahora» manda a todos los activos sin tocar el envío automático del día', async () => {
    const before = settings.last_sent_on
    const res = await adminPost(req('POST', 'ads-report/send'))
    expect(res.status).toBe(200)
    expect(sends()).toHaveLength(2)
    expect(settings.last_sent_on).toBe(before)
  })

  it('la regla de Atribución sale de los ajustes', async () => {
    expect(await (await adminGet(req('GET', 'ads-report/rules'))).json()).toEqual({ scale: 8, optimize: 4, minSpend: 80000, minDays: 3 })
  })
})

describe('Meta para el reporte', () => {
  it('presupuesto activo: el de cada campaña con presupuesto propio + el de los conjuntos de las demás (COP sin decimales); gasto del mes pasado', async () => {
    const { meta, error } = await reportMeta(data())
    expect(error).toBeNull()
    expect(meta!.dailyBudget).toBe(45_000) // campaña c 30.000 (su conjunto no se suma) + conjunto de c2 15.000
    expect(meta!.prevSpend).toBe(600_000)
    expect(meta!.spendDay).toBe(100_000)
    expect(meta!.byCode.get('PC-AD131')).toEqual({ spend: 100_000, days: 1 })
    const campaigns = calls.find((c) => c.url.includes('/campaigns?'))!
    expect(new URL(campaigns.url).searchParams.get('effective_status')).toBe('["ACTIVE"]')
  })
})

describe('lo que dice el reporte', () => {
  const rules = { scale: 8, optimize: 4, minSpend: 80_000, minDays: 3 }
  const meta = { spendDay: 31_000, spendMonth: 242_650, dailyBudget: 45_000, prevSpend: 600_000, byCode: new Map([['PC-AD131', { spend: 85_810, days: 6 }], ['PC-AD121', { spend: 82_993, days: 6 }], ['PC-AD112', { spend: 73_847, days: 6 }]]) }

  it('caja del mes frente a la meta: avance, ritmo parejo, lo que falta, a dónde cierra y frente al mes pasado', () => {
    const r = computeReport(data(), meta, rules, null)
    expect(r.month.pct).toBeCloseTo(0.0944)
    expect(r.month.pace).toBeCloseTo(8 / 30)
    expect(r.month.missing).toBe(45_280_000)
    expect(r.month.projection).toBe(17_700_000) // 4,72 M ÷ 8 días × 30
    expect(r.month.vsPrev).toBeCloseTo(1.36) // 4,72 M frente a 2 M
    expect(r.month.neededPerDay).toBeCloseTo(45_280_000 / 22)
    expect(r.month.prevRoas).toBe(5) // octubre: 3 M ÷ 600 mil
  })

  it('ayer: caja, ticket, conversión, cualificados, inversión frente al presupuesto y ROAS', () => {
    const y = computeReport(data(), meta, rules, null).yesterday
    expect(y).toMatchObject({ revenue: 520_000, sales: 2, ticket: 260_000, leads: 27, spend: 31_000 })
    expect(y.convPct).toBeCloseTo(7.41)
    expect(y.qualPct).toBeCloseTo(51.85)
    expect(y.budgetPct).toBeCloseTo(68.89)
    expect(y.roas).toBeCloseTo(16.77)
  })

  it('presupuesto: lo que falta por gastar al ritmo de hoy y el ROAS que se necesita para la meta', () => {
    const b = computeReport(data(), meta, rules, null).budget
    expect(b).toMatchObject({ daily: 45_000, spent: 242_650, remaining: 45_000 * 22 })
    expect(b.roasNeeded).toBeCloseTo(45_280_000 / 990_000)
  })

  it('de dónde salen las ventas: con nombre los que vendieron, ROAS y decisión solo con gasto propio, el resto en «Otros»', () => {
    const r = computeReport(data(), meta, rules, null)
    expect(r.origins.map((o) => [o.label, o.roas === null ? null : Math.round(o.roas * 10) / 10, o.decision])).toEqual([
      ['AD131', 22.5, 'escalar'],
      ['AD112', 15.8, 'esperar'], // 73.847 de gasto: menos del mínimo para decidir
      ['WhatsApp directo', null, null],
      ['Web', null, null],
    ])
    expect(r.others).toEqual({ count: 2, revenue: 0, sales: 0, leads: 9 })
    expect(r.total).toMatchObject({ revenue: 4_720_000, sales: 14, leads: 92, decision: 'escalar' })
    expect(r.total.qualified).toBeCloseTo(72.83)
  })

  it('embudo: participación de cada etapa y cuántos avanzaron', () => {
    const l = computeReport(data(), meta, rules, null).leads
    expect(l.funnel.map((f) => [f.label, f.month, f.advanced === null ? null : Math.round(f.advanced)])).toEqual([
      ['Fríos', 10, 87], // (51 + 7 + 9) ÷ (10 + 51 + 7 + 9)
      ['En proceso', 51, 24], // (7 + 9) ÷ 67
      ['Calientes', 7, 56], // 9 ÷ 16
      ['Cierre', 9, null],
    ])
    expect(l.inFunnel).toBe(77)
    expect(l.outFunnel).toBe(15)
    expect(l.prevPerDay).toBe(2) // 62 leads ÷ 31 días
    expect(l.closePct).toBeCloseTo(15.22)
  })

  it('sin Meta: sin gasto, ROAS ni decisión, y lo dice; sin meta del mes no inventa avances', () => {
    const r = computeReport(data({ goal_cop: null }), null, rules, 'meta_not_configured')
    expect(r.metaError).toBe('meta_not_configured')
    expect(r.yesterday.spend).toBeNull()
    expect(r.month).toMatchObject({ roas: null, decision: null, pct: null, missing: null, neededPerDay: null })
    expect(r.origins.every((o) => o.roas === null && o.decision === null)).toBe(true)
  })

  it('sin ventas del mes pasado a esta fecha no hay «frente a» (no divide por cero)', () => {
    const r = computeReport(data({ prev: { ...data().prev, revenue_same_day: 0 } }), meta, rules, null)
    expect(r.month.vsPrev).toBeNull()
  })

  describe('jugadas de hoy', () => {
    it('reparte los anuncios con gasto según su decisión; el que gastó sin vender va a «pausar» aunque no esté en la tabla de orígenes', () => {
      const r = computeReport(data(), meta, rules, null)
      expect(r.plays.scale.map((p) => p.label)).toEqual(['AD131'])
      expect(r.plays.scale[0]!.roas).toBeCloseTo(22.49, 1)
      expect(r.plays.pause).toEqual([{ label: 'AD121', roas: 0, spend: 82_993, sales: 0 }]) // gastó 82.993 en 6 días sin vender
      expect(r.plays.optimize).toEqual([])
      // AD112 (73.847 de gasto: menos del mínimo) todavía espera: no es una jugada.
      expect([...r.plays.scale, ...r.plays.optimize, ...r.plays.pause].map((p) => p.label)).not.toContain('AD112')
    })

    it('del que más gastó al que menos; los de tráfico no entran; un anuncio con gasto y sin leads también se decide', () => {
      const byCode = new Map([['PC-AD200', { spend: 100_000, days: 5 }], ['PC-AD131', { spend: 300_000, days: 6 }], ['PC-TR01', { spend: 900_000, days: 9 }], ['PC-AD999', { spend: 500_000, days: 9 }]])
      const ranking = [...data().ranking, { origin: 'PC-AD200', leads: 5, qualified: 2, sales: 2, revenue: 500_000 }]
      const r = computeReport(data({ ranking }), { ...meta, byCode }, rules, null)
      expect(r.plays.optimize.map((p) => [p.label, p.roas])).toEqual([['AD131', 1_930_000 / 300_000], ['AD200', 5]]) // 6,4x y 5x: entre 4x y 8x
      expect(r.plays.pause.map((p) => p.label)).toEqual(['AD999']) // no aparece en el ranking: gastó sin traer nada
      expect(r.plays.scale).toEqual([])
    })

    it('sin Meta no hay jugadas', () => {
      expect(computeReport(data(), null, rules, 'meta_error').plays).toEqual({ scale: [], optimize: [], pause: [] })
    })
  })

  describe('el titular de la portada («Parasail Cartagena dice»)', () => {
    const story = (over: Partial<ReportData> = {}, m: typeof meta | null = meta) => reportStory(computeReport(data(over), m, rules, m ? null : 'meta_error'))

    it('muy por debajo del ritmo de la meta: toca remar, con lo de ayer y lo que hay que vender al día', () => {
      expect(story()).toEqual({
        mood: 'remar', // 9 % de la meta en el día 8 de 30 (el ritmo parejo sería 27 %)
        title: 'Toca remar más fuerte',
        lines: ['Ayer entraron $520.000 en 2 ventas, con ROAS 16,8x.', 'Para la meta toca vender $2.058.182 al día en los 22 días que quedan.'],
      })
    })

    it('el tono sigue al avance frente al ritmo parejo: por encima, pegados (hasta 15 % por debajo) o cumplida', () => {
      // Día 8 de 30: el ritmo parejo es 26,7 % de la meta. Con 4,72 M vendidos: meta de 17 M → 27,8 %; de 20 M → 23,6 %.
      expect(story({ goal_cop: 17_000_000 })).toMatchObject({ mood: 'bien', title: '¡Vamos por encima del ritmo!' })
      expect(story({ goal_cop: 20_000_000 })).toMatchObject({ mood: 'cerca', title: 'Vamos pegados al ritmo' })
      const done = story({ goal_cop: 4_000_000 })
      expect(done).toMatchObject({ mood: 'fiesta', title: '¡Meta del mes cumplida!' })
      expect(done.lines[1]).toBe('Ya van $720.000 por encima de la meta.')
    })

    it('sin meta no inventa ritmo: cuenta lo de ayer y pide fijarla; sin Meta no menciona el ROAS', () => {
      expect(story({ goal_cop: null }, null)).toEqual({ mood: 'calma', title: 'Ayer cerramos 2 ventas', lines: ['Entraron $520.000. Este mes no tiene meta: fíjala en Anuncios para ver el ritmo.'] })
      expect(story({}, null).lines[0]).toBe('Ayer entraron $520.000 en 2 ventas.')
    })

    it('un día sin ventas lo dice (con los leads que llegaron) y no divide por cero', () => {
      const none = { ...data().sales, day_count: 0, day_revenue: 0 }
      expect(story({ sales: none }).lines[0]).toBe('Ayer no entraron ventas y llegaron 27 leads.')
      expect(story({ sales: none, goal_cop: null })).toMatchObject({ title: 'Ayer no hubo ventas', lines: ['Llegaron 27 leads. Este mes no tiene meta: fíjala en Anuncios para ver el ritmo.'] })
    })

    it('con un solo día por delante lo dice en singular', () => {
      expect(story({ day: '2026-11-29', day_n: 29 }).lines[1]).toMatch(/^Para la meta toca vender \$[\d.]+ en el día que queda\.$/)
    })

    it('el último día del mes, sin días por delante, dice cuánto faltó', () => {
      expect(story({ day: '2026-11-30', day_n: 30 }).lines[1]).toBe('Faltaron $45.280.000 para la meta.')
    })
  })
})

describe('el PDF', () => {
  const rules = { scale: 8, optimize: 4, minSpend: 80_000, minDays: 3 }
  const meta = { spendDay: 31_000, spendMonth: 242_650, dailyBudget: 45_000, prevSpend: 600_000, byCode: new Map([['PC-AD131', { spend: 85_810, days: 6 }], ['PC-AD121', { spend: 82_993, days: 6 }]]) }
  const pagesOf = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPages().map((p) => p.getSize())

  it('son 3 páginas de formato celular, con la marca dibujada en vectores (sin imágenes pesadas)', async () => {
    const pdf = await renderPdf(computeReport(data(), meta, rules, null))
    expect(await pagesOf(pdf)).toEqual([{ width: 480, height: 853 }, { width: 480, height: 853 }, { width: 480, height: 853 }])
    expect(pdf.byteLength).toBeLessThan(400_000) // liviano para WhatsApp
  })

  it('se dibuja igual en los casos límite: sin meta, sin Meta, sin ventas ni leads, meta cumplida y un mes completo', async () => {
    const empty = data({ goal_cop: null, sales: { month_count: 0, month_revenue: 0, month_people: 0, day_count: 0, day_revenue: 0, from_month_leads: 0, by_day: [] }, ranking: [], by_experience: [], leads: { month: 0, day: 0, qualified_month: 0, qualified_day: 0, by_day: [], stages: [] } })
    const full = data({ day: '2026-11-30', day_n: 30, sales: { ...data().sales, by_day: days('2026-11-01', 30).map((day) => ({ day, sales: 1, revenue: 150_000 })) }, leads: { ...data().leads, by_day: days('2026-11-01', 30).map((day) => ({ day, leads: 3 })) } })
    for (const report of [
      computeReport(empty, null, rules, 'meta_not_configured'),
      computeReport(data({ goal_cop: 1_000_000 }), meta, rules, null), // meta cumplida: el cangrejo llega a la bandera
      computeReport(full, meta, rules, null),
      computeReport(data({ ranking: Array.from({ length: 20 }, (_, i) => ({ origin: `PC-AD${300 + i}`, leads: 9, qualified: 4, sales: 1, revenue: 100_000 + i })) }), meta, rules, null), // tabla de orígenes llena
    ]) {
      expect(await pagesOf(await renderPdf(report))).toHaveLength(3)
    }
  })
})

describe('ventas perdidas por el operador en el reporte', () => {
  const rules = { scale: 8, optimize: 4, minSpend: 80_000, minDays: 3 }
  const rows = [
    { sale_date: '2026-11-03', provider_name: 'Discovery', value_cop: 480_000, pax: 2 },
    { sale_date: '2026-11-08', provider_name: 'Discovery', value_cop: 480_000, pax: 2 },
    { sale_date: '2026-11-05', provider_name: 'Wayuu Adventures', value_cop: 300_000, pax: 3 },
  ]

  it('suma el mes hasta ayer por fecha de la venta, por operador y lo de ayer (sin nombres de clientes)', async () => {
    vi.stubGlobal('fetch', async (url: string) => (url.includes('/rest/v1/operator_losses') ? new Response(JSON.stringify(rows), { status: 200 }) : new Response('[]', { status: 200 })))
    const l = await reportOperatorLosses({ month_from: '2026-11-01', day: '2026-11-08' })
    expect(l).toEqual({
      month: { count: 3, revenue: 1_260_000, people: 7 },
      day: { count: 1, revenue: 480_000 },
      byProvider: [{ name: 'Discovery', count: 2, revenue: 960_000 }, { name: 'Wayuu Adventures', count: 1, revenue: 300_000 }],
    })
  })

  it('pide solo el mes hasta el día del reporte y sin datos del cliente', async () => {
    const seen: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { seen.push(url); return new Response('[]', { status: 200 }) })
    expect(await reportOperatorLosses({ month_from: '2026-11-01', day: '2026-11-08' })).toMatchObject({ month: { count: 0 } })
    expect(seen[0]).toContain('operator_losses?select=sale_date,provider_name,value_cop,pax&sale_date=gte.2026-11-01&sale_date=lte.2026-11-08')
  })

  it('si la base falla (o aún no tiene la tabla) el reporte sale sin la franja', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }))
    expect(await reportOperatorLosses({ month_from: '2026-11-01', day: '2026-11-08' })).toBeNull()
    expect(computeReport(data(), null, rules, null).operatorLosses).toBeNull()
  })

  it('el PDF sigue siendo de 3 páginas con la franja, con o sin pérdidas', async () => {
    const pages = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount()
    const lost = { month: { count: 3, revenue: 1_260_000, people: 7 }, day: { count: 1, revenue: 480_000 }, byProvider: [{ name: 'Discovery', count: 2, revenue: 960_000 }] }
    expect(await pages(await renderPdf(computeReport(data(), null, rules, null, lost)))).toBe(3)
    expect(await pages(await renderPdf(computeReport(data(), null, rules, null, { month: { count: 0, revenue: 0, people: 0 }, day: { count: 0, revenue: 0 }, byProvider: [] })))).toBe(3)
  })

  it('con ventas de operador alterno el PDF suma su franja y sigue en 3 páginas', async () => {
    const pages = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount()
    const lost = { month: { count: 3, revenue: 1_260_000, people: 7 }, day: { count: 1, revenue: 480_000 }, byProvider: [{ name: 'Discovery', count: 2, revenue: 960_000 }] }
    const alt = { month: { count: 2, revenue: 720_000, cost: 440_000, margin: 280_000 }, day: { count: 1, revenue: 360_000 }, byOperator: [{ name: 'Velas del Caribe', count: 2, revenue: 720_000 }] }
    const r = computeReport(data(), null, rules, null, lost, alt)
    expect(r.alternative).toEqual(alt)
    const pdf = await renderPdf(r)
    expect(await pages(pdf)).toBe(3)
    if (process.env.PDF_OUT) (await import('node:fs')).writeFileSync(process.env.PDF_OUT, pdf)
  })
})
