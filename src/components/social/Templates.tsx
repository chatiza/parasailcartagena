/**
 * Sistema de plantillas para Instagram.
 * Cada plantilla escala con su contenedor (unidades cqw) y usa fotos reales cuando existen
 * (MediaFrame) o escenas de marca como marcador. Logo: siempre archivo oficial (LogoFluid).
 *
 * Medidas de producción: post 1080×1350 (4:5) · story/reel 1080×1920 (9:16) · cuadrado 1080×1080.
 */
import type { ReactNode } from "react";
import { LogoFluid } from "@/components/brand/Logo";
import { Coordinate, Currents, FlightLines, Roseton, SunDot, SunHorizon, VelaBands, VelaWindow } from "@/components/brand/graphics";
import { MediaFrame } from "@/components/media/MediaFrame";
import { Scene } from "@/components/media/Scene";
import type { MediaId } from "@/config/media";
import { momentos } from "@/config/content";
import { cityCoordinates, site } from "@/config/site";
import { IconCamera, IconChat, IconParasail, IconPin, IconShield, IconSun, IconWhatsApp } from "@/components/ui/icons";

type Ratio = "4/5" | "1/1" | "9/16";
const aspect: Record<Ratio, string> = { "4/5": "aspect-[4/5]", "1/1": "aspect-square", "9/16": "aspect-[9/16]" };

export function Frame({ ratio = "4/5", className = "", children, bg = "bg-profundo" }: { ratio?: Ratio; className?: string; children: ReactNode; bg?: string }) {
  return <div className={`@container relative w-full overflow-hidden rounded-[10px] ${aspect[ratio]} ${bg} ${className}`}>{children}</div>;
}

function Photo({ id, className = "" }: { id: MediaId; className?: string }) {
  return <MediaFrame id={id} className={`absolute! inset-0 h-full w-full ${className}`} sizes="(min-width:1024px) 25vw, 50vw" />;
}

function Symbol({ className = "", dark = true }: { className?: string; dark?: boolean }) {
  return (
    <div className={`absolute ${className}`}>
      <LogoFluid variant={dark ? "simbolo-negativo" : "simbolo"} />
    </div>
  );
}

/* ================================================================ POSTS 4:5 */

/** 01 · Foto + titular: la pieza base del feed */
export function PostFoto({ id = "hero", title = ["Cartagena", "desde otra altura."] }: { id?: MediaId; title?: string[] }) {
  return (
    <Frame>
      <Photo id={id} />
      <div className="absolute inset-x-0 bottom-0 h-[55%] bg-[linear-gradient(0deg,rgba(0,31,53,.85),rgba(0,31,53,0))]" />
      <VelaBands variant="corner" className="absolute -right-[4%] -top-[4%] w-[36%] rotate-[270deg]" />
      <div className="absolute inset-x-[7%] bottom-[7%] text-espuma">
        <Coordinate className="text-[2.6cqw] text-espuma/80">{cityCoordinates}</Coordinate>
        <p className="display mt-[2.4cqw] text-[8.6cqw] leading-[0.95]">
          {title.map((t, i) => (
            <span key={i} className="block">
              {t}
            </span>
          ))}
        </p>
      </div>
      <Symbol className="left-[7%] top-[6%] w-[13%]" />
    </Frame>
  );
}

/** 02 · Tipográfico: frase de marca sobre Azul Profundo */
export function PostTipo({ lines = ["Arriba solo", "hay viento,", "mar y una", "ciudad que", "nunca habías", "visto así."] }: { lines?: string[] }) {
  return (
    <Frame>
      <Currents className="absolute inset-0 h-full w-full text-turquesa" lines={8} opacity={0.35} />
      <div className="absolute inset-x-[8%] top-[10%]">
        <SunHorizon className="w-[22%]" lineColor="rgba(255,255,255,.4)" />
      </div>
      <p className="display absolute inset-x-[8%] top-[26%] text-[8cqw] leading-[1] text-espuma">
        {lines.map((l, i) => (
          <span key={i} className={`block ${i === lines.length - 1 ? "text-gradient-caribe" : ""}`}>
            {l}
          </span>
        ))}
      </p>
      <div className="absolute bottom-[7%] left-[8%] w-[24%]">
        <LogoFluid variant="negativo" />
      </div>
    </Frame>
  );
}

