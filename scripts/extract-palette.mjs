/**
 * Lee los colores dominantes del logo oficial (PNG/SVG rasterizado) y de la hoja de logos,
 * para verificar que src/brand/tokens.ts usa exactamente los colores del logo.
 *
 *   npm run brand:colors
 */
import sharp from "sharp";
import path from "node:path";
import { existsSync } from "node:fs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SHEET = path.join(ROOT, "public/brand/referencias/logo-hoja-oficial.jpg");
const hex = (c) => "#" + c.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("").toUpperCase();

/** Versiones a color dentro de la hoja: [x, y, ancho, alto, fondo] */
const REGIONS = {
  "Logo positivo (sobre blanco)": [649, 311, 269, 157, [255, 255, 255]],
  "Logo negativo (sobre azul)": [692, 55, 233, 135, [0x00, 0x45, 0x6f]],
};

if (existsSync(SHEET)) {
  const { data, info } = await sharp(SHEET).raw().toBuffer({ resolveWithObject: true });
  for (const [name, [x0, y0, w, h, bg]] of Object.entries(REGIONS)) {
    const bins = new Map();
    let total = 0;
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) {
        const i = (y * info.width + x) * info.channels;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        // descarta fondo y bordes mezclados con el fondo
        const d = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]);
        if (d < 150) continue;
        const k = `${r >> 5},${g >> 5},${b >> 5}`;
        const e = bins.get(k) ?? { n: 0, s: [0, 0, 0] };
        e.n++; e.s[0] += r; e.s[1] += g; e.s[2] += b; total++;
        bins.set(k, e);
      }
    const top = [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 10);
    console.log(`\n${name}`);
    for (const e of top) console.log(`  ${hex(e.s.map((v) => v / e.n))}  ${((e.n / total) * 100).toFixed(1)}%`);
  }
}

// Fondos oficiales de la hoja de logos
if (existsSync(SHEET)) {
  const { data, info } = await sharp(SHEET).raw().toBuffer({ resolveWithObject: true });
  const avg = (x0, y0, w, h) => {
    const s = [0, 0, 0];
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const i = (y * info.width + x) * info.channels;
      s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2];
    }
    return hex(s.map((v) => v / (w * h)));
  };
  console.log("\nFondos de la hoja oficial");
  console.log("  Fondo azul      ", avg(20, 20, 200, 200));
  console.log("  Fondo negro     ", avg(20, 290, 80, 200));
  console.log("  Degradado inicio", avg(1122, 270, 12, 20));
  console.log("  Degradado fin   ", avg(1585, 500, 12, 20));
}
