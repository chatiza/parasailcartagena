// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bookingTapOf } from './_lib/bookingButtons.js'
import { handleCampaignWebhook } from './_lib/campaigns.js'
import { resetContactCaches } from './_lib/superchat.js'

/** Los botones de las plantillas de reserva: el cliente siempre recibe respuesta, y solo en el canal de Parasail. */
const BOOKING = { id: 'b1', holder_name: 'Ana Ruiz', holder_phone: '+57 300 111 0001', plan_name: 'Parasail', experience_id: 'parasail', date: '2099-01-10', start_time: '16:00', advisor_id: 'u-ase' }
let bookings: Record<string, unknown>[]
let quotes: Record<string, unknown>[]
let dbDown: boolean
let sent: { to: { identifier: string }[]; content: { type: string; body?: string; variables?: { value: string }[] } }[]

beforeEach(() => {
  bookings = [BOOKING]
  quotes = []
  dbDown = false
  sent = []
  resetContactCaches()
  for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPERCHAT_API_KEY: 'sc', SUPERCHAT_CHANNEL_ID: 'mc_parasail', SUPERCHAT_TPL_PENDING_ADVISOR: 'tpl_pendiente' })) vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { body?: string } = {}) => {
    const u = decodeURIComponent(String(url))
    const ok = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.includes('/rest/v1/bookings?')) return dbDown ? ok({}, 500) : ok(bookings)
    if (u.includes('/rest/v1/quotes?')) return dbDown ? ok({}, 500) : ok(u.includes('status=eq.sold') ? [] : quotes)
    if (u.endsWith('/conversations/cv_jul')) return ok({ id: 'cv_jul', channel: { id: 'mc_parasail' }, contacts: [{ id: 'ct_jul' }] })
    if (u.endsWith('/contacts/ct_jul')) return ok({ id: 'ct_jul', handles: [{ type: 'whats_app_username', id: 'ch_jul1', value: '@juliana.r' }] })
    if (u.includes('/rest/v1/staff?')) return ok([{ user_id: 'u-ase', role: 'advisor', whatsapp: '+573001234567' }, { user_id: 'u-admin', role: 'admin', whatsapp: '+573005554433' }])
    if (u.endsWith('/v1.0/messages')) {
      sent.push(JSON.parse(init.body!) as (typeof sent)[number])
      return ok({ id: 'ms_1', status: 'sent', conversation_id: 'cv_1' })
    }
    return ok([])
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const tap = (body: string, over: Record<string, unknown> = {}) =>
  handleCampaignWebhook({ event: 'message_inbound', message: { content: { type: 'text', body }, from: { identifier: '+573001110001' }, to: { channel_id: 'mc_parasail' }, ...over } })
const to = (n: string) => sent.filter((m) => m.to[0]!.identifier === n)

describe('botones de la reserva', () => {
  it('reconoce solo los botones', () => {
    expect(bookingTapOf('Confirmo mi asistencia')).toBe('attendance')
    expect(bookingTapOf('Confirmar reserva')).toBe('confirm')
    expect(bookingTapOf('Hablar con un asesor')).toBe('advisor')
    expect(bookingTapOf('¿puedo hablar con un asesor mañana?')).toBeNull()
  })

  it.each([['Confirmo mi asistencia', 'Quedó confirmada tu asistencia'], ['Confirmar reserva', 'Tu reserva está confirmada']])('«%s»: le llega el resumen de su reserva y no se molesta al asesor', async (button, text) => {
    expect(await tap(button)).toEqual({ action: 'booking_button' })
    expect(sent).toHaveLength(1)
    expect(to('+573001110001')[0]!.content.body).toContain(text)
    expect(to('+573001110001')[0]!.content.body).toMatch(/4:00 p. m.\n⚓ Salida: Muelle de los Pegasos/)
  })

  it('«Hablar con un asesor»: se le responde y su asesor recibe el aviso', async () => {
    bookings = []
    quotes = [{ first_name: 'Ana', last_name: 'Ruiz', phone: '3001110001', wa_handle_id: null, created_by: 'u-ase' }]
    await tap('Hablar con un asesor')
    expect(to('+573001110001')[0]!.content.body).toContain('¡Claro, Ana! Un asesor te escribe')
    expect(to('+573001234567')[0]!.content.variables!.map((v) => v.value)).toEqual(['Ana Ruiz · +573001110001', 'Pidió hablar con un asesor · escríbele ya', '573001110001'])
  })

  it('sin reserva, o con la base caída, no afirma que está confirmada: responde y avisa a los administradores', async () => {
    for (const down of [false, true]) {
      sent = []
      bookings = []
      dbDown = down
      await tap('Confirmar reserva')
      expect(to('+573001110001')[0]!.content.body).toContain('Un asesor revisa tu reserva')
      expect(to('+573005554433')).toHaveLength(1)
    }
  })

  it('el cliente con usuario de WhatsApp (sin número) también recibe respuesta', async () => {
    quotes = [{ first_name: 'Juliana', last_name: 'R', phone: null, wa_handle_id: 'ch_jul1', created_by: 'u-ase' }]
    await tap('Hablar con un asesor', { from: { identifier: '@juliana.r' }, conversation_id: 'cv_jul' })
    expect(to('ct_jul')[0]!.content.body).toContain('Juliana')
    expect(to('+573001234567')).toHaveLength(1)
  })

  it('en el canal de otra marca no responde nada', async () => {
    expect(await tap('Confirmo mi asistencia', { to: { channel_id: 'mc_otra_marca' } })).toEqual({ action: 'ignored' })
    expect(sent).toHaveLength(0)
  })
})
