import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Coordinate, Feston } from "@/components/brand/graphics";
import { LogoFluid } from "@/components/brand/Logo";
import {
  AdCuadrado,
  AdVertical,
  Carousel,
  HighlightCover,
  highlights,
  PostCliente,
  PostFoto,
  PostMomentos,
  PostPromo,
  PostTestimonio,
  PostTipo,
  ReelCover,
  StoryAnuncio,
  StoryCuentaRegresiva,
  StoryPregunta,
  StoryReserva,
  Teaser,
} from "@/components/social/Templates";
import { site } from "@/config/site";

export const metadata: Metadata = { title: "Sistema para Instagram" };

const reglas = [
  { k: "Reconocible sin logo", v: "Azul Profundo, Bandas de Vela con filete blanco, el sol como acento y titulares en Archivo Expanded. Si tapas el logo, la pieza sigue siendo nuestra." },
  { k: "Una idea por pieza", v: "Un titular de máximo 8 palabras. El resto va en el texto del post." },
  { k: "Foto real primero", v: "La operación, la ciudad y los clientes reales. Las ilustraciones de marca solo como apoyo gráfico, nunca como producto." },
  { k: "Ritmo del feed", v: "Foto · tipográfico · foto. Cada tres filas, un carrusel o una pieza Brisa para respirar." },
  { k: "Siempre hacia WhatsApp", v: "Cada pieza comercial termina en una acción: escribir, reservar, preguntar. El enlace del perfil lleva a WhatsApp con mensaje prellenado." },
  { k: "Datos confirmados", v: "Precios, horarios, duración y condiciones solo cuando la operación los confirme. Testimonios solo reales y autorizados." },
  { k: "Zonas seguras", v: "Stories y reels: nada importante en el 13% superior ni en el 17% inferior. Perfil: lo esencial dentro del recorte 3:4." },
  { k: "Logo con aire", v: "Símbolo pequeño en esquina o logo completo al cierre. Nunca encima de rostros ni del parasail." },
];

const specs = [
  ["Publicación (feed)", "1080 × 1350 px", "4:5 · el perfil recorta a 3:4"],
  ["Carrusel", "1080 × 1350 px por diapositiva", "Hasta 20 · bandas continuas"],
  ["Story", "1080 × 1920 px", "9:16 · zonas seguras"],
  ["Reel", "1080 × 1920 px", "Portada con recorte 3:4 y 1:1"],
  ["Destacados", "1080 × 1920 px", "Icono centrado en círculo"],
  ["Anuncio", "1080 × 1080 / 1080 × 1920 px", "Texto ≤ 20% de la pieza"],
];

