import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'

/** Campañas → Automática: la venta cruzada automática (apagada por defecto), su vista previa de hoy y «Armar la de hoy ahora». */

const TEMPLATE = {
  id: 'tn_cruzada', name: 'otra_experiencia', status: 'approved', category: 'marketing', group: 'marketing', blocker: null,
  body: 'Hola {{1}}, ¿qué tal tu {{2}}? Aún te queda isla.', positions: { body: 2, buttons: 0, total: 2 },
  variables: [{ position: 1, display_name: 'nombre' }, { position: 2, display_name: 'experiencia' }], buttons: [], header: null,
}
const REBUY_TEMPLATE = {
  ...TEMPLATE, id: 'tn_vuelve', name: 'te_extranamos',
  body: 'Hola {{1}}, hace un año viniste en {{2}} a la {{3}}. Tu código: {{4}}', positions: { body: 4, buttons: 0, total: 4 },
  variables: [{ position: 1, display_name: 'nombre' }, { position: 2, display_name: 'mes' }, { position: 3, display_name: 'experiencia' }, { position: 4, display_name: 'codigo' }],
}
const BASE = {
  enabled: false, template_id: null, template_name: '', mapping: [], send_hour: 10, days_after: 1, consent: 'yes', last_run_on: null, last_result: null, updated_at: '2026-11-18T10:00:00Z',
}

