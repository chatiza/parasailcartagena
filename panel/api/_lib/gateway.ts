import { createPaymentLink } from './bold.js'
import { env } from './env.js'
import { logIntegration } from './integration-log.js'
import { serviceFetch } from './admin/supabase.js'
import { createWompiCheckout, wompiConfigured } from './wompi.js'

/**
 * Pasarela de pago en línea: Bold o Wompi. El administrador elige en el panel (Pagos → Transacciones en línea) cuál cobra los pagos
 * NUEVOS; cada reserva o cotización guarda con cuál se creó su link (`pay_provider`) y se sigue confirmando con esa misma, aunque
 * después se cambie de pasarela. Las columnas `bold_link_id` / `bold_payment_url` / `bold_payment_id` guardan el link, la URL y la
 * transacción de la pasarela que sea (el nombre se conserva para no tocar el resto del sistema).
 */
export type PayProvider = 'bold' | 'wompi'

export const PROVIDER_LABEL: Record<PayProvider, string> = { bold: 'Bold', wompi: 'Wompi' }

/** Pasarela de una reserva o cotización: vacío = Bold (todo lo anterior a Wompi). */
export const providerOf = (row: { pay_provider?: string | null }): PayProvider => (row.pay_provider === 'wompi' ? 'wompi' : 'bold')

export const providerConfigured = (p: PayProvider): boolean => (p === 'wompi' ? wompiConfigured() : !!env.boldApiKey())

/** Cache corto por instancia: el checkout no consulta la base en cada clic. El cambio se nota en menos de 30 s. */
let cached: { at: number; value: PayProvider } | null = null
const TTL_MS = 30_000
let warnedFallback = 0

/**
 * La pasarela que cobra hoy. Si la base no responde, la tabla aún no existe (migración sin aplicar) o la elegida no tiene llaves
 * en Vercel, se cobra con la otra que sí esté configurada (Bold primero): un ajuste mal puesto nunca deja la web sin poder cobrar.
 */
export async function activeProvider(now = Date.now()): Promise<PayProvider> {
  let chosen: PayProvider = 'bold'
  if (cached && now - cached.at < TTL_MS) chosen = cached.value
  else {
    try {
      const res = await serviceFetch('/rest/v1/payment_gateway_settings?id=eq.1&select=active_provider')
      if (res.ok) {
        const rows = (await res.json()) as { active_provider?: string }[]
        chosen = rows[0]?.active_provider === 'wompi' ? 'wompi' : 'bold'
      }
    } catch {
      // Sin base: Bold, como siempre.
    }
    cached = { at: now, value: chosen }
  }
  if (providerConfigured(chosen)) return chosen
  const other: PayProvider = chosen === 'wompi' ? 'bold' : 'wompi'
  if (providerConfigured(other)) {
    if (now - warnedFallback > 30 * 60_000) {
      warnedFallback = now
      void logIntegration(chosen, 'error', `La pasarela elegida (${PROVIDER_LABEL[chosen]}) no tiene sus llaves en Vercel: se está cobrando con ${PROVIDER_LABEL[other]}.`).catch(() => null)
    }
    return other
  }
  return chosen // ninguna configurada: el cobro fallará con «payments_not_configured», como antes
}

/** Solo para pruebas. */
export function resetProviderCache(): void {
  cached = null
  warnedFallback = 0
  templateCache = null
}

let templateCache: { at: number; value: string | undefined } | null = null

/**
 * Plantilla «completa tu pago» de Wompi (`parasail_pago_pendiente_web`): la variable SUPERCHAT_TPL_PENDING_CUSTOMER_SITE si está; si no, la que creó el
 * panel (Finanzas → En línea → «Crear plantilla»), guardada en la base. undefined = no hay (al cliente no se le envía). Nunca lanza.
 */
export async function pendingSiteTemplateId(now = Date.now()): Promise<string | undefined> {
  const fromEnv = env.superchatPendingSiteTemplate()
  if (fromEnv) return fromEnv
  if (templateCache && now - templateCache.at < 5 * 60_000) return templateCache.value
  let value: string | undefined
  try {
    const res = await serviceFetch('/rest/v1/payment_gateway_settings?id=eq.1&select=wompi_pending_template_id')
    if (res.ok) value = ((await res.json()) as { wompi_pending_template_id?: string | null }[])[0]?.wompi_pending_template_id ?? undefined
  } catch {
    value = undefined
  }
  templateCache = { at: now, value }
  return value
}


export interface CheckoutLinkInput {
  /** Referencia del cobro: el id de la reserva o `cot-<uuid>` de la cotización. */
  reference: string
  amount: number
  description: string
  callbackUrl: string
}

/** Crea el link de pago con la pasarela indicada. `id` es lo que se guarda en `bold_link_id` para conciliar después. */
export async function createCheckoutLink(provider: PayProvider, input: CheckoutLinkInput): Promise<{ provider: PayProvider; id: string; url: string }> {
  if (provider === 'wompi') {
    const link = createWompiCheckout({
      reference: input.reference,
      amount: input.amount,
      redirectUrl: input.callbackUrl,
      expiresAt: new Date(Date.now() + env.expireAfterMinutes() * 60_000),
    })
    return { provider, ...link }
  }
  const link = await createPaymentLink(input)
  return { provider, ...link }
}
