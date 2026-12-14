import type { Metadata } from "next";
import { Coordinate, Roseton, SunHorizon, VelaBands } from "@/components/brand/graphics";
import { Logo } from "@/components/brand/Logo";
import { SecConcepto, SecEsencia, SecPersonalidad, SecPosicionamiento, SecValores } from "@/components/brandbook/StrategySections";
import { SecIncorrectos, SecLogo, SecPaleta, SecSeguridad, SecTipografia, SecVersiones } from "@/components/brandbook/VisualSections";
import { SecComunicacion, SecDigital, SecElementos, SecFotografia, SecIconografia } from "@/components/brandbook/SystemSections";
import { cityCoordinates } from "@/config/site";

export const metadata: Metadata = {
  title: "Manual de identidad",
};

const indice = [
  { id: "concepto", n: "01", t: "Concepto de marca" },
  { id: "esencia", n: "02", t: "Esencia" },
  { id: "personalidad", n: "03", t: "Personalidad" },
  { id: "valores", n: "04", t: "Valores" },
  { id: "posicionamiento", n: "05", t: "Posicionamiento" },
  { id: "paleta", n: "06", t: "Paleta de colores" },
  { id: "tipografia", n: "07", t: "Tipografías" },
  { id: "logo", n: "08", t: "Uso del logo" },
  { id: "versiones", n: "09", t: "Fondos claros y oscuros" },
  { id: "seguridad", n: "10", t: "Área de seguridad" },
  { id: "incorrectos", n: "11", t: "Usos incorrectos" },
  { id: "elementos", n: "12", t: "Elementos gráficos" },
  { id: "fotografia", n: "13", t: "Lenguaje fotográfico" },
  { id: "iconografia", n: "14", t: "Iconografía" },
  { id: "digital", n: "15", t: "Aplicaciones digitales" },
  { id: "comunicacion", n: "16", t: "Estilo de comunicación" },
];

export default function MarcaPage() {
  return (
    <main id="contenido">
      {/* Portada */}
      <section className="relative overflow-hidden bg-noche text-espuma">
        <Roseton tone="mono" className="pointer-events-none absolute -right-56 -top-56 h-[40rem] w-[40rem] opacity-25" />
        <div className="container-pc relative grid min-h-[78svh] items-end gap-12 py-20 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <Coordinate className="text-espuma/70">{cityCoordinates}</Coordinate>
            <h1 className="display mt-6 text-[clamp(2.8rem,7vw,6.5rem)] leading-[0.92]">
              Manual de
              <br />
              <span className="text-gradient-caribe">identidad.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-espuma/75">
              El sistema visual y verbal de Parasail Cartagena: cómo se ve, cómo suena y cómo se aplica la marca en cada punto de contacto, desde el
              parasail hasta Instagram.
            </p>
            <div className="mt-10">
              <Logo variant="negativo" height={120} />
            </div>
          </div>
          <div className="relative hidden lg:block">
            <VelaBands className="w-full" />
            <SunHorizon className="absolute bottom-0 left-1/2 w-[26%] -translate-x-1/2 text-espuma/40" line={false} />
          </div>
        </div>
      </section>

      {/* Índice */}
      <nav aria-label="Índice del manual" className="border-b border-marino/10 bg-espuma py-14">
        <div className="container-pc">
          <p className="label text-azul">Índice</p>
          <ol className="mt-6 grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-4">
            {indice.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="group flex items-baseline gap-3 border-b border-marino/10 py-3 text-marino hover:border-sol">
                  <span className="font-mono text-xs text-grafito">{s.n}</span>
                  <span className="font-medium group-hover:translate-x-1 transition-transform">{s.t}</span>
                </a>
              </li>
            ))}
          </ol>
          <div className="mt-8 grid gap-1 text-sm text-grafito sm:grid-cols-3">
            <p>
              <strong className="text-marino">Estrategia</strong> · 01–05
            </p>
            <p>
              <strong className="text-marino">Identidad visual</strong> · 06–11
            </p>
            <p>
              <strong className="text-marino">Sistema y voz</strong> · 12–16
            </p>
          </div>
        </div>
      </nav>

      <SecConcepto />
      <SecEsencia />
      <SecPersonalidad />
      <SecValores />
      <SecPosicionamiento />
      <SecPaleta />
      <SecTipografia />
      <SecLogo />
      <SecVersiones />
      <SecSeguridad />
      <SecIncorrectos />
      <SecElementos />
      <SecFotografia />
      <SecIconografia />
      <SecDigital />
      <SecComunicacion />
    </main>
  );
}