function Block({ id, n, title, lead, children, tone = "light" }: { id: string; n: string; title: string; lead: string; children: ReactNode; tone?: "light" | "white" }) {
  return (
    <section id={id} aria-labelledby={`${id}-t`} className={`scroll-mt-20 border-t border-marino/10 py-20 sm:py-24 ${tone === "white" ? "bg-espuma" : ""}`}>
      <div className="container-pc">
        <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr] lg:items-end">
          <div>
            <Coordinate className="text-azul">Instagram {n}</Coordinate>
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

function Labeled({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <figure className={className}>
      {children}
      <figcaption className="label mt-3 text-marino">{label}</figcaption>
    </figure>
  );
}

export default function RedesPage() {
  const handle = site.social.instagram?.handle ?? "parasailcartagena";
  const handleConfirmed = Boolean(site.social.instagram);
  return (
    <main id="contenido">
      <section className="relative overflow-hidden bg-profundo text-espuma">
        <div className="container-pc relative grid gap-12 py-20 sm:py-24 lg:grid-cols-[1.1fr_.9fr] lg:items-center">
          <div>
            <Coordinate className="text-espuma/70">Brand book · Instagram</Coordinate>
            <h1 className="display mt-6 max-w-[14ch] text-[clamp(2.6rem,6.4vw,5.6rem)] leading-[0.94]">
              Un feed que <span className="text-gradient-caribe">se ve desde lejos.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-espuma/75">
              Plantillas, reglas y medidas para publicar con consistencia: publicaciones, carruseles, stories, reels, destacados, anuncios, promociones, testimonios, experiencias de
              clientes y la campaña de lanzamiento.
            </p>
          </div>

          {/* Perfil */}
          <div className="mx-auto w-full max-w-[380px] rounded-[44px] bg-espuma p-3 shadow-2xl shadow-abismo/50">
            <div className="overflow-hidden rounded-[34px] bg-espuma text-tinta">
              <div className="flex items-center gap-4 px-5 pb-3 pt-6">
                <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-gradient-vela p-[3px]">
                  <div className="grid h-full w-full place-items-center rounded-full bg-espuma p-2.5">
                    <LogoFluid variant="simbolo" />
                  </div>
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold">@{handle}</p>
                  {!handleConfirmed && <p className="text-[10px] text-grafito">usuario sugerido · por confirmar</p>}
                  <p className="mt-1 text-sm font-medium">{site.name}</p>
                </div>
              </div>
              <div className="px-5 text-[13px] leading-snug">
                <p>Cartagena se ve diferente desde el cielo ☀️</p>
                <p>Parasail sobre el Caribe colombiano.</p>
                <p className="text-azul">Reserva por WhatsApp ↓ {site.url.replace("https://", "")}</p>
              </div>
              <div className="no-scrollbar mt-4 flex gap-3 overflow-x-auto px-5 pb-3">
                {highlights.slice(0, 5).map((h) => (
                  <HighlightCover key={h.t} {...h} size={52} />
                ))}
              </div>
              <div className="grid grid-cols-3 gap-[2px]">
                {[<PostFoto key="a" />, <PostTipo key="b" />, <PostFoto key="c" id="bocagrande" title={["Bocagrande", "como nunca."]} />, <PostCliente key="d" />, <PostPromo key="e" />, <PostMomentos key="f" />].map((el, i) => (
                  <div key={i} className="aspect-[3/4] overflow-hidden [&>div]:rounded-none!">
                    <div className="-mt-[8.3%]">{el}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        <Feston color="#F5F0E6" size={40} />
      </section>

      <Block id="reglas" n="01" title="Reglas del sistema" lead="Ocho reglas para que cualquier persona del equipo, o una agencia, publique sin romper la marca.">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {reglas.map((r, i) => (
            <div key={r.k} className={`rounded-[24px] p-6 ${i === 0 ? "bg-profundo text-espuma" : "bg-espuma"}`}>
              <p className={`label ${i === 0 ? "text-sol" : "text-azul"}`}>{String(i + 1).padStart(2, "0")}</p>
              <p className={`mt-3 font-display text-lg font-bold [font-stretch:115%] ${i === 0 ? "" : "text-marino"}`}>{r.k}</p>
              <p className={`mt-2 text-sm leading-relaxed ${i === 0 ? "text-espuma/80" : "text-tinta/70"}`}>{r.v}</p>
            </div>
          ))}
        </div>
      </Block>

      <Block id="posts" n="02" title="Publicaciones" tone="white" lead="Seis plantillas base 4:5. Cada una tiene un rol en el feed: inspirar, explicar, vender o demostrar.">
        <div className="grid grid-cols-2 gap-5 md:grid-cols-3">
          <Labeled label="Foto + titular · inspiración">
            <PostFoto />
          </Labeled>
          <Labeled label="Tipográfico · voz de marca">
            <PostTipo />
          </Labeled>
          <Labeled label="Promoción · venta">
            <PostPromo />
          </Labeled>
          <Labeled label="Testimonio · confianza">
            <PostTestimonio />
          </Labeled>
          <Labeled label="Experiencia de cliente · prueba social">
            <PostCliente />
          </Labeled>
          <Labeled label="Educativo · cómo se vive">
            <PostMomentos />
          </Labeled>
        </div>
      </Block>

      <Block id="carrusel" n="03" title="Carrusel panorámico" lead="Las Bandas de Vela cruzan todas las diapositivas: en la cuadrícula se ve una sola pieza continua y, en el feed, invitan a deslizar. Portada con foto, pasos en Arena, cierre en Sol con llamado a WhatsApp.">
        <Carousel />
      </Block>

      <Block id="stories" n="04" title="Stories y reels" tone="white" lead="Formato vertical con zonas seguras marcadas. Las stories trabajan el día a día (clima, cupos, preguntas, reservas); la portada del reel funciona recortada en el perfil y en el feed.">
        <div className="grid grid-cols-2 gap-5 md:grid-cols-5">
          <Labeled label="Anuncio del día">
            <StoryAnuncio />
          </Labeled>
          <Labeled label="Encuesta">
            <StoryPregunta />
          </Labeled>
          <Labeled label="Cuenta regresiva">
            <StoryCuentaRegresiva />
          </Labeled>
          <Labeled label="Reserva">
            <StoryReserva />
          </Labeled>
          <Labeled label="Portada de reel">
            <ReelCover />
          </Labeled>
        </div>
      </Block>

      <Block id="destacados" n="05" title="Portadas de destacados" lead="Un color del logo por destacado, icono de la línea de vuelo al centro. Orden recomendado: de lo que vende a lo que da confianza.">
        <div className="flex flex-wrap gap-6 rounded-[28px] bg-espuma p-8">
          {highlights.map((h) => (
            <HighlightCover key={h.t} {...h} size={88} />
          ))}
        </div>
      </Block>

      <Block id="anuncios" n="06" title="Anuncios" tone="white" lead="Creatividades para campañas de mensajes a WhatsApp. Un ángulo por anuncio (la vista, la emoción, compartir, la ciudad) y el mismo cierre: escribir para reservar.">
        <div className="grid gap-5 md:grid-cols-[1.4fr_1fr]">
          <Labeled label="Anuncio 1:1 · feed">
            <AdCuadrado />
          </Labeled>
          <Labeled label="Anuncio 9:16 · stories y reels" className="mx-auto w-full max-w-[300px]">
            <AdVertical />
          </Labeled>
        </div>
        <div className="mt-8 grid gap-4 text-sm text-tinta/75 md:grid-cols-3">
          <p className="border-t border-marino/10 pt-3">Objetivo recomendado: mensajes a WhatsApp, con el mensaje prellenado que identifica el anuncio (ref) para medir ventas reales en el CRM.</p>
          <p className="border-t border-marino/10 pt-3">Texto principal corto y emocional; el precio, si se publica, al final y solo si está confirmado.</p>
          <p className="border-t border-marino/10 pt-3">Probar ángulos, no colores: misma plantilla, distinta idea. El sistema visual se mantiene.</p>
        </div>
      </Block>

      <Block id="lanzamiento" n="07" title="Campaña de lanzamiento" lead="Tres publicaciones en secuencia, del misterio a la invitación. La ciudad en blanco y negro hasta que llega el color: el concepto “Color en el aire” contado en el feed.">
        <div className="grid grid-cols-3 gap-5">
          <Labeled label="Día 1 · Teaser">
            <Teaser step={1} />
          </Labeled>
          <Labeled label="Día 3 · Revelación">
            <Teaser step={2} />
          </Labeled>
          <Labeled label="Día 5 · Lanzamiento">
            <Teaser step={3} />
          </Labeled>
        </div>
        <p className="mt-6 max-w-3xl text-sm text-tinta/70">
          Acompañar con stories de cuenta regresiva y dirigir todo el tráfico a <code>/lanzamiento</code>, la landing de la campaña con WhatsApp e Instagram.
        </p>
      </Block>

      <Block id="medidas" n="08" title="Formatos y medidas" tone="white" lead="Exportar siempre en sRGB. Fotos en JPG de alta calidad; piezas tipográficas en PNG para evitar artefactos en los bordes del texto.">
        <div className="overflow-hidden rounded-[24px] ring-1 ring-marino/10">
          <table className="w-full text-left text-sm">
            <thead className="bg-profundo text-espuma">
              <tr>
                <th className="label px-5 py-4 font-normal">Formato</th>
                <th className="label px-5 py-4 font-normal">Medida</th>
                <th className="label px-5 py-4 font-normal">Notas</th>
              </tr>
            </thead>
            <tbody>
              {specs.map(([f, m, n]) => (
                <tr key={f} className="border-t border-marino/10 bg-espuma">
                  <td className="px-5 py-4 font-semibold text-marino">{f}</td>
                  <td className="px-5 py-4 font-mono text-xs text-tinta">{m}</td>
                  <td className="px-5 py-4 text-tinta/70">{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
    </main>
  );
}
