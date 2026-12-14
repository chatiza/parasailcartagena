import type { ReactNode } from "react";
import Link from "next/link";
import { AltitudeRule, Coordinate, Currents, Feston, FlightLines, Roseton, SunDot, SunHorizon, VelaBands, VelaWindow } from "@/components/brand/graphics";
import { Scene } from "@/components/media/Scene";
import { MediaFrame } from "@/components/media/MediaFrame";
import { buttonClass } from "@/components/ui/Button";
import { iconSet, IconArrow, IconWhatsApp } from "@/components/ui/icons";
import { comunicacion, fotografia } from "@/brand/strategy";
import { BookSection, Do, Dont, Kicker, Spec } from "./Book";

function GraphicCard({ n, name, text, children, dark = false }: { n: string; name: string; text: string; children: ReactNode; dark?: boolean }) {
  return (
    <figure className="overflow-hidden rounded-[28px] bg-espuma ring-1 ring-marino/10">
      <div className={`relative grid h-64 place-items-center overflow-hidden ${dark ? "bg-marino" : "bg-bruma"}`}>{children}</div>
      <figcaption className="p-6">
        <p className="label text-azul">{n}</p>
        <p className="mt-1 font-display text-xl font-bold [font-stretch:115%] text-marino">{name}</p>
        <p className="mt-2 text-sm leading-relaxed text-tinta/70">{text}</p>
      </figcaption>
    </figure>
  );
}

export function SecElementos() {
  return (
    <BookSection
      id="elementos"
      n="12"
      title="Elementos gráficos"
      lead="Ocho recursos propios, todos derivados del símbolo y del parasail real. Juntos hacen que una pieza sea reconocible como Parasail Cartagena incluso sin logo."
    >
      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        <GraphicCard n="01" name="Bandas de Vela" text="El arco del símbolo y los anillos del parasail: azul + gradiente lima→turquesa separados por un filete blanco. Marcos, portadas, transiciones.">
          <VelaBands className="w-[88%]" />
        </GraphicCard>
        <GraphicCard n="02" name="Sol Horizonte" text="El medio sol amarillo apoyado en una línea. Marcador de momentos clave, viñeta, cierre de piezas. Nunca un sol completo." dark>
          <SunHorizon className="w-48 text-espuma/50" rings />
        </GraphicCard>
        <GraphicCard n="03" name="Líneas de Vuelo" text="Cabos que convergen en un punto: la persona. Conectores, indicadores de paso, flechas de atención.">
          <FlightLines className="h-48 w-48" count={6} color="#2E3257" dot="#2E3257" />
        </GraphicCard>
        <GraphicCard n="04" name="Rosetón" text="El parasail visto desde abajo: centro marino, gajos de color y festón. Fondos, patrones, stickers, toallas, avatares." dark>
          <Roseton className="h-56 w-56" />
        </GraphicCard>
        <GraphicCard n="05" name="Festón" text="El borde ondulado del parasail. Transiciones entre secciones, bordes de toallas y cintas, separadores.">
          <div className="w-full">
            <div className="h-16 bg-marino" />
            <Feston color="#2E3257" flip size={40} />
            <div className="h-10" />
            <Feston color="#9DCE3C" size={28} />
            <div className="h-6 bg-lima" />
          </div>
        </GraphicCard>
        <GraphicCard n="06" name="Corrientes" text="Curvas de viento y estela. Texturas de fondo a baja opacidad. Animación suave en web." dark>
          <Currents className="h-full w-full text-turquesa" lines={9} opacity={0.6} />
        </GraphicCard>
        <GraphicCard n="07" name="Ventana de Vela" text="Fotos recortadas en arco: la cúpula del parasail y el arco colonial de Cartagena en una misma forma. Es la firma de la fotografía de marca.">
          <VelaWindow className="aspect-[4/5] w-36">
            <Scene time="golden" skyline="oldcity" canopy="small" className="h-full w-full" />
          </VelaWindow>
        </GraphicCard>
        <GraphicCard n="08" name="Coordenada" text="Etiquetas en mono con el medio sol: coordenadas, momentos, datos. La voz técnica y precisa de la marca." dark>
          <div className="space-y-4 text-espuma">
            <Coordinate>10°25′N · 75°32′W</Coordinate>
            <br />
            <Coordinate>Momento 04 / Vuelo</Coordinate>
            <AltitudeRule className="h-5 w-56 text-espuma/60" />
          </div>
        </GraphicCard>
        <GraphicCard n="+" name="Tratamiento Color en el aire" text="Recurso de campaña: fotografía monocroma + elementos de marca a color. La ciudad en calma, el color llega desde el cielo.">
          <div className="relative h-full w-full">
            <Scene time="day" skyline="both" canopy="center" tone="mono" className="absolute inset-0 h-full w-full" />
          </div>
        </GraphicCard>
      </div>
      <div className="mt-10 grid gap-3 text-tinta/80 md:grid-cols-2">
        <Do>Usar máximo dos elementos gráficos por pieza, uno protagonista.</Do>
        <Do>Respetar el filete blanco entre colores de las bandas.</Do>
        <Dont>Convertir los elementos en iconos decorativos repetidos sin intención.</Dont>
        <Dont>Usar el Rosetón como reemplazo del logo.</Dont>
      </div>
    </BookSection>
  );
}

