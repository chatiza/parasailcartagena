import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Coordinate, Feston } from "@/components/brand/graphics";
import { MediaFrame } from "@/components/media/MediaFrame";
import { CapNavy, CapSun, PoloFront, TeeClaim, TeeCrewBack, TeeCrewFront, TeeRoseton, TowelRoseton, TowelStripes, VestBack, VestFront } from "@/components/mockups/Apparel";
import { BoatSide, BoatTop, Bottle, StickerCoord, StickerLogo, StickerPill, StickerRoseton, StickerSun } from "@/components/mockups/Objects";
import { BoardingPass, CardBack, CardFront, FlyerBack, Poster, RollUp } from "@/components/mockups/Print";
import { BeachFlag, DirectionalSign, SafetyBoard, Totem } from "@/components/mockups/Signage";
import { FacebookCover, GoogleBusinessCover, WhatsAppProfile, YouTubeBanner } from "@/components/mockups/SocialCovers";
import { getMedia } from "@/lib/assets";

export const metadata: Metadata = { title: "Aplicaciones de marca" };

const grupos = [
  { id: "uniformes", t: "Uniformes" },
  { id: "merch", t: "Camisetas y gorras" },
  { id: "chalecos", t: "Chalecos" },
  { id: "playa", t: "Toallas, botellas y stickers" },
  { id: "embarcacion", t: "Embarcación" },
  { id: "parasail", t: "Parasail" },
  { id: "papeleria", t: "Papelería" },
  { id: "publicidad", t: "Material publicitario" },
  { id: "senalizacion", t: "Señalización" },
  { id: "portadas", t: "Portadas de redes" },
];

function Group({ id, n, title, lead, children, tone = "light" }: { id: string; n: string; title: string; lead: string; children: ReactNode; tone?: "light" | "white" }) {
  return (
    <section id={id} aria-labelledby={`${id}-t`} className={`scroll-mt-20 border-t border-marino/10 py-20 sm:py-24 ${tone === "white" ? "bg-espuma" : ""}`}>
      <div className="container-pc">
        <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr] lg:items-end">
          <div>
            <Coordinate className="text-azul">Aplicación {n}</Coordinate>
            <h2 id={`${id}-t`} className="display mt-3 text-[clamp(2rem,4vw,3.2rem)] text-marino">
              {title}
            </h2>
          </div>
          <p className="max-w-2xl text-lg leading-relaxed text-tinta/75">{lead}</p>
        </div>
        <div className="mt-12">{children}</div>
      </div>
    </section>
  );
}

function Tile({ label, children, className = "", bg = "bg-bruma" }: { label: string; children: ReactNode; className?: string; bg?: string }) {
  return (
    <figure className={`flex flex-col overflow-hidden rounded-[28px] ring-1 ring-marino/10 ${className}`}>
      <div className={`grid flex-1 place-items-center p-8 sm:p-10 ${bg}`}>{children}</div>
      <figcaption className="label bg-espuma px-5 py-4 text-marino">{label}</figcaption>
    </figure>
  );
}

function Notes({ items }: { items: string[] }) {
  return (
    <ul className="mt-8 grid gap-x-8 gap-y-3 text-sm text-tinta/75 md:grid-cols-2 lg:grid-cols-3">
      {items.map((t) => (
        <li key={t} className="border-t border-marino/10 pt-3">
          {t}
        </li>
      ))}
    </ul>
  );
}

