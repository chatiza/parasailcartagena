/**
 * PARASAIL CARTAGENA — Plataforma de marca
 * Fuente de los contenidos estratégicos del brand book (/marca).
 */

export const concepto = {
  nombre: "Color en el aire",
  idea: "Cartagena ya es hermosa. Lo que nadie le ha dado es otra altura.",
  texto:
    "Parasail Cartagena no vende un deporte acuático: vende un cambio de perspectiva. La ciudad que todos conocen —sus murallas, sus cúpulas, sus torres frente al mar— se vuelve nueva cuando la miras desde el cielo. Por eso la identidad trabaja con un gesto simple: la realidad en calma y el color llegando desde arriba. Una foto que respira, y sobre ella, la vela, la ola y el sol del Caribe.",
  claim: "Cartagena se vive desde el cielo.",
};

export const esencia = {
  palabras: "Libertad con vista al Caribe.",
  promesa: "Ver Cartagena como nunca la habías visto.",
  proposito: "Elevar a las personas —literalmente— para que se lleven de Cartagena una historia que no cabe en una foto de playa.",
};

export const personalidad = {
  arquetipo: { primario: "El Explorador", secundario: "El Anfitrión", matiz: "Con el brillo del Juguetón" },
  rasgos: [
    { si: "Aventurera", no: "Extrema", nota: "Emoción real, sin poner a nadie a prueba." },
    { si: "Serena", no: "Ruidosa", nota: "Habla con calma: la experiencia ya es intensa." },
    { si: "Luminosa", no: "Chillona", nota: "Color con intención, nunca saturación de feria." },
    { si: "Precisa", no: "Vaga", nota: "Dice lo que es, sin exagerar ni prometer de más." },
    { si: "Caribeña", no: "Típica", nota: "Orgullo local, mirada internacional." },
    { si: "Premium", no: "Distante", nota: "Cuidada en el detalle, cálida en el trato." },
  ],
};

export const valores = [
  { titulo: "Confianza", texto: "La seguridad y la transparencia van primero. Lo que decimos se puede comprobar." },
  { titulo: "Emoción", texto: "Cada vuelo es el momento más importante del día de alguien. Lo tratamos así." },
  { titulo: "Orgullo cartagenero", texto: "Mostramos la ciudad con respeto y con la mejor luz posible." },
  { titulo: "Hospitalidad", texto: "Somos anfitriones, no vendedores de playa. Recibimos, explicamos, acompañamos." },
  { titulo: "Detalle", texto: "Uniformes, equipo, puntualidad, fotos, mensajes: todo comunica." },
];

export const posicionamiento = {
  statement:
    "Para viajeros y locales que quieren vivir Cartagena más allá de la playa, Parasail Cartagena es la experiencia aérea sobre el Caribe que convierte la ciudad en un recuerdo extraordinario, porque une la emoción de volar con una nueva perspectiva de Cartagena y una operación cuidada en cada detalle.",
  territorio: "Experiencias aéreas sobre el Caribe",
  noSomos: ["Una empresa genérica de deportes acuáticos", "Un hotel o agencia de viajes", "Una marca de ropa deportiva", "Un vendedor de playa"],
  diferenciacion: [
    { categoria: "Vende \"paraíso\": cualquier playa, cualquier destino.", nosotros: "Vende Cartagena: torres, cúpulas, bahía y horizonte." },
    { categoria: "Se vende en la arena, con jaladores y precios que cambian.", nosotros: "Reserva directa, clara y trazable por WhatsApp." },
    { categoria: "Titulares con exclamaciones y ofertas relámpago.", nosotros: "Voz serena y precisa. La experiencia habla sola." },
    { categoria: "Paracaídas de catálogo, sin identidad.", nosotros: "Parasail propio y reconocible: una valla en el cielo." },
    { categoria: "Compite por metros de altura y minutos.", nosotros: "Compite por emoción, confianza y recuerdo." },
    { categoria: "Fotos amateur, sin criterio.", nosotros: "Dirección fotográfica de campaña internacional." },
  ],
};