let settings: Record<string, unknown>
/** Recompra (Paso 9): sus ajustes y si Referidos está encendido. */
let rebuy: Record<string, unknown>
let referralsOn: boolean
let sendingEnabled: boolean
let posts: { path: string; body: Record<string, unknown> }[]
beforeEach(() => {
  settings = { ...BASE }
  rebuy = { ...BASE, days_after: undefined, lead_days: 45 }
  referralsOn = true
  sendingEnabled = false
  posts = []
  window.location.hash = '#/admin/campanas/automatica'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'a', role: 'admin', full_name: 'Administrador', provider_id: null, provider_name: null } })
    const path = u.split('/api/admin/')[1]!.split('?')[0]!
    if (init.method === 'POST') {
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      posts.push({ path, body })
      if (path === 'auto-cross-sell') {
        settings = { ...settings, ...body, template_name: 'otra_experiencia', updated_at: new Date().toISOString() }
        return ok({ settings })
      }
      if (path === 'auto-cross-sell/preview') return ok({ candidates: 3, eligible: 2, excluded: { no_consent: 1 }, samples: [{ name: 'Eva Ruiz', phone: '+573200000001', text: 'Hola Eva, ¿qué tal tu Cabalgata? Aún te queda isla.' }] })
      if (path === 'auto-cross-sell/run') return ok({ day: '2026-11-19', candidates: 3, eligible: 2, campaign_id: 'c1' })
      if (path === 'auto-rebuy') {
        rebuy = { ...rebuy, ...body, template_name: 'te_extranamos', updated_at: new Date().toISOString() }
        return ok({ settings: rebuy })
      }
      if (path === 'auto-rebuy/preview') return ok({ candidates: 4, eligible: 3, excluded: {}, samples: [{ name: 'Ana Ruiz', phone: '+573200000001', text: 'Hola Ana, hace un año viniste en diciembre a la Cabalgata. Tu código: (su código)' }] })
      return ok({ ok: true })
    }
    if (path === 'auto-cross-sell') return ok({ settings, sending_enabled: sendingEnabled, sent_total: 4 })
    if (path === 'auto-rebuy') return ok({ settings: rebuy, sending_enabled: sendingEnabled, sent_total: 0, referrals_enabled: referralsOn })
    // «Ver la campaña» abre su detalle: aquí no importa su contenido.
    if (path.startsWith('campaigns/')) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
    if (path === 'campaign-templates') return ok({ templates: [TEMPLATE, REBUY_TEMPLATE] })
    if (path === 'campaign-contacts') return ok({ rows: [], total: 0, page: 1, size: 50, facets: { total: 1, consent: {}, optouts: 0, cities: [], types: [], statuses: [], tags: [], imports: [], extra: ['Última experiencia', 'Hotel'] } })
    if (path === 'campaigns') {
      return ok({ campaigns: [], settings: { enabled: sendingEnabled, daily_cap: 300, monthly_cap: 10000, per_minute: 30, from_hour: 9, to_hour: 19, weekdays: [1, 2, 3, 4, 5, 6], min_days_between: 7 }, usage: { today: 0, month: 0, month_delivered: 0, day: '2026-11-19' }, ready: { superchat: true, site: true, cron: true, hook: { connected: true, since: null } } })
    }
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('venta cruzada automática', () => {
  it('viene apagada, explica la regla y avisa si el envío de Campañas está apagado', async () => {
    render(<AdminApp />)
    expect(await screen.findByText('Apagada')).toBeInTheDocument()
    expect(screen.getByText(/no tiene otra actividad comprada/)).toBeInTheDocument()
    expect(screen.getByText(/una sola vez por viaje/)).toBeInTheDocument()
    expect(screen.getByText(/El envío de Campañas está/)).toBeInTheDocument()
    expect(screen.getByText('Todavía no se ha armado ninguna.')).toBeInTheDocument()
    // Sin plantilla no se puede encender.
    await userEvent.setup().click(screen.getByRole('checkbox', { name: /Encendida/ }))
    expect(screen.getByRole('button', { name: /Guardar/ })).toBeDisabled()
  })

  it('elige la plantilla (variables propuestas: nombre y su última experiencia), ve a quién le llegaría hoy y la enciende', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: /otra_experiencia/ }))
    expect(screen.getByLabelText('{{2}}')).toHaveValue('extra:Última experiencia')
    await user.selectOptions(screen.getByLabelText('Desde qué hora se arma la del día'), '11')
    await user.click(screen.getByRole('button', { name: /Ver a quién le llegaría hoy/ }))
    const prev = await screen.findByRole('status', { name: 'Vista previa de hoy' })
    expect(prev).toHaveTextContent('2 de 3 clientes en Cartagena sin plan')
    expect(prev).toHaveTextContent('Sin autorización registrada · 1')
    expect(prev).toHaveTextContent('Hola Eva, ¿qué tal tu Cabalgata?')
    expect(posts.find((p) => p.path === 'auto-cross-sell/preview')!.body).toMatchObject({ template_id: 'tn_cruzada', send_hour: 11, days_after: 1, consent: 'yes' })

    await user.click(screen.getByRole('checkbox', { name: /Encendida/ }))
    await user.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(posts.find((p) => p.path === 'auto-cross-sell')?.body).toMatchObject({
      enabled: true, template_id: 'tn_cruzada', send_hour: 11, mapping: [expect.objectContaining({ position: 1, source: 'first_name' }), expect.objectContaining({ position: 2, source: 'extra:Última experiencia' })],
    }))
    expect(await screen.findByText('Encendida')).toBeInTheDocument()
  })

  it('encendida y guardada: «Armar la de hoy ahora» y el último resultado con su campaña', async () => {
    settings = { ...BASE, enabled: true, template_id: 'tn_cruzada', template_name: 'otra_experiencia', mapping: [{ position: 1, source: 'first_name' }, { position: 2, source: 'extra:Última experiencia', fallback: 'experiencia' }],
      last_run_on: '2026-11-18', last_result: { day: '2026-11-18', candidates: 5, eligible: 3, campaign_id: '0f0e0d0c-0b0a-4908-8706-050403020100', at: '2026-11-18T15:00:00Z' } }
    sendingEnabled = true
    const user = userEvent.setup()
    render(<AdminApp />)
    expect(await screen.findByText(/le escribió a/)).toHaveTextContent('le escribió a 3 de 5 en Cartagena sin plan')
    expect(screen.queryByText(/El envío de Campañas está/)).toBeNull()
    await user.click(screen.getByRole('button', { name: /Armar la de hoy ahora/ }))
    await user.click(await screen.findByRole('button', { name: 'Sí, enviar' }))
    expect(await screen.findByText(/Listo: le escribirá a 2 clientes/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ver la campaña' }))
    await waitFor(() => expect(window.location.hash).toBe('#/admin/campanas/0f0e0d0c-0b0a-4908-8706-050403020100'))
  })

  it('un día que no se armó dice por qué', async () => {
    settings = { ...BASE, enabled: true, template_id: 'tn_cruzada', last_result: { day: '2026-11-18', candidates: 0, eligible: 0, error: 'template_not_found' } }
    render(<AdminApp />)
    expect(await screen.findByText(/no se armó/)).toHaveTextContent('no se armó: la plantilla ya no existe en Superchat')
  })

  it('la sección aparece en el menú de Campañas', async () => {
    render(<AdminApp />)
    const nav = await screen.findByRole('navigation', { name: 'Secciones de Campañas' })
    expect(within(nav).getByRole('link', { name: /Automática/ })).toHaveAttribute('aria-current', 'page')
  })
})

