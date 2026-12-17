import type { Metadata } from "next";
import { CopyButton } from "@/components/agencias/CopyButton";
import { Coordinate } from "@/components/brand/graphics";
import { Logo } from "@/components/brand/Logo";
import { MediaFrame } from "@/components/media/MediaFrame";
import { WhatsAppButton, buttonClass } from "@/components/ui/Button";
import { IconArrowUpRight, IconBoat, IconClock, IconParasail, IconPin, IconUsers, IconVest } from "@/components/ui/icons";
import { site } from "@/config/site";
import { agenciasOgImage } from "@/lib/og";

/**
 * /agencias — mini landing corta para agencias aliadas (17-dic-2026).
 * Tarifa neta y precio de venta, qué incluye, punto de salida, horarios y llave Bre-B para abonos.
 * Lleva su propia vista previa al compartir el link (/og/agencias-v1.jpg).
 * No se indexa: el precio neto es para agencias, no para el cliente final. Funciona igual en modo "espera".
 */

const { agencies, operation, location } = site;
const cop = (n: number) => `$${n.toLocaleString("es-CO")}`;
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const net = cop(agencies.netPriceCop);
const sale = cop(agencies.salePriceCop);
const margin = cop(agencies.salePriceCop - agencies.netPriceCop);

const shareTitle = "Parasail Cartagena · Agencias aliadas";
const shareDescription = `Tarifa neta ${net} y precio de venta ${sale} por persona. Qué incluye, salida desde el ${location.meetingPointName}, horarios y llave Bre-B para abonos.`;

export const metadata: Metadata = {
  title: "Agencias aliadas — Tarifa neta, horarios y abonos",
  description: shareDescription,
  alternates: { canonical: "/agencias" },
  robots: { index: false, follow: false },
  openGraph: {
    type: "website",
    locale: site.locale,
    siteName: site.name,
    url: "/agencias",
    title: shareTitle,
    description: shareDescription,
    images: [agenciasOgImage],
  },
  twitter: { card: "summary_large_image", title: shareTitle, description: shareDescription, images: [agenciasOgImage] },
};

const includeIcons = [IconBoat, IconParasail, IconUsers, IconVest];

