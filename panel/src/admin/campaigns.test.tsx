import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import type { CampaignRow, ContactsResponse, Overview, TemplateView } from './campaigns/types'

/* «Comunicación → Campañas»: el menú, el historial, la carga de contactos (Excel/CSV → columnas → lotes), el constructor (plantilla de
 * Marketing, variables, vista previa, prueba y envío con confirmación), el detalle y los ajustes. La API va simulada. */

const NOW = '2026-11-11T15:00:00Z'
const settings = { enabled: false, daily_cap: 300, monthly_cap: 10000, per_minute: 30, from_hour: 9, to_hour: 19, weekdays: [1, 2, 3, 4, 5, 6], min_days_between: 7 }
const campaign = (over: Partial<CampaignRow> = {}): CampaignRow => ({
  id: '0f0e0d0c-0b0a-4908-8706-050403020100', name: 'Llegadas de diciembre', status: 'sending', template_id: 'tn_mkt', template_name: 'llegada_san_andres', template_category: 'marketing',
  template_body: 'Hola, {{1}}. Tu llegada es el {{2}}.', mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'arrival_short' }], filters: {}, summary: { matched: 120, excluded: { no_consent: 20 } },
  total: 100, paused_reason: null, created_at: NOW, started_at: NOW, finished_at: null, last_synced_at: null,
  stats: { total: 100, pending: 40, sent: 60, delivered: 50, read: 30, failed: 2, unknown: 1, cancelled: 0, replied: 5, clicked: 3, errors: { contact_not_available: 2 } },
  ...over,
})
const templates: TemplateView[] = [
  { id: 'tn_mkt', name: 'llegada_san_andres', status: 'approved', category: 'marketing', group: 'marketing', blocker: null, body: 'Hola, {{1}}. Tenemos registrada tu llegada para el {{2}}, viajando desde {{3}}.', positions: { body: 3, buttons: 0, total: 3 }, variables: [{ position: 1, display_name: 'nombre' }, { position: 2, display_name: 'fecha de llegada' }, { position: 3, display_name: 'ciudad' }], buttons: [], header: null },
  { id: 'tn_util', name: 'seguimiento_llegada_san_andres', status: 'approved', category: 'utility', group: 'utility', blocker: null, body: '¡Hola, {{1}}! Tenemos registrada tu llegada para el {{2}}, viajando desde {{3}}.', positions: { body: 3, buttons: 0, total: 3 }, variables: [], buttons: [], header: 'image' },
  { id: 'tn_otp', name: 'codigo_acceso', status: 'approved', category: 'authentication', group: 'authentication', blocker: 'Es de Autenticación: no sirve para campañas', body: 'Tu código es {{1}}', positions: { body: 1, buttons: 0, total: 1 }, variables: [], buttons: [], header: null },
]
const facets = { total: 3, consent: { yes: 2, unknown: 1 }, optouts: 1, cities: [{ key: 'bogota', label: 'Bogotá', n: 2 }, { key: 'cali', label: 'Cali', n: 1 }], types: [], statuses: [], tags: [{ label: 'vip', n: 1 }], imports: [{ id: 'i1', file_name: 'feria.xlsx', created_at: NOW, n: 3 }], extra: ['Hotel'] }

