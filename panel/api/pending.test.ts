import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as checkout } from './checkout.js'
import { GET as expireHandler } from './expire-bookings.js'
import { GET as bookingStatus } from './booking-status.js'
import { alreadyPaidNote, replacedNote, samePhone, splitAlreadyPaid } from './_lib/pending.js'
import type { BookingRow } from './_lib/store.js'

// La web aún no tiene tarifas ni horarios del parasail (datos pendientes): se prueba la lógica del servidor con un catálogo de prueba.
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: 140000, child: 140000, group: null } }],
      slots: [{ id: 'morning_0530', startTime: '05:30', closesHoursBefore: 9.5 }],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

// Un cliente que vuelve a reservar sin pagar su intento anterior (caso real: «la reserva ingresó doble»).

const OLD = '22222222-2222-2222-2222-222222222222'
const NEW = '11111111-1111-1111-1111-111111111111'
const NOW = Date.parse('2099-01-10T15:00:00Z')

const body = {
  experienceId: 'parasail',
  date: '2099-01-15',
  slotId: 'morning_0530',
  durationId: 'vuelo',
  adults: 1,
  children: 0,
  lang: 'es',
  holder: { fullName: 'María del Mar Gómez', email: 'maria@correo.com', phoneCountry: 'CO', phone: '3001234567', lodging: 'Hotel Sol' },
  consent: true,
}

/** El intento anterior tal como lo guardó /api/checkout con `body` (1 adulto a 140.000, anticipo 28.000). */
const pending = (over: Partial<BookingRow> = {}): BookingRow =>
  ({
    id: OLD,
    created_at: new Date(NOW - 3 * 60_000).toISOString(),
    status: 'pending_payment',
    experience_id: 'parasail',
    date: '2099-01-15',
    slot_id: 'morning_0530',
    duration_id: 'vuelo',
    adults: 1,
    children: 0,
    total_cop: 140000,
    amount_due_cop: 28000,
    lang: 'es',
    holder_name: 'María del Mar Gómez',
    holder_email: 'maria@correo.com',
    holder_phone: '+57 3001234567',
    lodging: 'Hotel Sol',
    bold_link_id: 'LNK_OLD',
    bold_payment_url: 'https://checkout.bold.co/LNK_OLD',
    bold_payment_id: null,
    paid_at: null,
    group_id: null,
    ...over,
  }) as BookingRow

type Call = { url: string; method: string; body?: Record<string, unknown> }
let calls: Call[]
/** Lo que la base devuelve al buscar intentos sin pagar de ese celular. */
let pendingRows: BookingRow[]

