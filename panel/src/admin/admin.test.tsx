import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pickDate } from '../test/pickDate'
import AdminApp from './AdminApp'
import { addDays, day, money, monthEnd, monthStart } from './format'
import { ERRORS } from './labels'
import { auditSummary } from './audit'
import { presetRange } from './context'

describe('formato', () => {
  it('pesos colombianos enteros', () => {
    expect(money(1250000)).toMatch(/1\.250\.000/)
    expect(money(0)).toMatch(/0/)
    expect(money(null)).toBe('—')
  })
  it('las fechas de actividad no se corren por zona horaria', () => {
    expect(day('2026-10-31')).toMatch(/31/)
    expect(day('2026-10-31')).toMatch(/oct/i)
    expect(day(null)).toBe('—')
  })
  it('límites de mes', () => {
    expect(monthStart('2026-10-17')).toBe('2026-10-01')
    expect(monthEnd('2026-02-10')).toBe('2026-02-28')
    expect(monthEnd('2028-02-10')).toBe('2028-02-29')
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
  })
  it('"mes pasado" cubre el mes completo anterior', () => {
    const r = presetRange('lastMonth')
    expect(r.from.endsWith('-01')).toBe(true)
    expect(r.to).toBe(monthEnd(r.from))
  })
})

describe('página propia del panel (/admin)', () => {
  const html = readFileSync('admin.html', 'utf8')
  it('tiene su propia tarjeta de vista previa con el nombre de la marca y no se indexa', () => {
    expect(html).toMatch(/og:title" content="Panel de reservas · Parasail Cartagena"/)
    expect(html).toMatch(/robots" content="noindex, nofollow"/)
    expect(html).toMatch(/rel="manifest" href="\/admin\.webmanifest"/)
    // Nada de la marca anterior.
    expect(html).not.toMatch(/Mr\. Crab|Xperiences|San Andrés/)
  })
  it('el viewport no usa viewport-fit=cover (en Chrome de iPhone dejaba la barra inferior flotando al recargar)', () => {
    expect(html).not.toMatch(/viewport-fit=cover/)
  })
  it('el manifiesto instala la app en /admin', () => {
    const m = JSON.parse(readFileSync('public/admin.webmanifest', 'utf8')) as { start_url: string; scope: string; name: string }
    expect(m).toMatchObject({ start_url: '/admin', scope: '/admin', name: expect.stringContaining('Parasail Cartagena') })
  })
  it('no carga la web pública ni analítica', () => {
    const entry = readFileSync('src/admin-main.tsx', 'utf8')
    expect(entry).not.toMatch(/initAnalytics|captureAttribution|from '\.\/App'/)
  })
})

describe('mensajes de error', () => {
  it('toda regla de negocio que lanza la base tiene un mensaje en español', () => {
    const dir = 'supabase/migrations'
    const codes = new Set<string>()
    for (const f of readdirSync(dir).filter((n) => n >= '202611')) {
      for (const m of readFileSync(`${dir}/${f}`, 'utf8').matchAll(/raise exception '([a-z][a-z0-9_]+)/g)) codes.add(m[1]!)
    }
    // Códigos internos que nunca llegan a una pantalla (triggers de solo lectura / unknown_report lo atiende la API)
    const internal = new Set(['audit_log_immutable', 'payments_immutable', 'payment_approved_immutable', 'payment_needs_verifier', 'unknown_report', 'invalid_basis', 'invalid_status', 'invalid_kind', 'invalid_role', 'not_found_or_already_cancelled', 'unknown_rpc', 'FALLÓ'])
    // Hospedaje y recogida: Parasail no los maneja. El panel ya no manda hotel (va vacío) ni usa el catálogo de hoteles, así que estas reglas no llegan a una pantalla.
    const noLodging = new Set(['hotel_required', 'invalid_check_out', 'invalid_lodging', 'invalid_lodging_name', 'lodging_exists'])
    const missing = [...codes].filter((c) => !internal.has(c) && !noLodging.has(c) && !(c in ERRORS))
    expect(missing).toEqual([])
  })
})

describe('auditoría legible', () => {
  it('muestra el antes y el después sin exponer datos personales', () => {
    const s = auditSummary({
      id: 1, at: '2026-10-01T10:00:00Z', actor_id: 'u', actor_role: 'admin', action: 'update', table_name: 'bookings', record_id: 'r',
      old_values: { discount_cop: 0, holder_phone: '[dato personal]' }, new_values: { discount_cop: 10000, holder_phone: '[dato personal]' }, reason: 'acuerdo',
    })
    expect(s.title).toBe('Reserva modificada')
    expect(s.changes.join(' ')).toMatch(/Descuento: .*0 → .*10\.000/)
    expect(s.changes.join(' ')).not.toMatch(/\+57|@/)
  })
})

describe('AdminApp', () => {
  let me: Record<string, unknown> | null
  beforeEach(() => {
    me = null
    window.location.hash = '#/admin'
    vi.stubGlobal('fetch', async (url: string, init: { method?: string } = {}) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return me ? new Response(JSON.stringify({ me }), { status: 200 }) : new Response('{"error":"unauthorized"}', { status: 401 })
      if (u.endsWith('auth/login') && init.method === 'POST') {
        me = { id: 'x', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
        return new Response(JSON.stringify({ me }), { status: 200 })
      }
      if (u.includes('ops-summary')) return new Response(JSON.stringify({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] }), { status: 200 })
      if (u.includes('ops-bookings')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 20 }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('sin sesión muestra el inicio de sesión y no la navegación', async () => {
    render(<AdminApp />)
    expect(await screen.findByRole('button', { name: 'Entrar' })).toBeInTheDocument()
    expect(screen.queryByText('Pagos')).not.toBeInTheDocument()
  })

  it('un asesor ve su menú en secciones (Resumen, Gestión comercial, Operaciones, Mi espacio), y NO lo del administrador', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Correo'), 'marcela@x.co')
    await user.type(screen.getByLabelText('Contraseña'), 'clave-larga-123')
    await user.click(screen.getByRole('button', { name: 'Entrar' }))
    await waitFor(() => expect(screen.getAllByText('Operaciones').length).toBeGreaterThan(0))
    const nav = screen.getAllByRole('navigation', { name: 'Principal' })[0]!
    // Menú plano: lo de todos los días es una opción directa. «Sin pagar (web)», Finanzas y Marketing son solo del administrador.
    expect(within(nav).getAllByRole('button').map((b) => b.textContent?.trim().replace(/\d+$/, ''))).toEqual([
      'Mis indicadores', 'Seguimiento de ventas', 'Prospectos', 'Conversaciones', 'Cotizaciones', 'Reservas', 'Agenda operativa', 'Metas', 'Clientes',
    ])
    expect(Array.from(nav.querySelectorAll('p')).map((p) => p.textContent)).toEqual(['Resumen', 'Gestión comercial', 'Operaciones', 'Mi espacio'])
    for (const hidden of ['Anuncios', 'Pagos', 'Cierres', 'Usuarios', 'Auditoría', 'Proveedores', 'Finanzas', 'Marketing', 'Configuración']) expect(screen.queryByRole('button', { name: new RegExp(`^${hidden}$`) })).not.toBeInTheDocument()
    await user.click(within(nav).getByRole('button', { name: /^Reservas/ }))
    const tabs = await screen.findByRole('navigation', { name: 'Secciones' })
    for (const tab of ['Reservas', 'Novedades']) expect(within(tabs).getByRole('button', { name: new RegExp(`^${tab}`) })).toBeInTheDocument()
    // Potenciales es una sola pantalla para el asesor: sin pestañas.
    await user.click(within(nav).getByRole('button', { name: /^Prospectos/ }))
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Secciones' })).not.toBeInTheDocument())
  })

  it('un administrador ve todo el menú', async () => {
    me = { id: 'a', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/operacion'
    // Las pantallas que no tienen respuesta propia en este grupo de pruebas reciben una lista vacía (no un objeto vacío, que no pueden pintar).
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string } = {}) => {
      if (String(url).includes('provider-summary')) return new Response('[]', { status: 200 })
      const r = await base(url, init as never)
      return (await r.clone().text()) === '{}' ? new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 25 }), { status: 200 }) : r
    })
    render(<AdminApp />)
    const nav = (await screen.findAllByRole('navigation', { name: 'Principal' }))[0]!
    // Menú plano en tres secciones, como un CRM: lo de todos los días es una opción directa; lo que se abre menos va agrupado en pestañas.
    const options = ['Indicadores del negocio', 'Seguimiento de ventas', 'Prospectos', 'Conversaciones', 'Cotizaciones', 'Reservas', 'Agenda operativa', 'Finanzas', 'Reportes', 'Clientes y marketing', 'Configuración']
    await waitFor(() => expect(within(nav).getAllByRole('button').map((b) => b.textContent?.trim().replace(/\d+$/, ''))).toEqual(options))
    const order = Array.from(nav.querySelectorAll('p, button')).map((el) => el.textContent?.trim().replace(/\d+$/, ''))
    // Secciones con su título (Configuración no lo repite: la opción ya lo dice).
    expect(order).toEqual(['Resumen', ...options.slice(0, 1), 'Gestión comercial', ...options.slice(1, 5), 'Operaciones', ...options.slice(5, 7), 'Administración', ...options.slice(7)])
    // Buscar está a la vista, arriba del menú, y no se repite en el encabezado del computador.
    expect(screen.getByRole('button', { name: /Buscar reserva, cotización/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Buscar (Ctrl K)' }).className).toContain('lg:hidden')
    // Abajo, el perfil: nombre, rol y cerrar sesión. El menú se puede contraer (solo iconos).
    expect(screen.getAllByText('Jaider').length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Cerrar sesión' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Contraer menú' })).toBeInTheDocument()
    const user = userEvent.setup()
    const tabsOf = async (group: string) => {
      await user.click(within(nav).getByRole('button', { name: new RegExp(`^${group}`) }))
      return within(await screen.findByRole('navigation', { name: 'Secciones' }))
    }
    const expectTabs = async (group: string, labels: string[]) => {
      const tabs = await tabsOf(group)
      // Nombre completo (seguido, si acaso, del contador de pendientes): «Usuarios» no debe confundirse con otra pestaña que empiece igual.
      for (const l of labels) expect(tabs.getByRole('button', { name: new RegExp(`^${l}(\\s\\d|$)`) })).toBeInTheDocument()
    }
    // Los clientes por contactar: potenciales y las reservas web sin pagar.
    await expectTabs('Prospectos', ['Potenciales', 'Sin pagar \\(web\\)'])
    await expectTabs('Reservas', ['Todas', 'Novedades'])
    await expectTabs('Agenda operativa', ['Agenda del día', 'Cupos', 'Ventas de aliados'])
    await expectTabs('Reportes', ['Reportes', 'Embudo y asesores', 'Metas'])
    // Finanzas: Pagos (donde se verifican las transferencias), lo cobrado en línea, cierres y proveedores.
    await expectTabs('Finanzas', ['Pagos', 'En línea', 'Cierres de caja', 'Proveedores'])
    await expectTabs('Clientes y marketing', ['Clientes', 'Anuncios', 'Campañas', 'Postventa', 'Referidos'])
    // Lo que se arma una vez y se toca poco (incluidos los mensajes automáticos de WhatsApp y el catálogo de productos) va en Configuración.
    // Sin transporte ni hoteles: Parasail Cartagena no los maneja.
    await expectTabs('Configuración', ['Equipo', 'Aliados', 'Productos', 'WhatsApp', 'Asistente IA', 'Auditoría'])
    for (const gone of ['Transporte', 'Hoteles']) expect(screen.queryByRole('button', { name: new RegExp(`^${gone}`) })).not.toBeInTheDocument()
    // Cotizaciones es una sola pantalla: «Nueva venta» no se repite como pestaña (está en el botón «Crear» del encabezado).
    await user.click(within(nav).getByRole('button', { name: /^Cotizaciones/ }))
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Secciones' })).not.toBeInTheDocument())
  })

  it('una dirección de administrador abierta por un asesor se corrige a su pantalla de inicio', async () => {
    me = { id: 'b', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/pagos'
    render(<AdminApp />)
    // El asesor entra a su Resumen.
    await waitFor(() => expect(window.location.hash).toBe('#/admin/inicio'))
  })

  it('un asesor registra una venta: elige el producto del catálogo, el horario fijo y la fecha de la venta; el valor se propone con el precio por persona', async () => {
    me = { id: 'b', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/nueva-venta'
    const sent: Record<string, unknown>[] = []
    const base = globalThis.fetch
    const prod = { id: '11111111-1111-1111-1111-111111111111', name: 'Parasail', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'parasail', active: true }
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (String(url).includes('sale-products')) return new Response(JSON.stringify({ rows: [prod], total: 1, page: 1, size: 100 }), { status: 200 })
      if (String(url).endsWith('rpc/sale_plan_names')) return new Response(JSON.stringify({ ok: true, result: { plans: [] } }), { status: 200 })
      if (String(url).endsWith('rpc/create_manual_sale')) {
        sent.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, result: 'sale-1' }), { status: 200 })
      }
      return base(url, init)
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText('Nombre'), 'Ana')
    await user.type(screen.getByLabelText('Apellido'), 'Pérez')
    await user.type(screen.getByLabelText(/Número de celular/), '3001234567')
    await user.selectOptions(await screen.findByLabelText(/^Producto$/), prod.id)
    await user.selectOptions(screen.getByLabelText('Horario'), '17:00')
    pickDate(screen.getByLabelText('Fecha de la actividad'), '2030-01-15')
    pickDate(screen.getByLabelText('Fecha de la venta'), '2026-10-01')
    await user.click(screen.getByRole('button', { name: 'Más adultos' }))
    expect(screen.getByLabelText(/Precio por persona/)).toHaveValue('130.000')
    await user.type(screen.getByLabelText(/Descuento/), '20000')
    await user.type(screen.getByLabelText(/Abonó/), '100000')
    await user.click(screen.getByRole('radio', { name: 'El proveedor' }))
    expect(screen.getByText('Valor de la venta').nextElementSibling).toHaveTextContent('240.000')
    // «Por cobrar» al lado del abono y en «Revisa antes de guardar», con el botón que dice el valor.
    expect(screen.getAllByText(/140\.000/)).toHaveLength(2)
    expect(screen.getByRole('region', { name: 'Revisa antes de guardar' })).toHaveTextContent(/Ana Pérez.*Parasail · 2 adultos/)
    // Sin hospedaje ni recogida: el formulario ya no los pide.
    expect(screen.queryByLabelText(/Hotel o alojamiento/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Guardar venta · \$\s?240\.000$/ }))
    expect(await screen.findByText('Venta registrada')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ p_channel: 'whatsapp', p_first_name: 'Ana', p_last_name: 'Pérez', p_phone: '3001234567', p_product: prod.id, p_plan: null, p_date: '2030-01-15', p_start_time: '17:00', p_sale_date: '2026-10-01', p_pax: 2, p_adults: 2, p_children: 0, p_total: 260000, p_discount: 20000, p_deposit: 100000, p_method: 'transferencia', p_received_by: 'provider', p_hotel: null })
  }, 15_000) // flujo largo de escritura: con la máquina cargada pasa de los 5 s por defecto

  it('un administrador ve Productos en el menú y puede crear uno con horarios', async () => {
    me = { id: 'a', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/productos'
    const sent: Record<string, unknown>[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (String(url).includes('sale-products')) return new Response(JSON.stringify({ rows: [{ id: 'p1', name: 'Parasail', price_cop: 130000, duration_min: 60, times: ['05:00', '17:00'], experience_id: 'parasail', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      if (String(url).includes('product-provider-net')) return new Response(JSON.stringify({ rows: [{ product_id: 'p1', provider_id: 'v1', kind: 'fixed_per_pax', amount_cop: 60000 }], total: 1, page: 1, size: 200 }), { status: 200 })
      if (String(url).includes('/providers')) return new Response(JSON.stringify({ rows: [{ id: 'v1', name: 'Marine Parasail', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      if (String(url).endsWith('rpc/admin_save_product') || String(url).endsWith('rpc/admin_set_product_provider_net')) {
        sent.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, result: 'p2' }), { status: 200 })
      }
      return base(url, init)
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/5:00 p\. m\./)).toBeInTheDocument()
    // El valor neto del proveedor y el margen se ven en la tarjeta del producto; es el que usan las ventas de la web del parasail.
    expect(await screen.findByText('Marine Parasail')).toBeInTheDocument()
    expect(screen.getByText('Valor de la web')).toBeInTheDocument()
    expect(screen.getAllByText(/margen/).length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: /^Nuevo producto$/ }))
    await user.type(await screen.findByLabelText('Nombre'), 'Tour Islas del Rosario')
    await user.type(screen.getByLabelText(/Precio por persona/), '350000')
    await user.click(screen.getByRole('button', { name: /Agregar horario/ }))
    await user.type(screen.getByLabelText('Horario 1'), '06:00')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent[0]).toMatchObject({ p_id: null, p_name: 'Tour Islas del Rosario', p_price: 350000, p_times: ['06:00'], p_active: true, p_experience: null }))
    expect(sent).toHaveLength(1) // sin proveedor elegido no se toca el valor neto
  })

  it('el administrador pone el proveedor y el valor neto de un producto y ve el margen', async () => {
    me = { id: 'a', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/productos'
    const sent: { url: string; body: Record<string, unknown> }[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (String(url).includes('sale-products')) return new Response(JSON.stringify({ rows: [{ id: 'p1', name: 'Tour Cabo', price_cop: 350000, duration_min: null, times: [], experience_id: null, active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      if (String(url).includes('product-provider-net')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 200 }), { status: 200 })
      if (String(url).includes('/providers')) return new Response(JSON.stringify({ rows: [{ id: 'v1', name: 'Tours Guajira', active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      if (String(url).includes('/rpc/')) {
        sent.push({ url: String(url), body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
        return new Response(JSON.stringify({ ok: true, result: 'p1' }), { status: 200 })
      }
      return base(url, init)
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('Sin valor neto')).toBeInTheDocument()
    expect(screen.queryByText('Valor de la web')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Editar/ }))
    await user.selectOptions(await screen.findByLabelText('Proveedor'), 'v1')
    await user.type(screen.getByLabelText('Valor neto (COP)'), '200000')
    expect(screen.getByText(/Margen: .*150\.000 por persona \(43 %\)/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent.find((s) => s.url.endsWith('rpc/admin_set_product_provider_net'))?.body).toEqual({ p_id: 'p1', p_provider: 'v1', p_kind: 'fixed_per_pax', p_amount: 200000 }))
  })

  it('el administrador limita «Todo en la actividad» de un producto (si se permite y hasta cuántas personas)', async () => {
    me = { id: 'a', role: 'admin', full_name: 'Jaider', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/productos'
    const sent: { url: string; body: Record<string, unknown> }[] = []
    const base = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (String(url).includes('sale-products')) return new Response(JSON.stringify({ rows: [{ id: 'p1', name: 'Tour Cabo', price_cop: 350000, duration_min: null, times: [], experience_id: null, active: true }], total: 1, page: 1, size: 100 }), { status: 200 })
      if (String(url).includes('product-provider-net') || String(url).includes('product-onsite-rules')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 200 }), { status: 200 })
      if (String(url).includes('/providers')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
      if (String(url).includes('/rpc/')) {
        sent.push({ url: String(url), body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
        return new Response(JSON.stringify({ ok: true, result: 'p1' }), { status: 200 })
      }
      return base(url, init)
    })
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    const allow = await screen.findByLabelText(/Se puede reservar sin pagar/)
    expect(allow).toBeChecked()
    await user.type(screen.getByLabelText('Máximo de personas sin pagar'), '6')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent.find((s) => s.url.endsWith('rpc/admin_set_product_onsite'))?.body).toEqual({ p_id: 'p1', p_allowed: true, p_max_pax: 6 }))
    // Sin cambios no se toca (cada cambio queda en la auditoría).
    expect(sent.some((s) => s.url.endsWith('rpc/admin_set_product_provider_net'))).toBe(false)
  })

  it('el formulario no deja guardar si el abono supera el valor', async () => {
    me = { id: 'b', role: 'advisor', full_name: 'Marcela', provider_id: null, provider_name: null }
    window.location.hash = '#/admin/nueva-venta'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.type(await screen.findByLabelText(/Precio por persona/), '100000')
    await user.type(screen.getByLabelText(/Abonó/), '200000')
    expect(screen.getByText('El abono supera el valor')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Guardar venta/ })).toBeDisabled()
  })
})
