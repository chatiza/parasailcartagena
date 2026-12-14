import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AdminApp from './AdminApp'
import { ZONA_COLOMBIA, day, stamp, todayIso } from './format'
import { bogotaMinutes } from './home/model'

/**
 * El panel SIEMPRE usa la hora de Colombia (UTC−5), sin importar la zona del celular o del computador de quien lo abre.
 * Estas pruebas dan el mismo resultado con cualquier zona del sistema (se verificaron con TZ=Pacific/Auckland, Asia/Tokyo, America/Los_Angeles y UTC).
 */
describe('hora de Colombia en todo el panel', () => {
  // 03:05 UTC del 8 de noviembre = 10:05 p. m. del 7 de noviembre en Colombia
  const NOCHE = Date.parse('2026-11-08T03:05:00Z')

  it('la zona del panel es la de Colombia', () => {
    expect(ZONA_COLOMBIA).toBe('America/Bogota')
  })

  it('un instante se muestra en hora de Colombia, no en la del dispositivo', () => {
    expect(stamp('2026-11-08T03:05:00Z')).toBe('7 de nov, 10:05 p. m.')
    expect(stamp('2026-11-07T15:00:00Z')).toBe('7 de nov, 10:00 a. m.')
  })

  it('«hoy» es el día de Colombia aunque en UTC ya sea el día siguiente', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOCHE)
    expect(todayIso()).toBe('2026-11-07')
    expect(bogotaMinutes()).toBe(22 * 60 + 5)
    vi.useRealTimers()
  })

  it('el día de una actividad es un día del calendario: no se corre por la zona', () => {
    expect(day('2026-11-07')).toBe('sáb, 7 nov 2026')
    expect(day('2026-11-07T00:00:00Z', false)).toBe('sáb, 7 de nov')
  })
})

describe('el encabezado muestra el día de hoy, sin etiqueta de zona horaria', () => {
  beforeEach(() => {
    window.location.hash = '#/admin/inicio'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-08T03:05:00Z'))
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url)
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role: 'advisor', full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-summary')) return new Response(JSON.stringify({ today_n: 0, today_pax: 0, next7_n: 0, next7_pax: 0, attendance_pending_past: 0, with_pending_changes: 0, to_collect_n: 0, to_collect_cop: 0, today_to_collect_cop: 0, today: [], upcoming: [], to_collect: [] }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => {
    window.location.hash = ''
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('«Hoy» es el día de Colombia (a las 10:05 p. m. en UTC ya es el día siguiente) y en ninguna parte dice «Colombia» ni muestra la hora', async () => {
    render(<AdminApp />)
    expect(await screen.findByText('Hoy · sáb, 7 de nov')).toBeInTheDocument()
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByText(/colombia/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/10:05/)).not.toBeInTheDocument()
  })
})
