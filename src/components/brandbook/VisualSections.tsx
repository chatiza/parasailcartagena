import type { CSSProperties, ReactNode } from "react";
import { Logo } from "@/components/brand/Logo";
import { getLogoAsset, type LogoVariant } from "@/lib/assets";
import { Scene } from "@/components/media/Scene";
import { analisisLogo } from "@/brand/strategy";
import { allowedPairs, byToken, contrastRatio, extendedColors, forbiddenPairs, gradients, logoColors, sheetColors, typography, type BrandColor } from "@/brand/tokens";
import { BookSection, Do, Dont, Kicker, Spec } from "./Book";
import { LogoSchematic } from "./LogoSchematic";

const textOn = (hex: string) => (contrastRatio(hex, "#FFFFFF") >= 3 ? "#FFFFFF" : "#2E3257");

function Swatch({ c, big = false }: { c: BrandColor; big?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-[24px] bg-espuma ring-1 ring-marino/10 ${big ? "sm:col-span-2" : ""}`}>
      <div className={`flex items-end p-5 ${big ? "h-52" : "h-36"}`} style={{ background: c.hex, color: textOn(c.hex) }}>
        <p className="label">{c.source === "logo" ? "Color del logo" : "Extendido"}</p>
      </div>
      <div className="p-5">
        <p className="font-semibold text-marino">{c.name}</p>
        <dl className="mt-3 grid grid-cols-[3.5rem_1fr] gap-y-1 font-mono text-xs text-tinta/70">
          <dt>HEX</dt>
          <dd className="font-semibold text-tinta">{c.hex}</dd>
          <dt>RGB</dt>
          <dd>{c.rgb.join(" · ")}</dd>
          <dt>CMYK</dt>
          <dd>{c.cmyk}</dd>
          {c.pantone && (
            <>
              <dt>PMS</dt>
              <dd>{c.pantone}</dd>
            </>
          )}
        </dl>
        <p className="mt-3 text-sm leading-snug text-tinta/70">{c.role}</p>
      </div>
    </div>
  );
}

function PairChip({ fg, bg, note, ok }: { fg: string; bg: string; note: string; ok: boolean }) {
  const f = byToken[fg], b = byToken[bg];
  const r = contrastRatio(f.hex, b.hex);
  return (
    <div className="overflow-hidden rounded-2xl ring-1 ring-marino/10">
      <div className="flex h-24 items-center justify-center font-display text-2xl font-extrabold [font-stretch:125%]" style={{ background: b.hex, color: f.hex }}>
        VOLAR
      </div>
      <div className="flex items-center justify-between gap-3 bg-espuma px-4 py-3 text-xs">
        <span className="text-tinta/70">
          {f.name.split(" ")[0]} / {b.name.split(" ")[0]} · {note}
        </span>
        <span className={`label shrink-0 rounded-full px-2 py-1 ${ok ? "bg-lima/30 text-marino" : "bg-[#E5484D]/15 text-[#B42318]"}`}>{r.toFixed(1)}:1</span>
      </div>
    </div>
  );
}

export function SecPaleta() {
  const proportions = [
    { t: "profundo", p: 34 },
    { t: "espuma", p: 26 },
    { t: "marino", p: 12 },
    { t: "azul", p: 8 },
    { t: "turquesa", p: 8 },
    { t: "lima", p: 6 },
    { t: "sol", p: 6 },
  ];
  return (
    <BookSection
      id="paleta"
      n="06"
      title="Paleta cromática"
      lead="Los colores del logo son intocables. Se midieron sobre la hoja oficial de logos (npm run brand:colors) y se confirman contra el archivo vectorial original. Alrededor de ellos, los fondos de la hoja oficial y una paleta extendida que amplía el universo sin diluir la identidad."
    >
      <Kicker>Colores del logo</Kicker>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {logoColors.map((c, i) => (
          <Swatch key={c.token} c={c} big={i === 0} />
        ))}
      </div>

      <div className="mt-16">
        <Kicker>Fondos de la hoja oficial</Kicker>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {sheetColors.map((c) => (
            <Swatch key={c.token} c={c} />
          ))}
          <div className="overflow-hidden rounded-[24px] bg-espuma ring-1 ring-marino/10 sm:col-span-2">
            <div className="h-28 bg-gradient-brisa" />
            <div className="p-5">
              <p className="font-semibold text-marino">Gradiente Brisa</p>
              <p className="mt-1 font-mono text-[11px] text-tinta/60">#EBE916 → #9DCE3C → #51CBC0</p>
              <p className="mt-2 text-sm text-tinta/70">Fondo oficial para la versión monocroma blanca. Portadas, campañas y promociones.</p>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-16">
        <Kicker>Paleta extendida · fondos y neutros</Kicker>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {extendedColors.map((c) => (
            <Swatch key={c.token} c={c} />
          ))}
        </div>
      </div>

      <div className="mt-16">
        <Kicker>Proporción de uso en una pieza</Kicker>
        <div className="mt-6 flex h-20 overflow-hidden rounded-2xl ring-1 ring-marino/10">
          {proportions.map(({ t, p }) => (
            <div key={t} className="flex items-end p-2" style={{ width: `${p}%`, background: byToken[t].hex, color: textOn(byToken[t].hex) }}>
              <span className="label text-[10px]">{p}%</span>
            </div>
          ))}
        </div>
        <p className="mt-4 max-w-3xl text-tinta/70">El Azul Profundo sostiene, el blanco respira y el Marino del logotipo firma. El amarillo Sol es un acento: nunca más del 5–8% de una pieza, reservado para lo que queremos que se toque o se recuerde.</p>
      </div>

      <div className="mt-16">
        <Kicker>Gradientes oficiales</Kicker>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {Object.values(gradients).map((g) => (
            <div key={g.name} className="overflow-hidden rounded-[24px] bg-espuma ring-1 ring-marino/10">
              <div className="h-28" style={{ background: g.css }} />
              <div className="p-5">
                <p className="font-semibold text-marino">{g.name}</p>
                <p className="mt-1 font-mono text-[11px] text-tinta/60">{g.css}</p>
                <p className="mt-2 text-sm text-tinta/70">{g.use}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-16 grid gap-12 lg:grid-cols-2">
        <div>
          <Kicker>7 · Combinaciones permitidas</Kicker>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {allowedPairs.map((p) => (
              <PairChip key={p.fg + p.bg} {...p} ok />
            ))}
          </div>
        </div>
        <div>
          <Kicker>8 · Combinaciones a evitar</Kicker>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {forbiddenPairs.map((p) => (
              <PairChip key={p.fg + p.bg} {...p} ok={false} />
            ))}
          </div>
          <p className="mt-4 text-sm text-tinta/60">Ratio de contraste WCAG calculado automáticamente. Texto de lectura: mínimo 4.5:1. Titulares grandes: mínimo 3:1.</p>
        </div>
      </div>
    </BookSection>
  );
}

export function SecTipografia() {
  const scale = [
    { k: "Display XL", cls: "display display-black text-[clamp(2.6rem,6vw,5.5rem)]", spec: "Archivo 900 · 125% · 88–112 px", t: "Desde el cielo." },
    { k: "Titular H1", cls: "display text-[clamp(2rem,4vw,3.6rem)]", spec: "Archivo 800 · 125% · 56–64 px", t: "Cinco momentos." },
    { k: "Titular H2", cls: "display text-[clamp(1.6rem,3vw,2.6rem)]", spec: "Archivo 800 · 125% · 36–44 px", t: "Hecha para compartir." },
    { k: "Subtítulo", cls: "font-display text-2xl font-bold [font-stretch:115%]", spec: "Archivo 700 · 115% · 24–28 px", t: "El silencio" },
    { k: "Texto", cls: "text-lg leading-relaxed", spec: "Instrument Sans 400 · 18/30 px", t: "La lancha acelera, el parasail se abre y el ruido de la playa se queda abajo." },
    { k: "Etiqueta", cls: "label", spec: "IBM Plex Mono 500 · 12 px · +14%", t: "10°25′N · 75°32′W — Momento 04" },
  ];
  return (
    <BookSection
      id="tipografia"
      n="07"
      title="Tipografía"
      lead="Tres voces, una marca. Un titular expandido que evoca el horizonte, un texto humanista y cálido, y una tipografía técnica que habla como un instrumento de vuelo. Las tres son de Google Fonts: libres para web, impresos y redes."
    >
      <div className="grid gap-4 lg:grid-cols-3">
        {typography.map((t, i) => (
          <div key={t.role} className={`rounded-[28px] p-8 ${i === 0 ? "bg-marino text-espuma" : "bg-espuma"}`}>
            <p className={`label ${i === 0 ? "text-sol" : "text-azul"}`}>{t.role}</p>
            <p
              className={`mt-6 ${i === 0 ? "display text-6xl" : i === 1 ? "text-6xl font-medium" : "font-mono text-5xl"}`}
              style={{ fontFamily: t.css }}
            >
              Aa
            </p>
            <p className={`mt-6 text-xl font-semibold ${i === 0 ? "" : "text-marino"}`}>{t.family}</p>
            <p className={`mt-1 font-mono text-xs ${i === 0 ? "text-espuma/60" : "text-tinta/60"}`}>{t.weights}</p>
            <p className={`mt-5 text-sm leading-relaxed ${i === 0 ? "text-espuma/80" : "text-tinta/70"}`}>{t.use}</p>
          </div>
        ))}
      </div>
      <div className="mt-12 divide-y divide-marino/10 rounded-[28px] bg-espuma px-8">
        {scale.map((s) => (
          <div key={s.k} className="grid items-baseline gap-4 py-7 md:grid-cols-[200px_1fr]">
            <div>
              <p className="label text-azul">{s.k}</p>
              <p className="mt-1 font-mono text-[11px] text-tinta/50">{s.spec}</p>
            </div>
            <p className={`${s.cls} text-marino`}>{s.t}</p>
          </div>
        ))}
      </div>
      <div className="mt-10 grid gap-3 text-tinta/80 md:grid-cols-2">
        <Do>Titulares en mayúsculas, interletrado ligeramente cerrado, máximo 3 líneas.</Do>
        <Do>Resaltar una sola idea por titular con el Gradiente Caribe.</Do>
        <Dont>Usar la tipografía del logotipo para titulares: el logo debe ser único.</Dont>
        <Dont>Combinar con otras familias, itálicas falsas o contornos.</Dont>
      </div>
    </BookSection>
  );
}

export function SecLogo() {
  const asset = getLogoAsset("positivo");
  return (
    <BookSection id="logo" n="08" title="Uso del logo" lead={analisisLogo.resumen}>
      {!asset && (
        <div className="mb-10 rounded-2xl border border-dashed border-azul/40 bg-cielo/40 p-5 text-sm text-marino">
          <strong>Archivos oficiales pendientes:</strong> guarda el logo en <code>/public/brand/logo/</code> (ver README de esa carpeta).
        </div>
      )}
      <div className="grid gap-10 lg:grid-cols-[1.15fr_.85fr]">
        <figure className="rounded-[28px] bg-espuma p-6 sm:p-10">
          <p className="label text-azul">Anatomía del logo oficial</p>
          {asset ? (
            <div className="relative mx-auto mt-8 max-w-xl">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={asset.src} width={asset.width} height={asset.height} alt="Logo oficial de Parasail Cartagena con sus partes señaladas" className="block h-auto w-full" />
              {analisisLogo.partes.map((p) => (
                <span
                  key={p.id}
                  className="absolute grid h-7 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-marino font-mono text-[11px] text-espuma ring-2 ring-espuma"
                  style={{ left: `${p.x}%`, top: `${p.y}%` }}
                  aria-hidden
                >
                  {p.id}
                </span>
              ))}
            </div>
          ) : (
            <LogoSchematic className="mt-4 w-full" />
          )}
          <figcaption className="mt-8 text-sm text-tinta/60">
            Archivo: <code>public/brand/logo/parasail-cartagena-positivo</code>. El logo no se redibuja: siempre se usa el archivo oficial.
          </figcaption>
        </figure>
        <ol className="space-y-4">
          {analisisLogo.partes.map((p) => (
            <li key={p.id} className="grid grid-cols-[2.5rem_1fr] gap-4">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-marino font-mono text-sm text-espuma">{p.id}</span>
              <div>
                <p className="flex items-center gap-2 font-semibold text-marino">
                  {p.nombre} <span className="inline-block h-3 w-3 rounded-full ring-1 ring-marino/10" style={{ background: byToken[p.color]?.hex }} />
                </p>
                <p className="text-sm leading-relaxed text-tinta/70">{p.texto}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {analisisLogo.observaciones.map((o, i) => (
          <Spec key={i} k={`Observación 0${i + 1}`} v={o} />
        ))}
      </div>
    </BookSection>
  );
}

export function SecVersiones() {
  const tiles: Array<{ bg: string; variant: LogoVariant; name: string; scene?: boolean; official?: boolean }> = [
    { bg: "#FFFFFF", variant: "positivo", name: "Color · fondo blanco", official: true },
    { bg: "#00456F", variant: "negativo", name: "Color · Azul Profundo", official: true },
    { bg: "#1D1D1B", variant: "mono-blanco", name: "Blanco · Negro oficial", official: true },
    { bg: "linear-gradient(120deg, #EBE916 0%, #9DCE3C 45%, #51CBC0 100%)", variant: "mono-blanco", name: "Blanco · Gradiente Brisa", official: true },
    { bg: "#FFFFFF", variant: "mono-negro", name: "Negro · fondo blanco", official: true },
    { bg: "#FFFFFF", variant: "mono-gris", name: "Gris · fondo blanco", official: true },
    { bg: "#F5F0E6", variant: "positivo", name: "Color · Arena" },
    { bg: "", variant: "negativo", name: "Color · sobre fotografía", scene: true },
  ];
  return (
    <BookSection id="versiones" n="09" title="Versiones sobre fondos claros y oscuros" lead="Las versiones y fondos de la hoja oficial son la referencia. El logo a color vive sobre blanco y sobre Azul Profundo; la versión blanca sobre negro o sobre el Gradiente Brisa; las monocromas negra y gris para grabados, sellos y aplicaciones de una tinta.">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <figure key={t.name} className="overflow-hidden rounded-[24px] ring-1 ring-marino/10">
            <div className="relative grid aspect-[4/3] place-items-center overflow-hidden" style={{ background: t.bg || undefined }}>
              {t.scene && <Scene time="day" skyline="none" canopy="none" className="absolute inset-0 h-full w-full" />}
              <div className="relative">
                <Logo variant={t.variant} height={92} />
              </div>
            </div>
            <figcaption className="flex items-center justify-between gap-2 bg-espuma px-4 py-3">
              <span className="label text-marino">{t.name}</span>
              {t.official && <span className="label rounded-full bg-lima/30 px-2 py-0.5 text-[9px] text-marino">Hoja oficial</span>}
            </figcaption>
          </figure>
        ))}
      </div>
      <figure className="mt-10 overflow-hidden rounded-[24px] bg-espuma ring-1 ring-marino/10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/referencias/logo-hoja-oficial.jpg" alt="Hoja oficial de versiones del logo Parasail Cartagena" width={1600} height={997} className="block h-auto w-full" />
        <figcaption className="p-5 text-sm text-tinta/70">Hoja oficial de versiones entregada por la marca. Los PNG de <code>public/brand/logo/</code> se extraen de esta hoja (<code>npm run brand:logo</code>); para impresión se reemplazan por los vectoriales originales.</figcaption>
      </figure>
      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <Spec k="Versión principal" v="Color (símbolo + logotipo). Es la firma de la marca en el parasail, la web y la embarcación." />
        <Spec k="Símbolo solo" v="Avatar de redes, favicon, bordados pequeños, stickers. Solo cuando el nombre ya está presente en el contexto." />
        <Spec k="Monocromo" v="Grabados, sellos, bordado de un color, vinilos de corte y fondos saturados (Sol, Lima, Turquesa)." />
      </div>
    </BookSection>
  );
}

export function SecSeguridad() {
  return (
    <BookSection id="seguridad" n="10" title="Área de seguridad y tamaño mínimo" lead="El logo necesita aire para volar. La unidad X es la altura visible del sol del símbolo. Ningún texto, borde o elemento gráfico puede entrar en el área de protección de 1X alrededor del logo.">
      <div className="grid gap-10 lg:grid-cols-[1.2fr_.8fr]">
        <div className="grid place-items-center rounded-[28px] bg-espuma p-10">
          <div className="relative p-[30px]">
            <div className="absolute inset-0 rounded-md border-2 border-dashed border-azul/50" />
            <div className="absolute inset-[30px] rounded-sm bg-cielo/40" />
            {["left-0 top-1/2 -translate-y-1/2 h-[30px] w-[30px]", "right-0 top-1/2 -translate-y-1/2 h-[30px] w-[30px]", "top-0 left-1/2 -translate-x-1/2 h-[30px] w-[30px]", "bottom-0 left-1/2 -translate-x-1/2 h-[30px] w-[30px]"].map((c) => (
              <span key={c} className={`label absolute grid place-items-center text-azul ${c}`}>X</span>
            ))}
            <div className="relative">
              <Logo variant="positivo" height={200} />
            </div>
          </div>
        </div>
        <div className="space-y-6">
          <Spec k="Unidad X" v="Altura visible del sol amarillo del símbolo (≈ 15% de la altura total del logo)." />
          <Spec k="Área de protección" v="1X en los cuatro lados. En el parasail y la embarcación, 2X." />
          <Spec k="Tamaño mínimo digital" v="Logo completo: 140 px de ancho (para que “CARTAGENA” siga legible). Símbolo solo: 32 px." />
          <Spec k="Tamaño mínimo impreso" v="Logo completo: 35 mm de ancho. Símbolo solo: 10 mm. Bordado: 50 mm (en bordado pequeño, usar solo el símbolo)." />
        </div>
      </div>
    </BookSection>
  );
}

export function SecIncorrectos() {
  const cases: Array<{ t: string; style?: CSSProperties; bg?: string; extra?: ReactNode; variant?: "positivo" | "negativo" }> = [
    { t: "No deformar ni estirar", style: { transform: "scaleX(1.45)" } },
    { t: "No rotar", style: { transform: "rotate(-14deg)" } },
    { t: "No cambiar los colores", style: { filter: "hue-rotate(150deg) saturate(1.6)" } },
    { t: "No aplicar sombras ni efectos", style: { filter: "drop-shadow(6px 8px 0 #E5484D) drop-shadow(0 0 14px #F7C304)" } },
    { t: "No usar sobre fondos sin contraste", bg: "#9DCE3C", variant: "negativo" },
    { t: "No usar sobre fotos recargadas", bg: "repeating-linear-gradient(45deg,#F7C304 0 14px,#4DB7CD 14px 28px,#E5484D 28px 42px)" },
    { t: "No encerrar en formas no oficiales", extra: <span className="absolute inset-[14%] rounded-full border-[6px] border-[#E5484D]" /> },
    { t: "No agregar textos dentro del área", extra: <span className="absolute bottom-[18%] left-1/2 -translate-x-1/2 whitespace-nowrap font-serif text-sm italic text-tinta">¡El mejor tour!</span> },
  ];
  return (
    <BookSection id="incorrectos" n="11" title="Usos incorrectos" lead="El logo oficial no se redibuja, no se recolorea y no se decora. Ante la duda, usar la versión positiva sobre blanco o la negativa sobre Marino Bahía.">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cases.map((c) => (
          <figure key={c.t} className="overflow-hidden rounded-[24px] bg-espuma ring-1 ring-marino/10">
            <div className="relative grid aspect-[4/3] place-items-center overflow-hidden" style={{ background: c.bg ?? "#fff" }}>
              <div style={c.style}>
                <Logo variant={c.variant ?? "positivo"} height={84} />
              </div>
              {c.extra}
              <span className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full bg-[#E5484D] text-sm font-bold text-white">✕</span>
            </div>
            <figcaption className="px-4 py-3 text-sm font-semibold text-marino">{c.t}</figcaption>
          </figure>
        ))}
      </div>
    </BookSection>
  );
}
