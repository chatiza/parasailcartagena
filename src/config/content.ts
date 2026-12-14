/**
 * PARASAIL CARTAGENA — Textos del sitio
 * ------------------------------------------------------------
 * Copy editable sin tocar componentes. Voz de marca: serena, precisa,
 * sensorial. Frases cortas. Casi sin exclamaciones. Nunca prometer
 * datos de operación que no estén confirmados en src/config/site.ts.
 */

import type { MediaId } from "./media";
import { site } from "./site";

export const hero = {
  eyebrow: "Cartagena de Indias · Caribe colombiano",
  title: ["Cartagena", "se ve diferente", "desde el cielo."],
  subtitle:
    "Descubre el Caribe colombiano desde una perspectiva extraordinaria. Vive una experiencia que recordarás para siempre.",
  primary: "Reservar mi experiencia",
  secondary: "Descubrir la experiencia",
};

export const experiencia = {
  eyebrow: "La experiencia",
  title: "No es solo volar. Es sentir Cartagena desde otra perspectiva.",
  beats: [
    {
      label: "Primero",
      title: "El silencio",
      text: "La lancha acelera, el parasail se abre y el ruido de la playa se queda abajo. Arriba solo hay viento, mar y una ciudad que nunca habías visto así.",
    },
    {
      label: "Después",
      title: "La escala",
      text: "Las torres se vuelven una línea, el Caribe deja de ser playa y se convierte en horizonte. Por un momento, todo cabe en una sola mirada.",
    },
    {
      label: "Al final",
      title: "La historia",
      text: "Regresas con una sonrisa que no se va y una historia que vas a contar durante años. Eso es lo que realmente te llevas de Cartagena.",
    },
  ],
};

/**
 * Lugares de "Cartagena desde el cielo".
 * `visibleFromFlight`: confirmar con la operación.
 *   true  → se marca como "Vista del vuelo"
 *   false → se marca como "Contexto de la ciudad"
 *   null  → por confirmar (se muestra como contexto hasta confirmar)
 */
export const lugares: Array<{
  id: string;
  name: string;
  text: string;
  media: MediaId;
  visibleFromFlight: boolean | null;
}> = [
  { id: "bocagrande", name: "Bocagrande", text: "El frente de torres que se asoma al Caribe. El skyline de la Cartagena moderna.", media: "bocagrande", visibleFromFlight: null },
  { id: "castillogrande", name: "Castillogrande", text: "La punta serena entre el mar abierto y la bahía interna, famosa por sus atardeceres.", media: "castillogrande", visibleFromFlight: null },
  { id: "laguito", name: "El Laguito", text: "El extremo de la península: laguna, playa y agua calma.", media: "laguito", visibleFromFlight: null },
  { id: "bahia", name: "La Bahía", text: "El puerto histórico del Caribe, donde la ciudad se abre al agua.", media: "bahia", visibleFromFlight: null },
  { id: "mar", name: "Mar Caribe", text: "Horizonte abierto. Azul en todas las direcciones.", media: "marCaribe", visibleFromFlight: null },
  { id: "centro", name: "Arquitectura de Cartagena", text: "Cúpulas, campanarios y murallas: la ciudad Patrimonio de la Humanidad.", media: "ciudadAmurallada", visibleFromFlight: null },
];

export const momentos: Array<{ n: string; title: string; text: string; media: MediaId }> = [
  { n: "01", title: "Llegada", text: "Llegas al punto de encuentro y el equipo de Parasail Cartagena te recibe. Aquí empieza la historia.", media: "llegada" },
  { n: "02", title: "Preparación", text: "Chaleco, arnés y una explicación clara de cada paso. Volar es emocionante; prepararse es tranquilo.", media: "preparacion" },
  { n: "03", title: "Despegue", text: "La lancha toma velocidad, el parasail se llena de viento y, casi sin darte cuenta, ya estás subiendo.", media: "despegue" },
  { n: "04", title: "Vuelo", text: "Arriba el tiempo cambia de ritmo. El Caribe, la ciudad y el horizonte, en una sola mirada.", media: "vuelo" },
  { n: "05", title: "Aterrizaje", text: "Regresas a la lancha con la emoción intacta y una historia nueva para contar.", media: "aterrizaje" },
];

