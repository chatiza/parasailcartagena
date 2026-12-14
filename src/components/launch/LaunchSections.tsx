import { Coordinate, Feston, FlightLines, Roseton, SunDot, VelaBands } from "@/components/brand/graphics";
import { Logo } from "@/components/brand/Logo";
import { MediaFrame } from "@/components/media/MediaFrame";
import { Scene } from "@/components/media/Scene";
import { WhatsAppButton, buttonClass } from "@/components/ui/Button";
import { IconInstagram, IconMail } from "@/components/ui/icons";
import { Reveal } from "@/components/ui/Reveal";
import { lanzamiento } from "@/config/content";
import type { MediaId } from "@/config/media";
import { cityCoordinates, mailto, site } from "@/config/site";
import { getMedia } from "@/lib/assets";

/* ---------------- Manifiesto ---------------- */
export function Manifiesto() {
  return (
    <section id="manifiesto" aria-labelledby="manifiesto-title" className="relative overflow-hidden bg-espuma py-28 sm:py-40">
      <Roseton tone="line" className="pointer-events-none absolute -right-56 top-10 h-[640px] w-[640px] text-cielo" />
      <div className="container-pc relative grid gap-16 lg:grid-cols-[.8fr_1.2fr]">
        <Reveal>
          <Coordinate className="text-azul">Manifiesto</Coordinate>
          <h2 id="manifiesto-title" className="display mt-6 text-[clamp(2rem,4vw,3.4rem)] text-marino">
            Presentamos <span className="text-gradient-vela">Parasail Cartagena.</span>
          </h2>
          <div className="mt-10">
            <Logo variant="positivo" height={96} />
          </div>
          <FlightLines className="mt-10 h-24 w-24" count={5} />
        </Reveal>
        <div>
          {lanzamiento.manifesto.map((line, i) => (
            <Reveal key={i} delay={i * 70}>
              <p
                className={`font-display font-bold leading-[1.08] [font-stretch:112%] ${
                  i === lanzamiento.manifesto.length - 1 ? "mt-6 text-[clamp(1.8rem,3.4vw,3rem)] text-marino" : "text-[clamp(1.4rem,2.6vw,2.25rem)] text-tinta/80"
                } ${i === 3 ? "text-azul!" : ""}`}
              >
                {line}
              </p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- Pilares de marca ---------------- */
export function Pilares() {
  return (
    <section aria-label="Pilares de marca" className="bg-marino py-20 text-espuma">
      <div className="container-pc grid gap-10 md:grid-cols-3">
        {lanzamiento.pillars.map((p, i) => (
          <Reveal key={p.title} delay={i * 100} className="border-t border-espuma/20 pt-8">
            <p className="label text-sol">0{i + 1}</p>
            <h3 className="display mt-4 text-[clamp(1.8rem,3vw,2.6rem)]">{p.title}</h3>
            <p className="mt-3 text-espuma/75">{p.text}</p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------------- Video ---------------- */
export function LaunchVideo() {
  const v = getMedia("launchVideo");
  return (
    <section id="video" aria-labelledby="video-title" className="relative bg-abismo py-24 text-espuma sm:py-32">
      <div className="container-pc">
        <Reveal className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <Coordinate className="text-espuma/70">Video de lanzamiento</Coordinate>
            <h2 id="video-title" className="display mt-5 text-[clamp(2rem,4.6vw,4rem)]">
              Mira Cartagena <span className="text-gradient-caribe">desde arriba.</span>
            </h2>
          </div>
          <p className="label text-espuma/50">{cityCoordinates}</p>
        </Reveal>
        <Reveal delay={120} className="relative mt-12 aspect-video overflow-hidden rounded-[28px] bg-noche">
          {v.available ? (
            <video
              className="absolute inset-0 h-full w-full object-cover"
              src={v.src}
              poster={v.posterAvailable ? v.poster : undefined}
              controls
              playsInline
              preload="none"
              aria-label={v.alt}
            />
          ) : (
            <>
              {v.posterAvailable && v.poster ? (
                <MediaFrame id="hero" className="absolute! inset-0 h-full w-full" sizes="100vw" />
              ) : (
                <Scene {...v.scene} className="absolute inset-0 h-full w-full" title={v.alt} />
              )}
              <p className="label absolute bottom-5 left-6 text-espuma/80">Parasail Cartagena · Caribe colombiano</p>
            </>
          )}
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- Fotografías (Color en el aire) ---------------- */
const STRIP: Array<{ id: MediaId; label: string }> = [
  { id: "hero", label: "Bocagrande · Centro" },
  { id: "experiencia", label: "Mar abierto" },
  { id: "galeria1", label: "La vela" },
  { id: "vuelo", label: "El vuelo" },
  { id: "galeria3", label: "Contraluz" },
  { id: "parejas", label: "En pareja" },
];

export function FotoStrip() {
  return (
    <section id="fotos" aria-labelledby="fotos-title" className="overflow-hidden bg-arena py-24 sm:py-32">
      <div className="container-pc">
        <Reveal>
          <Coordinate className="text-azul">Fotografías</Coordinate>
          <h2 id="fotos-title" className="display mt-5 max-w-3xl text-[clamp(2rem,4.6vw,4rem)] text-marino">
            El color llega <span className="text-gradient-vela">desde el cielo.</span>
          </h2>
          <p className="mt-5 max-w-xl text-lg text-tinta/70">Pasa el cursor o toca cada foto: así se ve Cartagena cuando la miras desde arriba.</p>
        </Reveal>
      </div>
      <ul className="no-scrollbar mt-14 flex snap-x scroll-px-[clamp(1.25rem,4vw,3.5rem)] gap-5 overflow-x-auto px-[clamp(1.25rem,4vw,3.5rem)] pb-6">
        {STRIP.map((s, i) => (
          <li key={s.id} className={`group relative shrink-0 snap-start ${i % 2 ? "mt-12" : ""}`} tabIndex={0}>
            <div className="h-[420px] w-[300px] overflow-hidden rounded-t-full rounded-b-[24px] sm:h-[520px] sm:w-[380px]">
              <MediaFrame id={s.id} className="h-full w-full" treatment="aire" sizes="380px" />
            </div>
            <p className="label mt-4 flex items-center gap-2 text-marino">
              <SunDot size={14} /> {String(i + 1).padStart(2, "0")} · {s.label}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------- CTA final de campaña ---------------- */
export function LaunchCTA() {
  const ig = site.social.instagram;
  return (
    <section id="reservar" aria-labelledby="launch-cta-title" className="relative isolate overflow-hidden bg-gradient-noche pb-36 pt-28 text-espuma sm:pb-44">
      <Feston color="#F5F0E6" flip className="absolute inset-x-0 top-0" size={56} />
      <VelaBands variant="rise" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[260px] w-full opacity-70" weight={1.2} />
      <div className="container-pc text-center">
        <Reveal>
          <p className="label text-sol">Reservas por WhatsApp</p>
          <h2 id="launch-cta-title" className="display display-black mx-auto mt-6 max-w-[16ch] text-[clamp(2.4rem,6.4vw,5.8rem)]">
            Sé de los primeros en verla diferente.
          </h2>
          <p className="mx-auto mt-6 max-w-lg text-lg text-espuma/80">Escríbenos y reserva tu vuelo directamente con nuestro equipo.</p>
          <div className="mt-12 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <WhatsAppButton placement="lanzamiento-cierre" context="launch" className="min-h-16 px-10">
              Reservar por WhatsApp
            </WhatsAppButton>
            {ig && (
              <a href={ig.url} target="_blank" rel="noopener noreferrer" className={buttonClass("claro", "min-h-16 px-8")}>
                <IconInstagram size={20} /> {ig.handle}
              </a>
            )}
            <a href={mailto("Lanzamiento Parasail Cartagena")} className={buttonClass("claro", "min-h-16 px-8")}>
              <IconMail size={20} /> Correo
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