let overview: Overview
let contacts: ContactsResponse
let sent: { path: string; body: Record<string, unknown> }[]
let postReply: (path: string, body: Record<string, unknown>) => Response | null

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  overview = { campaigns: [campaign()], settings: { ...settings }, usage: { today: 12, month: 2400, month_delivered: 2300, day: '2026-11-11' }, ready: { superchat: true, site: true, cron: true, hook: { connected: false, since: null } } }
  contacts = { rows: [{ id: 'k1', phone: '+573001110001', name: 'Ana Pérez', city: 'Bogotá', arrival_date: '2026-11-20', departure_date: null, client_type: 'Familia', contact_status: '', notes: '', tags: ['vip'], extra: {}, consent: 'yes', consent_source: 'feria', import_id: 'i1', last_campaign_at: null, created_at: NOW, opted_out: false }], total: 1, page: 1, size: 50, facets }
  sent = []
  postReply = () => null
  window.location.hash = '#/admin/campanas'
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return json({ me: { id: 'a', role: 'admin', full_name: 'Administrador Prueba', provider_id: null, provider_name: null } })
    const path = u.split('/api/admin/')[1]!.split('?')[0]!
    if (init.method === 'POST') {
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      sent.push({ path, body })
      return postReply(path, body) ?? json({ ok: true })
    }
    if (path === 'campaigns') return json(overview)
    if (path.startsWith('campaigns/')) return json({ campaign: campaign(), sales: { sales: 4, net: 1200000 }, recipients: { rows: [{ id: 'r1', phone: '+573001110001', name: 'Ana Pérez', variables: [], status: 'read', attempts: 1, error_type: null, error_detail: null, sent_at: NOW, delivered_at: NOW, read_at: NOW, failed_at: null, replied_at: NOW, clicked_at: null }], total: 1, page: 1, size: 50 } })
    if (path === 'campaign-templates') return json({ templates: u.includes('id=') ? templates.filter((t) => u.includes(`id=${t.id}`)) : templates })
    if (path === 'campaign-contacts') return json(contacts)
    if (path === 'campaign-optouts') return json({ rows: [{ phone: '+573009998877', source: 'reply', note: 'Respondió: «BAJA»', created_at: NOW }] })
    return json({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

const section = (name: string) => within(screen.getByRole('navigation', { name: 'Secciones de Campañas' })).getByRole('link', { name: new RegExp(name) })

describe('Comunicación → Campañas', () => {
  it('va en el menú, dentro de «Clientes y marketing», y muestra la cuota del mes con el interruptor', async () => {
    render(<AdminApp />)
    const nav = (await screen.findAllByRole('navigation', { name: 'Principal' }))[0]!
    expect(within(nav).getByRole('button', { name: 'Clientes y marketing' })).toHaveAttribute('aria-current', 'page')
    expect(within(screen.getByRole('navigation', { name: 'Secciones' })).getByRole('button', { name: 'Campañas' })).toHaveAttribute('aria-current', 'page')
    const quota = await screen.findByRole('region', { name: 'Cuota de mensajes' })
    expect(quota).toHaveTextContent('2.400 de 10.000')
    expect(quota).toHaveTextContent('Envío apagado')
    expect(within(quota).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '24')
    expect(section('Campañas')).toHaveAttribute('aria-current', 'page')
  })

  it('el historial muestra cada campaña con su avance y lleva al detalle', async () => {
    render(<AdminApp />)
    const list = await screen.findByRole('list', { name: 'Campañas' })
    const card = within(list).getByRole('link', { name: /Llegadas de diciembre/ })
    expect(card).toHaveAttribute('href', '#/admin/campanas/0f0e0d0c-0b0a-4908-8706-050403020100')
    expect(card).toHaveTextContent('Enviando')
    expect(within(card).getByRole('img')).toHaveAccessibleName(/30 leídos, 20 entregados, 10 enviados, 3 con problema/)
  })

  it('el detalle trae resultados, ventas y deja pausar', async () => {
    window.location.hash = '#/admin/campanas/0f0e0d0c-0b0a-4908-8706-050403020100'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('Ventas después del envío')).toBeInTheDocument()
    expect(screen.getByText(/1\.200\.000\s+vendidos/)).toBeInTheDocument()
    expect(screen.getByText('El número no tiene WhatsApp o no está disponible')).toBeInTheDocument()
    expect(screen.getByText('Sin autorización registrada')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pausar' }))
    await waitFor(() => expect(sent.map((s) => s.path)).toContain('campaigns/0f0e0d0c-0b0a-4908-8706-050403020100/pause'))
    // Cancelar pide confirmación.
    await user.click(screen.getByRole('button', { name: 'Cancelar campaña' }))
    expect(await screen.findByRole('dialog', { name: 'Cancelar la campaña' })).toBeInTheDocument()
  })

  it('en una campaña en curso se puede cambiar el ID de la plantilla', async () => {
    window.location.hash = '#/admin/campanas/0f0e0d0c-0b0a-4908-8706-050403020100'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Cambiar plantilla' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cambiar la plantilla' })
    expect(dialog).toHaveTextContent('2 comodines')
    const field = within(dialog).getByLabelText('ID de la plantilla en Superchat')
    expect(field).toHaveValue('tn_mkt')
    expect(within(dialog).getByRole('button', { name: 'Guardar' })).toBeDisabled()
    await user.clear(field)
    await user.type(field, 'tn_nueva_mkt')
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent).toContainEqual({ path: '0f0e0d0c-0b0a-4908-8706-050403020100'.replace(/^/, 'campaigns/') + '/template', body: { template_id: 'tn_nueva_mkt' } }))
  })

  it('en una campaña en curso se puede cambiar cómo salen los mensajes que faltan', async () => {
    window.location.hash = '#/admin/campanas/0f0e0d0c-0b0a-4908-8706-050403020100'
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText('Lo más rápido posible')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cambiar ritmo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cambiar el ritmo' })
    expect(dialog).toHaveTextContent('40 mensajes que faltan')
    await user.click(within(dialog).getByRole('radio', { name: /Repartidos en un tiempo/ }))
    await user.click(within(dialog).getByRole('button', { name: '4 h' }))
    await user.click(within(dialog).getByRole('button', { name: 'Programar' }))
    const when = within(dialog).getByLabelText('Fecha y hora de inicio (Colombia)')
    // Borrar el campo no lo oculta (se conserva la hora anterior); se escribe la nueva.
    fireEvent.change(when, { target: { value: '' } })
    expect(within(dialog).getByLabelText('Fecha y hora de inicio (Colombia)')).toBeInTheDocument()
    // Dentro de dos días a las 9:00 a. m. de Colombia (más de 60 días adelante no se acepta).
    const day = new Date(Date.now() + 2 * 86_400_000 - 5 * 3_600_000).toISOString().slice(0, 10)
    fireEvent.change(when, { target: { value: `${day}T09:00` } })
    await user.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent.find((s) => s.path.endsWith('/pace'))?.body).toEqual({ pace: { mode: 'spread', minutes: 240, batchSize: null, batchEvery: null, startAt: `${day}T14:00:00.000Z` } }))
  })

  it('carga un CSV: reconoce las columnas, cuenta lo que no entra y envía por lotes', async () => {
    window.location.hash = '#/admin/campanas/contactos'
    postReply = (path) => (path === 'campaign-contacts/import' ? json({ import_id: 'i9', created: 2, updated: 0, rejected: 0 }) : null)
    const user = userEvent.setup()
    render(<AdminApp />)
    const input = await screen.findByLabelText('Archivo de contactos')
    const csv = 'Nombre del cliente;Número de WhatsApp;Ciudad de origen;Fecha de llegada;Hotel\nAna Pérez;300 111 0001;Bogotá;20/12/2026;Decameron\nLuis;3001110002;Cali;21/12/2026;\nSin número;;Cali;;\nAna repetida;3001110001;;;\n'
    await user.upload(input, new File([csv], 'feria.csv', { type: 'text/csv' }))
    expect(await screen.findByText(/4 filas/)).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Campo de la columna Número de WhatsApp' })).toHaveValue('phone')
    expect(screen.getByRole('combobox', { name: 'Campo de la columna Hotel' })).toHaveValue('extra')
    await user.type(screen.getByLabelText(/Etiquetas para toda la carga/), 'feria-2026')
    await user.click(screen.getByRole('button', { name: 'Cargar 2 contactos' }))
    await waitFor(() => expect(sent.some((s) => s.path === 'campaign-contacts/import')).toBe(true))
    const first = sent.find((s) => s.path === 'campaign-contacts/import')!.body
    expect(first).toMatchObject({ file_name: 'feria.csv', rows_total: 4, skipped: 2, tags: ['feria-2026'], consent: 'unknown' })
    expect((first.rows as Record<string, unknown>[]).map((r) => r.phone)).toEqual(['+573001110001', '+573001110002'])
    expect((first.rows as Record<string, unknown>[])[0]).toMatchObject({ city_key: 'bogota', arrival_date: '2026-12-20', extra: { Hotel: 'Decameron' } })
    expect(await screen.findByText(/2 contactos nuevos/)).toBeInTheDocument()
  })

  it('«todos autorizaron» exige decir dónde', async () => {
    window.location.hash = '#/admin/campanas/contactos'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.upload(await screen.findByLabelText('Archivo de contactos'), new File(['WhatsApp\n3001110001\n'], 'base.csv', { type: 'text/csv' }))
    await user.click(await screen.findByLabelText('Todos autorizaron'))
    expect(screen.getByRole('button', { name: 'Cargar 1 contactos' })).toBeDisabled()
    await user.type(screen.getByLabelText('Dónde autorizaron'), 'Formulario de la web')
    expect(screen.getByRole('button', { name: 'Cargar 1 contactos' })).toBeEnabled()
  })

  it('constructor: plantillas de Marketing o Utilidad, variables sugeridas, vista previa, prueba y envío confirmado', async () => {
    window.location.hash = '#/admin/campanas/nueva'
    postReply = (path) => {
      if (path === 'campaigns/preview') {
        return json({
          matched: 3, eligible: 2, excluded: { no_consent: 1 },
          samples: [{ id: 'k1', name: 'Ana Pérez', phone: '+573001110001', values: ['Ana', '20 de noviembre', 'Bogotá'], text: 'Hola, Ana. Tenemos registrada tu llegada para el 20 de noviembre, viajando desde Bogotá.' }],
          usage: overview.usage, settings, template: { id: 'tn_mkt', name: 'llegada_san_andres', category: 'marketing' }, estimate: { monthLeft: 7600, days: 1, overMonth: false },
        })
      }
      if (path === 'campaigns/test') return json({ ok: true, text: 'Hola', reason: null })
      if (path === 'campaigns') return json({ id: '0f0e0d0c-0b0a-4908-8706-050403020100', enabled: false })
      return null
    }
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/El envío está/)).toBeInTheDocument()
    // Una plantilla por su ID: si es de Autenticación, lo dice y no se usa.
    await user.type(screen.getByLabelText(/Usa su ID de Superchat/), 'tn_otp')
    await user.click(screen.getByRole('button', { name: 'Usar este ID' }))
    expect(await screen.findByText(/«codigo_acceso» no sirve para campañas/)).toBeInTheDocument()
    // Lista compacta con filtro por categoría y buscador. La de Autenticación no está: queda aparte, plegada, con su motivo.
    const options = screen.getByRole('list', { name: 'Plantillas disponibles' })
    expect(within(options).queryByText('codigo_acceso')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Utilidad/ }))
    expect(within(screen.getByRole('list', { name: 'Plantillas disponibles' })).getAllByRole('button').map((b) => b.querySelector('b')?.textContent)).toEqual(['seguimiento_llegada_san_andres'])
    // La de Utilidad sí se puede elegir: la lista se pliega, queda la elegida con su texto y un aviso.
    await user.click(screen.getByRole('button', { name: /seguimiento_llegada_san_andres/ }))
    expect(screen.queryByRole('list', { name: 'Plantillas disponibles' })).not.toBeInTheDocument()
    expect(screen.getByText(/Es de Utilidad: úsala solo para mensajes informativos/)).toBeInTheDocument()
    // «Cambiar plantilla» vuelve a abrir la lista; el buscador encuentra por nombre.
    await user.click(screen.getByRole('button', { name: 'Cambiar plantilla' }))
    await user.click(screen.getByRole('button', { name: /^Todas/ }))
    await user.type(screen.getByLabelText('Buscar plantilla'), 'llegada_san')
    await user.click(screen.getByRole('button', { name: 'Bogotá 2' }))
    await user.click(within(screen.getByRole('list', { name: 'Plantillas disponibles' })).getByRole('button', { name: /^llegada_san_andres/ }))
    // Las variables se proponen por su nombre en Superchat.
    expect(screen.getByLabelText(/\{\{1\}\} · nombre/)).toHaveValue('first_name')
    expect(screen.getByLabelText(/\{\{2\}\} · fecha de llegada/)).toHaveValue('arrival_short')
    expect(screen.getByLabelText(/\{\{3\}\} · ciudad/)).toHaveValue('city')
    await user.click(screen.getByRole('button', { name: 'Calcular vista previa' }))
    expect(await screen.findByText('Recibirán el mensaje')).toBeInTheDocument()
    expect(screen.getByText('Hola, Ana. Tenemos registrada tu llegada para el 20 de noviembre, viajando desde Bogotá.')).toBeInTheDocument()
    expect(screen.getByText('Sin autorización registrada')).toBeInTheDocument()
    const previewBody = sent.find((s) => s.path === 'campaigns/preview')!.body
    expect(previewBody).toMatchObject({ template_id: 'tn_mkt', filters: { cities: ['bogota'], consent: 'yes', excludeBuyers: true } })

    await user.type(screen.getByLabelText(/Tu WhatsApp/), '3005556677')
    await user.click(screen.getByRole('button', { name: 'Enviar prueba' }))
    expect(await screen.findByText(/aceptó la prueba/)).toBeInTheDocument()
    expect(sent.find((s) => s.path === 'campaigns/test')!.body).toMatchObject({ phone: '3005556677', contact_id: 'k1' })

    // Cómo salen: de entrada, repartidos en 2 horas (nunca todos de una). Se cambia a tandas de 50 cada 15 minutos.
    const pace = screen.getByRole('radiogroup', { name: 'Cómo salen los mensajes' })
    expect(within(pace).getByRole('radio', { name: /Repartidos en un tiempo/ })).toBeChecked()
    expect(screen.getByRole('button', { name: '2 h' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/Siempre salen uno a uno/)).toBeInTheDocument()
    await user.click(within(pace).getByRole('radio', { name: /Por tandas/ }))
    expect(screen.getByLabelText('Mensajes por tanda')).toHaveValue(50)
    expect(screen.getByRole('button', { name: '15 min' })).toHaveAttribute('aria-pressed', 'true')
    await user.type(screen.getByLabelText('Nombre de la campaña'), 'Llegadas Bogotá')
    await user.click(screen.getByRole('button', { name: 'Enviar campaña a 2' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirmar el envío' })
    expect(within(dialog).getByRole('button', { name: 'Sí, enviar' })).toBeDisabled()
    await user.click(within(dialog).getByRole('checkbox'))
    await user.click(within(dialog).getByRole('button', { name: 'Sí, enviar' }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/campanas/0f0e0d0c-0b0a-4908-8706-050403020100'))
    expect(sent.find((s) => s.path === 'campaigns')!.body).toMatchObject({ name: 'Llegadas Bogotá', expected: 2, template_id: 'tn_mkt', pace: { mode: 'batches', batchSize: 50, batchEvery: 15, startAt: null } })
  })

  it('ajustes: crea el buzón «Parasail Cartagena Campañas» y luego mueve ahí las conversaciones ya enviadas', async () => {
    window.location.hash = '#/admin/campanas/ajustes'
    postReply = (path) => {
      if (path === 'campaign-settings/inbox') {
        overview = { ...overview, settings: { ...overview.settings!, inbox_id: 'ib_camp1', inbox_name: 'Parasail Cartagena Campañas' } }
        return json({ ok: true, created: true, inbox: { id: 'ib_camp1', name: 'Parasail Cartagena Campañas' } })
      }
      if (path === 'campaign-settings/inbox-move') return json({ total: 5, moved: 5, failed: 0, left: 0 })
      return null
    }
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /Crear buzón «Parasail Cartagena Campañas»/ }))
    expect(sent.find((s) => s.path === 'campaign-settings/inbox')!.body).toEqual({ name: 'Parasail Cartagena Campañas' })
    expect(await screen.findByText('Conectado')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Mover conversaciones/ }))
    expect(await screen.findByText('Movidas 5 de 5 conversaciones.')).toBeInTheDocument()
  })

  it('ajustes: usa un buzón y una etiqueta que ya existen, por su ID', async () => {
    window.location.hash = '#/admin/campanas/ajustes'
    postReply = (path) => {
      if (path === 'campaign-settings/inbox') {
        overview = { ...overview, settings: { ...overview.settings!, inbox_id: 'ib_y6e', inbox_name: 'Parasail Cartagena Campañas', label_id: 'la_Lyo' } }
        return json({ ok: true, created: false, inbox: { id: 'ib_y6e', name: 'Parasail Cartagena Campañas' } })
      }
      return null
    }
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByText(/Usar su ID/))
    const save = screen.getByRole('button', { name: 'Guardar buzón' })
    await user.type(screen.getByLabelText('ID del buzón'), 'mal')
    expect(save).toBeDisabled()
    await user.clear(screen.getByLabelText('ID del buzón'))
    await user.type(screen.getByLabelText('ID del buzón'), ' ib_y6e ')
    await user.type(screen.getByLabelText('ID de la etiqueta (opcional)'), 'la_Lyo')
    await user.click(save)
    expect(sent.find((s) => s.path === 'campaign-settings/inbox')!.body).toEqual({ inbox_id: 'ib_y6e', label_id: 'la_Lyo' })
    expect(await screen.findByText('la_Lyo')).toBeInTheDocument()
  })

  it('ajustes: enciende el envío y guarda topes y horario', async () => {
    window.location.hash = '#/admin/campanas/ajustes'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('switch', { name: 'Envío de campañas' }))
    await waitFor(() => expect(sent).toContainEqual({ path: 'campaign-settings', body: { enabled: true } }))
    const daily = screen.getByLabelText('Tope al día')
    await user.clear(daily)
    await user.type(daily, '400')
    await user.click(screen.getByRole('button', { name: 'Dom' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: 'campaign-settings', body: { daily_cap: 400, weekdays: [1, 2, 3, 4, 5, 6, 7] } }))
    await user.click(screen.getByRole('button', { name: 'Conectar avisos' }))
    await waitFor(() => expect(sent.at(-1)!.path).toBe('campaign-settings/connect'))
  })
})