describe('recompra automática (Paso 9)', () => {
  it('«Recompra»: viene apagada y explica la regla (un año después, uno al año)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Recompra' }))
    expect(await screen.findByText(/de su viaje \(a tiempo para planear la misma temporada\)/)).toHaveTextContent('se le escribe a quien viajó hace un año, 45 días antes del aniversario')
    expect(screen.getByText(/una vez al año/)).toBeInTheDocument()
    expect(screen.getByText('Apagada')).toBeInTheDocument()
    expect(screen.getByLabelText('Cuándo escribirle')).toHaveValue('45')
  })

  it('la plantilla usa el mes, la experiencia y el código de ese viaje; vista previa y la enciende con su anticipación', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Recompra' }))
    await user.click(await screen.findByRole('button', { name: /te_extranamos/ }))
    await user.selectOptions(screen.getByLabelText('{{2}}'), 'extra:Mes del viaje')
    await user.selectOptions(screen.getByLabelText('{{3}}'), 'extra:Experiencia del viaje')
    await user.selectOptions(screen.getByLabelText('{{4}}'), 'extra:Código de referido')
    expect(within(screen.getByLabelText('{{4}}')).getByRole('option', { name: 'Su código de referido (ANA7KX)' })).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Cuándo escribirle'), '60')
    await user.click(screen.getByRole('button', { name: /Ver a quién le llegaría hoy/ }))
    expect(await screen.findByRole('status', { name: 'Vista previa de hoy' })).toHaveTextContent('3 de 4 clientes que viajaron hace un año')
    expect(posts.find((p) => p.path === 'auto-rebuy/preview')!.body).toMatchObject({ template_id: 'tn_vuelve', lead_days: 60 })
    expect(posts.find((p) => p.path === 'auto-rebuy/preview')!.body).not.toHaveProperty('days_after')
    await user.click(screen.getByRole('checkbox', { name: /Encendida/ }))
    await user.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(posts.find((p) => p.path === 'auto-rebuy')?.body).toMatchObject({
      enabled: true, template_id: 'tn_vuelve', lead_days: 60,
      mapping: [
        expect.objectContaining({ position: 1, source: 'first_name' }), expect.objectContaining({ position: 2, source: 'extra:Mes del viaje' }),
        expect.objectContaining({ position: 3, source: 'extra:Experiencia del viaje' }), expect.objectContaining({ position: 4, source: 'extra:Código de referido' }),
      ],
    }))
    expect(posts.some((p) => p.path === 'auto-cross-sell')).toBe(false)
  })

  it('con el código en la plantilla y Referidos apagado, lo advierte', async () => {
    referralsOn = false
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(await screen.findByRole('button', { name: 'Recompra' }))
    await user.click(await screen.findByRole('button', { name: /te_extranamos/ }))
    await user.selectOptions(screen.getByLabelText('{{4}}'), 'extra:Código de referido')
    expect(screen.getByText(/Referidos está/)).toHaveTextContent('no se crean códigos nuevos')
  })
})
