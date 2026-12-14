import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { DEFAULT_TEMPLATE_ID, TEMPLATE_BODY, type ReportRow } from './pages/CustomReports'
import { customView, productsLabel, weekdaysLabel, type CustomData } from '../lib/customReport'

/* «Comunicación → WhatsApp → Reportes a la medida»: la lista de reportes con sus contactos, el editor (productos, bloques, valores,
 * días y hora), encender, enviar, probar y la vista previa. La API va simulada. */

// El ID de la plantilla de estos reportes llega por VITE_SUPERCHAT_TEMPLATE_CUSTOM_REPORT (se lee al cargar la pantalla).
const TEMPLATE = vi.hoisted(() => {
  const id = 'tn_reporteVentasAliado01'
  vi.stubEnv('VITE_SUPERCHAT_TEMPLATE_CUSTOM_REPORT', id)
  return id
})

const NOW = '2026-11-09T12:00:00Z'
const parasail = (over: Partial<ReportRow> = {}): ReportRow => ({
  id: 'r1', name: 'Ventas de Parasail · Marine Parasail', products: ['parasail'], blocks: ['yesterday', 'month', 'by_day', 'upcoming'], money: 'none', enabled: true, send_hour: 7, weekdays: [1, 2, 3, 4, 5, 6, 7],
  template_id: 'tn_aliado', live_link: false, last_sent_on: null, last_result: null, updated_at: NOW,
  recipients: [{ id: 'c1', name: 'Sara', phone: '+573001112233', active: true, created_at: NOW, live_url: null }, { id: 'c2', name: 'Capitán Julio', phone: '+573004445566', active: false, created_at: NOW, live_url: null }],
  ...over,
})
const gerencia = (over: Partial<ReportRow> = {}): ReportRow => parasail({ id: 'r2', name: 'Resumen semanal · Gerencia', products: [], blocks: ['month', 'by_product'], money: 'sale', enabled: false, send_hour: 8, weekdays: [1], template_id: '', recipients: [], ...over })

const preview = (over: Partial<CustomData> = {}): CustomData => ({
  report: { id: 'r1', name: 'Ventas de Parasail · Marine Parasail', products: ['parasail'], blocks: ['yesterday', 'month', 'by_day', 'upcoming'], money: 'none', live_link: false },
  day: '2026-11-08', month_from: '2026-11-01', days_in_month: 30, day_n: 8,
  yesterday: { sales: 2, people: 5, value: null }, month: { sales: 14, people: 34, value: null },
  prev: { month_from: '2026-10-01', until: '2026-10-08', sales: 10, people: 25, value: null },
  by_day: [{ day: '2026-11-07', sales: 4, people: 12, value: null }, { day: '2026-11-08', sales: 2, people: 5, value: null }],
  by_product: [{ product: 'parasail', sales: 14, people: 34, value: null }],
  upcoming: [{ date: '2026-11-10', turn: '05:30', product: 'parasail', sales: 2, people: 5, partner_units: null, capacity: null, free: null }],
  value_missing: 0,
  ...over,
})