/** 03 · Promoción: Gradiente Brisa + oferta (precio solo si está confirmado) */
export function PostPromo() {
  return (
    <Frame bg="bg-gradient-brisa">
      <Roseton tone="mono" className="absolute -right-[22%] -top-[18%] w-[80%] opacity-70" />
      <div className="absolute inset-x-[8%] top-[8%] w-[30%]">
        <LogoFluid variant="mono-blanco" />
      </div>
      <div className="absolute inset-x-[8%] bottom-[9%] text-profundo">
        <span className="label inline-block rounded-full bg-profundo px-[3cqw] py-[1.4cqw] text-[2.4cqw] text-espuma">Promoción</span>
        <p className="display mt-[3cqw] text-[10cqw] leading-[0.92]">
          Vuelen
          <br />
          juntos.
        </p>
        <p className="mt-[2.4cqw] text-[3.6cqw] font-semibold">[Beneficio y precio confirmados]</p>
        <p className="mt-[1cqw] text-[2.6cqw] opacity-75">[Vigencia y condiciones]</p>
      </div>
    </Frame>
  );
}

/** 04 · Testimonio: solo reseñas reales y autorizadas */
export function PostTestimonio() {
  return (
    <Frame bg="bg-arena">
      <p className="absolute left-[8%] top-[4%] font-display text-[30cqw] font-black leading-none text-sol [font-stretch:125%]">“</p>
      <p className="absolute inset-x-[8%] top-[30%] text-[5.6cqw] font-medium leading-snug text-marino">
        [Texto real de la reseña del cliente, tal como lo escribió, con su autorización.]
      </p>
      <div className="absolute inset-x-[8%] bottom-[8%] flex items-end justify-between">
        <div>
          <p className="text-[3.6cqw] font-semibold text-marino">[Nombre del cliente]</p>
          <p className="label mt-[1cqw] text-[2.2cqw] text-azul">[Origen] · Reseña en [plataforma]</p>
        </div>
        <div className="w-[22%]">
          <LogoFluid variant="positivo" />
        </div>
      </div>
      <div className="absolute inset-x-0 top-0 h-[1.4%] bg-gradient-vela" />
    </Frame>
  );
}

/** 05 · Experiencia de cliente: foto real en Ventana de Vela + dato del vuelo */
export function PostCliente({ id = "experiencia" }: { id?: MediaId }) {
  return (
    <Frame bg="bg-cielo">
      <div className="absolute left-1/2 top-[10%] w-[66%] -translate-x-1/2">
        <VelaWindow className="aspect-[4/4.6] w-full">
          <MediaFrame id={id} className="h-full w-full" sizes="25vw" />
        </VelaWindow>
      </div>
      <div className="absolute inset-x-[8%] bottom-[7%] flex items-end justify-between text-marino">
        <div>
          <Coordinate className="text-[2.4cqw] text-azul">Vuelo · [fecha]</Coordinate>
          <p className="display mt-[1.6cqw] text-[5.8cqw] leading-none">[Nombre] y [nombre]</p>
          <p className="mt-[1cqw] text-[3cqw] text-tinta/70">vieron Cartagena desde el cielo.</p>
        </div>
        <Symbol dark={false} className="relative! w-[14%]" />
      </div>
    </Frame>
  );
}

/** 06 · Educativo: los cinco momentos */
export function PostMomentos() {
  return (
    <Frame bg="bg-espuma" className="ring-1 ring-marino/10 ring-inset">
      <div className="absolute inset-x-[8%] top-[8%]">
        <Coordinate className="text-[2.6cqw] text-azul">Cómo se vive</Coordinate>
        <p className="display mt-[2cqw] text-[8cqw] leading-[0.95] text-marino">Cinco momentos.</p>
      </div>
      <ol className="absolute inset-x-[8%] top-[36%] space-y-[2.6cqw]">
        {momentos.map((m) => (
          <li key={m.n} className="flex items-baseline gap-[3cqw] border-t border-marino/15 pt-[2.4cqw]">
            <span className="font-mono text-[2.8cqw] text-azul">{m.n}</span>
            <span className="font-display text-[5cqw] font-bold text-marino [font-stretch:115%]">{m.title}</span>
          </li>
        ))}
      </ol>
      <FlightLines className="absolute bottom-[5%] right-[6%] w-[14%]" color="#B4B4B4" dot="#2E3257" />
    </Frame>
  );
}