export default function AgenciasPage() {
  return (
    <>
      <header className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 pt-4 pb-3 sm:px-6">
        <span className="inline-flex flex-col items-center">
          <Logo height={52} priority className="h-11! w-auto! sm:h-13!" />
          <span className="mt-1 mr-[-0.62em] font-mono text-[0.56rem] font-medium uppercase tracking-[0.62em] text-marino sm:text-[0.62rem]">Cartagena</span>
        </span>
        <span className="label rounded-full bg-bruma px-4 py-2 text-azul">Agencias aliadas</span>
      </header>

      <main id="contenido" className="mx-auto max-w-3xl space-y-4 px-4 pb-8 sm:px-6">
        {/* ---------- Foto + título ---------- */}
        <section aria-labelledby="agencias-titulo">
          {/* El mismo clip del inicio (slot "heroVideo"), sin sonido y en bucle. En computador el marco tiene la proporción del clip para
              que no se corte la vela; en celular es más alto y se encuadra a la derecha, donde están la vela y la pareja. */}
          <div className="relative aspect-[8/5] overflow-hidden rounded-[1.5rem] bg-bruma sm:aspect-[192/101]">
            <MediaFrame id="heroVideo" priority className="absolute! inset-0 h-full w-full [&_:is(img,video)]:object-[100%_50%]!" sizes="(min-width: 768px) 720px, 100vw" />
          </div>
          <h1 id="agencias-titulo" className="display display-black mt-5 text-[clamp(1.6rem,6.4vw,2.4rem)] text-marino">
            Parasail <span className="text-azul">para agencias</span>
          </h1>
        </section>

        {/* ---------- Tarifa ---------- */}
        <section aria-label="Tarifa" className="overflow-hidden rounded-[1.5rem] bg-gradient-profundo text-espuma">
          <div className="grid grid-cols-2 divide-x divide-espuma/15">
            <div className="p-5 sm:p-6">
              <p className="label text-espuma/70">Tarifa neta</p>
              <p className="display display-black mt-2 text-[clamp(1.45rem,6.6vw,2.4rem)]">{net}</p>
              <p className="mt-1 text-xs text-espuma/70 sm:text-sm">Por persona · pagas a Parasail</p>
            </div>
            <div className="p-5 sm:p-6">
              <p className="label text-espuma/70">Precio de venta</p>
              <p className="display display-black mt-2 text-[clamp(1.45rem,6.6vw,2.4rem)]">{sale}</p>
              <p className="mt-1 text-xs text-espuma/70 sm:text-sm">Por persona · paga tu cliente</p>
            </div>
          </div>
          <p className="border-t border-espuma/15 px-5 py-3 text-sm sm:px-6">
            Tu ganancia: <strong className="font-semibold text-sol">{margin} por persona</strong>
          </p>
          <div className="h-1.5 bg-gradient-brisa" aria-hidden />
        </section>

        {/* ---------- Qué incluye · Salida y horarios ---------- */}
        <div className="grid gap-4 md:grid-cols-2">
          <section aria-labelledby="incluye" className="rounded-[1.5rem] bg-bruma p-5 sm:p-6">
            <Coordinate className="text-azul">
              <span id="incluye">Qué incluye</span>
            </Coordinate>
            <ul className="mt-4 space-y-3">
              {operation.includes.map((text, i) => {
                const Icon = includeIcons[i] ?? IconParasail;
                return (
                  <li key={text} className="flex items-center gap-3 font-medium text-marino">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-espuma text-azul">
                      <Icon size={20} />
                    </span>
                    {text}
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 text-sm text-grafito">No incluye {operation.notIncluded.join(" ni ").toLowerCase()}.</p>
          </section>

          <section aria-labelledby="salida" className="rounded-[1.5rem] bg-bruma p-5 sm:p-6">
            <Coordinate className="text-azul">
              <span id="salida">Salida y horarios</span>
            </Coordinate>
            <div className="mt-4 flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-espuma text-azul">
                <IconPin size={20} />
              </span>
              <div>
                <p className="font-semibold text-marino">{location.meetingPointName}</p>
                {location.flightArea && <p className="text-sm text-tinta/75">Zona de vuelo: {lowerFirst(location.flightArea)}</p>}
                {location.mapsUrl && (
                  <a href={location.mapsUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-azul underline-offset-4 hover:underline">
                    Ver en Google Maps <IconArrowUpRight size={16} />
                  </a>
                )}
              </div>
            </div>
            <div className="mt-4 flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-espuma text-azul">
                <IconClock size={20} />
              </span>
              <div className="flex-1">
                <ul className="grid grid-cols-2 gap-2">
                  {operation.departures.map((t) => (
                    <li key={t} className="rounded-lg bg-espuma px-3 py-2 text-center text-sm font-semibold text-marino">
                      {t}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-sm text-tinta/75">Cada salida dura 2 horas.</p>
              </div>
            </div>
          </section>
        </div>

        {/* ---------- Abonos ---------- */}
        <section aria-labelledby="abonos" className="rounded-[1.5rem] bg-gradient-brisa p-1">
          <div className="rounded-[1.3rem] bg-espuma p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <Coordinate className="text-azul">
                  <span id="abonos">Abonos · Llave Bre-B</span>
                </Coordinate>
                <p className="mt-2 font-mono text-[clamp(1.7rem,7.5vw,2.3rem)] font-medium tracking-[0.06em] text-marino">{agencies.breB.key}</p>
                <p className="text-sm text-tinta/75">
                  Titular: <strong className="font-semibold text-marino">{agencies.breB.holder}</strong>
                </p>
              </div>
              <CopyButton
                text={agencies.breB.key}
                label="Copiar llave"
                copiedLabel="Copiada"
                event="agencias_copiar_llave"
                className={buttonClass("marino", "min-h-11 py-2.5 max-sm:w-full")}
              />
            </div>
            <WhatsAppButton placement="agencias-abonos" context="agencias" className="mt-5 w-full">
              Reservar y enviar comprobante
            </WhatsAppButton>
            <p className="mt-2 text-center text-xs text-grafito">Con el nombre del cliente, la fecha, la hora y el número de personas.</p>
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-3xl px-4 pb-8 text-center text-xs text-grafito sm:px-6">
        Uso exclusivo de agencias · WhatsApp {site.contact.phoneDisplay}
      </footer>
    </>
  );
}