let role: string
let list: { reports: ReportRow[]; templates: Record<string, unknown>; ready: { superchat: boolean; live: boolean }; yesterday: string }
let listFails: { status: number; error: string } | null
let postFails: { status: number; error: string } | null
let pre: CustomData
let sent: { url: string; body: Record<string, unknown> }[]
let gets: string[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  role = 'admin'
  list = { reports: [parasail(), gerencia()], templates: { tn_aliado: { name: 'reporte_ventas_aliado', status: 'approved' } }, ready: { superchat: true, live: true }, yesterday: '2026-11-08' }
  listFails = null
  postFails = null
  pre = preview()
  sent = []
  gets = []
  window.location.hash = '#/admin/avisos/reportes'
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return json({ me: { id: 'a', role, full_name: 'Administrador Prueba', provider_id: null, provider_name: null } })
    if (init.method === 'POST') {
      sent.push({ url: u.split('/api/admin/')[1]!, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
      if (postFails) return json({ error: postFails.error }, postFails.status)
      if (/\/(send|test)$/.test(u)) return json({ day: '2026-11-08', at: NOW, sent: [{ to: '…2233', name: 'Sara', ok: true }] })
      return json({ ok: true })
    }
    gets.push(u)
    if (u.includes('/custom-reports/') && u.includes('/preview')) return json(pre)
    if (u.includes('/custom-reports')) return listFails ? json({ error: listFails.error }, listFails.status) : json(list)
    if (u.includes('ops-summary')) return json({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] })
    return json({ rows: [], total: 0, page: 1, size: 25 })
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const card = async (name: string) => (await screen.findByRole('heading', { name })).closest('section')!

describe('«Reportes a la medida»: dónde está y quién lo ve', () => {
  it('es una sección de «Comunicación → WhatsApp», junto a los demás avisos, reportes y plantillas', async () => {
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Reportes a la medida por WhatsApp', level: 1 })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Secciones de WhatsApp' })
    expect(within(nav).getAllByRole('link').map((l) => l.querySelector('b')?.textContent)).toEqual(['Avisos de ventas', 'Avisos por producto', 'Reporte diario', 'Reportes a la medida', 'Transporte', 'Plantillas'])
    expect(within(nav).getByRole('link', { name: /Reportes a la medida/ })).toHaveAttribute('aria-current', 'page')
  })

  it('un asesor que abre la dirección es llevado a su inicio y no pide los reportes', async () => {
    role = 'advisor'
    render(<AdminApp />)
    await waitFor(() => expect(window.location.hash).toBe('#/admin/inicio'))
    expect(gets.some((g) => g.includes('custom-reports'))).toBe(false)
  })

  it('con la migración sin aplicar explica qué archivo ejecutar en Supabase', async () => {
    listFails = { status: 503, error: 'migration_pending' }
    render(<AdminApp />)
    expect(await screen.findByText(/aplicar-reportes-a-la-medida\.sql/)).toBeInTheDocument()
  })
})