export function SecFotografia() {
  return (
    <BookSection id="fotografia" n="13" title="Lenguaje fotográfico" lead="Fotografía real de la operación, con criterio de campaña internacional. Cielo, horizonte, Cartagena reconocible y emoción genuina. El parasail oficial es el protagonista.">
      <div className="grid gap-4 md:grid-cols-4">
        {fotografia.principios.map((p, i) => (
          <div key={p.titulo} className={`rounded-[24px] p-7 ${i === 0 ? "bg-marino text-espuma" : "bg-espuma"}`}>
            <p className={`label ${i === 0 ? "text-sol" : "text-azul"}`}>0{i + 1}</p>
            <p className={`mt-3 font-display text-xl font-bold [font-stretch:115%] ${i === 0 ? "" : "text-marino"}`}>{p.titulo}</p>
            <p className={`mt-3 text-sm leading-relaxed ${i === 0 ? "text-espuma/80" : "text-tinta/70"}`}>{p.texto}</p>
          </div>
        ))}
      </div>

      <div className="mt-14">
        <Kicker>Tres tratamientos de color</Kicker>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            { k: "Natural", d: "Web, anuncios y galería. Azules intensos, pieles naturales.", cls: "" },
            { k: "Color en el aire", d: "Campañas: monocromo con la vela y los gráficos a color.", cls: "tono-aire" },
            { k: "Duotono Marino", d: "Fondos para piezas tipográficas y citas.", cls: "grayscale contrast-125" },
          ].map((t, i) => (
            <figure key={t.k} className="overflow-hidden rounded-[24px] bg-espuma ring-1 ring-marino/10">
              <div className="relative aspect-[4/3] overflow-hidden">
                <MediaFrame id="hero" className={`absolute! inset-0 h-full w-full ${t.cls}`} sizes="33vw" />
                {i === 2 && <div className="absolute inset-0 bg-marino mix-blend-multiply" />}
                {i === 1 && <VelaBands className="absolute -bottom-6 left-1/2 w-[80%] -translate-x-1/2" weight={0.7} />}
              </div>
              <figcaption className="p-5">
                <p className="font-semibold text-marino">{t.k}</p>
                <p className="mt-1 text-sm text-tinta/70">{t.d}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>

      <div className="mt-14 grid gap-x-10 gap-y-6 md:grid-cols-2 lg:grid-cols-3">
        {fotografia.criterios.map((c) => (
          <Spec key={c.k} k={c.k} v={c.v} />
        ))}
      </div>

      <div className="mt-14 grid gap-10 lg:grid-cols-2">
        <div className="rounded-[24px] bg-espuma p-8">
          <Kicker>Referencias entregadas por la marca</Kicker>
          <ul className="mt-5 space-y-3 text-tinta/75">
            <li>— <strong>Pareja en vuelo con Bocagrande y el Centro Histórico</strong>: foto héroe del sitio. Retocar el texto duplicado junto a "CARTAGENA" en la vela antes de imprimir en gran formato.</li>
            <li>— <strong>Pareja en vuelo sobre mar abierto</strong> (vertical): sección La experiencia y stories.</li>
            <li>— <strong>Salto desde velero en blanco y negro con el símbolo a color</strong>: origen del tratamiento "Color en el aire".</li>
            <li>— <strong>Vela tipo kite con la marca sobre mar turquesa</strong>: referencia de cómo las bandas con filete blanco envuelven superficies. No es el producto: no usar como foto de la experiencia.</li>
          </ul>
        </div>
        <div className="rounded-[24px] bg-espuma p-8">
          <Kicker>Evitar</Kicker>
          <div className="mt-5 space-y-3 text-tinta/75">
            {fotografia.evitar.map((e) => (
              <Dont key={e}>{e}</Dont>
            ))}
          </div>
          <p className="mt-6 text-sm text-grafito">
            Lista de tomas pendientes (shot list) con ficha de producción por foto: <code>docs/RECURSOS.md</code>.
          </p>
        </div>
      </div>
    </BookSection>
  );
}

export function SecIconografia() {
  const entries = Object.entries(iconSet);
  return (
    <BookSection id="iconografia" n="14" title="Estilo de iconografía" lead="Línea de vuelo: trazo de 1.75 px, extremos redondeados y esquinas suaves sobre retícula de 24 × 24. Siempre en un solo color; el único acento permitido es el medio sol.">
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9">
        {entries.map(([name, Icon]) => (
          <div key={name} className="flex flex-col items-center gap-3 rounded-2xl bg-espuma p-5 text-marino ring-1 ring-marino/10">
            <Icon size={32} />
            <span className="font-mono text-[10px] text-tinta/50">{name.replace("Icon", "")}</span>
          </div>
        ))}
      </div>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        <Spec k="Contenedor" v="Círculo Marino con icono blanco, o icono Marino sin contenedor. En hover el círculo pasa a Sol." />
        <Spec k="Tamaños" v="20 px (texto), 24 px (botones), 32 px (tarjetas), 48 px (señalización digital)." />
        <Spec k="Pictogramas" v="Parasail, lancha y chaleco son propios de la marca: no reemplazarlos por iconos de librerías." />
      </div>
    </BookSection>
  );
}

export function SecDigital() {
  return (
    <BookSection id="digital" n="15" title="Aplicaciones digitales" lead="El sitio es la expresión más completa del sistema. Mobile-first, conversión a WhatsApp en cada sección y la misma gramática visual que en el parasail.">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-[28px] bg-espuma p-8">
          <Kicker>Botones</Kicker>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <span className={buttonClass("sol")}>
              <IconWhatsApp size={20} /> Reservar mi experiencia
            </span>
            <span className={buttonClass("marino")}>
              Quiero volar <IconArrow size={18} />
            </span>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-marino p-5">
            <span className={buttonClass("claro")}>
              Descubrir la experiencia <IconArrow size={18} />
            </span>
            <span className={buttonClass("sol")}>Quiero volar</span>
          </div>
          <div className="mt-6 space-y-2 text-sm text-tinta/70">
            <p>— <strong>Sol</strong>: única acción principal por pantalla (WhatsApp).</p>
            <p>— <strong>Marino / Claro</strong>: acción secundaria según el fondo.</p>
            <p>— Radio completo (píldora), mayúsculas, 48 px de alto mínimo táctil.</p>
          </div>
        </div>
        <div className="rounded-[28px] bg-espuma p-8">
          <Kicker>Radios, superficies y movimiento</Kicker>
          <div className="mt-6 grid grid-cols-3 gap-3">
            <div className="grid aspect-square place-items-center rounded-full bg-marino text-center text-xs text-espuma">Píldora<br />botones</div>
            <div className="grid aspect-square place-items-center rounded-[28px] bg-cielo text-center text-xs text-marino">28 px<br />tarjetas</div>
            <div className="grid aspect-square place-items-center arco-vela bg-gradient-caribe text-center text-xs text-marino">Arco<br />fotos</div>
          </div>
          <div className="mt-6 space-y-2 text-sm text-tinta/70">
            <p>— Curva de movimiento <code>cubic-bezier(.22, 1, .36, 1)</code>: despegue suave, llegada lenta.</p>
            <p>— Revelados de 1 s al hacer scroll. Respeta “reducir movimiento”.</p>
            <p>— WhatsApp flotante aparece después del hero para no competir con el CTA principal.</p>
          </div>
        </div>
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Link href="/marca/aplicaciones" className="group relative overflow-hidden rounded-[28px] bg-marino p-8 text-espuma">
          <Roseton tone="mono" className="pointer-events-none absolute -right-24 -top-24 h-60 w-60 opacity-50" />
          <p className="label relative text-sol">Ver</p>
          <p className="display relative mt-3 max-w-[14ch] text-3xl">Aplicaciones de marca</p>
          <p className="relative mt-2 max-w-md text-espuma/75">Uniformes, merchandising, embarcación, parasail, señalización y papelería.</p>
          <IconArrow className="mt-6 transition-transform group-hover:translate-x-2" />
        </Link>
        <Link href="/marca/redes" className="group relative overflow-hidden rounded-[28px] bg-sol p-8 text-marino">
          <SunHorizon className="pointer-events-none absolute -right-6 bottom-0 w-48" line={false} rings />
          <p className="label">Ver</p>
          <p className="display mt-3 text-3xl">Sistema para Instagram</p>
          <p className="relative mt-2 max-w-md text-marino/75">Plantillas de publicaciones, carruseles, stories, reels, destacados y anuncios.</p>
          <IconArrow className="mt-6 transition-transform group-hover:translate-x-2" />
        </Link>
      </div>
    </BookSection>
  );
}

export function SecComunicacion() {
  return (
    <BookSection id="comunicacion" n="16" title="Estilo de comunicación" lead="Hablamos como un buen anfitrión que además es piloto: con calma, con precisión y con una sonrisa. La experiencia ya es intensa; las palabras no necesitan gritar.">
      <div className="grid gap-4 md:grid-cols-2">
        {comunicacion.principios.map((p) => (
          <div key={p.titulo} className="rounded-[24px] bg-espuma p-7">
            <p className="display text-xl text-marino">{p.titulo}</p>
            <div className="mt-5 space-y-3 text-tinta/80">
              <Do>{p.si}</Do>
              <Dont>{p.no}</Dont>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-12 grid gap-10 lg:grid-cols-2">
        <div>
          <Kicker>Vocabulario</Kicker>
          <div className="mt-5 flex flex-wrap gap-2">
            {comunicacion.vocabulario.si.map((w) => (
              <span key={w} className="rounded-full bg-lima/30 px-3 py-1.5 text-sm text-marino">{w}</span>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {comunicacion.vocabulario.no.map((w) => (
              <span key={w} className="rounded-full bg-[#E5484D]/10 px-3 py-1.5 text-sm text-[#B42318] line-through">{w}</span>
            ))}
          </div>
          <div className="mt-10 space-y-5">
            {comunicacion.formatos.map((f) => (
              <Spec key={f.k} k={f.k} v={f.v} />
            ))}
          </div>
        </div>
        <div className="rounded-[28px] bg-[#E7F7EE] p-8">
          <Kicker>Voz en WhatsApp · plantillas</Kicker>
          <div className="mt-6 space-y-4">
            {comunicacion.whatsapp.map((m) => (
              <div key={m.k}>
                <p className="label mb-1 text-marino/60">{m.k}</p>
                <p className="max-w-md rounded-2xl rounded-tl-sm bg-espuma p-4 text-[0.95rem] leading-relaxed text-tinta shadow-sm">{m.v}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 flex items-center gap-2 text-sm text-tinta/60">
            <SunDot /> Los campos entre corchetes se completan con datos confirmados por la operación.
          </p>
        </div>
      </div>
    </BookSection>
  );
}