/* ================================================================ CARRUSEL PANORÁMICO */
/** Las Bandas de Vela continúan de una diapositiva a la siguiente: invitan a deslizar. */
export function Carousel() {
  const slides = [
    { k: "cover" as const },
    ...momentos.slice(0, 3).map((m) => ({ k: "step" as const, m })),
    { k: "cta" as const },
  ];
  return (
    <div className="relative flex gap-[3px] overflow-hidden rounded-[12px]">
      {/* banda continua */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[16%] z-10 h-[7%]">
        <div className="h-[40%] bg-azul" />
        <div className="h-[12%] bg-espuma" />
        <div className="h-[40%] bg-gradient-vela" />
      </div>
      {slides.map((s, i) => (
        <div key={i} className="min-w-0 flex-1">
          <Frame bg={s.k === "cta" ? "bg-sol" : s.k === "cover" ? "bg-profundo" : "bg-arena"} className="rounded-none!">
            {s.k === "cover" && (
              <>
                <Photo id="perspectiva" className="opacity-70" />
                <p className="display absolute inset-x-[8%] top-[10%] text-[9cqw] leading-[0.95] text-espuma">
                  Así se vive
                  <br />
                  un vuelo.
                </p>
                <p className="label absolute bottom-[6%] left-[8%] text-[2.6cqw] text-espuma/80">Desliza →</p>
              </>
            )}
            {s.k === "step" && (
              <>
                <p className="absolute left-[8%] top-[8%] font-display text-[20cqw] font-black leading-none text-marino/10 [font-stretch:125%]">{s.m.n}</p>
                <p className="display absolute inset-x-[8%] top-[34%] text-[8cqw] leading-none text-marino">{s.m.title}</p>
                <p className="absolute inset-x-[8%] top-[48%] text-[3.8cqw] leading-snug text-tinta/75">{s.m.text}</p>
              </>
            )}
            {s.k === "cta" && (
              <>
                <p className="display absolute inset-x-[8%] top-[12%] text-[9cqw] leading-[0.95] text-profundo">
                  ¿Listo para
                  <br />
                  volar?
                </p>
                <div className="absolute inset-x-[8%] top-[46%] flex items-center gap-[2cqw] rounded-full bg-profundo px-[4cqw] py-[3cqw] text-[3.6cqw] font-semibold text-espuma">
                  <IconWhatsApp className="h-[5cqw] w-[5cqw]" /> Escríbenos
                </div>
                <p className="absolute inset-x-[8%] top-[60%] text-[3.2cqw] text-profundo">Link en la bio · {site.contact.phoneDisplay}</p>
              </>
            )}
          </Frame>
        </div>
      ))}
    </div>
  );
}

/* ================================================================ STORIES 9:16 */
function SafeZones() {
  return (
    <>
      <div className="absolute inset-x-0 top-0 h-[13%] border-b border-dashed border-white/25" aria-hidden />
      <div className="absolute inset-x-0 bottom-0 h-[17%] border-t border-dashed border-white/25" aria-hidden />
    </>
  );
}

export function StoryAnuncio() {
  return (
    <Frame ratio="9/16">
      <Photo id="vuelo" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,31,53,.6)_0%,rgba(0,31,53,0)_35%,rgba(0,31,53,0)_55%,rgba(0,31,53,.85)_100%)]" />
      <div className="absolute left-[8%] top-[15%] w-[30%]">
        <LogoFluid variant="negativo" />
      </div>
      <p className="display absolute inset-x-[8%] top-[50%] text-[9cqw] leading-[0.95] text-espuma">
        Hoy el cielo
        <br />
        está para
        <br />
        volar.
      </p>
      <div className="absolute inset-x-[16%] top-[71%] flex items-center justify-center gap-[2cqw] rounded-full bg-espuma py-[3cqw] text-[4cqw] font-semibold text-marino">
        <IconWhatsApp className="h-[5cqw] w-[5cqw]" /> Reservar
      </div>
      <SafeZones />
    </Frame>
  );
}

