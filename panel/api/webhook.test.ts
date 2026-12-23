import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './bold-webhook.js'
import type { BookingRow } from './_lib/store.js'

const ID = '53c198b6-2d03-4295-8fbe-5aedd31cd361'
const base = (status: BookingRow['status']): BookingRow =>
  ({
    id: ID,
    created_at: '2026-10-28T18:30:00Z',
    status,
    experience_id: 'cabalgata',
    date: '2026-10-30',
    slot_id: 'morning',
    duration_id: 'h1',
    adults: 2,
    children: 0,
    total_cop: 260000,
    amount_due_cop: 52000,
    lang: 'es',
    holder_name: 'Ana Pérez',
    holder_email: 'ana@correo.com',
    holder_phone: '+57 3001234567',
    lodging: 'Hotel Sol',
    bold_link_id: 'LNK_X',
    bold_payment_url: null,
    bold_payment_id: null,
    paid_at: status === 'paid' ? '2026-10-28T18:35:00Z' : null,
  }) as BookingRow

let sent: { host: string; body: Record<string, unknown> }[]
let ledger: Record<string, unknown>[]
let integrationLog: Record<string, unknown>[]
let resolvedLog: string[] // URLs de los PATCH a integration_log (alertas que se dan por resueltas)
let stored: BookingRow
let patchFails: boolean // simula que la base no guarda el cambio (la fila no se modifica y no devuelve nada)
let gate: { arrived: number; open: () => void; opened: Promise<void> } | null // hace coincidir dos avisos: ambos leen la reserva antes de que alguno la actualice

const signedRequest = (amount = 52000) => {
  const body = JSON.stringify({
    id: 'evt-1',
    type: 'SALE_APPROVED',
    subject: 'PAY1',
    data: { payment_id: 'PAY1', amount: { currency: 'COP', total: amount }, metadata: { reference: ID } },
  })
  const signature = createHmac('sha256', 'secreto').update(Buffer.from(body).toString('base64')).digest('hex')
  return new Request('https://x/api/bold-webhook', { method: 'POST', headers: { 'x-bold-signature': signature }, body })
}

