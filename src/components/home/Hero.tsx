import { AltitudeRule, Coordinate, Feston } from "@/components/brand/graphics";
import { Logo } from "@/components/brand/Logo";
import { MediaFrame } from "@/components/media/MediaFrame";
import { ButtonLink, WhatsAppButton } from "@/components/ui/Button";
import { hero } from "@/config/content";
import { cityCoordinates } from "@/config/site";

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-abismo text-espuma">
      {/* Fondo: video real → foto real → escena de marca */}
      <MediaFrame id="heroVideo" priority className="absolute! inset-0 -z-20 h-full w-full" sizes="100vw" />
      {/* Velos para legibilidad */}
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(0,31,53,.78)_0%,rgba(0,31,53,.35)_45%,rgba(0,31,53,0)_70%)]" />
      <div className="absolute inset-x-0 bottom-0 -z-10 h-2/3 bg-[linear-gradient(0deg,rgba(0,31,53,.85)_0%,rgba(0,31,53,0)_100%)]" />
      <div className="absolute inset-x-0 top-0 -z-10 h-40 bg-[linear-gradient(180deg,rgba(0,31,53,.55)_0%,rgba(0,31,53,0)_100%)]" />

      <div className="container-pc relative flex flex-1 flex-col justify-end pb-24 pt-32 sm:pb-28">
        <Logo variant="negativo" height={128} priority className="mb-8 h-[88px]! w-auto! self-start sm:mb-10 sm:h-[124px]!" />
        <Coordinate className="text-espuma/80">{hero.eyebrow}</Coordinate>

        <h1 id="hero-title" className="display display-black mt-6 max-w-[16ch] text-[clamp(2.4rem,5.6vw,5.6rem)] [text-shadow:0_4px_40px_rgba(0,31,53,.35)]">
          <span className="block">{hero.title[0]}</span>
          <span className="block">{hero.title[1]}</span>
          <span className="block">
            desde el <span className="text-gradient-caribe">cielo.</span>
          </span>
        </h1>

        <p className="mt-7 max-w-xl text-[1.08rem] leading-relaxed text-espuma/90 sm:text-xl">{hero.subtitle}</p>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:items-center">
          <WhatsAppButton placement="hero" context="hero" className="sm:min-h-14 sm:px-8">
            {hero.primary}
          </WhatsAppButton>
          <ButtonLink href="#experiencia" variant="claro" className="sm:min-h-14 sm:px-8">
            {hero.secondary}
          </ButtonLink>
        </div>
      </div>

      {/* Instrumentación lateral */}
      <div className="pointer-events-none absolute right-6 top-1/2 hidden -translate-y-1/2 flex-col items-center gap-4 lg:flex" aria-hidden>
        <span className="label rotate-180 text-espuma/60 [writing-mode:vertical-rl]">{cityCoordinates}</span>
        <AltitudeRule className="h-48 w-6 rotate-90 text-espuma/50" ticks={24} />
      </div>

      <div className="absolute bottom-10 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-3 text-espuma/70 md:flex" aria-hidden>
        <span className="label">Desliza</span>
        <span className="h-10 w-px animate-pulse bg-espuma/60" />
      </div>

      {/* Borde festoneado: el borde del parasail */}
      <Feston color="#ffffff" flip={false} className="absolute inset-x-0 bottom-0" size={56} />
    </section>
  );
}
