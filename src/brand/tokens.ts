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

/** 1–6: colores del logo (no se modifican). */
export const logoColors: BrandColor[] = [
  color({ token: "marino", name: "Azul Marino Bahía", hex: "#1B3A8C", role: "Color institucional principal. Centro del parasail, fondos de marca, textos de autoridad.", source: "logo", pantone: "≈ 2154 C (validar)" }),
  color({ token: "azul", name: "Azul Vuelo", hex: "#0B5EAF", role: "Color secundario. Arco exterior del símbolo. Botones, enlaces, energía.", source: "logo", pantone: "≈ 2935 C (validar)" }),
  color({ token: "turquesa", name: "Turquesa Caribe", hex: "#36B5D2", role: "Complementario. Final del gradiente del símbolo. Agua, frescura.", source: "logo", pantone: "≈ 637 C (validar)" }),
  color({ token: "aguamarina", name: "Aguamarina", hex: "#5EC7A5", role: "Complementario. Inicio del gradiente del símbolo. Transición cielo–mar.", source: "logo", pantone: "≈ 3375 C (validar)" }),
  color({ token: "lima", name: "Verde Lima Brisa", hex: "#8DC63F", role: "Acento. Banda interior del símbolo. Energía, diversión, movimiento.", source: "logo", pantone: "≈ 376 C (validar)" }),
  color({ token: "sol", name: "Amarillo Sol Caribe", hex: "#F8C20E", role: "Acento de llamado. El sol del símbolo. CTA, marcadores, momentos clave.", source: "logo", pantone: "≈ 7408 C (validar)" }),
  color({ token: "espuma", name: "Blanco Espuma", hex: "#FFFFFF", role: "Filetes del parasail, respiración, texto sobre oscuros.", source: "logo" }),
];

/** Tonalidades extendidas: amplían el universo sin alterar el logo. */
export const extendedColors: BrandColor[] = [
  color({ token: "noche", name: "Noche Marina", hex: "#0A1A3F", role: "Fondo oscuro principal (web, stories nocturnas, uniformes).", source: "extendida" }),
  color({ token: "abismo", name: "Abismo", hex: "#06112B", role: "Fondo oscuro profundo. Cine, hero, overlays sobre foto.", source: "extendida" }),
  color({ token: "tinta", name: "Tinta", hex: "#0E1B36", role: "Texto principal sobre fondos claros.", source: "extendida" }),
  color({ token: "grafito", name: "Grafito Línea", hex: "#8B98A6", role: "Líneas de vuelo, datos técnicos, textos secundarios. Gris del tripulante en el símbolo.", source: "extendida" }),
  color({ token: "cielo", name: "Cielo Alto", hex: "#CDE8F4", role: "Fondo claro frío. Secciones de información.", source: "extendida" }),
  color({ token: "bruma", name: "Bruma", hex: "#EEF6F8", role: "Fondo claro de lectura. Tarjetas, formularios.", source: "extendida" }),
  color({ token: "arena", name: "Arena Amurallada", hex: "#F5F0E6", role: "Fondo claro cálido. Editorial, brand book, papelería. Guiño a la piedra coralina de la ciudad.", source: "extendida" }),
];

export const allColors = [...logoColors, ...extendedColors];

export const byToken = Object.fromEntries(allColors.map((c) => [c.token, c])) as Record<string, BrandColor>;

/** Gradientes oficiales. */
export const gradients = {
  caribe: { name: "Gradiente Caribe", css: "linear-gradient(120deg, #5EC7A5 0%, #36B5D2 100%)", use: "El gradiente exacto del símbolo. Destacados, botón hover, palabras clave." },
  vela: { name: "Gradiente Vela", css: "linear-gradient(120deg, #8DC63F 0%, #5EC7A5 38%, #36B5D2 68%, #0B5EAF 100%)", use: "Recorrido completo del símbolo (lima → azul). Bandas, bordes de foto, barras de progreso." },
  cielo: { name: "Cielo de Vuelo", css: "linear-gradient(180deg, #0B5EAF 0%, #36B5D2 62%, #CDE8F4 100%)", use: "Fondos de cielo para escenas y portadas." },
  noche: { name: "Noche Bahía", css: "linear-gradient(180deg, #06112B 0%, #0A1A3F 55%, #1B3A8C 100%)", use: "Fondos oscuros con profundidad." },
} as const;

/** Combinaciones permitidas (texto/fondo). El ratio WCAG se calcula en el brand book. */
export const allowedPairs: Array<{ fg: string; bg: string; note: string }> = [
  { fg: "espuma", bg: "marino", note: "Combinación institucional." },
  { fg: "espuma", bg: "noche", note: "Web y contenido nocturno." },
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
