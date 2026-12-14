import { MediaFrame } from "@/components/media/MediaFrame";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { momentos } from "@/config/content";

// Altitud de cada momento (rem): la trayectoria del vuelo dibuja la sección
const ALT = [14, 11, 6, 0, 9];

function flightPath() {
  const pts = ALT.map((a, i) => [100 + i * 200, a * 16 + 24] as const);
  // Catmull-Rom → Bézier
  let d = `M 0 ${pts[0][1] + 40} L ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${p2[0]} ${p2[1]}`;
  }
  d += ` L 1000 ${pts[4][1] + 60}`;
  return d;
}

export function ComoSeVive() {
  return (
    <section id="como-se-vive" aria-labelledby="como-title" className="relative overflow-hidden bg-arena py-24 sm:py-32">
      <div className="container-pc">
        <Reveal>
          <SectionHeading
            index="03"
            eyebrow="Cómo se vive"
            title={<span id="como-title">Cinco momentos. Una sola historia.</span>}
            intro="Desde que llegas hasta que vuelves a la lancha, cada momento está pensado para que solo te ocupes de disfrutar."
          />
        </Reveal>

        {/* Escritorio: trayectoria de vuelo */}
        <div className="relative mt-20 hidden lg:block">
          <svg viewBox="0 0 1000 280" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-0 h-[280px] w-full" aria-hidden>
            <defs>
              <linearGradient id="ruta" x1="0" x2="1">
                <stop offset="0" stopColor="#8DC63F" />
                <stop offset=".5" stopColor="#36B5D2" />
                <stop offset="1" stopColor="#0B5EAF" />
              </linearGradient>
            </defs>
            <path d={flightPath()} fill="none" stroke="url(#ruta)" strokeWidth="3" strokeDasharray="2 10" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <ol className="relative grid grid-cols-5">
            {momentos.map((m, i) => (
              <Reveal as="li" key={m.n} delay={i * 110} className="flex flex-col px-3">
                <div style={{ paddingTop: `${ALT[i]}rem` }}>
                  <span
                    className={`relative z-10 mx-auto grid h-12 w-12 place-items-center rounded-full font-mono text-sm ${
                      m.title === "Vuelo" ? "bg-sol text-marino shadow-[0_0_0_8px_rgba(248,194,14,.25)]" : "bg-marino text-espuma"
                    }`}
                  >
                    {m.n}
                  </span>
                  <div className="mt-6 aspect-[4/5] overflow-hidden rounded-t-full rounded-b-2xl">
                    <MediaFrame id={m.media} className="h-full w-full" sizes="20vw" />
                  </div>
                  <h3 className="display mt-6 text-2xl text-marino">{m.title}</h3>
                  <p className="mt-3 text-[0.98rem] leading-relaxed text-tinta/75">{m.text}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>

        {/* Móvil / tablet: línea vertical */}
        <ol className="relative mt-14 space-y-12 lg:hidden">
          <span className="absolute bottom-4 left-6 top-4 w-[3px] rounded-full bg-gradient-vela" aria-hidden />
          {momentos.map((m, i) => (
            <Reveal as="li" key={m.n} delay={i * 80} className="relative grid grid-cols-[3rem_1fr] gap-5">
              <span className={`relative z-10 grid h-12 w-12 place-items-center rounded-full font-mono text-sm ${m.title === "Vuelo" ? "bg-sol text-marino" : "bg-marino text-espuma"}`}>
                {m.n}
              </span>
              <div>
                <h3 className="display text-2xl text-marino">{m.title}</h3>
                <p className="mt-2 leading-relaxed text-tinta/75">{m.text}</p>
                <div className="mt-5 aspect-[16/10] overflow-hidden rounded-2xl sm:aspect-[16/8]">
                  <MediaFrame id={m.media} className="h-full w-full" sizes="90vw" />
                </div>
              </div>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}