export default function AplicacionesPage() {
  const vela = getMedia("experiencia");
  const velaHero = getMedia("hero");
  return (
    <main id="contenido">
      <section className="relative overflow-hidden bg-profundo text-espuma">
        <div className="container-pc relative py-20 sm:py-28">
          <Coordinate className="text-espuma/70">Brand book · Aplicaciones</Coordinate>
          <h1 className="display mt-6 max-w-[14ch] text-[clamp(2.6rem,6.4vw,5.6rem)] leading-[0.94]">
            La marca, <span className="text-gradient-caribe">en todas partes.</span>
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-espuma/75">
            Cada punto de contacto, del uniforme a la bandera de playa, aplica el mismo sistema: logo oficial, Azul Profundo, bandas de vela con filete blanco y el sol como acento.
            Los mockups usan siempre los archivos oficiales del logo.
          </p>
          <nav aria-label="Aplicaciones" className="mt-10 flex flex-wrap gap-2">
            {grupos.map((g) => (
              <a key={g.id} href={`#${g.id}`} className="label rounded-full border border-espuma/20 px-4 py-2 text-espuma/85 hover:bg-sol hover:text-marino">
                {g.t}
              </a>
            ))}
          </nav>
        </div>
        <Feston color="#F5F0E6" size={40} />
      </section>

      <Group id="uniformes" n="01" title="Uniformes" lead="Dos roles, dos prendas. La tripulación en Azul Profundo con bandas de vela en las mangas; asesores y recepción en polo blanco. La espalda dice quién es quién, para que el cliente siempre sepa a quién acercarse.">
        <div className="grid gap-5 md:grid-cols-3">
          <Tile label="Tripulación · frente">
            <TeeCrewFront />
          </Tile>
          <Tile label="Tripulación · espalda">
            <TeeCrewBack />
          </Tile>
          <Tile label="Asesores y recepción · polo">
            <PoloFront />
          </Tile>
        </div>
        <Notes
          items={[
            "Tela técnica con protección UV, de secado rápido. Tripulación: manga larga opcional para sol de mediodía.",
            "Logo en pecho izquierdo: 8–9 cm de ancho, serigrafía o vinilo textil. Bordado solo con el símbolo.",
            "Espalda: la palabra del rol en Archivo Expanded + Bandas de Vela. Nunca nombres de personas.",
          ]}
        />
      </Group>

      <Group id="merch" n="02" title="Camisetas y gorras" tone="white" lead="Merchandising que la gente quiera usar después del vuelo: menos logo, más idea. El claim y el rosetón funcionan como recuerdo de Cartagena, no como uniforme.">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          <Tile label="Camiseta claim · Arena">
            <TeeClaim />
          </Tile>
          <Tile label="Camiseta Rosetón · blanca">
            <TeeRoseton />
          </Tile>
          <Tile label="Gorra · Azul Profundo">
            <CapNavy />
          </Tile>
          <Tile label="Gorra · Sol">
            <CapSun />
          </Tile>
        </div>
      </Group>

      <Group id="chalecos" n="03" title="Chalecos" lead="La seguridad también se ve. Chaleco de alta visibilidad en Amarillo Sol con cintas retrorreflectivas y correas en Azul Profundo. El logo va en monocromo negro para no competir con la señalética del equipo.">
        <div className="grid gap-5 md:grid-cols-2">
          <Tile label="Chaleco · frente">
            <div className="w-full max-w-xs">
              <VestFront />
            </div>
          </Tile>
          <Tile label="Chaleco · espalda con número de control">
            <div className="w-full max-w-xs">
              <VestBack />
            </div>
          </Tile>
        </div>
        <Notes
          items={[
            "Usar chalecos certificados. El branding nunca cubre etiquetas de certificación, tallas ni cintas reflectivas.",
            "Personalizar solo con la técnica que apruebe el fabricante (serigrafía o parche) para no afectar la flotabilidad.",
            "Número de control en la espalda: facilita inventario, limpieza y asignación por talla.",
          ]}
        />
      </Group>

      <Group id="playa" n="04" title="Toallas, botellas y stickers" tone="white" lead="Objetos para la playa y para el recuerdo. El rosetón es el patrón protagonista: el parasail visto desde abajo, como lo ve quien se queda en la lancha.">
        <div className="grid gap-5 lg:grid-cols-[1fr_1fr_1.2fr]">
          <Tile label="Toallas · Rosetón y Vela">
            <div className="grid w-full grid-cols-2 gap-5">
              <TowelRoseton />
              <TowelStripes />
            </div>
          </Tile>
          <Tile label="Botellas reutilizables">
            <div className="flex w-full items-end justify-center gap-8">
              <Bottle className="w-[30%]" body="#00456F" />
              <Bottle className="w-[30%]" body="#FFFFFF" cap="#00456F" variant="bands" />
            </div>
          </Tile>
          <Tile label="Stickers troquelados">
            <div className="grid w-full grid-cols-3 items-center gap-5">
              <StickerSun />
              <StickerRoseton />
              <StickerLogo />
              <StickerPill className="col-span-2" />
              <StickerCoord className="col-span-1" />
            </div>
          </Tile>
        </div>
      </Group>

      <Group id="embarcacion" n="05" title="Embarcación" lead="La lancha es una valla en movimiento. Casco blanco, línea de flotación en Azul Profundo y bandas de vela que suben hacia la proa: se reconoce desde la playa y desde el aire.">
        <div className="grid gap-5">
          <Tile label="Vista lateral · babor" bg="bg-cielo/50">
            <BoatSide className="w-full" />
          </Tile>
          <Tile label="Vista cenital · lo que se ve desde el parasail" bg="bg-cielo/50">
            <BoatTop className="w-full" />
          </Tile>
        </div>
        <Notes
          items={[
            "Logo a color en ambos costados, centrado en la zona más plana del casco y con área de protección de 2X.",
            "La matrícula y las marcas que exija la autoridad marítima tienen prioridad: el diseño se adapta a ellas, nunca al revés.",
            "Vinilo náutico laminado con protección UV. Validar medidas reales con el astillero o el instalador antes de producir.",
          ]}
        />
      </Group>

      <Group id="parasail" n="06" title="Parasail" tone="white" lead="El parasail ya tiene su diseño y no se modifica. Es el soporte más visible de la marca: en el sistema se documenta cómo fotografiarlo y cómo usarlo como protagonista, nunca cómo redibujarlo.">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.3fr_1fr]">
          {vela.available || velaHero.available ? (
            <figure className="overflow-hidden rounded-[28px] ring-1 ring-marino/10">
              <div className="relative aspect-[4/3]">
                <MediaFrame id={velaHero.available ? "hero" : "experiencia"} className="absolute! inset-0 h-full w-full" sizes="(min-width:1024px) 60vw, 100vw" />
              </div>
              <figcaption className="label bg-espuma px-5 py-4 text-marino">Parasail real de la operación</figcaption>
            </figure>
          ) : (
            <div className="grid aspect-[4/3] place-items-center rounded-[28px] border-2 border-dashed border-azul/30 bg-bruma p-6 text-center sm:p-10">
              <div>
                <p className="display text-2xl text-marino">Foto real del parasail</p>
                <p className="mx-auto mt-3 max-w-md text-tinta/70">
                  Este espacio muestra solo fotografía real del parasail oficial. Agrega <code>vuelo-pareja-skyline-v2.jpg</code> o <code>vuelo-pareja-mar.jpg</code> en{" "}
                  <code>public/media/fotos/</code>.
                </p>
              </div>
            </div>
          )}
          <div className="space-y-5 rounded-[28px] bg-arena p-8">
            <p className="label text-azul">Reglas</p>
            <ul className="space-y-4 text-tinta/80">
              <li>— No se modifica el diseño, los colores ni la disposición de los paneles del parasail real.</li>
              <li>— En fotos clave, la vela aparece completa y con el logo del panel central legible.</li>
              <li>— Si se fabrica una vela nueva, el diseño parte del actual y se aprueba con el fabricante: el logo va desde el archivo vectorial oficial, nunca redibujado.</li>
              <li>— No usar ilustraciones del parasail como si fueran producto: en piezas comerciales, siempre foto real.</li>
            </ul>
          </div>
        </div>
      </Group>

      <Group id="papeleria" n="07" title="Papelería" lead="Tarjeta y pase de vuelo con datos confirmados de contacto. Lo que aún no está definido (nombres, cargos, punto de encuentro) queda marcado entre corchetes.">
        <div className="grid gap-5 lg:grid-cols-2">
          <Tile label="Tarjeta de presentación · 85 × 55 mm" bg="bg-cielo/40">
            <div className="grid w-full max-w-md gap-6">
              <CardFront />
              <CardBack />
            </div>
          </Tile>
          <Tile label="Pase de vuelo · entrega en check-in" bg="bg-cielo/40">
            <BoardingPass className="w-full" />
          </Tile>
        </div>
      </Group>

      <Group id="publicidad" n="08" title="Material publicitario" tone="white" lead="Afiche para hoteles y aliados, volante con los cinco momentos y pendón para eventos. Todos llevan a WhatsApp: el canal donde se cierra la venta.">
        <div className="grid gap-5 md:grid-cols-3">
          <Tile label="Afiche A3 · hoteles y aliados">
            <Poster className="w-full max-w-xs" />
          </Tile>
          <Tile label="Volante A5 · reverso">
            <FlyerBack className="w-full max-w-xs" />
          </Tile>
          <Tile label="Pendón roll-up · 85 × 200 cm">
            <RollUp className="w-[62%] max-w-[220px]" />
          </Tile>
        </div>
        <Notes
          items={[
            "Material para hoteles: incluir un QR con enlace de WhatsApp etiquetado por aliado (ref) para medir qué hotel vende.",
            "Precios, horarios y condiciones solo cuando la operación los confirme. Mientras tanto, el llamado es a escribir.",
            "Impresión: papel mate o semimate. Evitar brillantes en piezas con mucho Azul Profundo (reflejos).",
          ]}
        />
      </Group>

      <Group id="senalizacion" n="09" title="Señalización" lead="Un buen anfitrión se encuentra fácil. El tótem en arco es la pieza de reconocimiento en la playa; la señal direccional guía desde la avenida; el tablero de seguridad se completa con los datos que valide la operación.">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          <Tile label="Tótem punto de encuentro">
            <Totem className="w-[56%] max-w-[180px]" />
          </Tile>
          <Tile label="Bandera de playa">
            <BeachFlag className="w-[42%] max-w-[150px]" />
          </Tile>
          <Tile label="Tablero de seguridad" className="lg:col-span-2">
            <SafetyBoard className="w-full max-w-sm" />
          </Tile>
          <Tile label="Señal direccional" className="md:col-span-2 lg:col-span-4">
            <DirectionalSign className="w-full max-w-2xl" />
          </Tile>
        </div>
      </Group>

      <Group id="portadas" n="10" title="Portadas de redes" tone="white" lead="Los perfiles son la vitrina digital antes del primer mensaje. Misma voz, mismo color y, siempre, el camino a WhatsApp. El sistema completo de Instagram está en su propia sección.">
        <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
          <div className="grid gap-5">
            <Tile label="Facebook · portada 820 × 312">
              <FacebookCover className="w-full" />
            </Tile>
            <Tile label="YouTube · banner 2560 × 1440 (zona segura)">
              <YouTubeBanner className="w-full" />
            </Tile>
            <Tile label="Perfil de Google · foto de portada">
              <GoogleBusinessCover className="w-full" />
            </Tile>
          </div>
          <Tile label="WhatsApp Business · perfil">
            <WhatsAppProfile className="w-full max-w-sm" />
          </Tile>
        </div>
      </Group>
    </main>
  );
}
