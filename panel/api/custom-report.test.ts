import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { GET as cron } from './ads-report.js'
import { GET as adminGet, POST as adminPost } from './admin.js'
import { GET as view } from './report-view.js'
import { isDue, isoWeekday, liveToken, liveUrl, tokenMatches, tokenRecipientId } from './_lib/custom-report.js'
import { renderCustomPdf } from './_lib/custom-report-pdf.js'
import { clearMetaDailyCache } from './_lib/admin/meta-ads.js'
import { customView, type CustomData } from '../src/lib/customReport.js'

/* Reportes a la medida: la tarea programada (cada reporte una vez en sus días, desde su hora, a sus contactos, con lo de AYER), el
 * enlace en vivo de cada contacto, las rutas del panel (solo administrador) y el PDF. Base y Superchat simulados. */

const SB = 'https://x.supabase.co'
const SC = 'https://api.superchat.com/v1.0'
const CRON = 'cron-secret-123'
const R1 = '11111111-1111-4111-8111-111111111111'
const R2 = '22222222-2222-4222-8222-222222222222'
const C1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const C2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const C3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'

type Row = Record<string, unknown>
const report = (over: Row = {}): Row => ({
  id: R1, name: 'Ventas de Parasail · Marine Parasail', products: ['parasail'], blocks: ['yesterday', 'month', 'by_day', 'upcoming'], money: 'none', enabled: true, send_hour: 7,
  weekdays: [1, 2, 3, 4, 5, 6, 7], template_id: 'tn_aliado', live_link: false, last_sent_on: null, last_result: null, created_at: '2026-11-01T00:00:00Z', updated_at: 'x', ...over,
})
const contact = (id: string, name: string, phone: string, over: Row = {}): Row => ({ id, report_id: R1, name, phone, active: true, link_version: 1, created_at: '2026-11-01T00:00:00Z', ...over })

const data = (over: Partial<CustomData> = {}): CustomData => ({
  report: { id: R1, name: 'Ventas de Parasail · Marine Parasail', products: ['parasail'], blocks: ['yesterday', 'month', 'by_day', 'upcoming'], money: 'none', live_link: false },
  day: '2026-11-08', month_from: '2026-11-01', days_in_month: 30, day_n: 8,
  yesterday: { sales: 2, people: 5, value: null }, month: { sales: 14, people: 34, value: null },
  prev: { month_from: '2026-10-01', until: '2026-10-08', sales: 10, people: 25, value: null },
  by_day: Array.from({ length: 8 }, (_, i) => ({ day: `2026-11-0${i + 1}`, sales: i === 6 ? 4 : 1, people: i === 6 ? 12 : 3, value: null })),
  by_product: [{ product: 'parasail', sales: 14, people: 34, value: null }],
  upcoming: [{ date: '2026-11-10', turn: '05:30', product: 'parasail', sales: 2, people: 5, partner_units: null, capacity: null, free: null }],
  value_missing: 0,
  ...over,
})

let reports: Row[]
let contacts: Row[]
let calls: { method: string; url: string; body?: unknown; key?: string }[]
let me: Row
let rpcFails: Set<string>
let tablesMissing: boolean
let adsSettings: Row

