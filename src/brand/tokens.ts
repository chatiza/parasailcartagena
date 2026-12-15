/**
 * PARASAIL CARTAGENA — Tokens de marca
 * ------------------------------------------------------------
 * Fuente única de verdad para color y tipografía.
 * Los colores "logo" se tomaron del logo oficial aplicado en el parasail
 * y en las piezas de referencia. Cuando lleguen los archivos vectoriales
 * definitivos, ejecutar `npm run brand:colors` y ajustar SOLO los valores
 * marcados con `source: "logo"` si difieren del vector.
 * Las CSS custom properties equivalentes viven en src/app/globals.css.
 */

export type BrandColor = {
  token: string;
  name: string;
  hex: string;
  role: string;
  source: "logo" | "extendida";
  rgb: [number, number, number];
  cmyk: string;
  pantone?: string;
};

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

const cmyk = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const k = 1 - Math.max(r, g, b);
  if (k === 1) return "0 · 0 · 0 · 100";
  const c = (1 - r - k) / (1 - k);
  const m = (1 - g - k) / (1 - k);
  const y = (1 - b - k) / (1 - k);
  return [c, m, y, k].map((v) => Math.round(v * 100)).join(" · ");
};

const color = (c: Omit<BrandColor, "rgb" | "cmyk">): BrandColor => ({ ...c, rgb: rgb(c.hex), cmyk: cmyk(c.hex) });

/**
 * Colores del logo oficial (no se modifican).
 * Valores medidos sobre la hoja oficial de logos (public/brand/referencias/logo-hoja-oficial.jpg)
 * con `npm run brand:colors`. El logo nuevo (diciembre de 2026) usa exactamente los mismos colores
 * del ala, el sol y el logotipo. Validar contra el archivo vectorial original y las guías Pantone del proveedor.
 */
export const logoColors: BrandColor[] = [
  color({ token: "marino", name: "Azul Marino Logotipo", hex: "#2E3257", role: "Color del logotipo “Parasail”. Institucional: textos de autoridad, botones secundarios, fondos de marca.", source: "logo", pantone: "≈ 2758 C (validar)" }),
  color({ token: "azul", name: "Azul Vela", hex: "#015CA2", role: "Arco exterior del ala. Enlaces, iconos activos, energía.", source: "logo", pantone: "≈ 2945 C (validar)" }),
  color({ token: "turquesa", name: "Turquesa Caribe", hex: "#4DB7CD", role: "Cuerpo del ala (versión positiva) y final del degradado. Agua, frescura.", source: "logo", pantone: "≈ 7466 C (validar)" }),
  color({ token: "aguamarina", name: "Aguamarina", hex: "#6FC2A9", role: "Inicio del degradado del ala en la versión negativa. Transición cielo–mar.", source: "logo", pantone: "≈ 3385 C (validar)" }),
  color({ token: "lima", name: "Verde Lima Brisa", hex: "#9DCE3C", role: "Banda interior del ala. Energía, diversión, movimiento.", source: "logo", pantone: "≈ 375 C (validar)" }),
  color({ token: "sol", name: "Amarillo Sol Caribe", hex: "#F7C304", role: "El sol del símbolo. CTA, marcadores, momentos clave.", source: "logo", pantone: "≈ 7406 C (validar)" }),
  color({ token: "cabo", name: "Gris Cabo", hex: "#B4B4B4", role: "Cabos y tripulante del símbolo. Líneas finas y detalles técnicos.", source: "logo" }),
  color({ token: "espuma", name: "Blanco Espuma", hex: "#FFFFFF", role: "Filete entre colores del ala, respiración, texto sobre oscuros.", source: "logo" }),
];

/** Fondos y acompañantes que aparecen en la hoja oficial de logos. */
export const sheetColors: BrandColor[] = [
  color({ token: "profundo", name: "Azul Profundo", hex: "#00456F", role: "Fondo oficial de la versión negativa. Superficies de marca oscuras: web, uniformes, señalización.", source: "logo" }),
  color({ token: "negro", name: "Negro Oficial", hex: "#1D1D1B", role: "Fondo de la versión monocroma blanca y tinta de la versión monocroma negra.", source: "logo" }),
];

/** Tonalidades extendidas: amplían el universo sin alterar el logo. */
export const extendedColors: BrandColor[] = [
  color({ token: "noche", name: "Noche Profunda", hex: "#00365A", role: "Variación oscura del Azul Profundo. Secciones nocturnas, stories, overlays.", source: "extendida" }),
  color({ token: "abismo", name: "Abismo", hex: "#001F35", role: "El tono más oscuro del sistema. Cine, hero, overlays sobre foto.", source: "extendida" }),
  color({ token: "tinta", name: "Tinta", hex: "#1D1D1B", role: "Texto principal sobre fondos claros (Negro Oficial).", source: "extendida" }),
  color({ token: "grafito", name: "Grafito", hex: "#8E909C", role: "Textos secundarios y datos técnicos. Versión legible del Gris Cabo.", source: "extendida" }),
  color({ token: "cielo", name: "Cielo Alto", hex: "#CDE8F4", role: "Fondo claro frío. Secciones de información.", source: "extendida" }),
  color({ token: "bruma", name: "Bruma", hex: "#EEF6F8", role: "Fondo claro de lectura. Tarjetas, formularios.", source: "extendida" }),
  color({ token: "arena", name: "Arena Amurallada", hex: "#F5F0E6", role: "Fondo claro cálido. Editorial, brand book, papelería. Guiño a la piedra coralina de la ciudad.", source: "extendida" }),
];

