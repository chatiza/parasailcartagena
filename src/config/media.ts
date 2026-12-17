/**
 * PARASAIL CARTAGENA — Registro de fotografía y video
 * ------------------------------------------------------------
 * Cada "slot" es un espacio de imagen del sitio con:
 *  - `src`: ruta dentro de /public donde se espera el archivo real.
 *  - `brief`: ficha de producción (qué foto tomar y cómo), según la
 *    dirección fotográfica del brand book.
 *  - `scene`: ilustración de marca que se muestra mientras el archivo
 *    real no exista. Nunca se usa fotografía de stock.
 *
 * Para publicar una foto real: guárdala con el nombre exacto de `src`
 * en /public y vuelve a desplegar. No hay que tocar código.
 */

import type { SceneProps } from "@/components/media/Scene";

export type MediaSlot = {
  id: string;
  src: string;
  kind: "photo" | "video";
  poster?: string;
  alt: string;
  /** object-position para el encuadre */
  focal?: string;
  brief: { shot: string; light: string; lens?: string; note?: string };
  scene: SceneProps;
};

const slot = (s: MediaSlot) => s;

export const media = {
  /* ---------- HERO ---------- */
  heroVideo: slot({
    id: "hero-video",
    src: "/media/video/hero.mp4",
    // Primer cuadro del clip: se ve mientras carga, así no salta de una foto a otra.
    poster: "/media/fotos/hero-video-poster.jpg",
    kind: "video",
    alt: "Pareja volando en el parasail de Parasail Cartagena sobre el mar, con la ciudad al fondo",
    brief: {
      shot: "Plano dron lateral, 8–12 s en loop: el parasail oficial sube y se estabiliza con Bocagrande al fondo.",
      light: "Mañana limpia o última hora de la tarde. Cielo azul con nubes altas.",
      lens: "Dron 24 mm equivalente, 4K 25 fps, sin música, máx. 6 MB (H.264 + WebM).",
      note: "Clip entregado por la marca (17-dic-2026): 7,6 s, 1920 × 1010, sin audio, ~2,3 MB. Trae a la izquierda una franja azul sin nada; el parasail y la pareja están a la derecha.",
    },
    scene: { time: "day", skyline: "both", canopy: "hero", wake: true },
  }),
  hero: slot({
    id: "hero",
    src: "/media/fotos/vuelo-pareja-skyline-v2.jpg",
    kind: "photo",
    alt: "Pareja volando en el parasail de Parasail Cartagena con el skyline de Bocagrande y la ciudad amurallada al fondo",
    focal: "66% 40%",
    brief: {
      shot: "Pareja en vuelo, brazos arriba, parasail oficial completo en cuadro, Bocagrande a la izquierda y Centro Histórico a la derecha.",
      light: "Sol alto de mañana, cielo azul intenso.",
      lens: "Desde la embarcación, 16–24 mm.",
      note: "Foto existente entregada por la marca. Retocar el texto duplicado junto a 'CARTAGENA' en el parasail antes de usar en gran formato.",
    },
    scene: { time: "day", skyline: "both", canopy: "hero", wake: true },
  }),

  /* ---------- EXPERIENCIA ---------- */
  experiencia: slot({
    id: "experiencia",
    src: "/media/fotos/vuelo-pareja-mar.jpg",
    kind: "photo",
    alt: "Dos personas sonríen en pleno vuelo bajo el parasail de Parasail Cartagena sobre el mar abierto",
    focal: "50% 40%",
    brief: {
      shot: "Vuelo en pareja sobre mar abierto, estela de la lancha visible abajo, parasail completo arriba.",
      light: "Sol de mañana, nubes de algodón.",
      note: "Foto existente entregada por la marca (vertical).",
    },
    scene: { time: "day", skyline: "none", canopy: "center", wake: true },
  }),
  perspectiva: slot({
    id: "perspectiva",
    src: "/media/fotos/pov-desde-arriba.jpg",
    kind: "photo",
    alt: "Vista en primera persona desde el parasail: los pies sobre el mar Caribe y la lancha abajo",
    brief: {
      shot: "POV desde el arnés: pies al aire, lancha y estela abajo, horizonte de la ciudad.",
      light: "Mediodía (agua más turquesa).",
      lens: "Cámara de acción en el arnés, 4:5.",
    },
    scene: { time: "day", skyline: "none", canopy: "none", wake: true, view: "top" },
  }),

  /* ---------- CARTAGENA DESDE EL CIELO ---------- */
  bocagrande: slot({
    id: "bocagrande",
    src: "/media/fotos/bocagrande-aerea.jpg",
    kind: "photo",
    alt: "Vista aérea del frente de torres de Bocagrande sobre el mar Caribe",
    brief: { shot: "Aérea del frente de playa de Bocagrande, torres y línea de costa.", light: "Tarde dorada, sombras largas." },
    scene: { time: "golden", skyline: "bocagrande", canopy: "small" },
  }),
  castillogrande: slot({
    id: "castillogrande",
    src: "/media/fotos/castillogrande-aerea.jpg",
    kind: "photo",
    alt: "Vista aérea de Castillogrande y la bahía interna de Cartagena",
    brief: { shot: "Aérea de la punta de Castillogrande con la bahía interna.", light: "Mañana, agua en calma." },
    scene: { time: "day", skyline: "castillogrande", canopy: "none" },
  }),
  laguito: slot({
    id: "laguito",
    src: "/media/fotos/el-laguito-aereo.jpg",
    kind: "photo",
    alt: "Vista aérea de El Laguito y su playa en Cartagena",
    brief: { shot: "Aérea de El Laguito: laguna, playa y torres.", light: "Mediodía, agua turquesa." },
    scene: { time: "day", skyline: "bocagrande", canopy: "none", view: "top" },
  }),
  bahia: slot({
    id: "bahia",
    src: "/media/fotos/bahia-cartagena.jpg",
    kind: "photo",
    alt: "La bahía de Cartagena con embarcaciones al atardecer",
    brief: { shot: "Bahía con embarcaciones y ciudad al fondo.", light: "Atardecer." },
    scene: { time: "dusk", skyline: "bocagrande", canopy: "none" },
  }),
  marCaribe: slot({
    id: "mar-caribe",
    src: "/media/fotos/mar-caribe-horizonte.jpg",
    kind: "photo",
    alt: "Horizonte del mar Caribe visto desde el aire",
    brief: { shot: "Horizonte limpio del Caribe desde altura, sol bajo.", light: "Golden hour." },
    scene: { time: "golden", skyline: "none", canopy: "small" },
  }),
  ciudadAmurallada: slot({
    id: "ciudad-amurallada",
    src: "/media/fotos/centro-historico.jpg",
    kind: "photo",
    alt: "Cúpulas y arquitectura colonial del Centro Histórico de Cartagena",
    brief: { shot: "Arquitectura del Centro Histórico (cúpula de la Catedral, murallas).", light: "Tarde dorada." },
    scene: { time: "golden", skyline: "oldcity", canopy: "none" },
  }),

  /* ---------- CÓMO SE VIVE (5 momentos) ---------- */
  llegada: slot({
    id: "momento-llegada",
    src: "/media/fotos/momento-01-llegada.jpg",
    kind: "photo",
    alt: "Llegada al punto de encuentro de Parasail Cartagena",
    brief: { shot: "Bienvenida del equipo uniformado a los clientes en el punto de encuentro.", light: "Natural, sin flash." },
    scene: { time: "day", skyline: "bocagrande", canopy: "none", tone: "mono" },
  }),
  preparacion: slot({
    id: "momento-preparacion",
    src: "/media/fotos/momento-02-preparacion.jpg",
    kind: "photo",
    alt: "Preparación y ajuste de chalecos antes del vuelo",
    brief: { shot: "Detalle de manos ajustando chaleco y arnés. Confianza y cuidado.", light: "Sombra abierta." },
    scene: { time: "day", skyline: "none", canopy: "none", tone: "mono", wake: true },
  }),
  despegue: slot({
    id: "momento-despegue",
    src: "/media/fotos/momento-03-despegue.jpg",
    kind: "photo",
    alt: "El parasail se llena de viento al despegar desde la embarcación",
    brief: { shot: "El parasail inflándose detrás de la lancha, clientes elevándose.", light: "Contraluz suave." },
    scene: { time: "day", skyline: "none", canopy: "low", wake: true },
  }),
  vuelo: slot({
    id: "momento-vuelo",
    src: "/media/fotos/momento-04-vuelo.jpg",
    kind: "photo",
    alt: "Vuelo en parasail sobre el Caribe con la ciudad de fondo",
    brief: { shot: "Parasail en lo alto, ciudad al fondo, cielo amplio (regla de tercios).", light: "Mañana." },
    scene: { time: "day", skyline: "both", canopy: "high" },
  }),
  aterrizaje: slot({
    id: "momento-aterrizaje",
    src: "/media/fotos/momento-05-aterrizaje.jpg",
    kind: "photo",
    alt: "Regreso suave a la embarcación después del vuelo",
    brief: { shot: "Celebración al volver a la lancha: abrazos, chocar manos, risas.", light: "Natural." },
    scene: { time: "golden", skyline: "none", canopy: "low", wake: true },
  }),

  /* ---------- EXPERIENCIAS COMPARTIDAS ---------- */
  parejas: slot({
    id: "parejas",
    src: "/media/fotos/compartida-parejas.jpg",
    kind: "photo",
    alt: "Pareja celebrando en pleno vuelo",
    brief: { shot: "Pareja en vuelo, mirada cómplice.", light: "Golden hour." },
    scene: { time: "golden", skyline: "none", canopy: "center", flyers: 2 },
  }),
  amigos: slot({
    id: "amigos",
    src: "/media/fotos/compartida-amigos.jpg",
    kind: "photo",
    alt: "Grupo de amigos celebrando en la embarcación",
    brief: { shot: "Amigos en la lancha mirando hacia arriba al que vuela.", light: "Mediodía." },
    scene: { time: "day", skyline: "bocagrande", canopy: "small", flyers: 3 },
  }),
  familias: slot({
    id: "familias",
    src: "/media/fotos/compartida-familias.jpg",
    kind: "photo",
    alt: "Familia disfrutando la experiencia de parasail",
    brief: { shot: "Familia con chalecos de marca, emoción antes del vuelo.", light: "Mañana." },
    scene: { time: "day", skyline: "none", canopy: "center", flyers: 2 },
  }),
  viajeros: slot({
    id: "viajeros",
    src: "/media/fotos/compartida-viajeros.jpg",
    kind: "photo",
    alt: "Viajero volando solo sobre el Caribe",
    brief: { shot: "Viajero solo, plano abierto, escala humana frente a la inmensidad.", light: "Atardecer." },
    scene: { time: "dusk", skyline: "oldcity", canopy: "small", flyers: 1 },
  }),

  /* ---------- GALERÍA ---------- */
  galeria1: slot({
    id: "galeria-01",
    src: "/media/fotos/galeria-01.jpg",
    kind: "photo",
    alt: "Parasail Cartagena desde abajo: el parasail oficial contra el cielo",
    brief: { shot: "Contrapicado del parasail oficial completo contra el cielo.", light: "Sol detrás de una nube (sin quemar)." },
    scene: { time: "day", skyline: "none", canopy: "below" },
  }),
  galeria2: slot({
    id: "galeria-02",
    src: "/media/fotos/galeria-02.jpg",
    kind: "photo",
    alt: "Estela de la embarcación sobre el agua turquesa vista desde arriba",
    brief: { shot: "Cenital de la lancha y su estela.", light: "Mediodía." },
    scene: { time: "day", skyline: "none", canopy: "none", view: "top", wake: true },
  }),
  galeria3: slot({
    id: "galeria-03",
    src: "/media/fotos/galeria-03.jpg",
    kind: "photo",
    alt: "Silueta del parasail al atardecer sobre Cartagena",
    brief: { shot: "Silueta del parasail y tripulantes a contraluz, sol en el horizonte.", light: "Atardecer." },
    scene: { time: "dusk", skyline: "bocagrande", canopy: "center" },
  }),
  galeria4: slot({
    id: "galeria-04",
    src: "/media/fotos/galeria-04.jpg",
    kind: "photo",
    alt: "Detalle del parasail oficial de Parasail Cartagena",
    brief: { shot: "Detalle textil del parasail: logo, costuras y colores.", light: "Luz dura de mediodía." },
    scene: { time: "day", skyline: "none", canopy: "below", tone: "mono" },
  }),
  galeria5: slot({
    id: "galeria-05",
    src: "/media/fotos/galeria-05.jpg",
    kind: "photo",
    alt: "Clientes riendo durante el vuelo",
    brief: { shot: "Retrato cercano en vuelo (cámara de acción), emoción genuina.", light: "Mañana." },
    scene: { time: "day", skyline: "none", canopy: "center", flyers: 2 },
  }),
  galeriaVideo: slot({
    id: "galeria-video",
    src: "/media/video/galeria-reel.mp4",
    poster: "/media/fotos/galeria-01.jpg",
    kind: "video",
    alt: "Reel de la experiencia Parasail Cartagena",
    brief: { shot: "Reel vertical 15–20 s: preparación → despegue → vuelo → aterrizaje.", light: "Mezcla de horas.", lens: "Vertical 9:16, máx. 8 MB." },
    scene: { time: "golden", skyline: "both", canopy: "center", wake: true },
  }),

  /* ---------- LANZAMIENTO ---------- */
  launchVideo: slot({
    id: "lanzamiento-video",
    src: "/media/video/lanzamiento.mp4",
    poster: "/media/fotos/vuelo-pareja-skyline-v2.jpg",
    kind: "video",
    alt: "Video de lanzamiento de Parasail Cartagena",
    brief: {
      shot: "Pieza de 30–45 s: ciudad en blanco y negro → el parasail se despliega y la ciudad se llena de color.",
      light: "Amanecer a atardecer.",
      lens: "Horizontal 16:9 + versión vertical 9:16.",
    },
    scene: { time: "dusk", skyline: "both", canopy: "hero", wake: true },
  }),
} satisfies Record<string, MediaSlot>;

export type MediaId = keyof typeof media;
