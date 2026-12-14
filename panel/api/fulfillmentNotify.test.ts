import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeRecipients, lostMessage, notifyFulfillmentChange } from './_lib/fulfillmentNotify.js'
import { reportAlternative } from './_lib/ads-report.js'
import type { BookingRow } from './_lib/store.js'

/** Avisos al cambiar el operador de una reserva (capacidad habitual ↔ operador alternativo). */

const DISCOVERY = '11111111-0000-0000-0000-000000000001'
const ECORA = '11111111-0000-0000-0000-000000000002'
const VELAS = '11111111-0000-0000-0000-000000000003'
const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const SARA = { phone: '+573161234567', products: null, providerId: ECORA }
const DISC = { phone: '+573151112233', products: null, providerId: DISCOVERY }
const ADMIN = { phone: '+573001112233', products: null }

describe('quién gana y quién pierde la reserva', () => {
  const regular = { experience_id: 'velero', fulfillment: 'regular', provider_id: DISCOVERY, operator_id: null }
  const alt = { experience_id: 'velero', fulfillment: 'alternative', provider_id: VELAS, operator_id: VELAS }

  it('pasa a otro barco: Discovery y Sara la pierden; administración no cambia', () => {
    const r = changeRecipients([ADMIN, SARA, DISC], regular, alt)
    expect(r.lost.map((x) => x.phone)).toEqual([SARA.phone, DISC.phone])
    expect(r.gained).toEqual([])
  })
  it('vuelve a la capacidad habitual: la ganan', () => {
    const r = changeRecipients([ADMIN, SARA, DISC], alt, regular)
    expect(r.gained.map((x) => x.phone)).toEqual([SARA.phone, DISC.phone])
    expect(r.lost).toEqual([])
  })
  it('Discovery intermedia con otro barco: Discovery la conserva, Sara la pierde', () => {
    const viaDiscovery = { ...alt, provider_id: DISCOVERY }
    const r = changeRecipients([SARA, DISC], regular, viaDiscovery)
    expect(r.lost.map((x) => x.phone)).toEqual([SARA.phone])
  })
  it('quien tiene apagado el producto no gana ni pierde nada', () => {
    const r = changeRecipients([{ ...SARA, products: ['cabalgata'] }], regular, alt)
    expect(r.lost).toEqual([])
  })
})

