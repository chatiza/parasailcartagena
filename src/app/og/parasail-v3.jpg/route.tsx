import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { site } from "@/config/site";

/**
 * Vista previa para WhatsApp (y Facebook, Instagram DM, X, LinkedIn, Telegram).
 * La v3 (15-dic-2026) dice «Ya estamos volando» (la v2 traía el logo nuevo y la foto nueva); cambió de URL
 * (/og/parasail-v3.jpg) para que las redes no sigan mostrando la copia vieja.
 * 1200 × 630, JPEG liviano (WhatsApp descarta imágenes pesadas).
 * Se genera en cada despliegue: si existe la foto oficial
 * /public/media/fotos/vuelo-pareja-skyline-v2.jpg, aparece a la derecha fundida
 * sobre el fondo Horizonte; si no, se usa el fondo gráfico de marca.
 */
export const dynamic = "force-static";

const W = 1200;
const H = 630;
const PANEL = 600; // ancho del bloque de texto
const PHOTO_X = 470; // la foto empieza debajo del texto…
const FADE = 270; // …y se disuelve en este largo (curva suave, sin línea de corte)
const PHOTO_W = W - PHOTO_X;

/** Fondo Horizonte (Azul → Azul Profundo → Noche) + foto oficial fundida con máscara suave. */
async function backgroundDataUrl(root: string) {
  const file = join(root, "public/media/fotos/vuelo-pareja-skyline-v2.jpg");
  if (!existsSync(file)) return null;
  const meta = await sharp(file).metadata();
  if (!meta.width || !meta.height) return null;

  // Recorte "cover": vela y pareja completas a la derecha del fundido.
  const scale = Math.max(PHOTO_W / meta.width, H / meta.height);
  const rw = Math.ceil(meta.width * scale);
  const rh = Math.ceil(meta.height * scale);
  const left = Math.round((rw - PHOTO_W) * 0.55);
  const top = Math.round((rh - H) * 0.5);
  const photo = await sharp(file).resize(rw, rh).extract({ left, top, width: PHOTO_W, height: H }).toBuffer();

  // Máscara: 0 → 1 con curva seno (entra y sale suave).
  const mask = Buffer.alloc(PHOTO_W * H);
  for (let x = 0; x < PHOTO_W; x++) {
    const t = Math.min(1, x / FADE);
    const a = Math.round(255 * (0.5 - 0.5 * Math.cos(Math.PI * t)));
    for (let y = 0; y < H; y++) mask[y * PHOTO_W + x] = a;
  }
  const faded = await sharp(photo)
    .joinChannel(mask, { raw: { width: PHOTO_W, height: H, channels: 1 } })
    .png()
    .toBuffer();

  const horizonte = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#015CA2"/><stop offset=".52" stop-color="#00456F"/><stop offset="1" stop-color="#00365A"/>` +
      `</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`,
  );
  const buf = await sharp(horizonte)
    .composite([{ input: faded, left: PHOTO_X, top: 0 }])
    .jpeg({ quality: 90 })
    .toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

export async function GET() {
  const root = process.cwd();
  const [logo, display, mono, background] = await Promise.all([
    readFile(join(root, "public/brand/logo/parasail-negativo.png")),
    readFile(join(root, "src/app/_fonts/archivo-expanded-800.ttf")),
    readFile(join(root, "src/app/_fonts/ibm-plex-mono-500.ttf")),
    backgroundDataUrl(root),
  ]);
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;
  const ratio = logo.readUInt32BE(16) / logo.readUInt32BE(20);
  const logoH = 128;
  const headline = { fontFamily: "Archivo", fontSize: 50, lineHeight: 0.98, textTransform: "uppercase" as const };

  const png = new ImageResponse(
    (
      <div style={{ width: W, height: H, display: "flex", position: "relative", background: "#00456F" }}>
        {background && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={background} width={W} height={H} alt="" style={{ position: "absolute", left: 0, top: 0 }} />
        )}
        {/* Bloque de texto */}
        <div style={{ width: PANEL, height: H, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 56px", color: "#FFFFFF" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc} width={Math.round(logoH * ratio)} height={logoH} alt="" />
          <div style={{ display: "flex", alignItems: "center", marginTop: 26, fontFamily: "Plex Mono", fontSize: 17, letterSpacing: 2.4, color: "#F7C304", textTransform: "uppercase" }}>
            <div style={{ width: 22, height: 11, borderRadius: "11px 11px 0 0", background: "#F7C304", marginRight: 12, display: "flex" }} />
            Ya volamos · Cartagena de Indias
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: 18 }}>
            <div style={headline}>Cartagena</div>
            <div style={headline}>ya se ve</div>
            <div style={{ ...headline, color: "#6FC2A9" }}>diferente.</div>
          </div>
          <div style={{ display: "flex", marginTop: 26, fontFamily: "Plex Mono", fontSize: 17, letterSpacing: 2, color: "#FFFFFF", textTransform: "uppercase" }}>
            Reserva ya por WhatsApp
          </div>
          <div style={{ display: "flex", marginTop: 8, fontFamily: "Plex Mono", fontSize: 15, letterSpacing: 2, color: "rgba(255,255,255,.7)", textTransform: "uppercase" }}>
            {site.domain}
          </div>
        </div>

        {/* Sin foto: fondo gráfico de marca */}
        {!background && (
          <div style={{ width: W - PANEL, height: H, display: "flex", position: "relative", overflow: "hidden", background: "linear-gradient(180deg, #015CA2 0%, #4DB7CD 62%, #00456F 62%, #00365A 100%)" }}>
            {[
              { r: 300, w: 34, c: "#015CA2" },
              { r: 266, w: 26, c: "#9DCE3C" },
              { r: 240, w: 20, c: "#4DB7CD" },
            ].map(({ r, w, c }) => (
              <div key={c} style={{ position: "absolute", left: (W - PANEL) / 2 - r, top: 391 - r, width: r * 2, height: r * 2, borderRadius: 9999, border: `${w}px solid ${c}`, display: "flex" }} />
            ))}
            <div style={{ position: "absolute", left: (W - PANEL) / 2 - 70, top: 321, width: 140, height: 140, borderRadius: 9999, background: "#F7C304", display: "flex" }} />
            <div style={{ position: "absolute", left: 0, top: 391, width: W - PANEL, height: H - 391, background: "linear-gradient(180deg, #00456F, #00365A)", display: "flex" }} />
            <div style={{ position: "absolute", left: 0, top: 0, width: 120, height: H, background: "linear-gradient(90deg, #00456F, rgba(0,69,111,0))", display: "flex" }} />
          </div>
        )}

        {/* Franja Gradiente Brisa */}
        <div style={{ position: "absolute", left: 0, bottom: 0, width: W, height: 8, background: "linear-gradient(90deg, #EBE916, #9DCE3C, #51CBC0)", display: "flex" }} />
      </div>
    ),
    {
      width: W,
      height: H,
      fonts: [
        { name: "Archivo", data: display, weight: 800, style: "normal" },
        { name: "Plex Mono", data: mono, weight: 500, style: "normal" },
      ],
    },
  );

  const jpg = await sharp(Buffer.from(await png.arrayBuffer()))
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();

  return new Response(new Uint8Array(jpg), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
