import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseBoldEvent, verifySignature } from './_lib/bold.js'
import { amountDue, todayInColombia, validateCheckout } from './_lib/validate.js'
import { ApiError } from './_lib/http.js'

// La web aún no tiene tarifas ni horarios del parasail (datos pendientes): se prueba la lógica del servidor con un catálogo de prueba.
vi.mock('../src/config/experiences.js', () => {
  const experiences = [
    {
      id: 'parasail', photo: '/photos/parasail.jpg', artPosition: 'center', photoPosition: 'center 40%',
      durations: [{ id: 'vuelo', minutes: 60, rates: { adult: 140000, child: 140000, group: null } }],
      slots: [
        { id: 'morning_0530', startTime: '05:30', closesHoursBefore: 9.5 }, // cierra a las 8:00 p. m. del día anterior
        { id: 'afternoon_1730', startTime: '17:30', closesHoursBefore: 3 }, // cierra a las 2:30 p. m. del mismo día
      ],
      maxPassengers: null, childMaxAge: null, extras: [],
    },
  ]
  return { experiences, experienceById: (id: string) => experiences.find((e) => e.id === id) }
})

const sign = (body: string, secret: string) => createHmac('sha256', secret).update(Buffer.from(body).toString('base64')).digest('hex')

afterEach(() => vi.unstubAllEnvs())

describe('firma del webhook de Bold', () => {
  const body = JSON.stringify({ id: 'evt1', type: 'SALE_APPROVED' })

  it('acepta una firma válida', () => {
    vi.stubEnv('BOLD_SECRET_KEY', 's3cret')
    expect(verifySignature(body, sign(body, 's3cret'))).toBe(true)
  })
  it('rechaza firma incorrecta, ausente o cuerpo alterado', () => {
    vi.stubEnv('BOLD_SECRET_KEY', 's3cret')
    expect(verifySignature(body, sign(body, 'otra'))).toBe(false)
    expect(verifySignature(body, null)).toBe(false)
    expect(verifySignature(body + ' ', sign(body, 's3cret'))).toBe(false)
  })
  it('sin llave configurada rechaza todo', () => {
    vi.stubEnv('BOLD_SECRET_KEY', undefined as unknown as string)
    delete process.env.BOLD_SECRET_KEY
    expect(verifySignature(body, sign(body, ''))).toBe(false)
  })
  it('en modo pruebas, sin variable (Vercel no admite vacías) firma con cadena vacía', () => {
    delete process.env.BOLD_SECRET_KEY
    vi.stubEnv('BOLD_MODE', 'test')
    expect(verifySignature(body, sign(body, ''))).toBe(true)
  })
  it('llave vacía solo vale en modo pruebas', () => {
    vi.stubEnv('BOLD_SECRET_KEY', '')
    expect(verifySignature(body, sign(body, ''))).toBe(false)
    vi.stubEnv('BOLD_MODE', 'test')
    expect(verifySignature(body, sign(body, ''))).toBe(true)
  })
  it('en un despliegue de producción rechaza el modo pruebas (firma vacía)', () => {
    delete process.env.BOLD_SECRET_KEY
    vi.stubEnv('BOLD_MODE', 'test')
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(verifySignature(body, sign(body, ''))).toBe(false)
    vi.stubEnv('BOLD_SECRET_KEY', 's3cret')
    expect(verifySignature(body, sign(body, 's3cret'))).toBe(false)
  })
})

describe('parseBoldEvent', () => {
  it('extrae referencia, pago y monto', () => {
    const e = parseBoldEvent({ id: 'e1', type: 'SALE_APPROVED', subject: 'p1', data: { payment_id: 'p1', amount: { total: 130000 }, metadata: { reference: 'abc' } } })
    expect(e).toMatchObject({ eventId: 'e1', outcome: 'approved', reference: 'abc', paymentId: 'p1', amount: 130000 })
  })
  it('clasifica rechazos, anulaciones y desconocidos', () => {
    expect(parseBoldEvent({ id: '1', type: 'SALE_REJECTED' })?.outcome).toBe('rejected')
    expect(parseBoldEvent({ id: '2', type: 'VOID_APPROVED' })?.outcome).toBe('void')
    expect(parseBoldEvent({ id: '3', type: 'OTHER' })?.outcome).toBe('ignored')
    expect(parseBoldEvent({ type: 'SALE_APPROVED' })).toBeNull()
    expect(parseBoldEvent(null)).toBeNull()
  })
})

