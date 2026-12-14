import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt = "Parasail Cartagena — Cartagena se vive desde el cielo";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/**
 * Imagen para compartir (WhatsApp, Facebook, X, LinkedIn).
 * Azul Profundo de la hoja oficial + logo negativo + arco de vela.
 */
export default async function OpengraphImage() {
  const root = process.cwd();
  const [logo, display, mono] = await Promise.all([
    readFile(join(root, "public/brand/logo/parasail-cartagena-negativo.png")),
    readFile(join(root, "src/app/_fonts/archivo-expanded-800.ttf")),
    readFile(join(root, "src/app/_fonts/ibm-plex-mono-500.ttf")),
  ]);
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;
  // Proporción real del PNG (ancho/alto en la cabecera IHDR)
  const ratio = logo.readUInt32BE(16) / logo.readUInt32BE(20);
  const logoH = 150;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: "#00456F", overflow: "hidden" }}>
        {/* Arco de vela: anillos concéntricos con los colores del ala, anclados a la esquina */}
        {[
          { r: 430, w: 46, c: "#015CA2" },
          { r: 384, w: 34, c: "#9DCE3C" },
          { r: 350, w: 26, c: "#4DB7CD" },
        ].map(({ r, w, c }) => (
          <div key={c} style={{ position: "absolute", left: 1200 - r, top: -r, width: r * 2, height: r * 2, borderRadius: 9999, border: `${w}px solid ${c}`, display: "flex" }} />
        ))}
        {/* Sol en el horizonte */}
        <div style={{ position: "absolute", right: 90, bottom: -64, width: 128, height: 128, borderRadius: 9999, background: "#F7C304", display: "flex" }} />
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 6, background: "linear-gradient(90deg, #EBE916, #9DCE3C, #51CBC0)", display: "flex" }} />

        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", alignItems: "flex-start", padding: "64px 72px", width: "100%" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc} width={Math.round(logoH * ratio)} height={logoH} alt="" />
          <div style={{ display: "flex", flexDirection: "column", color: "#FFFFFF" }}>
            <div style={{ fontFamily: "Plex Mono", fontSize: 22, letterSpacing: 4, color: "#F7C304", textTransform: "uppercase", marginBottom: 22 }}>
              Cartagena de Indias · Caribe colombiano
            </div>
            <div style={{ fontFamily: "Archivo", fontSize: 70, lineHeight: 1, textTransform: "uppercase" }}>Cartagena se vive</div>
            <div style={{ fontFamily: "Archivo", fontSize: 70, lineHeight: 1, textTransform: "uppercase", color: "#6FC2A9" }}>
              desde el cielo.
            </div>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Archivo", data: display, weight: 800, style: "normal" },
        { name: "Plex Mono", data: mono, weight: 500, style: "normal" },
      ],
    },
  );
}
