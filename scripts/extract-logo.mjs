/**
 * Extrae las versiones oficiales del logo desde la hoja de logos entregada por la marca
 * (public/brand/referencias/logo-hoja-oficial.jpg) y las guarda como PNG con fondo
 * transparente en public/brand/logo/.
 *
 * No redibuja ni modifica el logo: recorta cada versión y separa el fondo
 * (algoritmo "color to alpha"). Los PNG resultantes son provisionales para web:
 * para impresión y gran formato reemplazarlos por los archivos vectoriales originales
 * (SVG / AI / PDF) con los mismos nombres.
 *
 *   npm run brand:logo
 */
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import path from "node:path";

// Desde diciembre de 2026 la marca usa un logo nuevo («Parasail», sin «Cartagena»): los archivos de
// public/brand/logo/ ya no salen de la hoja vieja. Este script la volvería a recortar y pisaría el
// logo nuevo, así que solo corre si se pide a propósito.
if (!process.argv.includes("--hoja-vieja")) {
  console.error("public/brand/logo/ tiene el logo nuevo. Para recortar la hoja vieja de todos modos: node scripts/extract-logo.mjs --hoja-vieja");
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC = path.join(ROOT, "public/brand/referencias/logo-hoja-oficial.jpg");
const OUT = path.join(ROOT, "public/brand/logo");
const SCALE = 4;
const PAD = 6;

/** Cajas medidas sobre la hoja (1600×997 px). bg = color de fondo del panel. */
const VERSIONS = [
  { name: "positivo", box: [649, 311, 269, 157], bg: [255, 255, 255], mode: "color" },
  { name: "negativo", box: [692, 55, 233, 135], bg: [0x00, 0x45, 0x6f], mode: "color" },
  { name: "mono-blanco", box: [123, 325, 209, 119], bg: [0x1d, 0x1d, 0x1b], mode: "light", ink: [255, 255, 255] },
  { name: "mono-negro", box: [310, 715, 380, 216], bg: [255, 255, 255], mode: "dark", ink: [0x1d, 0x1d, 0x1b] },
  { name: "mono-gris", box: [952, 715, 380, 216], bg: [255, 255, 255], mode: "dark", ink: null },
  // Símbolo (ala + cabos + tripulante + sol) recortado de la versión positiva, sin el logotipo
  { name: "simbolo", box: [649, 311, 157, 92], bg: [255, 255, 255], mode: "color", pad: 0 },
  { name: "simbolo-negativo", box: [692, 55, 137, 79], bg: [0x00, 0x45, 0x6f], mode: "color", pad: 0 },
];

function colorToAlpha(r, g, b, bg) {
  const ch = [r, g, b];
  let a = 0;
  for (let i = 0; i < 3; i++) {
    const p = ch[i], q = bg[i];
    const v = p > q ? (p - q) / (255 - q || 1) : p < q ? (q - p) / (q || 1) : 0;
    if (v > a) a = v;
  }
  if (a < 0.035) return [0, 0, 0, 0];
  a = Math.min(1, a);
  const out = ch.map((p, i) => Math.round(Math.max(0, Math.min(255, (p - bg[i]) / a + bg[i]))));
  return [...out, Math.round(a * 255)];
}

async function extract(v) {
  const [l, t, w, h] = v.box;
  const pad = v.pad ?? PAD;
  const left = Math.max(0, l - pad), top = Math.max(0, t - pad);
  const { data, info } = await sharp(SRC)
    .extract({ left, top, width: w + pad * 2, height: h + pad * 2 })
    .resize((w + pad * 2) * SCALE, (h + pad * 2) * SCALE, { kernel: "lanczos3" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // tinta media para la versión gris (se toma del propio archivo)
  let ink = v.ink;
  if (v.mode === "dark" && !ink) {
    let n = 0, s = [0, 0, 0];
    for (let i = 0; i < data.length; i += 3) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      if (lum < 140) { s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2]; n++; }
    }
    ink = s.map((x) => Math.round(x / n));
  }

  const out = Buffer.alloc(info.width * info.height * 4);
  const bgLum = (v.bg[0] + v.bg[1] + v.bg[2]) / 3;
  const inkLum = ink ? (ink[0] + ink[1] + ink[2]) / 3 : 0;
  for (let p = 0, q = 0; p < data.length; p += 3, q += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    let px;
    if (v.mode === "color") {
      px = colorToAlpha(r, g, b, v.bg);
    } else {
      const lum = (r + g + b) / 3;
      let a = (lum - bgLum) / (inkLum - bgLum);
      a = Math.max(0, Math.min(1, a));
      if (a < 0.05) a = 0;
      if (a > 0.96) a = 1;
      px = [...ink, Math.round(a * 255)];
    }
    out.set(px, q);
  }

  const file = path.join(OUT, `parasail-cartagena-${v.name}.png`);
  const trimmed = await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
  const meta = await sharp(trimmed).trim({ threshold: 1 }).png({ compressionLevel: 9 }).toFile(file);
  console.log(`✓ ${path.relative(ROOT, file)}  ${meta.width}×${meta.height}${ink ? `  tinta #${ink.map((x) => x.toString(16).padStart(2, "0")).join("")}` : ""}`);
}

mkdirSync(OUT, { recursive: true });
for (const v of VERSIONS) await extract(v);