export function StoryPregunta() {
  return (
    <Frame ratio="9/16" bg="bg-gradient-brisa">
      <Roseton tone="mono" className="absolute -bottom-[10%] -left-[30%] w-[120%] opacity-60" />
      <p className="display absolute inset-x-[8%] top-[18%] text-[10cqw] leading-[0.95] text-profundo">
        ¿Con quién
        <br />
        volarías?
      </p>
      <div className="absolute inset-x-[10%] top-[44%] space-y-[3cqw]">
        {["En pareja", "Con amigos", "En familia"].map((o) => (
          <div key={o} className="rounded-[3cqw] bg-espuma/95 px-[5cqw] py-[3.4cqw] text-[4.2cqw] font-semibold text-marino shadow-md">
            {o}
          </div>
        ))}
      </div>
      <SafeZones />
    </Frame>
  );
}

export function StoryCuentaRegresiva() {
  return (
    <Frame ratio="9/16" bg="bg-abismo">
      <Scene time="dusk" skyline="both" canopy="none" tone="mono" className="absolute inset-0 h-full w-full opacity-70" />
      <div className="absolute inset-x-0 top-[24%] text-center text-espuma">
        <Coordinate className="justify-center text-[3cqw] text-espuma/80">Lanzamiento</Coordinate>
        <p className="mt-[4cqw] font-display text-[30cqw] font-black leading-none [font-stretch:125%]">03</p>
        <p className="label text-[3.4cqw] text-sol">días</p>
      </div>
      <p className="display absolute inset-x-[8%] top-[55%] text-center text-[6.6cqw] leading-[0.98] text-espuma">
        Cartagena está a punto de verse diferente.
      </p>
      <SunHorizon className="absolute bottom-[18%] left-1/2 w-[24%] -translate-x-1/2" lineColor="rgba(255,255,255,.4)" />
      <SafeZones />
    </Frame>
  );
}

export function StoryReserva() {
  return (
    <Frame ratio="9/16" bg="bg-espuma">
      <div className="absolute inset-x-0 top-0 h-[46%] bg-profundo">
        <VelaBands className="absolute -bottom-[2%] left-1/2 w-[120%] -translate-x-1/2" />
        <div className="absolute left-1/2 top-[57%] w-[34%] -translate-x-1/2">
          <LogoFluid variant="negativo" />
        </div>
      </div>
      <div className="absolute inset-x-[8%] top-[52%] text-center text-marino">
        <p className="display text-[8.6cqw] leading-[0.95]">Reserva directo con nuestro equipo.</p>
        <div className="mx-auto mt-[6cqw] flex w-[86%] items-center justify-center gap-[2cqw] rounded-full bg-[#25D366] py-[3.4cqw] text-[4cqw] font-semibold text-white">
          <IconWhatsApp className="h-[5cqw] w-[5cqw]" /> {site.contact.phoneDisplay}
        </div>
      </div>
      <SafeZones />
    </Frame>
  );
}

/* ================================================================ REEL COVER */
export function ReelCover() {
  return (
    <Frame ratio="9/16">
      <Photo id="despegue" />
      <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(0,31,53,.7),rgba(0,31,53,0)_60%)]" />
      {/* recortes: perfil 3:4 y feed 1:1 */}
      <div className="absolute inset-x-0 top-1/2 aspect-[3/4] -translate-y-1/2 border-2 border-dashed border-sol/70" aria-hidden />
      <div className="absolute inset-x-0 top-1/2 aspect-square -translate-y-1/2 border border-dashed border-white/50" aria-hidden />
      <p className="display absolute inset-x-[8%] top-[68%] -translate-y-1/2 text-center text-[10cqw] leading-[0.95] text-espuma">
        El
        <br />
        despegue.
      </p>
      <p className="label absolute inset-x-0 bottom-[4%] text-center text-[2.6cqw] text-espuma/80">— 3:4 perfil · — 1:1 feed</p>
    </Frame>
  );
}

/* ================================================================ DESTACADOS */
export const highlights = [
  { t: "Vuela", Icon: IconParasail, bg: "#00456F" },
  { t: "Reservas", Icon: IconWhatsApp, bg: "#F7C304" },
  { t: "Momentos", Icon: IconCamera, bg: "#4DB7CD" },
  { t: "Ubicación", Icon: IconPin, bg: "#9DCE3C" },
  { t: "Preguntas", Icon: IconChat, bg: "#015CA2" },
  { t: "Seguridad", Icon: IconShield, bg: "#2E3257" },
  { t: "Lanzamiento", Icon: IconSun, bg: "#6FC2A9" },
];