export const allColors = [...logoColors, ...sheetColors, ...extendedColors];

export const byToken = Object.fromEntries(allColors.map((c) => [c.token, c])) as Record<string, BrandColor>;

/** Gradientes oficiales. */
export const gradients = {
  brisa: { name: "Gradiente Brisa (oficial)", css: "linear-gradient(120deg, #EBE916 0%, #9DCE3C 45%, #51CBC0 100%)", use: "Fondo oficial de la hoja de logos para la versión monocroma blanca. Portadas, campañas, promociones." },
  caribe: { name: "Gradiente Caribe", css: "linear-gradient(120deg, #6FC2A9 0%, #4DB7CD 100%)", use: "El degradado del ala en la versión negativa. Destacados, palabras clave." },
  vela: { name: "Gradiente Vela", css: "linear-gradient(120deg, #9DCE3C 0%, #6FC2A9 38%, #4DB7CD 68%, #015CA2 100%)", use: "Recorrido completo del ala (lima → azul). Bandas, bordes de foto, barras de progreso." },
  profundo: { name: "Profundo", css: "linear-gradient(180deg, #001F35 0%, #00365A 55%, #00456F 100%)", use: "Fondos oscuros con profundidad, derivados del Azul Profundo oficial." },
} as const;

/** Combinaciones permitidas (texto/fondo). El ratio WCAG se calcula en el brand book. */
export const allowedPairs: Array<{ fg: string; bg: string; note: string }> = [
  { fg: "espuma", bg: "marino", note: "Combinación institucional." },
  { fg: "espuma", bg: "profundo", note: "Fondo oficial del logo negativo." },
  { fg: "sol", bg: "profundo", note: "CTA y acentos sobre fondo oficial." },
  { fg: "sol", bg: "marino", note: "CTA y acentos sobre marca." },
  { fg: "marino", bg: "sol", note: "Botón principal de conversión." },
  { fg: "marino", bg: "espuma", note: "Lectura principal." },
  { fg: "marino", bg: "lima", note: "Etiquetas y promociones." },
  { fg: "noche", bg: "turquesa", note: "Destacados de agua." },
  { fg: "espuma", bg: "azul", note: "Botones secundarios." },
  { fg: "tinta", bg: "arena", note: "Editorial y papelería." },
  { fg: "marino", bg: "cielo", note: "Información y tarjetas." },
];

/** Combinaciones a evitar. */
export const forbiddenPairs: Array<{ fg: string; bg: string; note: string }> = [
  { fg: "espuma", bg: "sol", note: "Sin contraste: el texto desaparece." },
  { fg: "espuma", bg: "lima", note: "Contraste insuficiente para lectura." },
  { fg: "espuma", bg: "turquesa", note: "Contraste insuficiente para lectura." },
  { fg: "sol", bg: "lima", note: "Vibración cromática, ilegible." },
  { fg: "lima", bg: "turquesa", note: "Colores vecinos: se funden." },
  { fg: "azul", bg: "marino", note: "Azules vecinos: sin jerarquía." },
];

/** Contraste WCAG 2.x */
export function contrastRatio(hexA: string, hexB: string) {
  const lum = (hex: string) => {
    const [r, g, b] = rgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [lum(hexA), lum(hexB)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

/** Sistema tipográfico */
export const typography = [
  {
    role: "Titulares",
    family: "Archivo Expanded",
    css: "var(--font-display)",
    weights: "700 · 800 · 900 · ancho 125%",
    use: "Titulares, claims de campaña, números grandes. Siempre en MAYÚSCULAS, interletrado -1% a -2%. El ancho expandido evoca el horizonte y contrasta con las formas redondeadas del logotipo sin competir con él.",
    sample: "CARTAGENA SE VE DIFERENTE DESDE EL CIELO",
  },
  {
    role: "Textos",
    family: "Instrument Sans",
    css: "var(--font-sans)",
    weights: "400 · 500 · 600",
    use: "Párrafos, botones, navegación y formularios. Humanista, cálida y muy legible en móvil. Tamaño mínimo 16 px en web.",
    sample: "Descubre el Caribe colombiano desde una perspectiva extraordinaria.",
  },
  {
    role: "Apoyo técnico",
    family: "IBM Plex Mono",
    css: "var(--font-mono)",
    weights: "400 · 500",
    use: "Etiquetas, coordenadas, pasos, datos y metadatos. Es la voz de \"instrumento de vuelo\" de la marca. Siempre en MAYÚSCULAS con interletrado +12%.",
    sample: "10°25′N · 75°32′W — MOMENTO 03 / DESPEGUE",
  },
] as const;
