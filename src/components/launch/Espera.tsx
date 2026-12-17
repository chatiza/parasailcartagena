import { Coordinate, Roseton } from "@/components/brand/graphics";
import { Logo } from "@/components/brand/Logo";
import { MediaFrame } from "@/components/media/MediaFrame";
import { WhatsAppButton, buttonClass } from "@/components/ui/Button";
import { IconInstagram } from "@/components/ui/icons";
import { site } from "@/config/site";

/**
 * Página de inicio mientras la web completa está en construcción. Una sola pantalla, sin scroll.
 * Ya estamos operando (15-dic-2026): dice que la web está en construcción y que ya se reserva por WhatsApp.
 *
 * Composición dividida para que el clip del inicio (pareja volando en el parasail
 * con la ciudad al fondo) se vea limpio, sin texto encima:
 * - Celular / vertical: clip arriba, bloque de texto en Azul Profundo abajo.
 * - Computador / horizontal: texto a la izquierda, clip a la derecha.
 * Todos los tamaños dependen de la altura de la pantalla (svh) para que siempre quepa.
 * En vertical el bloque de texto toma el alto que necesita y el clip ocupa el resto: con una proporción fija (antes 54/46)
 * el texto no cabía en celulares con barras del navegador (p. ej. Chrome en iPhone, 430 × 744) y se cortaban el logo arriba
 * y el correo abajo.
 * El clip es /public/media/video/hero.mp4 (slot "heroVideo"), encuadrado a la derecha porque ahí están el parasail y
 * la pareja (a la izquierda trae una franja azul vacía). Mientras no exista, se muestra su póster o la ilustración de marca.
 */
export function Espera() {
  const ig = site.social.instagram;
  return (
    <main
      id="contenido"
      className="grid h-svh grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-profundo bg-[linear-gradient(180deg,#00456F_55%,#00365A)] text-espuma md:landscape:grid-cols-[minmax(400px,46fr)_54fr] md:landscape:grid-rows-1 md:landscape:bg-gradient-horizonte"
    >
      {/* ---------- Foto ---------- */}
      {/* La foto se disuelve (máscara con curva suave) sobre el fondo Horizonte:
          en horizontal se extiende por debajo del bloque de texto para que el
          fundido sea largo y no se vea ninguna línea de corte. */}
      <div className="relative z-0 min-h-0 overflow-hidden fundido-abajo [--fundido:30%] md:landscape:order-2 md:landscape:-ml-[13vw] md:landscape:fundido-izquierda md:landscape:[--fundido:26vw]">
        <div className="absolute inset-0 animate-[colorear_2.6s_var(--ease-vuelo)_.6s_both]">
          <MediaFrame
            id="heroVideo"
            priority
            className="absolute! inset-0 h-full w-full bg-transparent! [&_:is(img,video)]:object-[94%_50%]! md:landscape:[&_:is(img,video)]:object-[100%_50%]!"
            sizes="(orientation: landscape) 70vw, 100vw"
          />
        </div>
      </div>

      {/* ---------- Texto ---------- */}
      <section
        aria-labelledby="espera-titulo"
        className="relative isolate z-10 flex min-h-0 flex-col overflow-hidden px-[clamp(1.25rem,5vw,4rem)] pt-[clamp(.5rem,3svh,3rem)] pb-[clamp(.75rem,3svh,2rem)] md:landscape:order-1 md:landscape:pb-0 md:landscape:pr-[clamp(1rem,2.5vw,2.5rem)]"
      >
        <Roseton className="pointer-events-none absolute -bottom-[44%] -left-[16%] -z-10 hidden w-[56%] opacity-[.16] md:landscape:block" tone="mono" />

        <div className="flex min-h-0 flex-1 flex-col justify-center-safe">
          <div className="animate-[aparecer_1s_var(--ease-vuelo)_.2s_both]">
            <Logo variant="negativo" height={132} priority className="h-[clamp(40px,7svh,64px)]! w-auto! md:landscape:h-[clamp(56px,13svh,132px)]!" />
          </div>

          <Coordinate className="mt-[clamp(.5rem,2.2svh,2rem)] text-sol">Ya volamos · Cartagena de Indias</Coordinate>

          <h1
            id="espera-titulo"
            className="display display-black mt-[clamp(.4rem,1.6svh,1.25rem)] text-[clamp(1.6rem,min(8.6vw,5.4svh),2.6rem)] leading-[0.95] md:landscape:text-[clamp(1.5rem,min(3.7vw,7.4svh),4.6rem)]"
          >
            <span className="block animate-[aparecer_1s_var(--ease-vuelo)_.4s_both]">Cartagena</span>
            <span className="block animate-[aparecer_1s_var(--ease-vuelo)_.55s_both]">ya se ve</span>
            <span className="block animate-[aparecer_1s_var(--ease-vuelo)_.7s_both]">
              <span className="text-gradient-caribe">diferente.</span>
            </span>
          </h1>

          {/* Visible en todas las pantallas: es lo que el cliente tiene que saber. */}
          <p className="mt-[clamp(.6rem,2.4svh,2rem)] max-w-md text-[clamp(.875rem,2svh,1.125rem)] leading-snug text-espuma/85 animate-[aparecer_1s_var(--ease-vuelo)_1s_both]">
            <strong className="font-semibold text-espuma">Ya estamos operando.</strong> Nuestra web está en construcción, pero ya puedes reservar tu vuelo por WhatsApp.
          </p>

          <div className="mt-[clamp(.75rem,3svh,2.5rem)] flex flex-wrap items-center gap-x-5 gap-y-2 animate-[aparecer_1s_var(--ease-vuelo)_1.15s_both]">
            <WhatsAppButton placement="espera" context="espera" className="min-h-11 whitespace-nowrap px-6 max-sm:w-full max-[360px]:gap-2 max-[360px]:px-4 max-[360px]:tracking-[0.06em]">
              Reservar por WhatsApp
            </WhatsAppButton>
            {ig && (
              <a href={ig.url} target="_blank" rel="noopener noreferrer" className={buttonClass("claro", "min-h-11 px-6")}>
                <IconInstagram size={20} /> {ig.handle}
              </a>
            )}
            <a
              href={`mailto:${site.contact.email}`}
              className="text-sm text-espuma/70 underline-offset-4 hover:text-espuma hover:underline max-sm:mx-auto [@media(max-height:720px)]:hidden"
            >
              {site.contact.email}
            </a>
          </div>
        </div>

        <footer className="hidden items-center justify-between gap-4 py-[clamp(.5rem,2svh,1.5rem)] text-espuma/60 md:landscape:flex">
          <Coordinate className="text-espuma/60" sun={false}>
            10°25′N · 75°32′W
          </Coordinate>
          <p className="label text-espuma/60">© {new Date().getFullYear()}</p>
        </footer>
      </section>
    </main>
  );
}
