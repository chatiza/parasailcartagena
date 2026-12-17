import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { site } from "@/config/site";

/**
 * Vista previa del link parasailcartagena.com/agencias (WhatsApp, Facebook, Instagram DM, Telegram…).
 * 1200 × 630, JPEG liviano. Estilo aprobado para las piezas de Parasail (dic-2026): borde de 24 px con el degradado
 * de la marca, interior Bruma, foto cuadrada (pareja volando con Bocagrande y el Centro) a la izquierda y, a la derecha, logo con «CARTAGENA», tarifa
 * neta, precio de venta y franja azul oscuro con horarios y punto de salida.
 * Si cambia el diseño o la tarifa, cambiar también el nombre (agencias-v2.jpg) para que WhatsApp no muestre la copia vieja.
 */
export const dynamic = "force-static";

const W = 1200;
const H = 630;
const BORDER = 24;
const PAD = 28;
const PHOTO = H - 2 * BORDER - 2 * PAD; // 526

const cop = (n: number) => `$${n.toLocaleString("es-CO")}`;

export async function GET() {
  const root = process.cwd();
  const [logo, photo, display, mono] = await Promise.all([
    readFile(join(root, "public/brand/logo/parasail-positivo.png")),
    // Foto vertical (1122 × 1402): recorte cuadrado con la vela abajo, la pareja y la ciudad completas.
    sharp(join(root, "public/media/fotos/agencias-vuelo-ciudad.jpg"))
      .extract({ left: 0, top: 170, width: 1122, height: 1122 })
      .resize(PHOTO * 2, PHOTO * 2)
      .jpeg({ quality: 86 })
      .toBuffer(),
    readFile(join(root, "src/app/_fonts/archivo-expanded-800.ttf")),
    readFile(join(root, "src/app/_fonts/ibm-plex-mono-500.ttf")),
  ]);
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;
  const photoSrc = `data:image/jpeg;base64,${photo.toString("base64")}`;
  const logoH = 104;
  const logoW = Math.round((logoH * logo.readUInt32BE(16)) / logo.readUInt32BE(20));

  const { netPriceCop, salePriceCop } = site.agencies;
  const label = { fontFamily: "Plex Mono", fontSize: 16, letterSpacing: 2.2, textTransform: "uppercase" as const };

  const png = new ImageResponse(
    (
      <div style={{ width: W, height: H, display: "flex", padding: BORDER, background: "linear-gradient(120deg, #9DCE3C 0%, #6FC2A9 38%, #4DB7CD 68%, #015CA2 100%)" }}>
        <div style={{ flex: 1, display: "flex", padding: PAD, background: "#EEF6F8", borderRadius: 6 }}>
          {/* Foto */}
          <div style={{ width: PHOTO, height: PHOTO, display: "flex", borderRadius: 26, overflow: "hidden" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoSrc} width={PHOTO} height={PHOTO} alt="" />
          </div>

          {/* Texto */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", marginLeft: 40, color: "#2E3257" }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logoSrc} width={logoW} height={logoH} alt="" />
                <div style={{ display: "flex", marginTop: 6, fontFamily: "Plex Mono", fontSize: 12.5, letterSpacing: 6.4, marginRight: -6.4, color: "#2E3257" }}>CARTAGENA</div>
              </div>
              <div style={{ ...label, display: "flex", marginTop: 6, padding: "10px 18px", borderRadius: 999, background: "#FFFFFF", color: "#015CA2", fontSize: 14 }}>
                Agencias aliadas
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", marginTop: 28 }}>
              <div style={{ ...label, display: "flex", color: "#015CA2" }}>Tarifa neta por persona</div>
              <div style={{ display: "flex", fontFamily: "Archivo", fontSize: 84, lineHeight: 1, marginTop: 10, color: "#2E3257" }}>{cop(netPriceCop)}</div>
              <div style={{ display: "flex", alignItems: "center", marginTop: 16 }}>
                <div style={{ display: "flex", fontFamily: "Archivo", fontSize: 22, color: "#2E3257" }}>Se vende en {cop(salePriceCop)}</div>
                <div style={{ display: "flex", marginLeft: 14, padding: "6px 14px", borderRadius: 999, background: "#F7C304", fontFamily: "Archivo", fontSize: 18, color: "#2E3257" }}>
                  Ganas {cop(salePriceCop - netPriceCop)}
                </div>
              </div>
            </div>

            {/* Franja azul oscuro, alineada con la base de la foto */}
            <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", padding: "18px 22px", borderRadius: 18, background: "linear-gradient(180deg, #00456F 0%, #00365A 100%)", color: "#FFFFFF" }}>
              <div style={{ ...label, display: "flex", fontSize: 14, color: "#F7C304" }}>Horarios de salida</div>
              <div style={{ display: "flex", marginTop: 8, fontFamily: "Archivo", fontSize: 16 }}>{site.operation.departures.map((t) => t.replace(/ /g, "\u00a0")).join(" · ")}</div>
              <div style={{ ...label, display: "flex", marginTop: 10, fontSize: 14, color: "rgba(255,255,255,.8)" }}>Salida: {site.location.meetingPointName}</div>
            </div>
          </div>
        </div>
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
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();

  return new Response(new Uint8Array(jpg), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
