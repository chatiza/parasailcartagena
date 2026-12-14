import { Roseton } from "@/components/brand/graphics";
import { MediaFrame } from "@/components/media/MediaFrame";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { lugares } from "@/config/content";

function ViewBadge({ visible }: { visible: boolean | null }) {
  if (visible === true)
    return (
      <span className="label inline-flex items-center gap-2 rounded-full bg-lima px-3 py-1.5 text-marino">
        <span className="h-2 w-2 rounded-full bg-marino" /> Vista del vuelo
      </span>
    );
  return (
    <span className="label inline-flex items-center gap-2 rounded-full border border-espuma/40 bg-abismo/40 px-3 py-1.5 text-espuma/90 backdrop-blur">
      <span className="h-2 w-2 rounded-full border border-espuma/80" /> Contexto · Cartagena
    </span>
  );
}

export function CartagenaCielo() {
  return (
    <section id="cartagena" aria-labelledby="cartagena-title" className="relative overflow-hidden bg-gradient-noche py-24 text-espuma sm:py-32">
      <Roseton tone="mono" className="pointer-events-none absolute -right-48 -top-48 h-[620px] w-[620px] opacity-20 md:opacity-60" spin />
      <div className="container-pc relative">
        <Reveal>
          <SectionHeading
            index="02"
            eyebrow="Cartagena desde el cielo"
            tone="dark"
            title={
              <span id="cartagena-title">
                Dos skylines. <span className="text-gradient-caribe">Una sola mirada.</span>
              </span>
            }
            intro="Cartagena tiene dos horizontes: el de las torres frente al mar y el de las cúpulas dentro de la muralla. Desde arriba, la ciudad entera cambia de tamaño."
          />
        </Reveal>

        {/* Leyenda: diferencia paisaje general vs. vistas de la operación */}
        <Reveal delay={100} className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-3 text-sm text-espuma/75">
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-lima" /> <strong className="font-semibold text-espuma">Vista del vuelo:</strong> lo que ves durante la experiencia.
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full border border-espuma/80" /> <strong className="font-semibold text-espuma">Contexto:</strong> la Cartagena que rodea tu vuelo.
          </span>
        </Reveal>

        <ul className="no-scrollbar -mx-[clamp(1.25rem,4vw,3.5rem)] mt-14 flex snap-x snap-mandatory scroll-px-[clamp(1.25rem,4vw,3.5rem)] gap-5 overflow-x-auto px-[clamp(1.25rem,4vw,3.5rem)] pb-4 md:mx-0 md:grid md:grid-cols-6 md:overflow-visible md:px-0">
          {lugares.map((l, i) => (
            <Reveal
              as="li"
              key={l.id}
              delay={(i % 3) * 90}
              className={`group relative w-[78vw] shrink-0 snap-start overflow-hidden rounded-[28px] sm:w-[46vw] md:w-auto ${
                i === 0 ? "md:col-span-3 md:row-span-2" : i < 3 ? "md:col-span-3" : "md:col-span-2"
              }`}
            >
              <div className={`relative ${i === 0 ? "aspect-[4/5] md:h-full md:aspect-auto md:min-h-[560px]" : "aspect-[4/5] md:aspect-[16/11]"}`}>
                <MediaFrame id={l.media} className="absolute! inset-0 h-full w-full transition-transform duration-[1.6s] ease-[var(--ease-vuelo)] group-hover:scale-[1.04]" sizes="(min-width: 768px) 50vw, 80vw" />
                <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(0,31,53,.88)_0%,rgba(0,31,53,.15)_55%,rgba(0,31,53,0)_100%)]" />
                <div className="absolute left-5 top-5">
                  <ViewBadge visible={l.visibleFromFlight} />
                </div>
                <div className="absolute inset-x-5 bottom-5">
                  <h3 className={`display ${i === 0 ? "text-[clamp(1.6rem,3.6vw,3.2rem)]" : "text-2xl"}`}>{l.name}</h3>
                  <p className="mt-2 max-w-md text-[0.95rem] leading-relaxed text-espuma/80">{l.text}</p>
                </div>
              </div>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
