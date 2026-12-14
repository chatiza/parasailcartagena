import { MediaFrame } from "@/components/media/MediaFrame";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { IconInstagram } from "@/components/ui/icons";
import type { MediaId } from "@/config/media";
import { site } from "@/config/site";

const TILES: Array<{ id: MediaId; cls: string; caption: string }> = [
  { id: "hero", cls: "md:col-span-7 md:row-span-2", caption: "Bocagrande y Centro Histórico" },
  { id: "galeriaVideo", cls: "md:col-span-5 md:row-span-2", caption: "Reel de la experiencia" },
  { id: "galeria1", cls: "md:col-span-4", caption: "El parasail oficial" },
  { id: "galeria2", cls: "md:col-span-4", caption: "La estela" },
  { id: "experiencia", cls: "md:col-span-4 md:row-span-2", caption: "Mar abierto" },
  { id: "galeria3", cls: "md:col-span-4", caption: "Contraluz" },
  { id: "galeria5", cls: "md:col-span-4", caption: "Emoción real" },
];

export function Galeria() {
  const ig = site.social.instagram;
  return (
    <section id="galeria" aria-labelledby="galeria-title" className="relative bg-abismo py-24 text-espuma sm:py-32">
      <div className="container-pc">
        <div className="flex flex-col justify-between gap-8 md:flex-row md:items-end">
          <Reveal>
            <SectionHeading
              index="04"
              eyebrow="Galería"
              tone="dark"
              title={
                <span id="galeria-title">
                  Momentos reales. <span className="text-gradient-caribe">En el aire.</span>
                </span>
              }
            />
          </Reveal>
          {ig && (
            <a href={ig.url} target="_blank" rel="noopener noreferrer" className="label inline-flex items-center gap-3 text-espuma/80 hover:text-sol">
              <IconInstagram size={20} /> Más en {ig.handle}
            </a>
          )}
        </div>

        <ul className="mt-14 grid auto-rows-[minmax(220px,26vw)] grid-cols-2 gap-3 sm:gap-4 md:auto-rows-[minmax(200px,17vw)] md:grid-cols-12">
          {TILES.map((t, i) => (
            <Reveal
              as="li"
              key={t.id}
              delay={(i % 4) * 80}
              className={`group relative overflow-hidden rounded-[22px] ${i === 0 ? "col-span-2" : i === 1 ? "col-span-2 row-span-2 md:col-span-5" : ""} ${t.cls}`}
            >
              <MediaFrame id={t.id} className="absolute! inset-0 h-full w-full transition-transform duration-[1.6s] ease-[var(--ease-vuelo)] group-hover:scale-[1.05]" sizes="(min-width: 768px) 40vw, 50vw" />
              <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(6,17,43,.7)_0%,rgba(6,17,43,0)_45%)] opacity-80 transition-opacity group-hover:opacity-100" />
              <p className="label absolute bottom-4 left-4 text-espuma/90">
                {String(i + 1).padStart(2, "0")} · {t.caption}
              </p>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
