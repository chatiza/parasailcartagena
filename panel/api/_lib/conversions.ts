import { createHash } from 'node:crypto'
import { env } from './env.js'
import type { BookingRow } from './store.js'

const sha = (v: string): string => createHash('sha256').update(v).digest('hex')
const norm = (v: string): string => v.trim().toLowerCase()

const GRAPH_VERSION = 'v21.0'

/** Solo dígitos del teléfono (Meta pide el número con código de país, sin "+"). */
const digits = (v: string): string => v.replace(/\D/g, '')

/** Cuerpo del evento Purchase para la API de Conversiones de Meta. Datos personales siempre con hash SHA-256. */
export function buildMetaPurchase(b: BookingRow, siteUrl: string | undefined, testCode?: string) {
  const a = b.attribution ?? {}
  const [first, ...rest] = norm(b.holder_name).split(/\s+/)
  const user: Record<string, unknown> = {
    em: [sha(norm(b.holder_email))],
    ph: [sha(digits(b.holder_phone))],
    ...(first ? { fn: [sha(first)] } : {}),
    ...(rest.length ? { ln: [sha(rest.join(' '))] } : {}),
    external_id: [sha(b.id)],
    ...(a.fbp ? { fbp: a.fbp } : {}),
    ...(a.fbc ? { fbc: a.fbc } : {}),
    ...(a.ip ? { client_ip_address: a.ip } : {}),
    ...(a.ua ? { client_user_agent: a.ua } : {}),
  }
  return {
    data: [
      {
        event_name: 'Purchase',
        // Mismo id que el evento del navegador: Meta lo cuenta una sola vez.
        event_id: b.id,
        event_time: Math.floor(new Date(b.paid_at ?? Date.now()).getTime() / 1000),
        action_source: 'website',
        event_source_url: siteUrl,
        user_data: user,
        custom_data: {
          currency: 'COP',
          // Valor de la venta (no solo el anticipo): así el ROAS refleja lo que vale la reserva.
          value: b.total_cop,
          paid_online: b.amount_due_cop,
          content_type: 'product',
          content_ids: [b.experience_id],
          order_id: b.id,
        },
      },
    ],
    ...(testCode ? { test_event_code: testCode } : {}),
  }
}

/** Cuerpo del evento purchase para el Measurement Protocol de GA4. */
export function buildGa4Purchase(b: BookingRow) {
  const a = b.attribution ?? {}
  return {
    // Mismo client_id que el navegador (cookie _ga) para atribuir la compra a la sesión del anuncio.
    client_id: a.ga_client_id ?? b.id,
    timestamp_micros: new Date(b.paid_at ?? Date.now()).getTime() * 1000,
    events: [
      {
        name: 'purchase',
        params: {
          transaction_id: b.id,
          currency: 'COP',
          value: b.total_cop,
          items: [{ item_id: b.experience_id, item_name: b.experience_id, quantity: b.adults + b.children, price: b.total_cop }],
          // Una fuente deducida por el servidor (utm_source = canal) no se manda: GA4 ya conoce la fuente de la sesión por el client_id.
          ...(a.utm_source && a.utm_source !== a.canal ? { source: a.utm_source } : {}),
          ...(a.utm_medium ? { medium: a.utm_medium } : {}),
          ...(a.utm_campaign ? { campaign: a.utm_campaign } : {}),
        },
      },
    ],
  }
}

async function post(label: string, url: string, body: unknown): Promise<void> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) console.error(`[conversions] ${label}`, res.status, (await res.text().catch(() => '')).slice(0, 300))
  } catch (e) {
    console.error(`[conversions] ${label} fallido`, e)
  }
}

/** Envía la compra a Meta y GA4 desde el servidor. Sin credenciales no hace nada; nunca lanza (corre en segundo plano). */
export async function sendPurchaseConversions(b: BookingRow): Promise<void> {
  const pixel = env.metaPixelId()
  const token = env.metaCapiToken()
  const ga4 = env.ga4Id()
  const secret = env.ga4ApiSecret()
  await Promise.all([
    pixel && token
      ? post('meta', `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(pixel)}/events?access_token=${encodeURIComponent(token)}`, buildMetaPurchase(b, env.siteUrl(), env.metaTestEventCode()))
      : undefined,
    ga4 && secret
      ? post('ga4', `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(ga4)}&api_secret=${encodeURIComponent(secret)}`, buildGa4Purchase(b))
      : undefined,
  ])
}
