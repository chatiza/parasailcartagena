import { Coordinate, SunHorizon, VelaBands } from "@/components/brand/graphics";
import { Logo } from "@/components/brand/Logo";
import { MediaFrame } from "@/components/media/MediaFrame";
import { WhatsAppButton, buttonClass } from "@/components/ui/Button";
import { IconInstagram } from "@/components/ui/icons";
import { lanzamiento } from "@/config/content";
import { site } from "@/config/site";

/**
 * Hero de campaña — concepto "Color en el aire":
 * la ciudad aparece en blanco y negro y el color llega desde el cielo
 * (mismo lenguaje de la pieza de referencia de la marca: foto monocroma + símbolo a color).
 */
export function LaunchHero() {
  const ig = site.social.instagram;
  return (
    <section aria-labelledby="launch-title" className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-abismo text-espuma">
      <div className="absolute inset-0 -z-20 animate-[colorear_2.6s_var(--ease-vuelo)_1.1s_both]">
        <MediaFrame id="launchVideo" priority className="absolute! inset-0 h-full w-full" sizes="100vw" />
      </div>
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_60%,rgba(0,31,53,.15)_0%,rgba(0,31,53,.82)_78%)]" />

      {/* Bandas de vela entrando en escena */}
      <VelaBands className="pointer-events-none absolute left-1/2 top-[18%] -z-10 w-[min(1200px,150vw)] -translate-x-1/2 animate-[elevar_1.8s_var(--ease-vuelo)_.3s_both] opacity-80" weight={0.75} />

      <div className="container-pc flex flex-1 flex-col items-center justify-center pb-20 pt-32 text-center">
        <div className="animate-[aparecer_1s_var(--ease-vuelo)_.2s_both]">
          <Logo variant="negativo" height={130} priority />
        </div>
        <Coordinate className="mt-10 text-espuma/80">{lanzamiento.eyebrow} · Cartagena de Indias</Coordinate>
        <h1 id="launch-title" className="display display-black mt-6 text-[clamp(2.5rem,7.2vw,6.6rem)] [text-shadow:0_6px_50px_rgba(0,31,53,.5)]">
          <span className="block animate-[aparecer_1s_var(--ease-vuelo)_.5s_both]">{lanzamiento.title[0]}</span>
          <span className="block animate-[aparecer_1s_var(--ease-vuelo)_.7s_both]">{lanzamiento.title[1]}</span>
          <span className="block animate-[aparecer_1s_var(--ease-vuelo)_.9s_both]">
            verse <span className="text-gradient-caribe">diferente.</span>
          </span>
        </h1>
        <p className="mx-auto mt-8 max-w-xl text-lg text-espuma/85 animate-[aparecer_1s_var(--ease-vuelo)_1.1s_both]">{lanzamiento.subtitle}</p>
        <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row animate-[aparecer_1s_var(--ease-vuelo)_1.3s_both]">
          <WhatsAppButton placement="lanzamiento-hero" context="launch" className="min-h-14 px-8">
            {lanzamiento.cta}
          </WhatsAppButton>
          {ig && (
            <a href={ig.url} target="_blank" rel="noopener noreferrer" className={buttonClass("claro", "min-h-14 px-8")}>
              <IconInstagram size={20} /> Seguir {ig.handle}
            </a>
          )}
        </div>
      </div>
      <SunHorizon className="absolute bottom-0 left-1/2 h-16 w-40 -translate-x-1/2 text-espuma/40" />
    </section>
  );
}