describe('«Reportes a la medida»: la lista', () => {
  it('cada reporte dice de un vistazo qué cubre, cuándo sale, qué valores muestra, qué lleva y quién lo recibe', async () => {
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    expect(v.getByText('Parasail')).toBeInTheDocument()
    expect(v.getByText('Todos los días · 7:00 a. m.')).toBeInTheDocument()
    expect(v.getByText('Sin valores')).toBeInTheDocument()
    expect(v.getByText('Ayer · El mes · Día por día · Próximas salidas')).toBeInTheDocument()
    expect(v.getByText('Plantilla aprobada')).toBeInTheDocument()
    expect(v.getByText(/Quién lo recibe \(1 de 2\)/)).toBeInTheDocument()
    const contacts = v.getByRole('list', { name: 'Contactos de Ventas de Parasail · Marine Parasail' })
    expect(within(contacts).getByText('+57 300 111 2233')).toBeInTheDocument()
    expect(within(contacts).getByText('pausado')).toBeInTheDocument()
    expect(v.getByRole('switch', { name: 'Apagar el envío de Ventas de Parasail · Marine Parasail' })).toBeChecked()
    expect(v.getByRole('link', { name: /PDF de ayer/ })).toHaveAttribute('href', '/api/admin/custom-reports/r1/pdf?day=2026-11-08')

    const g = within(await card('Resumen semanal · Gerencia'))
    expect(g.getByText('Todos los productos')).toBeInTheDocument()
    expect(g.getByText('Solo los lunes · 8:00 a. m.')).toBeInTheDocument()
    expect(g.getByText('Precio de venta')).toBeInTheDocument()
  })

  it('sin plantilla el reporte se puede ver, pero no enviar ni probar, y lo explica', async () => {
    list.reports = [gerencia({ recipients: [{ id: 'c9', name: 'Jaider', phone: '+573009990000', active: true, created_at: NOW, live_url: null }] })]
    render(<AdminApp />)
    const g = within(await card('Resumen semanal · Gerencia'))
    expect(g.getByText(/Falta la plantilla de WhatsApp/)).toBeInTheDocument()
    expect(g.getByRole('button', { name: /Enviar ahora/ })).toBeDisabled()
    expect(g.getByRole('button', { name: 'Enviar el reporte de prueba a Jaider' })).toBeDisabled()
    expect(g.getByRole('link', { name: /PDF de ayer/ })).toBeInTheDocument()
  })

  it('avisa si la plantilla no está aprobada, si está encendido sin contactos activos y si falta Superchat', async () => {
    list = { ...list, reports: [parasail({ recipients: [] })], templates: { tn_aliado: { name: 'x', status: 'pending' } }, ready: { superchat: false, live: true } }
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    expect(v.getByText(/Plantilla pendiente de aprobación/)).toBeInTheDocument()
    expect(v.getByText(/no tiene contactos activos/)).toBeInTheDocument()
    expect(screen.getByText(/Los reportes no pueden salir/)).toBeInTheDocument()
  })

  it('sin reportes invita a crear el primero', async () => {
    list.reports = []
    render(<AdminApp />)
    expect(await screen.findByText('Todavía no hay reportes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Crear el primero/ })).toBeInTheDocument()
  })

  it('el primer reporte ya trae el ID de la plantilla creada para estos reportes', async () => {
    list.reports = []
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Crear el primero/ }))
    expect(DEFAULT_TEMPLATE_ID).toBe(TEMPLATE)
    expect(within(screen.getByRole('dialog', { name: 'Nuevo reporte' })).getByLabelText('Plantilla de Superchat')).toHaveValue(DEFAULT_TEMPLATE_ID)
  })

  it('trae el texto de la plantilla de WhatsApp listo para copiar, con sus tres variables', async () => {
    render(<AdminApp />)
    const help = within(await card('La plantilla de WhatsApp'))
    expect(help.getByText('reporte_ventas_aliado')).toBeInTheDocument()
    expect(help.getByText(/¡Hola \{\{1\}\}! 🪂 Ya salió tu reporte «\{\{2\}\}», con corte al \{\{3\}\}\./)).toBeInTheDocument()
    // {{2}} es el nombre libre del reporte: va entre comillas, nunca dentro de «lo que vendió … de {{2}}».
    expect(TEMPLATE_BODY).not.toMatch(/ de \{\{2\}\}/)
    // Es un reporte, no una conversación: el mensaje no invita a escribirle a ese número.
    expect(TEMPLATE_BODY).not.toMatch(/responde|escr[ií]benos|te ayudamos|duda/i)
    expect(TEMPLATE_BODY).toMatch(/Va en el PDF adjunto\. Mensaje automático\.$/)
    expect(help.getByText(/«el contacto del proveedor», «Ventas de Parasail · el dueño», «dom 8 nov»/)).toBeInTheDocument()
    // Y el ID de la plantilla ya creada (el de la variable de entorno).
    expect(help.getByText(TEMPLATE)).toBeInTheDocument()
    expect(TEMPLATE_BODY).not.toMatch(/anuncio|origen|lead|salidas/i) // el mensaje no promete qué trae el PDF
  })
})

