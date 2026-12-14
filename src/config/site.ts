/**
 * PARASAIL CARTAGENA — Datos comerciales centralizados
 * ------------------------------------------------------------
 * Este es el ÚNICO lugar donde se editan teléfonos, correos, redes,
 * ubicación, datos legales y condiciones de operación.
 *
 * Regla: nada se inventa. Todo valor `null` es un dato pendiente de
 * confirmar por la operación. Los componentes ocultan automáticamente
 * cualquier bloque cuyo dato esté en `null`.
 */

export const site = {
  /**
   * Modo de publicación del dominio.
   * - "espera":   solo se publica la página de espera (una pantalla, sin scroll) en "/".
   *               La web completa y /lanzamiento no se muestran.
   * - "completo": se publica la web completa.
   * Para lanzar: cambiar a "completo", hacer commit y push a main.
   */
  mode: "espera" as "espera" | "completo",

  name: "Parasail Cartagena",
  legalName: null as string | null,
  tagline: "Cartagena se vive desde el cielo.",
  description:
    "Parasail en Cartagena de Indias. Vuela sobre el Caribe colombiano y descubre la ciudad desde una perspectiva extraordinaria. Reserva directo por WhatsApp.",
  /**
   * URL canónica: debe ser el dominio PRINCIPAL configurado en Vercel
   * (parasailcartagena.com; www.parasailcartagena.com redirige aquí).
   * WhatsApp y Google leen la imagen y el canónico desde esta URL.
   */
  url: "https://parasailcartagena.com",
  /** Dominio para mostrar en piezas impresas y textos (sin www). */
  domain: "parasailcartagena.com",
  locale: "es_CO",
  language: "es",

  contact: {
    /** Formato visible */
    phoneDisplay: "+57 300 132 5957",
    /** Formato internacional E.164 */
    phoneE164: "+573001325957",
    /** Número para wa.me (sin + ni espacios) */
    whatsapp: "573001325957",
    email: "reservas@parasailcartagena.com",
  },

  /** Redes sociales: completar con la URL oficial. Si es null, el botón no se muestra. */
  social: {
    instagram: null as null | { handle: string; url: string },
    tiktok: null as null | { handle: string; url: string },
    facebook: null as null | { url: string },
    youtube: null as null | { url: string },
  },

  /** Ubicación real del punto de encuentro / embarque. */
  location: {
    city: "Cartagena de Indias",
    region: "Bolívar",
    country: "CO",
    meetingPointName: null as string | null,
    address: null as string | null,
    /** Enlace de Google Maps del punto exacto */
    mapsUrl: null as string | null,
    /** Coordenadas del punto de encuentro (activan el mapa embebido) */
    lat: null as number | null,
    lng: null as number | null,
    /** Indicaciones paso a paso para llegar */
    directions: [] as string[],
  },

  /** Datos legales y de confianza. Solo se muestran si existen. */
  legal: {
    /** Registro Nacional de Turismo */
    rnt: null as string | null,
    nit: null as string | null,
    /** Ej.: "Embarcación con matrícula DIMAR ..." */
    maritimeLicense: null as string | null,
    /** Ej.: "Póliza de responsabilidad civil con ..." */
    insurance: null as string | null,
  },

  /** Condiciones de operación. Se publican solo cuando están confirmadas. */
  operation: {
    schedule: "Salidas a las 9:00 a. m., 11:00 a. m., 2:00 p. m. y 4:00 p. m." as string | null,
    flightDuration: null as string | null,
    totalDuration: null as string | null,
    minAge: null as string | null,
    weightLimits: null as string | null,
    flyersPerFlight: null as string | null,
    priceFrom: null as string | null,
    includes: [] as string[],
    weatherPolicy: null as string | null,
  },

  /** Opiniones verificadas: enlaces a perfiles públicos. */
  reviews: {
    googleUrl: null as string | null,
    tripadvisorUrl: null as string | null,
  },
} as const;

export type Site = typeof site;

/**
 * Mensajes de WhatsApp prellenados por punto de contacto.
 * El `ref` viaja al final del mensaje para atribuir el lead en el CRM.
 */
export const whatsappMessages = {
  default: "Hola Parasail Cartagena, quiero reservar mi experiencia de vuelo. ¿Me ayudan con disponibilidad?",
  hero: "Hola Parasail Cartagena, quiero reservar mi experiencia de vuelo sobre Cartagena. ¿Qué disponibilidad tienen?",
  final: "Hola, quiero volar con Parasail Cartagena. ¿Me cuentan cómo reservar?",
  floating: "Hola Parasail Cartagena, tengo una pregunta sobre la experiencia de vuelo.",
  launch: "Hola, vi el lanzamiento de Parasail Cartagena y quiero ser de los primeros en volar. ¿Cómo reservo?",
  espera: "Hola Parasail Cartagena, vi que muy pronto empiezan los vuelos. Quiero que me avisen cuando abran las reservas.",
  group: "Hola Parasail Cartagena, queremos volar en grupo. ¿Nos ayudan con la reserva?",
  location: "Hola Parasail Cartagena, ¿me comparten la ubicación exacta del punto de encuentro?",
} as const;

export type WhatsAppContext = keyof typeof whatsappMessages;

export function whatsappUrl(context: WhatsAppContext = "default", ref?: string) {
  const text = whatsappMessages[context] + (ref ? `\n\n[ref: ${ref}]` : "");
  return `https://wa.me/${site.contact.whatsapp}?text=${encodeURIComponent(text)}`;
}

export const mailto = (subject = "Reserva Parasail Cartagena") =>
  `mailto:${site.contact.email}?subject=${encodeURIComponent(subject)}`;

export const tel = () => `tel:${site.contact.phoneE164}`;

/** Coordenadas geográficas de la ciudad (dato público, usado como elemento gráfico). */
export const cityCoordinates = "10°25′N · 75°32′W";