const request = (b: unknown = body) =>
  new Request('https://parasailcartagena.com/api/checkout', {
    method: 'POST',
    headers: { origin: 'https://parasailcartagena.com', 'x-real-ip': '203.0.113.9' },
    body: JSON.stringify(b),
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  calls = []
  pendingRows = []
  for (const [k, v] of Object.entries({
    SITE_URL: 'https://parasailcartagena.com',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    BOLD_API_KEY: 'bold',
    WEB_CHECKOUT: 'on',
    RATE_LIMIT_SALT: 'sal',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url: decodeURIComponent(url), method, body: init.body ? JSON.parse(init.body) : undefined })
    if (url.includes('/rest/v1/bookings') && method === 'GET') {
      // Solo la búsqueda de intentos anteriores (select=*); los contadores de abuso (select=id) ven la base vacía.
      if (url.includes('select=*') && url.includes('status=eq.pending_payment') && url.includes('holder_phone=eq.'))
        return new Response(JSON.stringify(pendingRows), { status: 200 })
      return new Response('[]', { status: 200 })
    }
    if (url.includes('/rest/v1/bookings') && method === 'POST') return new Response(JSON.stringify([{ id: NEW }]), { status: 201 })
    if (url.includes('/rest/v1/bookings') && method === 'PATCH') {
      const patch = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      if (patch.status === 'expired') return new Response(JSON.stringify(pendingRows.map((r) => ({ ...r, ...patch }))), { status: 200 })
      return new Response(JSON.stringify([{ id: NEW }]), { status: 200 })
    }
    if (url.includes('integrations.api.bold.co')) return new Response(JSON.stringify({ payload: { payment_link: 'LNK_NEW', url: 'https://checkout.bold.co/LNK_NEW' }, errors: [] }), { status: 200 })
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const inserts = () => calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/bookings'))
const boldCalls = () => calls.filter((c) => c.url.includes('integrations.api.bold.co'))
const retires = () => calls.filter((c) => c.method === 'PATCH' && c.body?.status === 'expired')

describe('mismo celular (samePhone)', () => {
  it('reconoce el celular de la web y el de una venta manual aunque estén escritos distinto', () => {
    expect(samePhone('+57 3001234567', '+573001234567')).toBe(true)
    expect(samePhone('+57 3001234567', '3001234567')).toBe(true)
    expect(samePhone('+57 300 123 4567', '57-300-123-4567')).toBe(true)
  })
  it('no confunde números distintos ni vacíos', () => {
    expect(samePhone('+57 3001234567', '+57 3001234568')).toBe(false)
    expect(samePhone('+57 3001234567', '4567')).toBe(false) // muy corto para compararlo por el final
    expect(samePhone('', '')).toBe(false)
    expect(samePhone(null, '+57 3001234567')).toBe(false)
  })
})

describe('POST /api/checkout: el cliente vuelve a pulsar «Pagar y reservar» sin haber pagado', () => {
  it('misma compra y link vigente: devuelve el MISMO link, sin crear otra reserva ni otro cobro en Bold', async () => {
    pendingRows = [pending()]
    const res = await checkout(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bookingId: OLD, paymentUrl: 'https://checkout.bold.co/LNK_OLD' })
    expect(inserts()).toHaveLength(0)
    expect(boldCalls()).toHaveLength(0)
    expect(retires()).toHaveLength(0)
    // Busca solo intentos sin pagar de ESE celular y recientes (los que aún retienen cupo).
    const lookup = calls.find((c) => c.method === 'GET' && c.url.includes('holder_phone=eq.'))!
    expect(lookup.url).toContain('holder_phone=eq.+57 3001234567')
    expect(lookup.url).toContain('status=eq.pending_payment')
    expect(lookup.url).toContain(`created_at=gte.${new Date(NOW - 45 * 60_000).toISOString()}`)
  })
  it('cambió algo (una persona más): la compra nueva reemplaza al intento viejo, que queda vencido ANTES de contar los cupos', async () => {
    pendingRows = [pending()]
    const res = await checkout(request({ ...body, adults: 2 }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bookingId: NEW, paymentUrl: 'https://checkout.bold.co/LNK_NEW' })
    expect(retires()).toHaveLength(1)
    const retire = retires()[0]!
    expect(retire.url).toContain(`id=in.(${OLD})`)
    expect(retire.url).toContain('status=eq.pending_payment') // si justo se pagó, el pago gana
    expect(retire.body).toEqual({ status: 'expired', notes: replacedNote() })
    // El intento viejo se libera antes de crear el nuevo (si no, su propio intento le quitaría el cupo).
    expect(calls.indexOf(retire)).toBeLessThan(calls.indexOf(inserts()[0]!))
  })
  it('si al link le quedan menos de 10 minutos no se reusa: se crea uno nuevo y el viejo queda reemplazado', async () => {
    pendingRows = [pending({ created_at: new Date(NOW - 22 * 60_000).toISOString() })]
    const res = await checkout(request())
    expect(await res.json()).toEqual({ bookingId: NEW, paymentUrl: 'https://checkout.bold.co/LNK_NEW' })
    expect(retires()).toHaveLength(1)
    expect(boldCalls()).toHaveLength(1)
  })
  it('un intento cuyo link de Bold nunca se creó no se reusa: se reemplaza', async () => {
    pendingRows = [pending({ bold_link_id: null, bold_payment_url: null })]
    const res = await checkout(request())
    expect(await res.json()).toMatchObject({ bookingId: NEW })
    expect(retires()).toHaveLength(1)
  })
  it('corrigió su correo: no se reusa (quedaría registrado el dato viejo)', async () => {
    pendingRows = [pending()]
    const res = await checkout(request({ ...body, holder: { ...body.holder, email: 'maria.gomez@correo.com' } }))
    expect(await res.json()).toMatchObject({ bookingId: NEW })
    expect(retires()).toHaveLength(1)
  })
  it('otra actividad u otro día: NO toca el intento anterior (puede querer las dos cosas)', async () => {
    // Otra actividad: cualquier producto distinto del parasail.
    pendingRows = [pending({ experience_id: 'tour-islas', slot_id: 'evening' }), pending({ id: '33333333-3333-3333-3333-333333333333', date: '2099-01-16' })]
    const res = await checkout(request())
    expect(await res.json()).toMatchObject({ bookingId: NEW })
    expect(retires()).toHaveLength(0)
  })
  it('compra de varias actividades idéntica: reusa el link de toda la compra', async () => {
    const g = '44444444-4444-4444-4444-444444444444'
    pendingRows = [
      pending({ group_id: g }),
      pending({
        id: '55555555-5555-5555-5555-555555555555',
        group_id: g,
        created_at: new Date(NOW - 3 * 60_000 + 50).toISOString(),
        date: '2099-01-16',
        bold_link_id: null,
        bold_payment_url: null,
      }),
    ]
    const items = [
      { experienceId: 'parasail', date: '2099-01-15', slotId: 'morning_0530', durationId: 'vuelo', adults: 1, children: 0 },
      { experienceId: 'parasail', date: '2099-01-16', slotId: 'morning_0530', durationId: 'vuelo', adults: 1, children: 0 },
    ]
    const res = await checkout(request({ ...body, items }))
    expect(await res.json()).toEqual({ bookingId: OLD, paymentUrl: 'https://checkout.bold.co/LNK_OLD' })
    expect(inserts()).toHaveLength(0)
  })
  it('si la base falla al buscar intentos anteriores, reserva como siempre (nunca bloquea una venta)', async () => {
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.includes('holder_phone=eq.') && url.includes('select=*')) return new Response('caída', { status: 500 })
      return real(url, init)
    })
    const res = await checkout(request())
    expect(await res.json()).toEqual({ bookingId: NEW, paymentUrl: 'https://checkout.bold.co/LNK_NEW' })
  })
})