describe('«Reportes a la medida»: el editor', () => {
  it('un reporte nuevo arranca como el del parasail: solo parasail, sin valores, todos los días a las 7, con la plantilla del último reporte', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Nuevo reporte/ }))
    const d = within(screen.getByRole('dialog', { name: 'Nuevo reporte' }))
    expect(d.getByRole('checkbox', { name: 'Parasail' })).toBeChecked()
    expect(d.getByRole('checkbox', { name: 'Todos' })).not.toBeChecked()
    expect(d.getByRole('radio', { name: /Sin valores/ })).toBeChecked()
    expect(d.getByRole('checkbox', { name: /^Ocupación de cada salida/ })).not.toBeChecked()
    expect(d.getByLabelText('Hora de envío')).toHaveValue('7')
    expect(d.getByLabelText('Plantilla de Superchat')).toHaveValue('tn_aliado')
    expect(d.getByText(/Nunca lleva de dónde salieron las ventas/)).toBeInTheDocument()
    // Sin nombre no se puede crear.
    expect(d.getByRole('button', { name: 'Crear reporte' })).toBeDisabled()
    await user.type(d.getByLabelText('Nombre del reporte'), '  Otros planes · Aliado  ')
    await user.click(d.getByRole('checkbox', { name: 'Parasail' }))
    await user.click(d.getByRole('checkbox', { name: 'Otros planes' }))
    await user.click(d.getByRole('radio', { name: /Valor a pagar/ }))
    await user.click(d.getByRole('checkbox', { name: 'sábado' }))
    await user.click(d.getByRole('checkbox', { name: 'domingo' }))
    expect(d.getByText(/De lunes a viernes, a las 7:00 a\. m\./)).toBeInTheDocument()
    await user.selectOptions(d.getByLabelText('Hora de envío'), '6')
    // Sin contacto no se puede crear: es un paso obligatorio.
    expect(d.getByText('Agrega al menos un contacto que reciba el reporte.')).toBeInTheDocument()
    expect(d.getByRole('button', { name: 'Crear reporte' })).toBeDisabled()
    await user.type(d.getByLabelText('Nombre del contacto 1'), 'Aliado')
    expect(d.getByText('Completa el nombre y el número de WhatsApp de cada contacto.')).toBeInTheDocument()
    await user.type(d.getByLabelText('WhatsApp del contacto 1'), '310 222 3344')
    await user.click(d.getByRole('button', { name: /Agregar contacto/ }))
    await user.type(d.getByLabelText('Nombre del contacto 2'), 'Gerencia')
    await user.type(d.getByLabelText('WhatsApp del contacto 2'), '300 999 8877')
    await user.click(d.getByRole('button', { name: /Agregar contacto/ }))
    await user.click(d.getByRole('button', { name: 'Quitar el contacto 3' }))
    await user.click(d.getByRole('button', { name: 'Crear reporte' }))
    await waitFor(() => expect(sent).toEqual([{ url: 'custom-reports', body: { name: 'Otros planes · Aliado', products: ['otro'], blocks: ['yesterday', 'month', 'by_day', 'upcoming'], money: 'payout', send_hour: 6, weekdays: [1, 2, 3, 4, 5], template_id: 'tn_aliado', live_link: false, recipients: [{ name: 'Aliado', phone: '310 222 3344' }, { name: 'Gerencia', phone: '300 999 8877' }] } }]))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }, 15_000) // flujo largo de escritura: con la máquina cargada pasa de los 5 s por defecto

  it('«Todos» quita los productos elegidos; la ocupación solo se puede marcar con las próximas salidas y se va con ellas', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within(await card('Ventas de Parasail · Marine Parasail')).getByRole('button', { name: 'Editar Ventas de Parasail · Marine Parasail' }))
    const d = within(screen.getByRole('dialog', { name: 'Editar · Ventas de Parasail · Marine Parasail' }))
    expect(d.getByLabelText('Nombre del reporte')).toHaveValue('Ventas de Parasail · Marine Parasail')
    await user.click(d.getByRole('checkbox', { name: /^Ocupación de cada salida/ }))
    expect(d.getByRole('checkbox', { name: /^Ocupación de cada salida/ })).toBeChecked()
    await user.click(d.getByRole('checkbox', { name: /^Próximas salidas/ }))
    expect(d.getByRole('checkbox', { name: /^Ocupación de cada salida/ })).not.toBeChecked()
    expect(d.getByRole('checkbox', { name: /^Ocupación de cada salida/ })).toBeDisabled()
    await user.click(d.getByRole('checkbox', { name: 'Todos' }))
    expect(d.getByText('Todos los productos')).toBeInTheDocument()
    await user.click(d.getByRole('switch', { name: 'Encender el enlace en vivo' }))
    await user.click(d.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent.at(-1)).toEqual({ url: 'custom-reports/r1', body: { name: 'Ventas de Parasail · Marine Parasail', products: [], blocks: ['yesterday', 'month', 'by_day'], money: 'none', send_hour: 7, weekdays: [1, 2, 3, 4, 5, 6, 7], template_id: 'tn_aliado', live_link: true } }))
  })

  it('sin ningún bloque o sin ningún día no deja guardar, y dice por qué', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within(await card('Resumen semanal · Gerencia')).getByRole('button', { name: 'Editar Resumen semanal · Gerencia' }))
    const d = within(screen.getByRole('dialog'))
    await user.click(d.getByRole('checkbox', { name: 'lunes' }))
    expect(d.getByText('Elige al menos un día de envío.')).toBeInTheDocument()
    expect(d.getByRole('button', { name: 'Guardar' })).toBeDisabled()
    await user.click(d.getByRole('checkbox', { name: 'lunes' }))
    await user.click(d.getByRole('checkbox', { name: /^El mes/ }))
    await user.click(d.getByRole('checkbox', { name: /^Por producto/ }))
    expect(d.getByText('Elige al menos una cosa que lleve el reporte.')).toBeInTheDocument()
  })

  it('un error del servidor se muestra en palabras dentro del editor', async () => {
    postFails = { status: 400, error: 'template_required' }
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within(await card('Ventas de Parasail · Marine Parasail')).getByRole('button', { name: 'Editar Ventas de Parasail · Marine Parasail' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Guardar' }))
    expect(await within(screen.getByRole('dialog')).findByText(/Falta la plantilla de WhatsApp/)).toBeInTheDocument()
  })
})