/** Análisis del logo oficial (a partir del parasail y las piezas entregadas por la marca). */
export const analisisLogo = {
  resumen:
    "El logo es un despegue en un solo gesto: un ala de colores que se infla como una ola, una persona suspendida de sus cabos, un sol caribeño que asoma y un logotipo itálico que avanza. Narrativo, optimista y muy reconocible en el cielo.",
  /** x / y: posición de la anotación sobre la versión positiva (en % del archivo). */
  partes: [
    { id: "A", nombre: "Arco del ala", color: "azul", x: 17, y: 6, texto: "El borde de ataque del ala: el arco azul que da forma a la vela y contiene el cielo." },
    { id: "B", nombre: "Banda lima", color: "lima", x: 4, y: 40, texto: "El costado del ala en verde lima. Energía, juego y movimiento, separado del azul por un filete blanco." },
    { id: "C", nombre: "Cuerpo del ala", color: "turquesa", x: 41, y: 27, texto: "La vela inflada que remata en una curva redonda, como una ola que rompe. En la versión negativa pasa de aguamarina a turquesa." },
    { id: "D", nombre: "Cabos", color: "cabo", x: 19, y: 42, texto: "Líneas finas que convergen: la conexión segura entre la vela y la persona." },
    { id: "E", nombre: "Tripulante", color: "cabo", x: 23.5, y: 54, texto: "Un punto: la escala humana. El protagonista de la marca es quien vuela." },
    { id: "F", nombre: "Sol", color: "sol", x: 47, y: 52, texto: "El sol amarillo asoma detrás del logotipo: el Caribe, la hora dorada, el momento." },
    { id: "G", nombre: "Logotipo", color: "marino", x: 66, y: 74, texto: "“Parasail” en sans negrita itálica: inclinada hacia adelante, como en vuelo." },
    { id: "H", nombre: "Descriptor", color: "marino", x: 47, y: 96, texto: "“CARTAGENA” en mayúsculas condensadas, itálicas y muy espaciadas: el lugar, dicho con calma." },
  ],
  observaciones: [
    "Composición en diagonal: el ala arriba a la izquierda, el logotipo abajo a la derecha y el sol como bisagra. El conjunto se lee como un despegue.",
    "Los colores del ala se separan con un filete blanco. Ese filete es un rasgo de identidad que el sistema gráfico retoma en las Bandas de Vela.",
    "El logotipo es itálico y dinámico; el sistema usa una tipografía recta y expandida para acompañarlo sin competir con él.",
    "La hoja oficial define las versiones permitidas: color sobre blanco, color sobre Azul Profundo, blanco sobre negro, blanco sobre Gradiente Brisa, negro y gris. No se crean versiones nuevas.",
    "El símbolo (ala + cabos + sol) funciona solo en avatar, sticker o bordado pequeño: es reconocible sin el nombre.",
    "En el parasail real, el logo vive sobre el panel central oscuro con anillo blanco: es la aplicación más icónica de la marca.",
  ],
};

