import { Roseton } from "@/components/brand/graphics";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { IconCamera, IconChat, IconParasail, IconShield, IconSun, IconUsers, IconVest } from "@/components/ui/icons";
import { razones } from "@/config/content";

const ICONS = { parasail: IconParasail, chat: IconChat, users: IconUsers, vest: IconVest, shield: IconShield, sun: IconSun, camera: IconCamera };

export function PorQue() {
  const list = razones();
  return (
    <section id="por-que" aria-labelledby="porque-title" className="relative overflow-hidden bg-espuma py-24 sm:py-32">
      <Roseton tone="line" className="pointer-events-none absolute -left-40 bottom-[-12rem] h-[520px] w-[520px] text-cielo" />
      <div className="container-pc relative grid gap-16 lg:grid-cols-[.9fr_1.1fr]">
        <Reveal>
          <SectionHeading
            size="md"
            index="05"
            eyebrow="Por qué elegirnos"
            title={<span id="porque-title">Volar es la emoción. La confianza es lo nuestro.</span>}
            intro="Lo que prometemos es lo que puedes comprobar: nuestro parasail, nuestro equipo y una reserva directa, sin intermediarios."
          />
        </Reveal>
        <ul className="grid gap-4 sm:grid-cols-2">
          {list.map((r, i) => {
            const Icon = ICONS[r.icon];
            return (
              <Reveal as="li" key={r.title} delay={i * 90} className="group relative rounded-[26px] bg-bruma p-7 transition-colors duration-500 hover:bg-marino">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-marino text-espuma transition-colors duration-500 group-hover:bg-sol group-hover:text-marino">
                  <Icon size={26} />
                </span>
                <h3 className="mt-8 font-display text-xl font-bold [font-stretch:115%] text-marino transition-colors group-hover:text-espuma">{r.title}</h3>
                <p className="mt-3 leading-relaxed text-tinta/70 transition-colors group-hover:text-espuma/80">{r.text}</p>
              </Reveal>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
