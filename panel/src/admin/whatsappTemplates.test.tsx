import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'

/* «Comunicación → WhatsApp → Plantillas»: el ID en Superchat de las plantillas de ventas y recordatorios, editable sin entrar a Vercel. */

const T = (over: Record<string, unknown> = {}) => ({ panel: '', vercel: '', id: '', ...over })
let data: Record<string, unknown>
let sent: { url: string; body: Record<string, unknown> }[]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  data = {
    superchat: true,
    editable: true,
    templates: {
      paidAdvisor: T({ vercel: 'tpl_pagada', id: 'tpl_pagada', name: 'alerta_venta_pagada', status: 'approved' }),
      pendingAdvisor: T(),
      paidCustomer: T({ panel: 'tn_cliente', vercel: 'tpl_viejo', id: 'tn_cliente', name: 'confirmacion_pago', status: 'submitted' }),
      pendingCustomer: T(),
      leadCustomer: T(),
      prospectReminder: T({ vercel: 'tpl_potencial', id: 'tpl_potencial', error: 'http_404' }),
    },
  }
  sent = []
  window.location.hash = '#/admin/avisos/plantillas'
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const u = String(url)
    if (u.endsWith('auth/me')) return json({ me: { id: 'a', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null } })
    if (u.includes('whatsapp-templates')) {
      if (init.method === 'POST') {
        sent.push({ url: u.split('/api/admin/')[1]!, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
        return json({ ok: true })
      }
      return json(data)
    }
    return json({})
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('«Plantillas»', () => {
  it('muestra cada plantilla con la que está en uso, de dónde sale, su estado y cuáles faltan; y lleva a las demás plantillas', async () => {
    render(<AdminApp />)
    expect(await screen.findByRole('heading', { name: 'Plantillas de WhatsApp', level: 1 })).toBeInTheDocument()
    await screen.findByText('Aviso de venta pagada', { selector: 'p' })
    const item = (title: string) => within(screen.getByText(title, { selector: 'p' }).closest('li')!)
    expect(item('Aviso de venta pagada').getByText('tpl_pagada')).toBeInTheDocument()
    expect(item('Aviso de venta pagada').getByText('De Vercel')).toBeInTheDocument()
    expect(item('Aviso de venta pagada').getByText('Aprobada')).toBeInTheDocument()
    expect(item('Aviso de pago pendiente').getByText(/Falta el ID/)).toBeInTheDocument()
    expect(item('Confirmación de pago').getByText('Del panel')).toBeInTheDocument()
    expect(item('Confirmación de pago').getByText('En revisión')).toBeInTheDocument()
    expect(item('Recordatorio a un potencial').getByText('Superchat no reconoce este ID')).toBeInTheDocument()
    const others = within(screen.getByRole('heading', { name: 'Otras plantillas' }).closest('section') ?? document.body)
    expect(others.getByRole('link', { name: /alerta de nueva visita/ })).toHaveAttribute('href', '#/admin/avisos/recepcion')
    expect(others.getByRole('link', { name: /Una plantilla por reporte/ })).toHaveAttribute('href', '#/admin/avisos/reportes')
  })

  it('guarda solo el ID de esa plantilla, sin espacios', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    const input = await screen.findByLabelText('ID de la plantilla «Aviso de pago pendiente» en Superchat')
    const save = screen.getByRole('button', { name: 'Guardar el ID de la plantilla «Aviso de pago pendiente»' })
    expect(save).toBeDisabled()
    await user.type(input, '  tn_pendiente ')
    await user.click(save)
    await waitFor(() => expect(sent).toEqual([{ url: 'whatsapp-templates', body: { pending_advisor_template_id: 'tn_pendiente' } }]))
  })

  it('sin el SQL aplicado se ven pero no se pueden cambiar, y dice qué archivo aplicar', async () => {
    data = { ...data, editable: false }
    render(<AdminApp />)
    expect(await screen.findByText(/aplicar-plantillas-de-whatsapp\.sql/)).toBeInTheDocument()
    expect(screen.getByLabelText('ID de la plantilla «Aviso de venta pagada» en Superchat')).toBeDisabled()
  })
})