describe('«completa tu pago» cuando el cliente ya pagó esa actividad', () => {
  const claimed = pending({ created_at: new Date(NOW - 12 * 60_000).toISOString(), abandoned_notified_at: new Date(NOW).toISOString() })

  /** Simula la base: el intento abandonado reclamado y las reservas pagadas de ese producto y día. */
  const stubDb = (paid: Partial<BookingRow>[]) => {
    const sent: string[] = []
    vi.stubEnv('CRON_SECRET', 'abc')
    vi.stubEnv('SUPERCHAT_API_KEY', 'sk_test')
    vi.stubEnv('SUPERCHAT_CHANNEL_ID', 'mc_wa_1')
    vi.stubEnv('ADVISOR_WHATSAPP', '+57 310 111 2233')
    vi.stubEnv('SUPERCHAT_TPL_PENDING_CUSTOMER', 'tpl_xc')
    vi.stubEnv('SUPERCHAT_TPL_PENDING_ADVISOR', 'tpl_xa')
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const method = init.method ?? 'GET'
      const u = decodeURIComponent(url)
      calls.push({ url: u, method, body: init.body ? JSON.parse(init.body) : undefined })
      if (u.includes('/rest/v1/bookings') && method === 'PATCH') {
        const patch = JSON.parse(init.body ?? '{}') as Record<string, unknown>
        if ('abandoned_notified_at' in patch) return new Response(JSON.stringify([claimed]), { status: 200 })
        if (patch.status === 'expired' && u.includes('id=in.')) return new Response(JSON.stringify([{ ...claimed, ...patch }]), { status: 200 })
        return new Response('[]', { status: 200 })
      }
      if (u.includes('/rest/v1/bookings') && u.includes('status=eq.paid')) return new Response(JSON.stringify(paid), { status: 200 })
      if (url.includes('api.superchat.com')) sent.push(JSON.parse(init.body ?? '{}')?.content?.template_id)
      return new Response('[]', { status: 200 })
    })
    return sent
  }
  const run = () => expireHandler(new Request('https://x/api/expire-bookings', { headers: { authorization: 'Bearer abc' } }))

  it('volvió a reservar y pagó (o un asesor la registró a mano): NO se le pide pagar otra vez y el intento queda vencido con la razón', async () => {
    const paidId = '66666666-6666-6666-6666-666666666666'
    // Venta manual: el panel guarda el celular sin espacio.
    const sent = stubDb([{ id: paidId, holder_phone: '+573001234567', status: 'paid', booking_status: 'confirmed' } as Partial<BookingRow>])
    const res = await run()
    expect(await res.json()).toMatchObject({ abandonedNotified: 0 })
    await new Promise((r) => setTimeout(r, 20))
    expect(sent).toEqual([]) // ni al cliente ni al asesor
    const lookup = calls.find((c) => c.url.includes('status=eq.paid'))!
    expect(lookup.url).toContain('experience_id=eq.parasail')
    expect(lookup.url).toContain('date=eq.2099-01-15')
    expect(lookup.url).toContain('booking_status=neq.cancelled') // una venta anulada no cuenta como pagada
    expect(lookup.url).toContain(`created_at=gte.${new Date(NOW - 12 * 60_000 - 2 * 3600_000).toISOString()}`)
    const retire = calls.find((c) => c.method === 'PATCH' && c.body?.status === 'expired' && c.url.includes('id=in.'))!
    expect(retire.url).toContain(`id=in.(${OLD})`)
    expect(retire.body).toEqual({ status: 'expired', notes: alreadyPaidNote(paidId) })
    expect(alreadyPaidNote(paidId)).toContain('66666666')
  })
  it('si la reserva pagada es de OTRO celular, el recordatorio sale como siempre', async () => {
    const sent = stubDb([{ id: '66666666-6666-6666-6666-666666666666', holder_phone: '+57 3109998877', status: 'paid', booking_status: 'confirmed' } as Partial<BookingRow>])
    const res = await run()
    expect(await res.json()).toMatchObject({ abandonedNotified: 1 })
    await new Promise((r) => setTimeout(r, 20))
    expect(sent.sort()).toEqual(['tpl_xa', 'tpl_xc'])
  })
  it('si no se puede revisar (la base falla), se avisa como siempre: nunca se pierde un recordatorio por un error', async () => {
    vi.stubGlobal('fetch', async () => new Response('caída', { status: 500 }))
    const { notify, skipped } = await splitAlreadyPaid([claimed])
    expect(notify).toEqual([claimed])
    expect(skipped).toEqual([])
  })
})

describe('GET /api/booking-status: «Continuar mi pago» solo con un link que aún sirve', () => {
  const stubBooking = (b: BookingRow) =>
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify([b]), { status: 200 }))
  const statusOf = async (b: BookingRow, ip: string) => {
    stubBooking(b)
    const res = await bookingStatus(new Request(`https://x/api/booking-status?id=${b.id}`, { headers: { 'x-real-ip': ip } }))
    return (await res.json()) as { status: string; paymentUrl: string | null }
  }
  it('sin pagar y con el link vigente: lo devuelve', async () => {
    expect(await statusOf(pending(), '198.51.100.1')).toMatchObject({ status: 'pending_payment', paymentUrl: 'https://checkout.bold.co/LNK_OLD' })
  })
  it('sin pagar pero con el link ya vencido (más de 30 min): no lo ofrece', async () => {
    expect(await statusOf(pending({ created_at: new Date(NOW - 31 * 60_000).toISOString() }), '198.51.100.2')).toMatchObject({ paymentUrl: null })
  })
  it('pagada: nunca devuelve el link', async () => {
    expect(await statusOf(pending({ status: 'paid' }), '198.51.100.3')).toMatchObject({ status: 'paid', paymentUrl: null })
  })
})