describe('avisar el cambio', () => {
  let sent: { to: string; template: string; variables: string[] }[]
  let template: { id: string; status: string } | null
  let assignments: Record<string, unknown>[]
  let booking: Partial<BookingRow>
  beforeEach(() => {
    sent = []
    template = null
    booking = {
      id: ID, experience_id: 'velero', date: '2030-03-10', start_time: '05:00', adults: 2, children: 0, holder_name: 'Caro Tres', holder_phone: '3001112235',
      plan_name: 'Velero al amanecer', total_cop: 360000, amount_due_cop: 0, discount_cop: 0, lodging: 'Hotel', source: 'manual', sale_channel: 'whatsapp',
      booking_status: 'confirmed', fulfillment: 'alternative', provider_id: VELAS, operator_id: VELAS, lang: 'es', status: 'paid', slot_id: 'manual', duration_id: 'manual',
    }
    assignments = [
      { mode: 'alternative', provider_id: VELAS, operator_id: VELAS, reason: 'Operador habitual sin disponibilidad de cupos' },
      { mode: 'regular', provider_id: DISCOVERY, operator_id: null, reason: 'Venta' },
    ]
    for (const [k, v] of Object.entries({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPERCHAT_API_KEY: 'sk', SUPERCHAT_CHANNEL_ID: 'ch', SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa' })) vi.stubEnv(k, v)
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = decodeURIComponent(String(url))
      if (u.startsWith('https://api.superchat.com/v1.0/templates/')) return template ? new Response(JSON.stringify({ id: template.id, status: template.status, content: { variables: [{ position: 1 }, { position: 2 }] } }), { status: 200 }) : new Response('{}', { status: 404 })
      if (u === 'https://api.superchat.com/v1.0/messages') {
        const b = JSON.parse(init.body ?? '{}') as { to: { identifier: string }[]; content: { template_id: string; variables?: { value: string }[] } }
        sent.push({ to: b.to[0]!.identifier, template: b.content.template_id, variables: (b.content.variables ?? []).map((v) => v.value) })
        return new Response(JSON.stringify({ id: 'm1' }), { status: 200 })
      }
      if (u.includes('/rest/v1/bookings?')) return new Response(JSON.stringify([booking]), { status: 200 })
      if (u.includes('/rest/v1/booking_assignments?')) return new Response(JSON.stringify(assignments), { status: 200 })
      if (u.includes('/rest/v1/whatsapp_report_settings')) return new Response(JSON.stringify([{ managed: true }]), { status: 200 })
      if (u.includes('/rest/v1/whatsapp_recipient_products')) return new Response('[]', { status: 200 })
      if (u.includes('/rest/v1/whatsapp_recipients?select=name')) return new Response(JSON.stringify([{ name: 'Sara', phone: SARA.phone }, { name: 'Oscar Discovery', phone: DISC.phone }]), { status: 200 })
      if (u.includes('/rest/v1/whatsapp_recipients?')) return new Response(JSON.stringify([{ id: 'r1', phone: ADMIN.phone }, { id: 'r2', phone: SARA.phone, provider_id: ECORA }, { id: 'r3', phone: DISC.phone, provider_id: DISCOVERY }]), { status: 200 })
      if (u.includes('/rest/v1/whatsapp_template_settings')) return new Response(JSON.stringify([{ operator_change_template_id: template?.id ?? '' }]), { status: 200 })
      return new Response('[]', { status: 200 })
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('sin la plantilla aprobada no sale nada automático y la ficha recibe a quién avisarle a mano', async () => {
    const n = await notifyFulfillmentChange(ID)
    expect(sent).toEqual([])
    expect(n).toMatchObject({ gained: 0, lost: 2, manual: [{ name: 'Sara', phone: SARA.phone }, { name: 'Oscar Discovery', phone: DISC.phone }] })
    expect(n!.message).toMatch(/Caro Tres .*Velero al amanecer.*ya no la operan ustedes/)
  })

  it('con la plantilla aprobada, Discovery y Sara reciben el aviso de cambio (y administración nada)', async () => {
    template = { id: 'tpl_change', status: 'approved' }
    const n = await notifyFulfillmentChange(ID)
    expect(sent.map((s) => [s.to, s.template])).toEqual([[SARA.phone, 'tpl_change'], [DISC.phone, 'tpl_change']])
    expect(sent[0]!.variables[1]).toMatch(/Pasó a otro operador.*Motivo: Operador habitual sin disponibilidad de cupos/)
    // No dice quién es el otro operador.
    expect(sent[0]!.variables.join(' ')).not.toMatch(/Velas/)
    expect(n).toMatchObject({ lost: 2, manual: [] })
  })

  it('una plantilla en revisión cuenta como no aprobada', async () => {
    template = { id: 'tpl_change', status: 'pending' }
    expect((await notifyFulfillmentChange(ID))!.manual).toHaveLength(2)
    expect(sent).toEqual([])
  })

  it('vuelve a la capacidad habitual: Discovery y Sara reciben el aviso de venta «Ahora la operan ustedes»', async () => {
    // Con abono: el aviso es el de venta pagada (sin abono sería el de pago pendiente, como en una venta manual).
    booking = { ...booking, fulfillment: 'regular', provider_id: DISCOVERY, operator_id: null, amount_due_cop: 100000 }
    assignments = [{ mode: 'regular', provider_id: DISCOVERY, operator_id: null, reason: 'Discovery liberó cupo' }, { mode: 'alternative', provider_id: VELAS, operator_id: VELAS, reason: 'x' }]
    const n = await notifyFulfillmentChange(ID)
    expect(sent.map((s) => [s.to, s.template])).toEqual([[SARA.phone, 'tpl_pa'], [DISC.phone, 'tpl_pa']])
    expect(sent[0]!.variables[1]).toMatch(/^Ahora la operan ustedes/)
    expect(n).toMatchObject({ gained: 2, lost: 0 })
  })

  it('una reserva cancelada no avisa nada', async () => {
    booking = { ...booking, booking_status: 'cancelled' }
    expect(await notifyFulfillmentChange(ID)).toBeNull()
    expect(sent).toEqual([])
  })

  it('el mensaje a mano no nombra al otro operador', () => {
    expect(lostMessage(booking as BookingRow)).not.toMatch(/Velas/)
  })
})

describe('reporte diario: ventas con operador alterno', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  it('suma el mes hasta el día (por fecha de venta en Colombia) y separa las de ayer', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'svc')
    let asked = ''
    vi.stubGlobal('fetch', async (url: string) => {
      asked = decodeURIComponent(String(url))
      return new Response(JSON.stringify([
        { created_at: '2030-03-02T15:00:00Z', payable_cop: 360000, commission_cop: 220000, operator_name: 'Velas del Caribe' },
        { created_at: '2030-03-10T23:00:00Z', payable_cop: 180000, commission_cop: 100000, operator_name: 'Velas del Caribe' },
        { created_at: '2030-03-11T03:00:00Z', payable_cop: 200000, commission_cop: 120000, operator_name: 'Otro Barco' }, // 10 mar 10 p. m. en Colombia
      ]), { status: 200 })
    })
    const r = await reportAlternative({ month_from: '2030-03-01', day: '2030-03-10' })
    expect(asked).toContain('fulfillment=eq.alternative')
    expect(r).toEqual({
      month: { count: 3, revenue: 740000, cost: 440000, margin: 300000 },
      day: { count: 2, revenue: 380000 },
      byOperator: [{ name: 'Velas del Caribe', count: 2, revenue: 540000 }, { name: 'Otro Barco', count: 1, revenue: 200000 }],
    })
  })
  it('si la base no tiene la columna, null (el PDF sale sin la franja)', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'svc')
    vi.stubGlobal('fetch', async () => new Response('{"code":"42703"}', { status: 400 }))
    expect(await reportAlternative({ month_from: '2030-03-01', day: '2030-03-10' })).toBeNull()
  })
})
