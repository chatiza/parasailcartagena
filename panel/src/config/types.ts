/** Importe en COP. `null` = tarifa NO definida por el negocio (pendiente). Nunca usar 0 como "desconocido". */
export type Money = number | null

/** Parasail Cartagena vende un solo producto: el vuelo en parasail (proveedor: Marine Parasail). */
export type ExperienceId = 'parasail'
/** Los horarios extra de una misma franja llevan la hora en el id (p. ej. morning_0530); morning y afternoon son los originales (5:00 a. m. y 5:00 p. m.). */
export type SlotId = 'morning' | 'morning_0530' | 'morning_0630' | 'morning_0900' | 'morning_1100' | 'afternoon' | 'afternoon_1400' | 'afternoon_1600' | 'afternoon_1730' | 'sunset' | 'night'
export type Lang = 'es' | 'en'

export interface Rates {
  adult: Money
  child: Money
  /** Tarifa fija por grupo/reserva completa. Si es un número, reemplaza a adulto/niño. */
  group: Money
}

export interface DurationOption {
  id: string
  minutes: number
  rates: Rates
  /** Precio regular por adulto (solo informativo, se muestra tachado). `undefined` = sin promoción. Debe ser un precio real. */
  regularAdult?: Money
  /** Ajustes de tarifa por horario (solo los campos definidos reemplazan a `rates`). */
  slotRates?: Partial<Record<SlotId, Partial<Rates>>>
}

export interface SlotOption {
  id: SlotId
  /** Hora de inicio "HH:mm". `null` = pendiente de definir por operaciones. */
  startTime: string | null
  /** Hora de recogida (si hay transporte) "HH:mm". Opcional. */
  pickupTime?: string | null
  /** Horas antes de la recogida (o de la salida) en que se cierra la reserva. `undefined` = sin límite. */
  closesHoursBefore?: number
}

export interface ExtraOption {
  id: string
  perPerson: boolean
  price: Money
}

export interface ExperienceConfig {
  id: ExperienceId
  /** Ruta pública de la fotografía (p. ej. "/photos/parasail.jpg"). `null` = pendiente: se usa arte de marca. */
  photo: string | null
  /** Variantes responsivas de la foto (atributo `srcset`), p. ej. "/photos/a-700.webp 700w, /photos/a.webp 1000w". */
  photoSrcSet?: string
  /** Posición del recorte del arte de marca mientras no haya fotografía. */
  artPosition: string
  /** Encuadre de la fotografía (object-position) en tarjetas de proporción 4:3 / 16:9. */
  photoPosition: string
  durations: DurationOption[]
  slots: SlotOption[]
  /** Cupo máximo por solicitud. `null` = pendiente (sin límite aplicado). */
  maxPassengers: number | null
  /** Edad máxima para tarifa infantil. `null` = pendiente de confirmar. */
  childMaxAge: number | null
  extras: ExtraOption[]
}

export interface BusinessConfig {
  name: string
  brandName: string
  location: { place: string; city: string; country: string }
  colors: Record<'sea' | 'coral' | 'deep' | 'ink' | 'sun' | 'white' | 'soft', string>
  assets: { logo: string; logoSticker: string; logoStickerSmall: string; art: string; map: string }
  /** Número internacional solo dígitos, o `null` si falta/ es inválido. */
  whatsappNumber: string | null
  instagramUrl: string | null
  /** Redes opcionales: `null` = no se muestra el icono. */
  facebookUrl: string | null
  tiktokUrl: string | null
  /** Enlace de Google Maps del punto de encuentro. `null` = pendiente. */
  mapsUrl: string | null
  /** Datos de contacto visibles en el pie de página. */
  contact: { email: string; phone: string; phoneDisplay: string }
  /** Reseñas de Parasail Cartagena en Google (la página /reseña lleva aquí al cliente). `null` = pendiente. */
  googleReviewUrl: string | null
  languages: Lang[]
  defaultLang: Lang
  currency: 'COP'
  /** Días mínimos de anticipación para solicitar. PENDIENTE de confirmar con el negocio (0 = desde hoy). */
  minAdvanceDays: number
  /** Dirección exacta del punto de encuentro: PENDIENTE. `null` hasta verificarla. */
  meetingPointAddress: string | null
  /** Destino final de la ruta del conductor en Google Maps (nombre visible y búsqueda o coordenadas «lat,lng»). */
  driverMeetingPoint: { name: string; query: string }
  /** Destino de la ruta por producto cuando no es el punto de encuentro general. */
  driverDestinations: Partial<Record<ExperienceId, { name: string; query: string }>>
  policies: Record<'privacy' | 'cancellation' | 'terms' | 'legal', string | null>
  analytics: { provider: 'ga4' | null; ga4Id: string | null; metaPixelId: string | null }
  /** Porcentaje que se cobra en línea (solo informativo: el servidor es la fuente de verdad). */
  depositPercent: number
  /** Minutos que dura el link de pago (informativo; el servidor es la fuente de verdad). */
  payWindowMinutes: number
  /** URLs de integraciones (backend/pagos). `bookingApiUrl` activa el pago en línea. */
  integrations: { bookingApiUrl: string | null; availabilityApiUrl: string | null; paymentsUrl: string | null }
}
