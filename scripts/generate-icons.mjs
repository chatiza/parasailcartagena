/**
 * Genera los íconos del sitio a partir del paracaídas oficial (sin letras ni sol),
 * con colores sólidos de marca y fondo transparente:
 *   - src/app/favicon.ico    16, 32 y 48 px (pestaña del navegador, transparente)
 *   - src/app/icon.png       512 px (navegadores modernos, Android, Google; transparente)
 *   - src/app/apple-icon.png 180 px (iPhone/iPad): el ícono de app, solo el isotipo
 *                            (ala, persona y sol) sobre azul noche, sin letras. Sale de
 *                            public/brand/logo/parasail-app-icon.png (1024 px, opaco: iOS
 *                            pinta de negro cualquier transparencia; la versión vectorial
 *                            está al lado en .svg). iOS redondea las esquinas solo.
 *
 *   node scripts/generate-icons.mjs
 *
 * Fuente: public/brand/logo/parasail-cartagena-paracaidas.png (PNG transparente,
 * extraído del símbolo oficial). Si llega el original vectorial, reemplazar ese
 * archivo y volver a ejecutar.
 */
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "public/brand/logo/parasail-cartagena-paracaidas.png");
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** PNG cuadrado con el paracaídas centrado. `pad` = margen por lado (fracción). */
async function square(size, pad, background = CLEAR) {
  const inner = Math.round(size * (1 - pad * 2));
  const art = await sharp(source)
    .resize({ width: inner, height: inner, fit: "inside", kernel: "lanczos3" })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: art, gravity: "center" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** Archivo .ico con imágenes PNG embebidas (formato aceptado por todos los navegadores). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

const out = (p) => join(root, p);

// Pestaña: margen mínimo para que el paracaídas se vea lo más grande posible.
const icoImages = [];
for (const size of [16, 32, 48]) icoImages.push({ size, data: await square(size, 0.02) });
await writeFile(out("src/app/favicon.ico"), ico(icoImages));
console.log("✓ src/app/favicon.ico");

await writeFile(out("src/app/icon.png"), await square(512, 0.06));
console.log("✓ src/app/icon.png");

const appIcon = join(root, "public/brand/logo/parasail-app-icon.png");
await writeFile(out("src/app/apple-icon.png"), await sharp(appIcon).resize(180, 180, { kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer());
console.log("✓ src/app/apple-icon.png");