describe('«Reportes a la medida»: encender, contactos y envíos', () => {
  it('el interruptor enciende o apaga el envío de ese reporte', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within(await card('Ventas de Parasail · Marine Parasail')).getByRole('switch', { name: 'Apagar el envío de Ventas de Parasail · Marine Parasail' }))
    await waitFor(() => expect(sent).toEqual([{ url: 'custom-reports/r1', body: { enabled: false } }]))
  })

  it('encender uno sin plantilla lo rechaza el servidor y se explica en palabras', async () => {
    postFails = { status: 400, error: 'template_required' }
    const user = userEvent.setup()
    render(<AdminApp />)
    const g = within(await card('Resumen semanal · Gerencia'))
    await user.click(g.getByRole('switch', { name: 'Encender el envío de Resumen semanal · Gerencia' }))
    expect(await g.findByText(/Falta la plantilla de WhatsApp \(ID tn_…\): agrégala en «Editar»/)).toBeInTheDocument()
  })

  it('agregar un contacto lo manda a ESE reporte; pausar, probar y quitar actúan sobre ese contacto', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    await user.click(v.getByRole('button', { name: /Agregar contacto/ }))
    await user.type(v.getByLabelText('Nombre'), 'Pedro')
    await user.type(v.getByLabelText('Número de WhatsApp'), '300 999 0000')
    await user.click(v.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(sent.at(-1)).toEqual({ url: 'custom-reports/r1/recipients', body: { name: 'Pedro', phone: '300 999 0000' } }))

    await user.click(v.getByRole('switch', { name: 'Pausar a Sara' }))
    await waitFor(() => expect(sent.at(-1)).toEqual({ url: 'custom-report-recipients/c1', body: { active: false } }))
    await user.click(v.getByRole('button', { name: 'Enviar el reporte de prueba a Sara' }))
    expect(await v.findByText(/Superchat aceptó el reporte de prueba para Sara/)).toBeInTheDocument()
    expect(sent.at(-1)).toEqual({ url: 'custom-report-recipients/c1/test', body: {} })
    await user.click(v.getByRole('button', { name: 'Quitar a Capitán Julio' }))
    await waitFor(() => expect(sent.at(-1)).toEqual({ url: 'custom-report-recipients/c2/delete', body: {} }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('¿Quitar a Capitán Julio (+57 300 444 5566) de este reporte?'))
  })

  it('con el enlace en vivo cada contacto tiene su enlace para copiar y un botón para renovarlo', async () => {
    list.reports = [parasail({ live_link: true, recipients: [{ id: 'c1', name: 'Sara', phone: '+573001112233', active: true, created_at: NOW, live_url: 'https://parasailcartagena.com/r/abc' }] })]
    const user = userEvent.setup()
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    expect(v.getByText('Enlace en vivo')).toBeInTheDocument()
    expect(v.getByRole('button', { name: 'Copiar el enlace en vivo de Sara' })).toBeInTheDocument()
    await user.click(v.getByRole('button', { name: 'Renovar el enlace en vivo de Sara' }))
    await waitFor(() => expect(sent.at(-1)).toEqual({ url: 'custom-report-recipients/c1/relink', body: {} }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('El enlace que ya tiene deja de abrir'))
  })

  it('«Enviar ahora» confirma a quién le llega, envía y muestra el resultado contacto por contacto', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    await user.click(v.getByRole('button', { name: /Enviar ahora/ }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('¿Enviar ahora «Ventas de Parasail · Marine Parasail»'))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('a Sara?'))
    await waitFor(() => expect(sent.at(-1)).toEqual({ url: 'custom-reports/r1/send', body: {} }))
    expect(await v.findByText(/1 de 1 aceptados por Superchat/)).toBeInTheDocument()
    expect(v.getByText('Sara (…2233): aceptado')).toBeInTheDocument()
    // Se puede cerrar: no queda pegado en la tarjeta.
    await user.click(v.getByRole('button', { name: 'Cerrar el resultado del envío' }))
    expect(v.queryByText(/aceptados por Superchat/)).not.toBeInTheDocument()
  })

  it('si no se confirma, no se envía ni se borra', async () => {
    vi.mocked(window.confirm).mockReturnValue(false)
    const user = userEvent.setup()
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    await user.click(v.getByRole('button', { name: /Enviar ahora/ }))
    await user.click(v.getByRole('button', { name: 'Eliminar Ventas de Parasail · Marine Parasail' }))
    expect(sent).toEqual([])
  })

  it('borrar un reporte avisa que se lleva sus contactos', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within(await card('Ventas de Parasail · Marine Parasail')).getByRole('button', { name: 'Eliminar Ventas de Parasail · Marine Parasail' }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('con sus 2 contactos'))
    await waitFor(() => expect(sent).toEqual([{ url: 'custom-reports/r1/delete', body: {} }]))
  })

  it('«Vista previa» muestra el resumen y los números del PDF sin abrirlo, y avisa si faltan valores a pagar', async () => {
    pre = preview({ report: { ...preview().report, money: 'payout' }, month: { sales: 14, people: 34, value: 2_890_000 }, value_missing: 3 })
    const user = userEvent.setup()
    render(<AdminApp />)
    const v = within(await card('Ventas de Parasail · Marine Parasail'))
    await user.click(v.getByRole('button', { name: /Vista previa/ }))
    expect(await v.findByText('Ayer: 2 ventas y 5 pasajeros')).toBeInTheDocument()
    expect(v.getByText(/En noviembre van 14 ventas y 34 pasajeros, \+36 % frente a octubre a la misma fecha\./)).toBeInTheDocument()
    expect(v.getByText('Valor a pagar del mes').nextElementSibling).toHaveTextContent(/2\.890\.000/)
    expect(v.getByText(/3 ventas del mes no tienen valor a pagar/)).toBeInTheDocument()
    expect(gets.some((g) => g.includes('/custom-reports/r1/preview'))).toBe(true)
  })
})

