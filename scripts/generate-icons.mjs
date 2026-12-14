/**
 * Genera los íconos de la app (favicon, apple-touch-icon) a partir del
 * símbolo oficial extraído de la hoja de logo.
 *   node scripts/generate-icons.mjs
 * Si se reemplaza el símbolo por un original vectorial, volver a ejecutar.
 */
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const symbol = join(root, "public/brand/logo/parasail-cartagena-simbolo.png");

async function make(size, out, padRatio = 0.14) {
  const inner = Math.round(size * (1 - padRatio * 2));
  const sym = await sharp(symbol).resize({ width: inner, height: inner, fit: "inside" }).toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: "#FFFFFF" } })
    .composite([{ input: sym, gravity: "center" }])
    .png()
    .toFile(join(root, out));
  console.log("✓", out);
}

await make(512, "src/app/icon.png", 0.1);
await make(180, "src/app/apple-icon.png", 0.12);
