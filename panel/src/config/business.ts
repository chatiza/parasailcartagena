import type { BusinessConfig } from './types'
import { normalizeWhatsAppNumber } from '../lib/whatsapp'

const env = import.meta.env

const url = (v: string | undefined) => (v && v.trim() ? v.trim() : null)

/**
 * Configuración comercial centralizada del panel de Parasail Cartagena (los mismos datos de `src/config/site.ts` de la web).
 * Todo valor `null` es un dato PENDIENTE del negocio: nada se inventa ni se simula.
 * Los valores configurables por entorno están documentados en `.env.example`.
 */
export const business: BusinessConfig = {
  name: 'Parasail Cartagena',
  brandName: 'Parasail Cartagena',
  location: { place: 'Cartagena de Indias', city: 'Cartagena de Indias', country: 'Colombia' },
  colors: {
    sea: '#4DB7CD', // Turquesa Caribe
    coral: '#F7C304', // Amarillo Sol Caribe (CTA)
    deep: '#015CA2', // Azul Vela
    ink: '#2E3257', // Azul Marino Logotipo
    sun: '#F7C304',
    white: '#FFFFFF',
    soft: '#EEF6F8', // Bruma
  },
  assets: {
    logo: '/brand/parasail-cartagena-positivo.png',
    logoSticker: '/brand/parasail-cartagena-negativo.png',
    logoStickerSmall: '/brand/parasail-cartagena-simbolo.png',
    art: '/photos/parasail.jpg',
    map: '/photos/parasail.jpg',
  },
  whatsappNumber: normalizeWhatsAppNumber(env.VITE_WHATSAPP_NUMBER) ?? '573001325957',
  instagramUrl: url(env.VITE_INSTAGRAM_URL), // PENDIENTE: usuario oficial de Instagram
  facebookUrl: url(env.VITE_FACEBOOK_URL),
  tiktokUrl: url(env.VITE_TIKTOK_URL),
  mapsUrl: url(env.VITE_MAPS_URL), // PENDIENTE: enlace de Google Maps del punto de encuentro
  contact: { email: 'reservas@parasailcartagena.com', phone: '+573001325957', phoneDisplay: '+57 300 132 5957' },
  /** Reseñas de Parasail Cartagena en Google (la página /reseña lleva aquí al cliente). PENDIENTE: VITE_GOOGLE_REVIEW_URL. */
  googleReviewUrl: url(env.VITE_GOOGLE_REVIEW_URL),
  languages: ['es', 'en'],
  defaultLang: 'es',
  currency: 'COP',
  minAdvanceDays: 0, // PENDIENTE: confirmar anticipación mínima
  meetingPointAddress: null, // PENDIENTE: dirección exacta verificada del punto de encuentro
  /**
   * Punto final de la ruta del conductor (si hay transporte): el punto de encuentro o embarque. `query` es SOLO interno (el destino que se
   * le pasa a Google Maps). PENDIENTE: VITE_MEETING_POINT_QUERY con la dirección o las coordenadas («10.40,-75.55») del muelle.
   */
  driverMeetingPoint: {
    name: 'el punto de encuentro',
    query: url(env.VITE_MEETING_POINT_QUERY) ?? 'Cartagena de Indias, Bolívar, Colombia',
  },
  driverDestinations: {},
  policies: {
    // PENDIENTE: publicar las políticas en parasailcartagena.com y poner aquí sus enlaces.
    privacy: url(env.VITE_PRIVACY_URL),
    cancellation: url(env.VITE_CANCELLATION_URL),
    terms: url(env.VITE_TERMS_URL),
    legal: url(env.VITE_LEGAL_URL),
  },
  analytics: {
    provider: url(env.VITE_GA4_ID) ? 'ga4' : null,
    ga4Id: url(env.VITE_GA4_ID),
    metaPixelId: /^\d{8,20}$/.test(env.VITE_META_PIXEL_ID ?? '') ? env.VITE_META_PIXEL_ID! : null,
  },
  /** Pago en línea desde la web (backend en /api). Se activa con VITE_CHECKOUT_ENABLED=true. `depositPercent` es solo informativo. */
  integrations: {
    bookingApiUrl: env.VITE_CHECKOUT_ENABLED === 'true' ? '/api' : null,
    availabilityApiUrl: env.VITE_CHECKOUT_ENABLED === 'true' ? '/api' : null,
    paymentsUrl: null,
  },
  /** Minutos que dura el link de pago (solo para el aviso al cliente; manda EXPIRE_AFTER_MINUTES del servidor). */
  payWindowMinutes: Math.max(10, Math.floor(Number(env.VITE_EXPIRE_AFTER_MINUTES)) || 30),
  depositPercent: Math.min(100, Math.max(1, Number(env.VITE_DEPOSIT_PERCENT) || 20)),
}
