import { SunHorizon } from "@/components/brand/graphics";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";
import { IconArrowUpRight } from "@/components/ui/icons";
import { testimonios } from "@/config/content";
import { site } from "@/config/site";

/**
 * Testimonios verificados.
 * Solo renderiza reseñas reales registradas en src/config/content.ts con su fuente.
 * Mientras no haya reseñas, muestra un estado honesto con enlaces a las fuentes.
 */
export function Testimonios() {
  const sources = [
    site.reviews.googleUrl && { label: "Opiniones en Google", url: site.reviews.googleUrl },
    site.reviews.tripadvisorUrl && { label: "Opiniones en TripAdvisor", url: site.reviews.tripadvisorUrl },
  ].filter(Boolean) as Array<{ label: string; url: string }>;

  return (
    <section id="testimonios" aria-labelledby="testimonios-title" className="bg-espuma py-24 sm:py-32">
      <div className="container-pc">
        <Reveal>
          <SectionHeading
            index="07"
            eyebrow="Testimonios"
            title={<span id="testimonios-title">Lo cuentan quienes ya volaron.</span>}
            intro="Publicamos únicamente opiniones verificadas, con enlace a su fuente original."
          />
        </Reveal>

        {testimonios.length > 0 ? (
          <ul className="no-scrollbar -mx-[clamp(1.25rem,4vw,3.5rem)] mt-14 flex snap-x gap-5 overflow-x-auto px-[clamp(1.25rem,4vw,3.5rem)] pb-4">
            {testimonios.map((t, i) => (
              <li key={i} className="w-[85vw] shrink-0 snap-start rounded-[28px] bg-bruma p-8 sm:w-[420px]">
                {t.rating && (
                  <p className="text-sol" aria-label={`${t.rating} de 5 estrellas`}>
                    {"★".repeat(t.rating)}
                    <span className="text-grafito/40">{"★".repeat(5 - t.rating)}</span>
                  </p>
                )}
                <blockquote className="mt-4 text-lg leading-relaxed text-tinta">“{t.text}”</blockquote>
                <footer className="mt-6 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold text-marino">{t.name}</p>
                    {t.origin && <p className="text-sm text-grafito">{t.origin}</p>}
                  </div>
                  {t.url ? (
                    <a href={t.url} target="_blank" rel="noopener noreferrer" className="label inline-flex items-center gap-1 text-azul">
                      {t.source} <IconArrowUpRight size={14} />
                    </a>
                  ) : (
                    <span className="label text-grafito">{t.source}</span>
                  )}
                </footer>
              </li>
            ))}
          </ul>
        ) : (
          <Reveal delay={100} className="mt-14 grid items-center gap-10 rounded-[32px] bg-marino p-8 text-espuma sm:p-12 lg:grid-cols-[1fr_auto]">
            <div>
              <SunHorizon className="h-10 w-20 text-espuma/40" />
              <p className="display mt-6 text-[clamp(1.5rem,3vw,2.4rem)]">Tu historia puede ser la primera aquí.</p>
              <p className="mt-4 max-w-xl text-espuma/80">
                Estamos reuniendo las opiniones de nuestros pasajeros. Si ya volaste con nosotros, nos encantará leerte.
              </p>
            </div>
            <div className="flex flex-col gap-3">
              {sources.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-2 rounded-full border border-espuma/50 px-6 py-3 text-sm font-semibold uppercase tracking-[0.12em] hover:bg-espuma hover:text-marino">
                  {s.label} <IconArrowUpRight size={16} />
                </a>
              ))}
              <WhatsAppLink placement="testimonios" context="floating" className="inline-flex items-center justify-center gap-2 rounded-full bg-sol px-6 py-3 text-sm font-semibold uppercase tracking-[0.12em] text-marino hover:bg-espuma">
                Contar mi experiencia
              </WhatsAppLink>
            </div>
          </Reveal>
        )}
      </div>
    </section>
  );
}
