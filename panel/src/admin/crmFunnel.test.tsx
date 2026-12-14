import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import AdminApp from './AdminApp'
import { duration, pctOf, type FunnelData } from './pages/CrmFunnel'

/** Resumen → Embudo: embudo de potenciales, motivos de pérdida, desempeño por asesor, cotizaciones, «Sin pagar» y venta cruzada. */

const DATA: FunnelData = {
  from: '2026-11-01', to: '2026-11-30',
  prospects: { created: 20, contacted: 15, quoted: 8, won: 5, lost: 6, open: 9, days_to_win: 2.5, lost_reasons: { precio: 3, no_respondio: 2, sin_motivo: 1 } },
  quotes: { created: 10, sent: 9, viewed: 6, sold: 4, cancelled: 2, expired: 1, open: 3, value_cop: 5_000_000, sold_cop: 2_000_000 },
  by_advisor: [
    { advisor_id: 'a1', name: 'Laura Asesora', sales: 7, sales_cop: 3_200_000, quotes: 6, quotes_sent: 6, quotes_sold: 3, quoted_cop: 3_000_000, quotes_sold_cop: 1_500_000, prospects_won: 3, leads_contacted: 4, response_minutes: 12, open_owned: 3, overdue: 1 },
    { advisor_id: 'a2', name: 'Pedro Asesor', sales: 2, sales_cop: 600_000, quotes: 4, quotes_sent: 3, quotes_sold: 1, quoted_cop: 2_000_000, quotes_sold_cop: 500_000, prospects_won: 1, leads_contacted: 1, response_minutes: 185 },
  ],
  web_sales: { sales: 6, sales_cop: 1_800_000 },
  leads: { created: 12, contacted: 9, paid: 3, response_minutes: 25 },
  cross_sell: { campaigns: 5, sent: 14, delivered: 13, replied: 6, sales: 3, sales_cop: 780_000 },
  pending: { unowned: 4, overdue: 2 },
}

let role: 'admin' | 'advisor'
let calls: string[]
beforeEach(() => {
  role = 'admin'
  calls = []
  window.location.hash = '#/admin/embudo'
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url)
    calls.push(u)
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (u.endsWith('auth/me')) return ok({ me: { id: 'u1', role, full_name: 'Equipo', provider_id: null, provider_name: null } })
    if (u.includes('/crm-funnel')) return ok(DATA)
    // El inicio del asesor (a donde lo lleva el panel) no importa aquí.
    if (role === 'advisor') return new Response(JSON.stringify({ error: 'server_error' }), { status: 500 })
    return ok({ rows: [], total: 0, page: 1, size: 25 })
  })
})
afterEach(() => {
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('Embudo y asesores', () => {
  it('pide el periodo elegido arriba y muestra el embudo de potenciales con sus porcentajes', async () => {
    render(<AdminApp />)
    const funnel = await screen.findByRole('list', { name: 'Embudo de potenciales' })
    const items = within(funnel).getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('p:nth-child(2)')?.textContent)).toEqual(['20', '15', '8', '5'])
    expect(items[2]).toHaveTextContent('40 % de los que llegaron · 53 % del paso anterior')
    expect(screen.getByText(/siguen abiertos/)).toHaveTextContent('9 siguen abiertos · 6 se perdieron · un potencial tarda 2 d 12 h en venderse (mediana)')
    expect(calls.some((c) => c.includes('/crm-funnel?') && /from=\d{4}-\d{2}-\d{2}/.test(c) && /to=\d{4}-\d{2}-\d{2}/.test(c))).toBe(true)
  })

  it('motivos de pérdida, de más a menos', async () => {
    render(<AdminApp />)
    const list = await screen.findByRole('list', { name: 'Motivos de pérdida' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Precio3 · 50 %', 'No respondió2 · 33 %', 'Sin motivo (de antes)1 · 17 %'])
  })

  it('por asesor: ventas, % de cierre de cotizaciones, potenciales ganados y tiempo de respuesta', async () => {
    render(<AdminApp />)
    const laura = (await screen.findAllByText('Laura Asesora'))[0]!.closest('tr')!
    expect(laura).toHaveTextContent('7 · $ 3.200.000')
    expect(laura).toHaveTextContent('50 %')
    expect(laura).toHaveTextContent('12 min')
    const pedro = screen.getAllByText('Pedro Asesor')[0]!.closest('tr')!
    expect(pedro).toHaveTextContent('25 %')
    expect(pedro).toHaveTextContent('3 h 5 min')
    expect(screen.getByText(/la web vendió sola/)).toHaveTextContent('6')
  })

  it('a cargo hoy: potenciales abiertos de cada asesor, los atrasados y los que nadie ha tomado', async () => {
    render(<AdminApp />)
    const laura = (await screen.findAllByText('Laura Asesora'))[0]!.closest('tr')!
    expect(laura).toHaveTextContent('3· 1 atrasado')
    expect(screen.getAllByText('Pedro Asesor')[0]!.closest('tr')!.lastElementChild).toHaveTextContent('—')
    const line = screen.getByText(/que nadie ha tomado/).closest('p')!
    expect(line).toHaveTextContent('Hoy: 4 potenciales abiertos que nadie ha tomado · 2 seguimientos atrasados.')
    expect(within(line).getByRole('link', { name: 'Ver «Hoy»' })).toHaveAttribute('href', '#/admin/hoy')
  })

  it('cotizaciones, «Sin pagar» y venta cruzada automática', async () => {
    render(<AdminApp />)
    expect(await screen.findByText('Vencidas sin pagar')).toBeInTheDocument()
    expect(screen.getByText('Ventas después del envío')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Configurar' })).toHaveAttribute('href', '#/admin/campanas/automatica')
    expect(screen.getByText('Tiempo de respuesta').closest('div')!.parentElement).toHaveTextContent('25 min')
  })

  it('es solo del administrador: el asesor no tiene la pantalla', async () => {
    role = 'advisor'
    render(<AdminApp />)
    await waitFor(() => expect(window.location.hash).not.toBe('#/admin/embudo'))
    expect(calls.some((c) => c.includes('/crm-funnel'))).toBe(false)
  })
})

describe('formatos', () => {
  it('duración legible', () => {
    expect(duration(0)).toBe('0 min')
    expect(duration(45)).toBe('45 min')
    expect(duration(60)).toBe('1 h')
    expect(duration(125)).toBe('2 h 5 min')
    expect(duration(1440 * 2 + 60 * 3)).toBe('2 d 3 h')
    expect(duration(null)).toBe('—')
  })
  it('porcentaje sin base', () => {
    expect(pctOf(1, 3)).toBe('33 %')
    expect(pctOf(1, 0)).toBe('—')
  })
})
