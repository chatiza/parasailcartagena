import { Logo } from "@/components/brand/Logo";
import { SunHorizon, VelaBands } from "@/components/brand/graphics";
import { ButtonLink } from "@/components/ui/Button";

export default function NotFound() {
  return (
    <main id="contenido" className="relative grid min-h-svh place-items-center overflow-hidden bg-profundo px-6 text-espuma">
      <VelaBands className="pointer-events-none absolute -right-24 -top-10 w-[70vw] max-w-[720px] opacity-90" />
      <div className="relative z-10 flex max-w-xl flex-col items-start">
        <Logo variant="negativo" height={84} className="mb-10" />
        <p className="label text-sol">Error 404 · Fuera de ruta</p>
        <h1 className="display mt-4 text-5xl leading-[0.95] sm:text-6xl">
          Esta página
          <br />
          se fue con el viento.
        </h1>
        <p className="mt-6 max-w-md text-lg text-espuma/80">La dirección no existe o cambió. Volvamos a tierra firme y sigamos desde el inicio.</p>
        <ButtonLink href="/" className="mt-10">
          Volver al inicio
        </ButtonLink>
      </div>
      <SunHorizon className="pointer-events-none absolute bottom-0 left-1/2 w-56 -translate-x-1/2" lineColor="rgba(255,255,255,.35)" />
    </main>
  );
}