export function HighlightCover({ t, Icon, bg, size = 72 }: { t: string; Icon: (p: { size?: number; className?: string }) => ReactNode; bg: string; size?: number }) {
  const dark = ["#00456F", "#015CA2", "#2E3257"].includes(bg);
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="grid place-items-center rounded-full p-[3px] ring-1 ring-marino/15" style={{ width: size + 8, height: size + 8 }}>
        <div className="grid place-items-center rounded-full" style={{ width: size, height: size, background: bg }}>
          <Icon size={Math.round(size * 0.42)} className={dark ? "text-espuma" : "text-profundo"} />
        </div>
      </div>
      <span className="text-xs text-tinta">{t}</span>
    </div>
  );
}

/* ================================================================ ANUNCIOS */
export function AdCuadrado() {
  return (
    <Frame ratio="1/1">
      <Photo id="hero" />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(0,31,53,.8),rgba(0,31,53,0)_65%)]" />
      <p className="display absolute left-[7%] top-[10%] text-[8cqw] leading-[0.95] text-espuma">
        Cartagena
        <br />
        se ve diferente
        <br />
        <span className="text-sol">desde el cielo.</span>
      </p>
      <div className="absolute bottom-[8%] left-[7%] flex items-center gap-[2cqw] rounded-full bg-sol px-[4cqw] py-[2.4cqw] text-[3.4cqw] font-semibold text-marino">
        <IconWhatsApp className="h-[4.4cqw] w-[4.4cqw]" /> Escríbenos
      </div>
      <Symbol className="right-[6%] top-[7%] w-[12%]" />
    </Frame>
  );
}

export function AdVertical() {
  return (
    <Frame ratio="9/16">
      <Photo id="experiencia" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,31,53,0)_40%,rgba(0,31,53,.9)_100%)]" />
      <div className="absolute left-[8%] top-[15%] w-[30%]">
        <LogoFluid variant="negativo" />
      </div>
      <div className="absolute inset-x-[8%] bottom-[20%] text-espuma">
        <p className="display text-[9cqw] leading-[0.95]">
          No es solo volar.
          <br />
          <span className="text-gradient-caribe">Es sentir Cartagena.</span>
        </p>
        <p className="mt-[3cqw] flex items-center gap-[2cqw] text-[3.6cqw]">
          <SunDot size={18} /> Reserva directa por WhatsApp
        </p>
      </div>
      <SafeZones />
    </Frame>
  );
}

/* ================================================================ CAMPAÑA DE LANZAMIENTO */
export function Teaser({ step }: { step: 1 | 2 | 3 }) {
  if (step === 1)
    return (
      <Frame bg="bg-abismo">
        <Scene time="day" skyline="both" canopy="none" tone="mono" className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-abismo/30" />
        <SunHorizon className="absolute left-1/2 top-[38%] w-[26%] -translate-x-1/2" line={false} />
        <p className="display absolute inset-x-[8%] bottom-[9%] text-[7.4cqw] leading-[0.98] text-espuma">Algo se prepara en el cielo.</p>
      </Frame>
    );
  if (step === 2)
    return (
      <Frame bg="bg-abismo">
        <Scene time="golden" skyline="both" canopy="high" tone="mono" className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-abismo/25" />
        <p className="display absolute inset-x-[8%] bottom-[9%] text-[7.4cqw] leading-[0.98] text-espuma">
          Cartagena está a punto de <span className="text-sol">verse diferente.</span>
        </p>
      </Frame>
    );
  return (
    <Frame>
      <Scene time="golden" skyline="both" canopy="high" className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(0,31,53,.85),rgba(0,31,53,0)_60%)]" />
      <div className="absolute left-[8%] top-[7%] w-[32%]">
        <LogoFluid variant="negativo" />
      </div>
      <p className="display absolute inset-x-[8%] bottom-[9%] text-[8.4cqw] leading-[0.95] text-espuma">
        Ya puedes
        <br />
        volar.
      </p>
    </Frame>
  );
}
