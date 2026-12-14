import { VelaBands } from "@/components/brand/graphics";
import { MediaFrame } from "@/components/media/MediaFrame";
import { WhatsAppButton } from "@/components/ui/Button";
import { Reveal } from "@/components/ui/Reveal";
import { cierre } from "@/config/content";
import { site } from "@/config/site";

export function Cierre() {
  return (
    <section aria-labelledby="cierre-title" className="relative isolate overflow-hidden bg-abismo pb-36 pt-32 text-espuma sm:pb-44 sm:pt-40">
      <MediaFrame id="galeria3" className="absolute! inset-0 -z-20 h-full w-full opacity-70" sizes="100vw" />
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,rgba(6,17,43,.35)_0%,rgba(6,17,43,.9)_75%)]" />
      <VelaBands className="pointer-events-none absolute left-1/2 top-16 -z-10 w-[min(1100px,140vw)] -translate-x-1/2 opacity-45" weight={0.7} />

      <div className="container-pc relative text-center">
        <Reveal>
          <p className="label text-sol">Reservas abiertas</p>
          <h2 id="cierre-title" className="display display-black mx-auto mt-6 max-w-[14ch] text-[clamp(2.6rem,7.6vw,6.8rem)]">
            {cierre.title}
          </h2>
          <p className="mx-auto mt-8 max-w-xl text-lg text-espuma/85">{cierre.text}</p>
          <div className="mt-12 flex flex-col items-center gap-5">
            <WhatsAppButton placement="cierre" context="final" className="min-h-16 px-10 text-[0.95rem]">
              {cierre.cta}
            </WhatsAppButton>
            <a href={`mailto:${site.contact.email}`} className="text-sm text-espuma/70 underline-offset-4 hover:text-sol hover:underline">
              o escríbenos a {site.contact.email}
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
