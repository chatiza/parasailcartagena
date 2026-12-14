/**
 * Canal de llegada de una venta web: de dónde vino el cliente (Google búsqueda, ficha de Google, Instagram, link recomendado…).
 * Lo deciden el servidor al guardar la reserva y el panel al mostrarla, con las mismas reglas. Sin datos personales.
 *
 * Señales, de la más fuerte a la más débil:
 *  1. `?origen=` o `?ref=` en el enlace (los enlaces que pone el equipo: bio de Instagram, ficha de Google, link para recomendar).
 *  2. Clic de anuncio (gclid → Google Ads) o UTM con medio de pago (Meta / Google Ads).
 *  3. UTM sin pago (utm_source=instagram, utm_campaign=ficha…).
 *  4. La página de donde venía el navegador (`referrer`, solo el dominio): google.* → búsqueda, maps → ficha, instagram.com → Instagram…
 *  5. Nada de lo anterior → directo (escribió la dirección, un link compartido por WhatsApp o una app que no manda la página de origen).
 */

export type Channel =
  | 'google_ads'
  | 'meta_ads'
  | 'google_ficha'
  | 'google_organico'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'whatsapp'
  | 'recomendado'
  | 'buscador'
  | 'ia'
  | 'otro_sitio'
  | 'directo'

export const CHANNEL_LABEL: Record<Channel, string> = {
  google_ads: 'Google Ads (anuncio)',
  meta_ads: 'Meta Ads (anuncio Facebook / Instagram)',
  google_ficha: 'Google · ficha del negocio (Maps)',
  google_organico: 'Google · búsqueda (SEO)',
  instagram: 'Instagram (perfil / publicación)',
  facebook: 'Facebook (página / publicación)',
  tiktok: 'TikTok',
  whatsapp: 'WhatsApp (link enviado)',
  recomendado: 'Link recomendado',
  buscador: 'Otro buscador (Bing, DuckDuckGo…)',
  ia: 'Asistente de IA (ChatGPT, Gemini…)',
  otro_sitio: 'Otra página web',
  directo: 'Directo / sin rastro',
}

/** Abreviatura para las insignias del panel (el nombre completo sale al pasar el cursor). Incluye los orígenes de reservas viejas. */
export const CHANNEL_SHORT: Record<string, string> = {
  google_ads: 'G-ADS', meta_ads: 'META', google_ficha: 'FICHA', google_organico: 'SEO',
  instagram: 'IG', facebook: 'FB', tiktok: 'TT', whatsapp: 'WA', recomendado: 'REF',
  buscador: 'BUSC', ia: 'IA', otro_sitio: 'OTRA', directo: 'DIR',
  google: 'GOOGLE', ig: 'IG', fb: 'FB',
}

/** «instagram» → «IG»; un utm_source propio (ej. «verano») sale tal cual. */
export const channelShort = (v: string | null | undefined): string | null => {
  const k = (v ?? '').trim()
  return k ? (CHANNEL_SHORT[k.toLowerCase()] ?? k) : null
}

/** Nombre completo para el texto al pasar el cursor. */
export const channelName = (v: string | null | undefined): string | null => {
  const k = (v ?? '').trim()
  return k ? ((CHANNEL_LABEL as Record<string, string>)[k.toLowerCase()] ?? k) : null
}

/** Valores de `?origen=` que entiende la web (y sus alias). */
const ORIGEN: Record<string, Channel> = {
  ficha: 'google_ficha', gbp: 'google_ficha', maps: 'google_ficha', gmaps: 'google_ficha', google_ficha: 'google_ficha', perfil_google: 'google_ficha',
  google: 'google_organico', seo: 'google_organico', google_organico: 'google_organico',
  instagram: 'instagram', ig: 'instagram', bio: 'instagram',
  facebook: 'facebook', fb: 'facebook',
  tiktok: 'tiktok', tt: 'tiktok',
  whatsapp: 'whatsapp', wa: 'whatsapp',
  recomendado: 'recomendado', referido: 'recomendado', ref: 'recomendado', amigo: 'recomendado',
  pauta: 'meta_ads', ads: 'meta_ads', meta_ads: 'meta_ads',
  google_ads: 'google_ads',
}