type Reason = { icon: "parasail" | "chat" | "users" | "vest" | "shield" | "sun" | "camera"; title: string; text: string };

/** Atributos comprobables. Los bloques legales solo aparecen si el dato existe en site.ts */
export function razones(): Reason[] {
  const list: Reason[] = [
    { icon: "parasail", title: "Nuestro propio parasail", text: "Vuelas bajo el parasail oficial de Parasail Cartagena. Lo reconoces desde la playa y en cada foto." },
    { icon: "chat", title: "Reserva directa", text: `Hablas directamente con nuestro equipo de reservas por WhatsApp al ${site.contact.phoneDisplay}.` },
    { icon: "users", title: "Vuela acompañado", text: "Comparte el vuelo con tu pareja, un amigo o alguien de tu familia." },
    { icon: "vest", title: "Equipados para volar", text: "Chaleco salvavidas y arnés para cada tripulante, ajustados antes de despegar." },
  ];
  const credentials = [site.legal.rnt && `RNT ${site.legal.rnt}`, site.legal.maritimeLicense, site.legal.insurance].filter(Boolean);
  if (credentials.length) list.push({ icon: "shield", title: "Operación registrada", text: credentials.join(" · ") });
  if (site.operation.priceFrom) list.push({ icon: "sun", title: "Precio claro", text: `Desde ${site.operation.priceFrom}. Sin sorpresas.` });
  return list;
}

export const compartidas: Array<{ id: string; title: string; text: string; media: MediaId; cta: string }> = [
  { id: "parejas", title: "Parejas", text: "El plan que convierte un viaje en aniversario.", media: "parejas", cta: "Volar en pareja" },
  { id: "amigos", title: "Amigos", text: "La historia que el grupo va a repetir en cada reunión.", media: "amigos", cta: "Volar con amigos" },
  { id: "familias", title: "Familias", text: "Una emoción que se comparte desde arriba y desde la lancha.", media: "familias", cta: "Volar en familia" },
  { id: "viajeros", title: "Viajeros", text: "Para quien llega a Cartagena buscando algo más que playa.", media: "viajeros", cta: "Quiero volar" },
];

export type Testimonial = {
  name: string;
  origin?: string;
  text: string;
  rating?: 1 | 2 | 3 | 4 | 5;
  source: "Google" | "TripAdvisor" | "Instagram" | "WhatsApp";
  url?: string;
  date?: string;
};

/**
 * Opiniones verificadas. Solo agregar reseñas reales con su enlace público.
 * Mientras esté vacío, la sección muestra el estado "en construcción".
 */
export const testimonios: Testimonial[] = [];

export const cierre = {
  title: "Tu próxima gran historia comienza aquí.",
  text: "Escríbenos, elige tu día y prepárate para ver Cartagena como nunca la habías visto.",
  cta: "Quiero volar",
};

export const lanzamiento = {
  eyebrow: "Lanzamiento oficial",
  title: ["Cartagena", "está a punto de", "verse diferente."],
  subtitle: "Llega Parasail Cartagena: una nueva forma de vivir el Caribe colombiano, desde el cielo.",
  manifesto: [
    "Cartagena ya es hermosa.",
    "Sus murallas, sus cúpulas, sus torres frente al mar.",
    "La has visto en fotos. La has caminado.",
    "Pero nunca la has visto así.",
    "Desde arriba, la ciudad cambia de tamaño.",
    "El mar deja de ser orilla y se vuelve horizonte.",
    "Y tú dejas de mirar Cartagena: la empiezas a sentir.",
  ],
  pillars: [
    { title: "Aventura", text: "La emoción de despegar sobre el Caribe." },
    { title: "Libertad", text: "Viento, horizonte y nada más alrededor." },
    { title: "Cartagena", text: "La ciudad que amas, desde un lugar nuevo." },
  ],
  cta: "Quiero ser de los primeros en volar",
};