export const fotografia = {
  principios: [
    { titulo: "La inmensidad primero", texto: "Mucho cielo, mucho horizonte. La persona y la vela son pequeñas frente al Caribe: eso es lo que emociona." },
    { titulo: "Cartagena siempre reconocible", texto: "Torres de Bocagrande, cúpulas del Centro, la bahía. Si la foto podría ser de cualquier playa, no es nuestra." },
    { titulo: "Emoción real", texto: "Risas, brazos arriba, miradas cómplices. Nada de poses de catálogo." },
    { titulo: "La vela como protagonista", texto: "El parasail oficial aparece completo y con el logo legible en las fotos clave." },
  ],
  criterios: [
    { k: "Encuadres", v: "Planos abiertos para la escala (70% cielo/mar). Planos medios para la emoción. Detalles para la confianza (manos, chalecos, costuras)." },
    { k: "Perspectivas", v: "Contrapicado desde la lancha, cenital desde dron, POV desde el arnés y lateral con la ciudad de fondo." },
    { k: "Iluminación", v: "Mañana limpia (azules intensos) y hora dorada (calidez). Evitar mediodía plano salvo para agua turquesa cenital." },
    { k: "Saturación", v: "Natural, +5 a +10 en azules y turquesas. Pieles naturales. Nunca neón." },
    { k: "Contraste", v: "Medio-alto, negros profundos en el marino del parasail. Altas luces protegidas en nubes y espuma." },
    { k: "Composición", v: "Regla de tercios con horizonte bajo (tercio inferior). Dejar aire para titulares a la izquierda." },
    { k: "Tratamiento de color", v: "Tres modos: Natural (web y ads), Color en el aire (campaña: fondo monocromo + vela a color) y Duotono Marino (piezas tipográficas)." },
    { k: "Fotografía aérea", v: "Dron a la altura de la vela o por encima, siempre con la ciudad en cuadro. Respetar normativa de vuelo de drones." },
    { k: "Fotografía de personas", v: "Clientes reales con autorización de uso de imagen. Diversidad de edades y orígenes. Chalecos bien puestos: la seguridad también se ve." },
  ],
  evitar: [
    "Fotos de stock de playas tropicales genéricas.",
    "Paracaídas de otras marcas o de colores arcoíris en cuadro.",
    "Filtros de Instagram, HDR exagerado, viñetas fuertes.",
    "Fotos donde la ciudad no se reconoce.",
    "Personas sin chaleco o con equipo mal ajustado.",
  ],
};

export const comunicacion = {
  principios: [
    { titulo: "Serena, no ruidosa", si: "Cartagena se ve diferente desde el cielo.", no: "¡¡¡VUELA YA!!! ¡¡LA MEJOR EXPERIENCIA DEL MUNDO!!" },
    { titulo: "Precisa, no vaga", si: "Reserva directa por WhatsApp con nuestro equipo.", no: "Los mejores precios, garantizado 100%." },
    { titulo: "Sensorial, no genérica", si: "Arriba solo hay viento, mar y una ciudad que nunca habías visto así.", no: "Vive una experiencia increíble en el paraíso." },
    { titulo: "Cercana, no confianzuda", si: "Escríbenos y te ayudamos a elegir tu día.", no: "Qué más pues mi rey, ¿vamos a volar o qué?" },
  ],
  vocabulario: {
    si: ["volar", "vuelo", "cielo", "horizonte", "perspectiva", "despegue", "Caribe", "Cartagena", "vela", "historia", "momento", "desde arriba"],
    no: ["paraíso", "el mejor del mundo", "extremo", "barato", "promo relámpago", "100% garantizado", "imperdible", "brutal"],
  },
  formatos: [
    { k: "Titulares", v: "Mayúsculas, máximo 8 palabras, terminan en punto. Una idea por titular." },
    { k: "Bajadas", v: "1–2 frases, tono conversacional, en segunda persona (tú)." },
    { k: "CTA", v: "Verbos en primera persona: \"Quiero volar\", \"Reservar mi experiencia\"." },
    { k: "Emojis", v: "Solo en redes y WhatsApp, máximo uno por mensaje: ☀️ 🌊 🪂." },
    { k: "Idiomas", v: "Español primero. Inglés para turismo internacional: \"Cartagena looks different from the sky.\"" },
    { k: "Datos", v: "Nunca publicar precios, horarios ni condiciones que la operación no haya confirmado." },
  ],
  whatsapp: [
    { k: "Bienvenida", v: "¡Hola! Bienvenido a Parasail Cartagena ☀️ Qué bueno que quieras ver Cartagena desde el cielo. ¿Para qué fecha y cuántas personas te gustaría reservar?" },
    { k: "Información", v: "Te cuento cómo es la experiencia: [duración confirmada], [punto de encuentro], [qué incluye]. El valor es [precio vigente]. ¿Te lo dejo apartado?" },
    { k: "Confirmación", v: "¡Listo! Tu vuelo quedó reservado para el [fecha] a las [hora]. Te esperamos en [punto de encuentro]. Cualquier duda, aquí estamos." },
    { k: "Post-vuelo", v: "Gracias por volar con nosotros. Si te gustó la experiencia, tu opinión en Google nos ayuda muchísimo: [enlace de reseñas]." },
  ],
};