const PAID = new Set(['cpc', 'ppc', 'paid', 'paidsocial', 'paid_social', 'paid-social', 'ads', 'pauta', 'display', 'cpm'])
const FICHA_HINT = /(^|[^a-z])(ficha|gbp|gmb|maps|business[_ -]?profile|perfil)([^a-z]|$)/i

export interface ChannelInput {
  origen?: string
  ref?: string
  utm_source?: string
  utm_medium?: string
  utm_campaign?: string
  gclid?: string
  fbclid?: string
  /** Solo el dominio de la página anterior (ej. «www.google.com»). */
  referrer?: string
}

const low = (v: string | undefined): string => (v ?? '').trim().toLowerCase()

/** Dominio → canal (sin parámetros: la búsqueda orgánica de Google nunca trae gclid). */
export function channelFromReferrer(host: string | undefined): Channel | null {
  const h = low(host).replace(/^www\./, '')
  if (!h) return null
  if (h.startsWith('maps.google.') || h === 'maps.app.goo.gl' || h === 'g.page' || h === 'business.google.com') return 'google_ficha'
  if (/(^|\.)google\.[a-z.]+$/.test(h) || h === 'googleadservices.com' || h.endsWith('.googlesyndication.com')) return 'google_organico'
  if (/(^|\.)instagram\.com$/.test(h)) return 'instagram'
  if (/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/.test(h)) return 'facebook'
  if (/(^|\.)tiktok\.com$/.test(h)) return 'tiktok'
  if (/(^|\.)(whatsapp\.com|wa\.me)$/.test(h)) return 'whatsapp'
  if (/(^|\.)(bing\.com|duckduckgo\.com|yahoo\.com|ecosia\.org|yandex\.[a-z]+|brave\.com)$/.test(h)) return 'buscador'
  if (/(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|claude\.ai)$/.test(h)) return 'ia'
  return 'otro_sitio'
}

export function resolveChannel(a: ChannelInput): Channel {
  const origen = low(a.origen)
  if (origen && ORIGEN[origen]) return ORIGEN[origen]
  if (a.ref?.trim()) return 'recomendado'

  const src = low(a.utm_source)
  const medium = low(a.utm_medium)
  const campaign = low(a.utm_campaign)
  const fromRef = channelFromReferrer(a.referrer)

  if (a.gclid?.trim()) return 'google_ads'
  if (PAID.has(medium)) return /google|adwords|youtube/.test(src) ? 'google_ads' : 'meta_ads'
  if (src) {
    if (/google|gbp|gmb/.test(src)) return FICHA_HINT.test(`${src} ${medium} ${campaign}`) ? 'google_ficha' : 'google_organico'
    if (ORIGEN[src]) return ORIGEN[src]
    if (/instagram/.test(src)) return 'instagram'
    if (/facebook/.test(src)) return 'facebook'
  }
  if (fromRef) return fromRef
  // fbclid sin página de origen ni UTM: clic desde Facebook o Instagram (publicación o anuncio sin etiquetar).
  if (a.fbclid?.trim()) return 'facebook'
  return 'directo'
}

/** El dominio de una URL de referencia, solo si es de otro sitio (nunca la ruta ni los parámetros). */
export function referrerHost(referrer: string, ownHost: string): string | undefined {
  try {
    const u = new URL(referrer)
    if (!/^https?:$/.test(u.protocol)) return undefined
    const host = u.hostname.toLowerCase()
    const own = ownHost.toLowerCase().replace(/^www\./, '')
    if (host.replace(/^www\./, '') === own) return undefined
    // Google Maps comparte dominio con la búsqueda: la ruta /maps sí cuenta (sin guardar nada más).
    if (/(^|\.)google\.[a-z.]+$/.test(host) && u.pathname.startsWith('/maps')) return 'maps.google.com'
    return host.slice(0, 100)
  } catch {
    return undefined
  }
}