describe('lo que dice un reporte a la medida', () => {
  it('el resumen cuenta lo de ayer, el mes frente al anterior y las próximas salidas; sin ventas lo dice', () => {
    const v = customView(preview())
    expect(v.headline).toEqual({ title: 'Ayer: 2 ventas y 5 pasajeros', lines: ['En noviembre van 14 ventas y 34 pasajeros, +36 % frente a octubre a la misma fecha.', 'En los próximos 7 días hay 1 salida con 5 pasajeros de Parasail Cartagena.'] })
    expect(v.bestDay).toBe('2026-11-07')
    expect(v.single).toBe(true)
    expect(v.moneyLabel).toBeNull()
    expect(v.upcomingTotals).toMatchObject({ departures: 1, people: 5, from: '2026-11-09', to: '2026-11-15' })
    const none = customView(preview({ yesterday: { sales: 0, people: 0, value: null }, month: { sales: 0, people: 0, value: null }, prev: { ...preview().prev, people: 0, sales: 0 }, by_day: [], by_product: [], upcoming: [] }))
    expect(none.headline).toEqual({ title: 'Ayer no hubo ventas', lines: ['En noviembre todavía no hay ventas.', 'En los próximos 7 días no hay salidas vendidas por Parasail Cartagena.'] })
    expect(none.vsPrev).toBeNull()
    expect(none.bestDay).toBeNull()
  })

  it('una venta y un pasajero van en singular; por debajo del mes pasado lleva signo menos', () => {
    const v = customView(preview({ yesterday: { sales: 1, people: 1, value: null }, month: { sales: 1, people: 20, value: null } }))
    expect(v.headline.title).toBe('Ayer: 1 venta y 1 pasajero')
    expect(v.headline.lines[0]).toBe('En noviembre van 1 venta y 20 pasajeros, −20 % frente a octubre a la misma fecha.')
  })

  it('la ocupación solo existe dentro de las próximas salidas; los valores llevan el título de lo que son', () => {
    const noUp = customView(preview({ report: { ...preview().report, blocks: ['yesterday', 'occupancy'] } }))
    expect(noUp.has.occupancy).toBe(false)
    expect(noUp.headline.lines).toHaveLength(1)
    expect(customView(preview({ report: { ...preview().report, money: 'sale' } })).moneyLabel).toBe('Valor vendido')
    expect(customView(preview({ report: { ...preview().report, money: 'payout' } })).moneyLabel).toBe('Valor a pagar')
  })

  it('las salidas se agrupan por día, con el total de cada uno', () => {
    const v = customView(preview({
      report: { ...preview().report, products: [], blocks: ['upcoming', 'occupancy'] },
      upcoming: [
        { date: '2026-11-10', turn: '05:30', product: 'parasail', sales: 1, people: 3, partner_units: 2, capacity: 10, free: 5 },
        { date: '2026-11-10', turn: '16:00', product: 'otro', sales: 2, people: 4, partner_units: 0, capacity: null, free: null },
        { date: '2026-11-12', turn: '18:15', product: 'parasail', sales: 1, people: 2, partner_units: 1, capacity: 8, free: 5 },
      ],
    }))
    expect(v.upcoming.map((d) => [d.date, d.rows.length, d.people, d.partner])).toEqual([['2026-11-10', 2, 7, 2], ['2026-11-12', 1, 2, 1]])
    expect(v.upcomingTotals).toMatchObject({ departures: 3, people: 9, partner: 3 })
    expect(v.single).toBe(false)
  })

  it('nombra los productos y los días como se dicen', () => {
    expect(productsLabel([])).toBe('Todos los productos')
    expect(productsLabel(['parasail'])).toBe('Parasail')
    expect(productsLabel(['otro'])).toBe('Otros planes')
    expect(productsLabel(['otro', 'parasail'])).toBe('Todos los productos')
    expect(weekdaysLabel([1, 2, 3, 4, 5, 6, 7])).toBe('Todos los días')
    expect(weekdaysLabel([5, 1, 2, 4, 3])).toBe('De lunes a viernes')
    expect(weekdaysLabel([6, 7])).toBe('Sábados y domingos')
    expect(weekdaysLabel([1])).toBe('Solo los lunes')
    expect(weekdaysLabel([6])).toBe('Solo los sábados')
    expect(weekdaysLabel([1, 3, 5])).toBe('Lunes, miércoles y viernes')
  })
})
