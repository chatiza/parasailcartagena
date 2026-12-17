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
    /** Muelle de salida (lo confirmó la operación el 17-dic-2026). */
    meetingPointName: "Muelle de los Pegasos" as string | null,
    /** Dónde se vuela (lo confirmó la operación el 17-dic-2026). */
    flightArea: "Frente a las playas de Castillogrande" as string | null,
    address: null as string | null,
    /** Enlace de Google Maps del punto exacto */
    mapsUrl: "https://www.google.com/maps/search/?api=1&query=Muelle%20de%20los%20Pegasos%2C%20Cartagena" as string | null,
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
    /** Las mismas salidas, una por una (chips de /agencias). Deben coincidir con `schedule` y con el panel. */
    departures: ["9:00 a. m.", "11:00 a. m.", "2:00 p. m.", "4:00 p. m."] as string[],
    flightDuration: "10 a 13 minutos en el aire" as string | null,
    totalDuration: "2 horas navegando en lancha por la bahía" as string | null,
    minAge: null as string | null,
    weightLimits: null as string | null,
    flyersPerFlight: "Hasta 3 personas por vuelo" as string | null,
    priceFrom: null as string | null,
    /** Confirmado el 16-dic-2026. No incluye hospedaje ni transporte. */
    includes: [
      "2 horas navegando en lancha por la bahía",
      "10 a 13 minutos en el aire",
      "Hasta 3 personas por vuelo",
      "Arnés y chaleco salvavidas",
    ] as string[],
    notIncluded: ["Hospedaje", "Transporte"] as string[],
    weatherPolicy: null as string | null,
  },

  /**
   * Agencias aliadas (página /agencias, 17-dic-2026).
   * La agencia paga la tarifa neta y vende al precio público; la diferencia es su ganancia.
   */
  agencies: {
    netPriceCop: 220000,
    salePriceCop: 250000,
    /** Llave Bre-B para abonos y pagos de agencias. */
    breB: { key: "0094077303", holder: "Parasail Cartagena" },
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
  espera: "Hola Parasail Cartagena, quiero reservar mi vuelo. ¿Qué disponibilidad tienen?",
  group: "Hola Parasail Cartagena, queremos volar en grupo. ¿Nos ayudan con la reserva?",
  location: "Hola Parasail Cartagena, ¿me comparten la ubicación exacta del punto de encuentro?",
  agencias: "Hola Parasail Cartagena, soy de una agencia y quiero reservar para mis clientes.",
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