beforeEach(() => {
  sent = []
  ledger = []
  integrationLog = []
  resolvedLog = []
  patchFails = false
  gate = null
  for (const [k, v] of Object.entries({
    BOLD_SECRET_KEY: 'secreto',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k',
    RESEND_API_KEY: 're_test',
    TEAM_EMAIL: 'equipo@parasailcartagena.com',
    SUPERCHAT_API_KEY: 'sk',
    SUPERCHAT_CHANNEL_ID: 'mc1',
    ADVISOR_WHATSAPP: '+573101112233',
    SUPERCHAT_TPL_PAID_CUSTOMER: 'tpl_pc',
    SUPERCHAT_TPL_PAID_ADVISOR: 'tpl_pa',
  }))
    vi.stubEnv(k, v)
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET'
    if (url.includes('/rest/v1/bookings') && method === 'GET') {
      const snapshot = JSON.stringify([stored]) // lo que ve quien pregunta AHORA (antes de que otro aviso actualice)
      if (gate) {
        gate.arrived += 1
        if (gate.arrived >= 2) gate.open()
        await gate.opened
      }
      return new Response(snapshot, { status: 200 })
    }
    if (url.includes('/rest/v1/bookings') && method === 'PATCH') {
      if (patchFails) return new Response('[]', { status: 200 })
      // Igual que la base: con «status=neq.paid» solo cambia la fila si todavía no está pagada (si no, no devuelve nada).
      if (url.includes('status=neq.paid') && stored.status === 'paid') return new Response('[]', { status: 200 })
      stored = { ...stored, ...JSON.parse(init.body ?? '{}') }
      return new Response(JSON.stringify([stored]), { status: 200 })
    }
    if (url.includes('/rest/v1/booking_events')) return new Response('', { status: 201 })
    if (url.includes('/rest/v1/payments')) {
      ledger.push(JSON.parse(init.body ?? '{}'))
      return new Response('', { status: 201 })
    }
    if (url.includes('/rest/v1/integration_log') && method === 'PATCH') {
      resolvedLog.push(decodeURIComponent(url))
      return new Response('', { status: 204 })
    }
    if (url.includes('/rest/v1/integration_log')) {
      integrationLog.push(JSON.parse(init.body ?? '{}'))
      return new Response('', { status: 201 })
    }
    if (url.includes('api.superchat.com') && !url.endsWith('/messages')) return new Response('{"results":[]}', { status: 200 }) // busca su chat para el botón
    sent.push({ host: new URL(url).host, body: JSON.parse(init.body ?? '{}') })
    return new Response('{}', { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const settle = () => new Promise((r) => setTimeout(r, 30)) // los avisos corren en segundo plano

describe('webhook de Bold: pago aprobado', () => {
  it('pasa la reserva a pagada y avisa por WhatsApp (cliente y asesor) y por correo (cliente y equipo)', async () => {
    stored = base('pending_payment')
    const res = await POST(signedRequest())
    expect(res.status).toBe(200)
    expect(stored.status).toBe('paid')
    await settle()
    const wa = sent.filter((s) => s.host === 'api.superchat.com')
    expect(wa.map((s) => (s.body.content as { template_id: string }).template_id).sort()).toEqual(['tpl_pa', 'tpl_pc'])
    expect(sent.filter((s) => s.host === 'api.resend.com')).toHaveLength(2)
  })
  it('un reintento del mismo aviso de Bold no vuelve a enviar nada', async () => {
    stored = base('paid')
    const res = await POST(signedRequest())
    expect(res.status).toBe(200)
    await settle()
    expect(sent).toHaveLength(0)
  })
  it('un aviso que llega después de que la conciliación confirmó el pago cierra la alerta de «webhook no llegó»', async () => {
    stored = base('paid')
    await POST(signedRequest())
    await settle()
    expect(sent).toHaveLength(0)
    expect(resolvedLog).toHaveLength(1)
    expect(resolvedLog[0]).toContain(`booking_id=eq.${ID}`)
    expect(resolvedLog[0]).toContain('resolved_at=is.null')
    expect(resolvedLog[0]).toContain('message=like.Pago confirmado consultando a Bold*')
  })
  it('un pago que entra por el aviso normal no toca alertas', async () => {
    stored = base('pending_payment')
    await POST(signedRequest())
    await settle()
    expect(resolvedLog).toHaveLength(0)
  })
  it('dos avisos casi simultáneos del mismo pago (Bold repite): solo el primero envía; el segundo no manda nada', async () => {
    stored = base('pending_payment')
    let open!: () => void
    const opened = new Promise<void>((r) => (open = r))
    gate = { arrived: 0, open, opened } // los dos leen «pendiente» antes de que alguno la deje pagada: la carrera real
    const [a, b] = await Promise.all([POST(signedRequest()), POST(signedRequest())])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(stored.status).toBe('paid')
    await settle()
    const wa = sent.filter((s) => s.host === 'api.superchat.com')
    expect(wa.map((s) => (s.body.content as { template_id: string }).template_id).sort()).toEqual(['tpl_pa', 'tpl_pc']) // una vez cada uno, no dos
    expect(sent.filter((s) => s.host === 'api.resend.com')).toHaveLength(2) // un correo al cliente y uno al equipo
    // Sin errores de correo ni de envío (el Superchat simulado no devuelve la conversación, y eso solo afecta al paso de moverla de buzón).
    expect(integrationLog.filter((l) => l.level === 'error' && !String(l.message).includes('buzón web'))).toHaveLength(0)
    expect(integrationLog).toContainEqual(expect.objectContaining({ source: 'bold', level: 'info', message: expect.stringContaining('repetido') }))
  })
  it('si Bold aprobó pero no se pudo guardar el cambio (y nadie más la dejó pagada): no envía nada y deja el error a la vista', async () => {
    stored = base('pending_payment')
    patchFails = true
    const res = await POST(signedRequest())
    expect(res.status).toBe(200)
    expect(stored.status).toBe('pending_payment')
    await settle()
    expect(sent).toHaveLength(0)
    expect(integrationLog).toContainEqual(expect.objectContaining({ source: 'bold', level: 'error', message: expect.stringContaining('no se pudo marcar la reserva como pagada'), booking_id: ID }))
  })
  it('una reserva rechazada o expirada que luego se paga también pasa a pagada y avisa (cualquier estado distinto de «pagada»)', async () => {
    stored = base('payment_failed')
    expect((await POST(signedRequest())).status).toBe(200)
    expect(stored.status).toBe('paid')
    await settle()
    expect(sent.filter((s) => s.host === 'api.superchat.com')).toHaveLength(2)
  })
  it('un monto distinto al cobrado no confirma la reserva ni envía avisos', async () => {
    stored = base('pending_payment')
    const res = await POST(signedRequest(1000))
    expect(res.status).toBe(200)
    expect(stored.status).toBe('pending_payment')
    await settle()
    expect(sent).toHaveLength(0)
    // El dinero no se pierde: queda en el ledger para revisión manual y el problema en la bitácora de integraciones.
    expect(ledger).toEqual([
      expect.objectContaining({ booking_id: ID, kind: 'manual', status: 'pending_verification', amount_cop: 1000, provider_txn_id: 'PAY1', source_key: 'bold:evt-1', verification_result: 'monto_distinto' }),
    ])
    expect(integrationLog).toContainEqual(expect.objectContaining({ source: 'bold', level: 'error', booking_id: ID }))
  })
  it('una venta de otro comercio (referencia que no es una reserva de Parasail Cartagena) se ignora con 200 sin guardar ni registrar nada', async () => {
    const body = JSON.stringify({ id: 'evt-otro', type: 'SALE_APPROVED', subject: 'PAY9', data: { payment_id: 'PAY9', amount: { currency: 'COP', total: 90000 }, metadata: { reference: 'CSA-MEB1ID' } } })
    const signature = createHmac('sha256', 'secreto').update(Buffer.from(body).toString('base64')).digest('hex')
    const res = await POST(new Request('https://x/api/bold-webhook', { method: 'POST', headers: { 'x-bold-signature': signature }, body }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ignored: 'not_parasail' })
    expect(ledger).toHaveLength(0)
    expect(integrationLog).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('una firma inválida se rechaza sin tocar nada', async () => {
    stored = base('pending_payment')
    const req = new Request('https://x/api/bold-webhook', { method: 'POST', headers: { 'x-bold-signature': 'mala' }, body: '{}' })
    expect((await POST(req)).status).toBe(401)
    expect(stored.status).toBe('pending_payment')
    expect(sent).toHaveLength(0)
    await settle()
    // Queda registrado (para que un secreto mal configurado no pase en silencio) y no más de una vez cada 10 minutos.
    expect(integrationLog).toEqual([expect.objectContaining({ source: 'bold', level: 'error', message: expect.stringContaining('FIRMA INVÁLIDA') })])
    expect((await POST(new Request('https://x/api/bold-webhook', { method: 'POST', headers: { 'x-bold-signature': 'mala' }, body: '{}' }))).status).toBe(401)
    await settle()
    expect(integrationLog).toHaveLength(1)
  })
})

describe('registro de correos (Resend)', () => {
  it('cada correo queda en la bitácora con la respuesta de Resend, sin guardar el correo completo', async () => {
    stored = base('pending_payment')
    const res = await POST(signedRequest())
    expect(res.status).toBe(200)
    await settle()
    const mail = integrationLog.filter((l) => l.source === 'email')
    expect(mail).toHaveLength(2)
    expect(mail.map((l) => l.level)).toEqual(['info', 'info'])
    expect(JSON.stringify(mail)).not.toContain('ana@correo.com')
    expect(mail.some((l) => String(l.message).includes('al cliente'))).toBe(true)
    expect(mail.some((l) => String(l.message).includes('al equipo'))).toBe(true)
  })
})
