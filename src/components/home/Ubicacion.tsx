import { Coordinate } from "@/components/brand/graphics";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";
import { IconArrowUpRight, IconPin, IconWhatsApp } from "@/components/ui/icons";
import { cityCoordinates, site } from "@/config/site";

/** Mapa esquemático de la península (no a escala). Decorativo hasta tener coordenadas reales. */
function MapaEsquematico() {
  return (
    <svg viewBox="0 0 800 600" className="h-full w-full" role="img" aria-label="Mapa esquemático de Cartagena: Centro Histórico, Bocagrande, El Laguito, Castillogrande y la bahía">
      <defs>
        <pattern id="mar-lineas" width="18" height="18" patternUnits="userSpaceOnUse">
          <path d="M0 9 q 4.5 -4 9 0 t 9 0" fill="none" stroke="#0B5EAF" strokeOpacity=".12" strokeWidth="1.2" />
        </pattern>
      </defs>
      <rect width="800" height="600" fill="#CDE8F4" />
      <rect width="800" height="600" fill="url(#mar-lineas)" />
      {/* tierra firme */}
      <path d="M 560 0 L 800 0 L 800 600 L 690 600 C 680 520, 640 470, 650 400 C 660 330, 610 300, 600 250 C 590 200, 640 150, 600 100 C 580 70, 560 40, 560 0 Z" fill="#F5F0E6" />
      {/* Centro histórico y Getsemaní */}
      <path d="M 455 120 C 490 95, 545 100, 570 130 C 590 160, 585 205, 555 225 C 525 245, 480 240, 458 215 C 438 190, 432 140, 455 120 Z" fill="#fff" stroke="#1B3A8C" strokeOpacity=".25" strokeWidth="2" />
      <path d="M 455 120 C 490 95, 545 100, 570 130 C 590 160, 585 205, 555 225 C 525 245, 480 240, 458 215 C 438 190, 432 140, 455 120 Z" fill="none" stroke="#1B3A8C" strokeDasharray="3 5" strokeWidth="2" strokeOpacity=".6" transform="translate(4 4) scale(.99)" />
      {/* Bocagrande · El Laguito · Castillogrande (península) */}
      <path
        d="M 468 224 C 430 262, 366 306, 306 340 C 266 362, 230 378, 194 392 C 180 398, 182 414, 198 416 C 232 420, 270 414, 306 412 C 322 424, 318 452, 334 474 C 352 498, 394 500, 410 476 C 424 454, 414 426, 398 408 C 414 372, 462 318, 514 250 Z"
        fill="#fff"
        stroke="#1B3A8C"
        strokeOpacity=".25"
        strokeWidth="2"
      />
      {/* Manga */}
      <path d="M 600 230 C 620 225, 640 250, 630 280 C 620 305, 590 300, 585 275 C 582 255, 585 235, 600 230 Z" fill="#F5F0E6" stroke="#1B3A8C" strokeOpacity=".2" />
      {/* Etiquetas */}
      <g fontFamily="var(--font-mono)" fontSize="13" letterSpacing="2.4" fill="#1B3A8C">
        <text x="70" y="170" fontSize="16" letterSpacing="5" fillOpacity=".55">MAR CARIBE</text>
        <text x="470" y="430" fontSize="13" letterSpacing="4" fillOpacity=".55">BAHÍA</text>
        <text x="460" y="88">CENTRO HISTÓRICO</text>
        <text x="380" y="282" transform="rotate(-36 380 282)">BOCAGRANDE</text>
        <text x="128" y="446">EL LAGUITO</text>
        <text x="398" y="520">CASTILLOGRANDE</text>
      </g>
      {/* Sol de marca sobre el horizonte del mapa */}
      <path d="M 90 230 A 34 34 0 0 1 158 230 Z" fill="#F8C20E" />
      <line x1="40" y1="230.5" x2="210" y2="230.5" stroke="#1B3A8C" strokeOpacity=".35" />
    </svg>
  );
}

export function Ubicacion() {
  const loc = site.location;
  const hasPoint = loc.lat !== null && loc.lng !== null;
  return (
    <section id="ubicacion" aria-labelledby="ubicacion-title" className="bg-bruma py-24 sm:py-32">
      <div className="container-pc grid gap-14 lg:grid-cols-[.85fr_1.15fr] lg:items-center">
        <Reveal>
          <SectionHeading
            size="md"
            index="08"
            eyebrow="Ubicación"
            title={<span id="ubicacion-title">Despegamos desde Cartagena de Indias.</span>}
            intro={
              loc.address
                ? `${loc.meetingPointName ? loc.meetingPointName + " · " : ""}${loc.address}`
                : "Escríbenos por WhatsApp y te compartimos la ubicación exacta del punto de encuentro junto con la confirmación de tu reserva."
            }
          />

          {loc.directions.length > 0 && (
            <ol className="mt-8 space-y-3">
              {loc.directions.map((d, i) => (
                <li key={i} className="grid grid-cols-[2.25rem_1fr] gap-3 text-tinta/80">
                  <span className="label grid h-8 w-8 place-items-center rounded-full bg-marino text-espuma">{i + 1}</span>
                  <span className="pt-1">{d}</span>
                </li>
              ))}
            </ol>
          )}

          <div className="mt-10 flex flex-col gap-3 sm:flex-row">
            {loc.mapsUrl && (
              <a href={loc.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-marino px-6 text-[0.8rem] font-semibold uppercase tracking-[0.12em] text-espuma hover:bg-azul">
                <IconPin size={18} /> Cómo llegar <IconArrowUpRight size={16} />
              </a>
            )}
            <WhatsAppLink placement="ubicacion" context="location" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-marino/30 px-6 text-[0.8rem] font-semibold uppercase tracking-[0.12em] text-marino hover:bg-marino hover:text-espuma">
              <IconWhatsApp size={18} /> Pedir ubicación
            </WhatsAppLink>
          </div>
          <Coordinate className="mt-10 text-grafito">
            {loc.city} · {cityCoordinates}
          </Coordinate>
        </Reveal>

        <Reveal delay={120} className="relative aspect-[4/3] overflow-hidden rounded-[32px] bg-cielo shadow-[0_40px_80px_-50px_rgba(27,58,140,.6)]">
          {hasPoint ? (
            <iframe
              title="Mapa del punto de encuentro de Parasail Cartagena"
              src={`https://www.google.com/maps?q=${loc.lat},${loc.lng}&z=15&output=embed`}
              className="absolute inset-0 h-full w-full border-0"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          ) : (
            <>
              <MapaEsquematico />
              <p className="label absolute bottom-4 right-5 text-marino/50">Mapa esquemático · no a escala</p>
            </>
          )}
        </Reveal>
      </div>
    </section>
  );
}