describe('validateCheckout', () => {
  const now = Date.parse('2026-10-28T15:00:00Z')
  const good = () => ({
    experienceId: 'parasail',
    date: '2026-11-05',
    slotId: 'morning_0530',
    durationId: 'vuelo',
    adults: 2,
    children: 1,
    holder: { fullName: 'Ana Pérez', email: 'ana@correo.com', phoneCountry: 'CO', phone: '3001234567' },
    consent: true,
    total: 1, // el cliente intenta fijar el precio: se ignora
  })
  const code = (fn: () => unknown) => {
    try {
      fn()
    } catch (e) {
      return e instanceof ApiError ? e.code : 'other'
    }
    return 'ok'
  }

  it('recalcula el total en el servidor (3 × $140.000)', () => {
    const r = validateCheckout(good(), now)
    expect(r.total).toBe(420000)
    expect(r.holder.phone).toBe('+57 3001234567')
    // Parasail no lleva hospedaje ni recogida: el alojamiento no se pide y queda vacío.
    expect(r.holder.lodging).toBe('')
  })
  it('rechaza datos inválidos', () => {
    expect(code(() => validateCheckout({ ...good(), experienceId: 'x' }, now))).toBe('experience')
    expect(code(() => validateCheckout({ ...good(), date: '2026-10-27' }, now))).toBe('date')
    expect(code(() => validateCheckout({ ...good(), slotId: 'night' }, now))).toBe('slot')
    expect(code(() => validateCheckout({ ...good(), adults: 0 }, now))).toBe('passengers')
    expect(code(() => validateCheckout({ ...good(), adults: 1.5 }, now))).toBe('passengers')
    expect(code(() => validateCheckout({ ...good(), consent: false }, now))).toBe('consent')
    expect(code(() => validateCheckout({ ...good(), holder: { ...good().holder, email: 'mal' } }, now))).toBe('email')
    expect(code(() => validateCheckout(null, now))).toBe('invalid_body')
  })
  it('el servidor rechaza un horario ya cerrado (mañana 9 h, tarde 3 h antes)', () => {
    const morning = { ...good(), date: '2026-10-30', slotId: 'morning_0530' }
    // 7:30 p. m. del 29 en Colombia (00:30Z del 30): todavía se puede
    expect(code(() => validateCheckout(morning, Date.parse('2026-10-30T00:30:00Z')))).toBe('ok')
    // 8:30 p. m. del 29 (01:30Z del 30): ya cerró
    expect(code(() => validateCheckout(morning, Date.parse('2026-10-30T01:30:00Z')))).toBe('slot_closed')
    const afternoon = { ...good(), date: '2026-10-30', slotId: 'afternoon_1730' }
    expect(code(() => validateCheckout(afternoon, Date.parse('2026-10-30T18:30:00Z')))).toBe('ok') // 1:30 p. m.
    expect(code(() => validateCheckout(afternoon, Date.parse('2026-10-30T19:30:00Z')))).toBe('slot_closed') // 2:30 p. m.
  })
  it('hoy en Colombia usa UTC-5', () => {
    expect(todayInColombia(Date.parse('2026-10-29T03:00:00Z'))).toBe('2026-10-28')
  })
  it('anticipo con porcentaje configurable', () => {
    expect(amountDue(390000, 100)).toBe(390000)
    expect(amountDue(390000, 30)).toBe(117000)
  })
  it('por defecto se cobra el 20% (reserva de cupo)', () => {
    delete process.env.DEPOSIT_PERCENT
    expect(amountDue(130000)).toBe(26000)
    expect(amountDue(390000)).toBe(78000)
  })
})

describe('saldo del contrato', () => {
  it('total − pagado en línea, nunca negativo', async () => {
    const { balanceDue, depositAmount } = await import('../src/lib/pricing.js')
    expect(balanceDue(130000, depositAmount(130000, 20))).toBe(104000)
    expect(balanceDue(130000, 130000)).toBe(0)
    expect(balanceDue(100000, 120000)).toBe(0)
  })
  it('anticipo + saldo siempre suman el total (aunque el anticipo se redondee)', async () => {
    const { balanceDue, depositAmount } = await import('../src/lib/pricing.js')
    for (const total of [130000, 150000, 210000, 260001, 390007, 99999]) {
      const paid = depositAmount(total, 20)
      expect(paid + balanceDue(total, paid)).toBe(total)
    }
  })
})

describe('autorización de tareas internas', () => {
  const call = async (header?: string) => {
    const { requireCronAuth } = await import('./_lib/auth.js')
    try {
      requireCronAuth(new Request('https://x/api/t', { headers: header ? { authorization: header } : {} }))
      return 'ok'
    } catch (e) {
      return e instanceof ApiError ? e.code : 'other'
    }
  }
  it('sin CRON_SECRET responde 503; con clave incorrecta 401; con la correcta pasa', async () => {
    delete process.env.CRON_SECRET
    expect(await call('Bearer abc')).toBe('cron_not_configured')
    vi.stubEnv('CRON_SECRET', 'abc')
    expect(await call()).toBe('unauthorized')
    expect(await call('Bearer zzz')).toBe('unauthorized')
    expect(await call('Bearer abc')).toBe('ok')
  })
})