const adminMe = { id: 'u1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }

/** Un PostgREST de juguete: lo justo para los filtros que usan estas rutas. */
function rest(url: string, method: string, body: unknown): Response {
  const u = new URL(url)
  const table = u.pathname.replace('/rest/v1/', '')
  const rows = table === 'custom_reports' ? reports : contacts
  const q = u.searchParams
  const eq = (k: string) => (q.get(k)?.startsWith('eq.') ? q.get(k)!.slice(3) : null)
  const match = (r: Row): boolean => {
    for (const k of ['id', 'report_id', 'link_version']) if (eq(k) !== null && String(r[k]) !== eq(k)) return false
    for (const k of ['active', 'enabled']) if (eq(k) !== null && String(r[k]) !== eq(k)) return false
    const or = /last_sent_on\.lt\.(\d{4}-\d{2}-\d{2})/.exec(q.get('or') ?? '')
    if (or && r.last_sent_on && String(r.last_sent_on) >= or[1]!) return false
    return true
  }
  const reply = (list: Row[], status = 200) => new Response(JSON.stringify(list), { status, headers: { 'content-range': `0-0/${list.length}` } })
  if (method === 'GET') {
    const found = rows.filter(match)
    // Relación embebida del enlace en vivo: el contacto con su reporte.
    return reply((q.get('select') ?? '').includes('report:custom_reports') ? found.map((c) => ({ ...c, report: reports.find((r) => r.id === c.report_id) ?? null })) : found)
  }
  if (method === 'POST') {
    const row = body as Row
    if (table === 'custom_report_recipients' && contacts.some((c) => c.report_id === row.report_id && c.phone === row.phone)) return new Response(JSON.stringify({ code: '23505', message: 'duplicate key' }), { status: 409 })
    const created = table === 'custom_reports' ? report({ enabled: false, template_id: '', ...row, id: R2 }) : contact(C3, '', '', row)
    rows.push(created)
    return reply([created], 201)
  }
  if (method === 'PATCH') {
    const found = rows.filter(match)
    found.forEach((r) => Object.assign(r, body))
    return reply(found)
  }
  const found = rows.filter(match)
  if (table === 'custom_reports') {
    contacts = contacts.filter((c) => !found.some((r) => r.id === c.report_id))
    reports = reports.filter((r) => !found.includes(r))
  } else contacts = contacts.filter((c) => !found.includes(c))
  return reply(found)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-09T12:20:00Z')) // lunes, 7:20 a. m. en Colombia
  clearMetaDailyCache()
  reports = [report()]
  contacts = [contact(C1, 'Sara', '+573001112233'), contact(C2, 'Gerencia', '+573004445566', { active: false })]
  calls = []
  me = adminMe
  rpcFails = new Set()
  tablesMissing = false
  adsSettings = { enabled: false, send_hour: 7, template_id: 'tn_ads', rule_scale: '8.00', rule_optimize: '4.00', rule_min_spend: 80000, rule_min_days: 3, last_sent_on: null, last_result: null, updated_at: 'x' }
  for (const [k, v] of Object.entries({ SITE_URL: 'https://parasailcartagena.com', SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', CRON_SECRET: CRON, SUPERCHAT_API_KEY: 'sc-key', SUPERCHAT_CHANNEL_ID: 'mc_1', REPORT_LINK_SECRET: 'link-secret-xyz' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ method, url, body, key: init.headers?.apikey })
    if (url === `${SC}/files`) return new Response(JSON.stringify({ id: `fi_${calls.filter((c) => c.url === `${SC}/files`).length}` }), { status: 200 })
    if (url === `${SC}/messages`) return new Response(JSON.stringify({ id: 'mr_1' }), { status: 200 })
    if (url.startsWith(`${SC}/templates/`)) return new Response(JSON.stringify({ id: 'tn_aliado', name: 'reporte_ventas_aliado', status: 'approved', content: {} }), { status: 200 })
    if (url.endsWith('/rest/v1/rpc/app_me')) return new Response(JSON.stringify(me), { status: 200 })
    if (url.includes('/rest/v1/rpc/custom_report_data')) {
      const id = (body as { p_report: string }).p_report
      if (rpcFails.has(id)) return new Response(JSON.stringify({ message: 'boom' }), { status: 500 })
      const r = reports.find((x) => x.id === id)!
      return new Response(JSON.stringify(data({ day: (body as { p_day: string }).p_day, report: { ...data().report, id, name: String(r.name), live_link: !!r.live_link } })), { status: 200 })
    }
    if (url.includes('/rest/v1/ads_report_settings')) return new Response(JSON.stringify([adsSettings]), { status: 200 })
    if (url.includes('/rest/v1/custom_report')) return tablesMissing ? new Response(JSON.stringify({ code: 'PGRST205', message: 'no existe' }), { status: 404 }) : rest(url, method, body)
    return new Response('[]', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const cronReq = () => new Request('https://parasailcartagena.com/api/ads-report', { headers: { authorization: `Bearer ${CRON}` } })
const uploads = () => calls.filter((c) => c.url === `${SC}/files`)
const sends = () => calls.filter((c) => c.url === `${SC}/messages`)
const rpcs = () => calls.filter((c) => c.url.includes('/rpc/custom_report_data'))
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
const post = async (path: string, body?: unknown) => {
  const res = await adminPost(req('POST', path, body))
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe('tarea programada · reportes a la medida', () => {
  it('a su hora: sube el PDF de AYER y manda la plantilla con el contacto, el nombre del reporte y la fecha, solo a los contactos activos', async () => {
    const res = (await (await cron(cronReq())).json()) as Record<string, unknown>
    expect(res.custom).toEqual([{ id: R1, name: 'Ventas de Parasail · Marine Parasail', result: 'sent', ok: 1, failed: 0 }])
    expect(rpcs().map((c) => c.body)).toEqual([{ p_report: R1, p_day: '2026-11-08' }])
    expect(rpcs()[0]!.key).toBe('service') // la tarea no tiene usuario: lee con la llave de servicio
    const file = (uploads()[0]!.body as FormData).get('file') as File
    expect(file.name).toBe('Reporte.pdf')
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    expect(sends().map((s) => s.body)).toEqual([
      { to: [{ identifier: '+573001112233' }], from: { channel_id: 'mc_1' }, content: { type: 'whats_app_template', template_id: 'tn_aliado', variables: [{ position: 1, value: 'Sara' }, { position: 2, value: 'Ventas de Parasail · Marine Parasail' }, { position: 3, value: 'dom 8 nov' }], file: { id: 'fi_1' } } },
    ])
    // Queda marcado el día y guardado el resultado (sin celulares completos).
    expect(reports[0]!.last_sent_on).toBe('2026-11-09')
    expect(reports[0]!.last_result).toMatchObject({ day: '2026-11-08', sent: [{ to: '…2233', name: 'Sara', ok: true }] })
  })

  it('una sola vez al día: la segunda corrida no envía', async () => {
    await cron(cronReq())
    expect(await (await cron(cronReq())).json()).toEqual({ skipped: 'disabled' }) // ni siquiera menciona los reportes a la medida
    expect(sends()).toHaveLength(1)
  })

  it('no sale apagado, sin plantilla, antes de su hora ni en un día que no es suyo', async () => {
    for (const over of [{ enabled: false }, { template_id: '' }, { send_hour: 9 }, { weekdays: [2, 3, 4, 5, 6, 7] }]) {
      reports = [report(over)]
      expect(await (await cron(cronReq())).json(), JSON.stringify(over)).toEqual({ skipped: 'disabled' })
    }
    expect(sends()).toHaveLength(0)
    expect(uploads()).toHaveLength(0)
  })

  it('sin contactos activos lo dice y no gasta el turno del día', async () => {
    contacts = [contact(C2, 'Gerencia', '+573004445566', { active: false })]
    expect(((await (await cron(cronReq())).json()) as { custom: unknown }).custom).toEqual([{ id: R1, name: 'Ventas de Parasail · Marine Parasail', result: 'no_recipients' }])
    expect(reports[0]!.last_sent_on).toBeNull()
  })

  it('cada reporte va a SUS contactos; uno que falla no frena a los demás y deja anotado el error', async () => {
    reports = [report(), report({ id: R2, name: 'Otros planes · Aliado', products: ['otro'] })]
    contacts = [contact(C1, 'Sara', '+573001112233'), contact(C3, 'Pedro', '+573007778899', { report_id: R2 })]
    rpcFails.add(R1)
    const res = (await (await cron(cronReq())).json()) as { custom: { id: string; result: string }[] }
    expect(res.custom.map((c) => [c.id, c.result])).toEqual([[R1, 'failed'], [R2, 'sent']])
    expect(sends().map((s) => (s.body as { to: { identifier: string }[]; content: { variables: { value: string }[] } }))).toMatchObject([{ to: [{ identifier: '+573007778899' }], content: { variables: [{ value: 'Pedro' }, { value: 'Otros planes · Aliado' }, { value: 'dom 8 nov' }] } }])
    expect(reports[0]!.last_result).toMatchObject({ day: '2026-11-08', error: 'storage_error' })
  })

  it('con el enlace en vivo cada contacto recibe SU PDF; sin él, todos el mismo', async () => {
    contacts = [contact(C1, 'Sara', '+573001112233'), contact(C2, 'Gerencia', '+573004445566')]
    await cron(cronReq())
    expect(uploads()).toHaveLength(1)
    expect(sends().map((s) => (s.body as { content: { file: { id: string } } }).content.file.id)).toEqual(['fi_1', 'fi_1'])
    calls = []
    reports = [report({ live_link: true })]
    await cron(cronReq())
    expect(uploads()).toHaveLength(2)
    expect(sends().map((s) => (s.body as { content: { file: { id: string } } }).content.file.id)).toEqual(['fi_1', 'fi_2'])
  }, 15_000) // dibuja tres PDF: con la máquina cargada pasa de los 5 s por defecto

  it('si la base aún no tiene las tablas (falta aplicar la migración), el reporte de Anuncios sale igual', async () => {
    tablesMissing = true
    expect(await (await cron(cronReq())).json()).toEqual({ skipped: 'disabled' })
  })

  it('cuándo le toca: encendido, con plantilla, en un día suyo, desde su hora y sin haber salido hoy', () => {
    const r = { enabled: true, template_id: 'tn_x', weekdays: [1, 5], send_hour: 7, last_sent_on: null as string | null }
    expect(isoWeekday('2026-11-09')).toBe(1) // lunes
    expect(isoWeekday('2026-11-15')).toBe(7) // domingo
    expect(isDue(r, '2026-11-09', 7)).toBe(true)
    expect(isDue(r, '2026-11-09', 6)).toBe(false)
    expect(isDue(r, '2026-11-10', 9)).toBe(false) // martes
    expect(isDue({ ...r, last_sent_on: '2026-11-09' }, '2026-11-09', 9)).toBe(false)
    expect(isDue({ ...r, last_sent_on: '2026-11-06' }, '2026-11-09', 9)).toBe(true)
  })
})

describe('enlace en vivo', () => {
  const sara = { id: C1, link_version: 1 }
  const viewReq = (token: string, day?: string) => new Request(`https://parasailcartagena.com/api/report-view?t=${encodeURIComponent(token)}${day ? `&day=${day}` : ''}`, { headers: { 'x-real-ip': '1.2.3.4' } })

  it('el enlace es el id del contacto más una firma del servidor; cambia al renovarlo y no se puede adivinar ni retocar', () => {
    const token = liveToken(sara)!
    expect(token).toMatch(new RegExp(`^${C1}\\.[A-Za-z0-9_-]{43}$`))
    expect(liveUrl(sara)).toBe(`https://parasailcartagena.com/r/${token}`)
    expect(tokenRecipientId(token)).toBe(C1)
    expect(tokenMatches(token, sara)).toBe(true)
    expect(tokenMatches(token, { id: C1, link_version: 2 })).toBe(false) // renovado: el de antes ya no abre
    expect(tokenMatches(token.replace(C1, C2), { id: C2, link_version: 1 })).toBe(false) // la firma de Sara no sirve para otro contacto
    expect(tokenMatches(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, sara)).toBe(false)
    for (const bad of ['', 'abc', C1, `${C1}.corta`, `no-uuid.${'a'.repeat(43)}`, `${token}.extra`]) expect(tokenRecipientId(bad), bad).toBeNull()
  })

  it('abre el reporte de ese contacto (lo de ayer, o el día que pida dentro de los últimos 62) sin dejar rastro en cachés ni buscadores', async () => {
    reports = [report({ live_link: true })]
    const res = await view(viewReq(liveToken(sara)!))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const body = (await res.json()) as { contact: string; today: string; yesterday: string; min: string; data: CustomData }
    expect(body).toMatchObject({ contact: 'Sara', today: '2026-11-09', yesterday: '2026-11-08', min: '2026-09-08' })
    expect(body.data.report.name).toBe('Ventas de Parasail · Marine Parasail')
    expect(JSON.stringify(body)).not.toMatch(/\+57|3001112233/) // ni su propio celular viaja
    expect(rpcs().at(-1)!.body).toEqual({ p_report: R1, p_day: '2026-11-08' })
    await view(viewReq(liveToken(sara)!, '2026-11-09'))
    expect(rpcs().at(-1)!.body).toEqual({ p_report: R1, p_day: '2026-11-09' }) // hoy, en vivo
    for (const out of ['2026-11-10', '2026-09-07', 'ayer']) {
      await view(viewReq(liveToken(sara)!, out))
      expect(rpcs().at(-1)!.body, out).toEqual({ p_report: R1, p_day: '2026-11-08' }) // fuera de rango: lo de ayer
    }
  })

  it('responde igual («ya no está activo») a un enlace inventado, renovado, de un contacto pausado o de un reporte sin enlace en vivo, y no toca los datos', async () => {
    const token = liveToken(sara)!
    const gone = async (t: string) => {
      const res = await view(viewReq(t))
      return [res.status, await res.json()]
    }
    // El reporte no tiene el enlace en vivo encendido.
    expect(await gone(token)).toEqual([404, { error: 'link_not_active' }])
    reports = [report({ live_link: true })]
    expect(await gone('cualquier-cosa')).toEqual([404, { error: 'link_not_active' }])
    expect(await gone(`${C3}.${'a'.repeat(43)}`)).toEqual([404, { error: 'link_not_active' }]) // contacto que no existe
    expect(await gone(liveToken({ id: C2, link_version: 1 })!)).toEqual([404, { error: 'link_not_active' }]) // Gerencia está pausada
    contacts[0]!.link_version = 2
    expect(await gone(token)).toEqual([404, { error: 'link_not_active' }]) // renovado
    expect(rpcs()).toHaveLength(0)
    expect((await view(viewReq(liveToken({ id: C1, link_version: 2 })!))).status).toBe(200)
  })
})

describe('panel · reportes a la medida', () => {
  it('solo el administrador los ve, crea, cambia, envía o descarga', async () => {
    for (const role of ['advisor', 'provider', 'reception', 'availability']) {
      me = { ...adminMe, role }
      expect((await adminGet(req('GET', 'custom-reports'))).status, role).toBe(403)
      expect((await adminGet(req('GET', `custom-reports/${R1}/pdf`))).status, role).toBe(403)
      expect((await adminGet(req('GET', `custom-reports/${R1}/preview`))).status, role).toBe(403)
      for (const path of ['custom-reports', `custom-reports/${R1}`, `custom-reports/${R1}/delete`, `custom-reports/${R1}/send`, `custom-reports/${R1}/recipients`, `custom-report-recipients/${C1}`, `custom-report-recipients/${C1}/test`, `custom-report-recipients/${C1}/relink`, `custom-report-recipients/${C1}/delete`]) {
        expect((await post(path, { name: 'X', phone: '3001112233' })).status, `${role} ${path}`).toBe(403)
      }
    }
    expect(reports).toHaveLength(1)
    expect(sends()).toHaveLength(0)
  })

  it('lista cada reporte con sus contactos, el estado de su plantilla y, si tiene enlace en vivo, la dirección de cada contacto', async () => {
    const list = async () => (await (await adminGet(req('GET', 'custom-reports'))).json()) as { reports: { id: string; recipients: { name: string; live_url: string | null }[] }[]; templates: Record<string, unknown>; ready: unknown; yesterday: string }
    const a = await list()
    expect(a.reports[0]!.recipients.map((c) => [c.name, c.live_url])).toEqual([['Sara', null], ['Gerencia', null]])
    expect(a.templates).toEqual({ tn_aliado: { name: 'reporte_ventas_aliado', status: 'approved' } })
    expect(a.ready).toEqual({ superchat: true, live: true })
    expect(a.yesterday).toBe('2026-11-08')
    reports[0]!.live_link = true
    expect((await list()).reports[0]!.recipients[0]!.live_url).toBe(liveUrl({ id: C1, link_version: 1 }))
  })

  it('un reporte nuevo nace apagado; valida el nombre, los productos, los bloques, los días y la plantilla', async () => {
    expect((await post('custom-reports', { name: 'A' })).body).toEqual({ error: 'report_name_required' })
    expect((await post('custom-reports', { name: 'Kayak', products: ['kayak'] })).status).toBe(400)
    expect((await post('custom-reports', { name: 'Sin nada', blocks: [] })).body).toEqual({ error: 'report_blocks_required' })
    expect((await post('custom-reports', { name: 'Con leads', blocks: ['yesterday', 'leads'] })).status).toBe(400)
    expect((await post('custom-reports', { name: 'Sin días', weekdays: [] })).body).toEqual({ error: 'report_days_required' })
    expect((await post('custom-reports', { name: 'Día 8', weekdays: [8] })).status).toBe(400)
    expect((await post('custom-reports', { name: 'Hora 24', send_hour: 24 })).status).toBe(400)
    expect((await post('custom-reports', { name: 'Plata rara', money: 'profit' })).status).toBe(400)
    expect((await post('custom-reports', { name: 'Plantilla rara', template_id: 'con espacios' })).body).toEqual({ error: 'invalid_template' })
    expect((await post('custom-reports', { name: 'Encendido sin plantilla', enabled: true })).body).toEqual({ error: 'template_required' })
    // Sin al menos un contacto no se crea: un reporte sin destinatario no le llega a nadie.
    expect((await post('custom-reports', { name: 'Sin contactos' })).body).toEqual({ error: 'report_recipients_required' })
    expect((await post('custom-reports', { name: 'Lista vacía', recipients: [] })).body).toEqual({ error: 'report_recipients_required' })
    expect((await post('custom-reports', { name: 'Número malo', recipients: [{ name: 'Ana', phone: '123' }] })).body).toEqual({ error: 'invalid_phone' })
    expect((await post('custom-reports', { name: 'Sin nombre', recipients: [{ name: 'A', phone: '3001112233' }] })).body).toEqual({ error: 'recipient_name_required' })
    expect((await post('custom-reports', { name: 'Repetido', recipients: [{ name: 'Ana', phone: '3001112233' }, { name: 'Otra', phone: '+57 300 111 2233' }] })).body).toEqual({ error: 'recipient_exists' })
    expect(reports).toHaveLength(1)

    const ok = await post('custom-reports', { name: '  Otros planes   ·  Aliado ', products: ['otro', 'parasail', 'otro'], blocks: ['occupancy', 'yesterday'], weekdays: [5, 1, 1], money: 'payout', recipients: [{ name: ' Aliado ', phone: '310 222 3344' }, { name: 'Gerencia', phone: '+1 305 555 0100' }] })
    expect(ok).toEqual({ status: 200, body: { ok: true, id: R2 } })
    // Nombre sin espacios de más, productos y días en orden y sin repetir; la ocupación se quita si no hay próximas salidas.
    expect(reports[1]).toMatchObject({ name: 'Otros planes · Aliado', products: ['parasail', 'otro'], blocks: ['yesterday'], weekdays: [1, 5], money: 'payout', enabled: false, template_id: '', created_by: 'u1' })
    // Nace con sus contactos, con el número normalizado.
    expect(contacts.filter((c) => c.report_id === R2).map((c) => [c.name, c.phone])).toEqual([['Aliado', '+573102223344'], ['Gerencia', '+13055550100']])
  })

  it('para encenderlo hace falta la plantilla; lo demás se cambia campo por campo', async () => {
    reports = [report({ enabled: false, template_id: '' })]
    expect((await post(`custom-reports/${R1}`, { enabled: true })).body).toEqual({ error: 'template_required' })
    expect((await post(`custom-reports/${R1}`, { enabled: true, template_id: 'tn_nueva' })).status).toBe(200)
    expect(reports[0]).toMatchObject({ enabled: true, template_id: 'tn_nueva' })
    // Quitarle la plantilla a uno encendido tampoco se puede.
    expect((await post(`custom-reports/${R1}`, { template_id: '' })).body).toEqual({ error: 'template_required' })
    expect((await post(`custom-reports/${R1}`, { money: 'sale', send_hour: 6, live_link: true })).status).toBe(200)
    expect(reports[0]).toMatchObject({ money: 'sale', send_hour: 6, live_link: true, updated_by: 'u1' })
    expect((await post(`custom-reports/${R1}`, {})).status).toBe(400)
    expect((await post('custom-reports/no-es-un-id', { money: 'sale' })).status).toBe(400)
    expect((await post(`custom-reports/${R2}`, { money: 'sale' })).status).toBe(404)
  })

  it('contactos: se agregan con el número normalizado, no se repiten en el mismo reporte, se pausan, se renueva su enlace y se quitan', async () => {
    expect((await post(`custom-reports/${R1}/recipients`, { name: 'S', phone: '3001112233' })).body).toEqual({ error: 'recipient_name_required' })
    expect((await post(`custom-reports/${R1}/recipients`, { name: 'Sin número', phone: '123' })).body).toEqual({ error: 'invalid_phone' })
    expect((await post(`custom-reports/${R1}/recipients`, { name: 'Sara otra vez', phone: '300 111 2233' })).body).toEqual({ error: 'recipient_exists' })
    expect((await post(`custom-reports/${R2}/recipients`, { name: 'Nadie', phone: '3009990000' })).status).toBe(404) // reporte que no existe
    expect((await post(`custom-reports/${R1}/recipients`, { name: ' Pedro  Capitán ', phone: '300 999 0000' })).body).toEqual({ ok: true, id: C3 })
    expect(contacts.at(-1)).toMatchObject({ report_id: R1, name: 'Pedro Capitán', phone: '+573009990000', created_by: 'u1' })

    expect((await post(`custom-report-recipients/${C3}`, { active: false })).status).toBe(200)
    expect(contacts.at(-1)!.active).toBe(false)
    const before = liveUrl({ id: C1, link_version: Number(contacts[0]!.link_version) })
    expect((await post(`custom-report-recipients/${C1}/relink`)).status).toBe(200)
    expect(contacts[0]!.link_version).toBe(2)
    expect(liveUrl({ id: C1, link_version: 2 })).not.toBe(before)
    expect((await post(`custom-report-recipients/${C3}/delete`)).status).toBe(200)
    expect(contacts.map((c) => c.id)).toEqual([C1, C2])
    expect((await post(`custom-report-recipients/${C3}/delete`)).status).toBe(404)
  })

  it('borrar un reporte se lleva sus contactos', async () => {
    expect((await post(`custom-reports/${R1}/delete`)).status).toBe(200)
    expect(reports).toHaveLength(0)
    expect(contacts).toHaveLength(0)
  })

  it('«Enviar ahora» manda a los activos sin tocar el envío automático; «Probar» manda a uno solo, aunque esté pausado', async () => {
    const now = await post(`custom-reports/${R1}/send`)
    expect(now.body).toMatchObject({ day: '2026-11-08', sent: [{ to: '…2233', name: 'Sara', ok: true }] })
    expect(reports[0]!.last_sent_on).toBeNull() // el automático de hoy sigue pendiente
    expect(reports[0]!.last_result).toMatchObject({ day: '2026-11-08' })
    expect(rpcs().at(-1)!.key).toBe('anon') // con la sesión del administrador, no con la llave de servicio
    calls = []
    expect((await post(`custom-report-recipients/${C2}/test`)).body).toMatchObject({ sent: [{ to: '…5566', name: 'Gerencia', ok: true }] })
    expect(sends()).toHaveLength(1)
  })

  it('sin plantilla o sin contactos activos no envía, y dice cuál de las dos falta', async () => {
    reports = [report({ enabled: false, template_id: '' })]
    expect((await post(`custom-reports/${R1}/send`)).body).toEqual({ error: 'template_required' })
    expect((await post(`custom-report-recipients/${C1}/test`)).body).toEqual({ error: 'template_required' })
    reports = [report()]
    contacts = [contact(C2, 'Gerencia', '+573004445566', { active: false })]
    expect((await post(`custom-reports/${R1}/send`)).body).toEqual({ error: 'no_recipients' })
    expect(sends()).toHaveLength(0)
  })

  it('la vista previa trae los mismos datos del PDF, y el PDF se descarga como PDF (de ayer, o del día que se pida)', async () => {
    const pre = await adminGet(req('GET', `custom-reports/${R1}/preview`))
    expect(((await pre.json()) as CustomData).yesterday).toEqual({ sales: 2, people: 5, value: null })
    const res = await adminGet(req('GET', `custom-reports/${R1}/pdf?day=2026-11-05`))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(rpcs().at(-1)!.body).toEqual({ p_report: R1, p_day: '2026-11-05' })
    expect((await adminGet(req('GET', `custom-reports/${R1}/pdf?day=mañana`))).status).toBe(400)
    expect((await adminGet(req('GET', 'custom-reports/otro/pdf'))).status).toBe(400)
  })
})

describe('el PDF de un reporte a la medida', () => {
  const pagesOf = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPages()
  const links = async (pdf: Uint8Array) => (await pagesOf(pdf)).flatMap((p) => p.node.Annots()?.asArray() ?? []).length

  it('un reporte de un solo producto cabe en una página de formato celular', async () => {
    const pages = await pagesOf(await renderCustomPdf(customView(data())))
    expect(pages.map((p) => p.getSize())).toEqual([{ width: 480, height: 853 }])
  })

  it('con el enlace en vivo trae el botón que abre la página del contacto; sin él, ningún enlace', async () => {
    expect(await links(await renderCustomPdf(customView(data())))).toBe(0)
    expect(await links(await renderCustomPdf(customView(data()), 'https://parasailcartagena.com/r/abc'))).toBe(1)
  })

  it('con muchas salidas la tabla sigue en otra página; y se dibuja igual sin ventas, con valores y con todos los bloques', async () => {
    const many = data({
      report: { ...data().report, products: [], blocks: ['yesterday', 'month', 'by_day', 'by_product', 'upcoming', 'occupancy'], money: 'sale' },
      yesterday: { sales: 2, people: 5, value: 900_000 }, month: { sales: 14, people: 34, value: 5_000_000 },
      by_product: [{ product: 'parasail', sales: 8, people: 20, value: 3_000_000 }, { product: 'otro', sales: 6, people: 14, value: 2_000_000 }],
      upcoming: Array.from({ length: 60 }, (_, i) => ({ date: `2026-11-${String(10 + Math.floor(i / 9)).padStart(2, '0')}`, turn: `${String(5 + (i % 9)).padStart(2, '0')}:30`, product: i % 2 ? ('otro' as const) : ('parasail' as const), sales: 1, people: i % 5, partner_units: i % 3, capacity: i % 4 ? 12 : null, free: i % 4 ? 3 : null })),
    })
    expect((await pagesOf(await renderCustomPdf(customView(many)))).length).toBeGreaterThanOrEqual(3)
    const empty = data({ yesterday: { sales: 0, people: 0, value: 0 }, month: { sales: 0, people: 0, value: 0 }, prev: { ...data().prev, sales: 0, people: 0, value: 0 }, by_day: [], by_product: [], upcoming: [], report: { ...data().report, money: 'payout', blocks: ['yesterday', 'month', 'by_day', 'by_product', 'upcoming', 'occupancy'] } })
    expect(await pagesOf(await renderCustomPdf(customView(empty)))).toHaveLength(1)
    const long = data({ report: { ...data().report, name: 'Un nombre de reporte bastante largo para probar que se encoge' } })
    expect(await pagesOf(await renderCustomPdf(customView(long)))).toHaveLength(1)
  })
})
