import { Coordinate, Currents, FlightLines, VelaWindow } from "@/components/brand/graphics";
import { MediaFrame } from "@/components/media/MediaFrame";
import { Reveal } from "@/components/ui/Reveal";
import { experiencia } from "@/config/content";

export function Experiencia() {
  return (
    <section id="experiencia" aria-labelledby="experiencia-title" className="relative overflow-hidden bg-espuma py-24 sm:py-32">
      <Currents className="pointer-events-none absolute inset-x-0 top-10 h-64 w-full text-cielo" opacity={0.9} />
      <div className="container-pc relative grid items-center gap-16 lg:grid-cols-[1.05fr_.95fr] lg:gap-24">
        <div>
          <Reveal>
            <Coordinate className="text-azul">
              <span className="text-marino">01</span> — {experiencia.eyebrow}
            </Coordinate>
            <h2 id="experiencia-title" className="display mt-6 text-[clamp(2rem,4.6vw,4rem)] text-marino">
              No es solo volar. <span className="text-gradient-vela">Es sentir Cartagena</span> desde otra perspectiva.
            </h2>
          </Reveal>

          <ol className="mt-14 space-y-10">
            {experiencia.beats.map((b, i) => (
              <Reveal as="li" key={b.title} delay={i * 120} className="grid grid-cols-[auto_1fr] gap-6">
                <div className="flex flex-col items-center">
                  <span className="grid h-12 w-12 place-items-center rounded-full border border-marino/15 font-mono text-sm text-marino">0{i + 1}</span>
                  {i < experiencia.beats.length - 1 && <span className="mt-3 w-px flex-1 bg-gradient-to-b from-marino/20 to-transparent" />}
                </div>
                <div className="pb-2">
                  <p className="label text-grafito">{b.label}</p>
                  <h3 className="mt-1 font-display text-2xl font-bold [font-stretch:115%] text-marino">{b.title}</h3>
                  <p className="mt-3 max-w-lg text-lg leading-relaxed text-tinta/75">{b.text}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>

        <Reveal delay={150} className="relative mx-auto w-full max-w-[520px]">
          <VelaWindow className="aspect-[4/5] w-full">
            <MediaFrame id="experiencia" className="h-full w-full" sizes="(min-width: 1024px) 520px, 90vw" />
          </VelaWindow>
          {/* inserto circular: punto de vista */}
          <div className="absolute -bottom-8 -left-4 z-20 w-40 sm:-left-10 sm:w-48">
            <div className="aspect-square overflow-hidden rounded-full ring-8 ring-espuma">
              <MediaFrame id="perspectiva" className="h-full w-full" sizes="200px" />
            </div>
            <p className="label mt-3 text-center text-grafito">Punto de vista</p>
          </div>
          <FlightLines className="absolute -right-6 top-1/2 hidden h-28 w-28 opacity-70 sm:block" count={4} />
        </Reveal>
      </div>
    </section>
  );
}