describe('reservas vencidas', () => {
  it('el corte es la duración del link (30 min por defecto) más 5 min de margen', async () => {
    const { staleCutoffIso } = await import('./_lib/store.js')
    delete process.env.EXPIRE_AFTER_MINUTES
    expect(staleCutoffIso(Date.parse('2026-10-29T10:00:00Z'))).toBe('2026-10-29T09:25:00.000Z')
    expect(staleCutoffIso(Date.parse('2026-10-29T10:00:00Z'), 60)).toBe('2026-10-29T08:55:00.000Z')
  })
  it('EXPIRE_AFTER_MINUTES: valores inválidos o menores a 10 vuelven a 30', async () => {
    const { env } = await import('./_lib/env.js')
    for (const bad of ['5', 'abc', '0', '2000', '12.5']) {
      vi.stubEnv('EXPIRE_AFTER_MINUTES', bad)
      expect(env.expireAfterMinutes()).toBe(30)
    }
    vi.stubEnv('EXPIRE_AFTER_MINUTES', '45')
    expect(env.expireAfterMinutes()).toBe(45)
  })
})

describe('correos con Resend', () => {
  const booking = (over: Record<string, unknown> = {}) =>
    ({
      id: '53c198b6-2d03-4295-8fbe-5aedd31cd361',
      created_at: '2026-10-28T18:30:00Z',
      status: 'paid',
      experience_id: 'parasail',
      date: '2026-10-30',
      slot_id: 'morning_0530',
      duration_id: 'vuelo',
      adults: 2,
      children: 1,
      total_cop: 390000,
      amount_due_cop: 78000,
      lang: 'es',
      holder_name: 'Ana <b>Pérez</b>',
      holder_email: 'ana@correo.com',
      holder_phone: '+57 3001234567',
      lodging: '',
      bold_link_id: null,
      bold_payment_url: null,
      bold_payment_id: 'P1',
      paid_at: '2026-10-28T18:35:00Z',
      ...over,
    }) as never

  it('el correo del cliente muestra lo pagado y el saldo, y el del equipo el saldo a cobrar', async () => {
    const { buildPaidEmails } = await import('./_lib/email.js')
    const { customer, team } = buildPaidEmails(booking())
    expect(customer.subject).toContain('¡Tu cupo está reservado!')
    expect(customer.text).toContain('$78.000')
    expect(customer.text).toContain('$312.000') // saldo = 390.000 − 78.000
    expect(customer.text).toContain('2 adultos · 1 niño')
    expect(team.subject).toContain('Nueva reserva pagada')
    expect(team.text).toContain('SALDO A COBRAR EL DÍA: $312.000')
    expect(team.text).toContain('https://app.superchat.de/inbox/find/?wa=573001234567')
    expect(team.text).not.toContain('wa.me')
  })
  it('escapa el HTML del cliente (nombre) y no habla de alojamiento ni recogida', async () => {
    const { buildPaidEmails } = await import('./_lib/email.js')
    const { customer, team } = buildPaidEmails(booking({ holder_name: 'Ana <b>Pérez</b> <script>x</script>' }))
    for (const html of [customer.html, team.html]) {
      expect(html).not.toContain('<script>')
      expect(html).not.toContain('<b>Pérez')
    }
    expect(team.html).toContain('&lt;script&gt;')
    // Parasail no lleva hospedaje ni transporte: ninguno de los dos correos lo menciona.
    for (const text of [customer.html, customer.text, team.html, team.text]) expect(text).not.toMatch(/alojamiento|recogida|hotel/i)
  })
  it('el cliente que reservó en inglés recibe el correo en inglés', async () => {
    const { buildPaidEmails } = await import('./_lib/email.js')
    const { customer } = buildPaidEmails(booking({ lang: 'en' }))
    expect(customer.subject).toContain('Your spot is reserved!')
    expect(customer.text).toContain('Balance due on the day of the experience')
  })
  it('TEAM_EMAIL admite varias direcciones y descarta las inválidas', async () => {
    const { env } = await import('./_lib/env.js')
    vi.stubEnv('TEAM_EMAIL', 'a@x.com, b@y.co, malo, ')
    expect(env.teamEmails()).toEqual(['a@x.com', 'b@y.co'])
  })
  it('envía dos correos con reply-to e idempotencia; sin RESEND_API_KEY no envía', async () => {
    const { sendPaidEmails } = await import('./_lib/email.js')
    vi.stubEnv('TEAM_EMAIL', 'equipo@parasailcartagena.com')
    const calls: { headers: Record<string, string>; body: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ headers: init.headers, body: JSON.parse(init.body) })
      return new Response('{}', { status: 200 })
    })
    delete process.env.RESEND_API_KEY
    await sendPaidEmails(booking())
    expect(calls).toHaveLength(0)
    vi.stubEnv('RESEND_API_KEY', 're_test')
    await sendPaidEmails(booking())
    vi.unstubAllGlobals()
    expect(calls).toHaveLength(2)
    expect(calls.map((c) => c.headers['idempotency-key']).sort()).toEqual([
      'paid-customer-53c198b6-2d03-4295-8fbe-5aedd31cd361',
      'paid-team-53c198b6-2d03-4295-8fbe-5aedd31cd361',
    ])
    const toCustomer = calls.find((c) => (c.body.to as string[])[0] === 'ana@correo.com')!
    expect(toCustomer.body.reply_to).toEqual(['equipo@parasailcartagena.com'])
    expect(toCustomer.body.from).toBe('Parasail Cartagena <reservas@parasailcartagena.com>')
  })
})
