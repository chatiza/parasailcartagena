import { MediaFrame } from "@/components/media/MediaFrame";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";
import { IconArrowUpRight } from "@/components/ui/icons";
import { compartidas } from "@/config/content";

export function Compartidas() {
  return (
    <section id="compartidas" aria-labelledby="compartidas-title" className="bg-cielo/50 py-24 sm:py-32">
      <div className="container-pc">
        <Reveal>
          <SectionHeading
            index="06"
            eyebrow="Experiencias compartidas"
            title={<span id="compartidas-title">Hecha para compartir.</span>}
            intro="Hay planes que se viven solos y otros que se cuentan juntos durante años. Este es de los segundos."
          />
        </Reveal>
        <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {compartidas.map((c, i) => (
            <Reveal as="li" key={c.id} delay={i * 100}>
              <WhatsAppLink
                placement={`compartidas-${c.id}`}
                context={c.id === "amigos" || c.id === "familias" ? "group" : "default"}
                className="group block overflow-hidden rounded-[28px] bg-espuma shadow-[0_30px_60px_-40px_rgba(27,58,140,.5)] transition-transform duration-500 hover:-translate-y-1"
              >
                <div className="relative aspect-[4/5] overflow-hidden rounded-t-full">
                  <MediaFrame id={c.media} className="h-full w-full transition-transform duration-[1.4s] group-hover:scale-105" sizes="(min-width: 1024px) 25vw, 50vw" />
                </div>
                <div className="p-6">
                  <h3 className="display text-2xl text-marino">{c.title}</h3>
                  <p className="mt-2 text-tinta/70">{c.text}</p>
                  <span className="label mt-5 inline-flex items-center gap-2 text-azul group-hover:text-marino">
                    {c.cta} <IconArrowUpRight size={16} />
                  </span>
                </div>
              </WhatsAppLink>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
