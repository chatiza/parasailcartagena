/**
 * Portadas de redes y perfiles: Facebook, YouTube y WhatsApp Business.
 */
import { LogoFluid } from "@/components/brand/Logo";
import { Coordinate, Roseton, SunHorizon, VelaBands, VelaWindow } from "@/components/brand/graphics";
import { Scene } from "@/components/media/Scene";
import { IconWhatsApp } from "@/components/ui/icons";
import { cityCoordinates, site } from "@/config/site";

const domain = site.url.replace("https://", "");

export function FacebookCover({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[820/312] overflow-hidden rounded-[14px] bg-profundo text-espuma ${className}`}>
      <Scene time="golden" skyline="both" canopy="high" className="absolute inset-y-0 right-0 h-full w-[56%]" />
      <div className="absolute inset-y-0 left-[44%] w-[14%] bg-[linear-gradient(90deg,#00456F,rgba(0,69,111,0))]" />
      <div className="absolute left-[5%] top-1/2 -translate-y-1/2">
        <p className="display text-[3.7cqw] leading-[0.95]">
          Cartagena
          <br />
          se ve diferente
          <br />
          <span className="text-gradient-caribe">desde el cielo.</span>
        </p>
        <Coordinate className="mt-[2cqw] text-[1.4cqw] text-espuma/70">{cityCoordinates}</Coordinate>
      </div>
    </div>
  );
}

export function YouTubeBanner({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[2560/1440] overflow-hidden rounded-[14px] bg-gradient-brisa ${className}`}>
      <Roseton tone="mono" className="absolute -left-[8%] -top-[30%] w-[50%] opacity-60" />
      <Roseton tone="mono" className="absolute -bottom-[40%] -right-[6%] w-[46%] opacity-60" />
      {/* Zona segura 1546×423 */}
      <div className="absolute left-1/2 top-1/2 flex h-[29.4%] w-[60.4%] -translate-x-1/2 -translate-y-1/2 items-center justify-between gap-[3cqw] rounded-[1cqw] border border-dashed border-profundo/30 px-[3%]">
        <div className="w-[28%]">
          <LogoFluid variant="mono-blanco" />
        </div>
        <p className="display text-right text-[3.2cqw] leading-[0.95] text-profundo">
          Cartagena
          <br />
          desde el cielo.
        </p>
      </div>
      <p className="label absolute bottom-[4%] left-1/2 -translate-x-1/2 text-[1.1cqw] text-profundo/60">Zona segura: visible en TV, escritorio y móvil</p>
    </div>
  );
}

export function WhatsAppProfile({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative overflow-hidden rounded-[32px] bg-espuma shadow-2xl shadow-abismo/20 ring-1 ring-marino/10 ${className}`}>
      <div className="relative h-[34cqw] bg-profundo">
        <VelaBands className="absolute -bottom-[30%] left-1/2 w-[92%] -translate-x-1/2" weight={0.8} />
      </div>
      <div className="relative -mt-[14cqw] flex flex-col items-center px-[7%] pb-[8%] text-center">
        <div className="grid h-[28cqw] w-[28cqw] place-items-center rounded-full bg-espuma p-[4cqw] ring-[1.2cqw] ring-espuma shadow-lg">
          <LogoFluid variant="simbolo" />
        </div>
        <p className="mt-[4cqw] text-[6cqw] font-semibold text-tinta">{site.name}</p>
        <p className="text-[3.6cqw] text-grafito">Cuenta de empresa · {site.contact.phoneDisplay}</p>
        <p className="mt-[4cqw] text-[3.8cqw] leading-snug text-tinta/80">Cartagena se ve diferente desde el cielo ☀️ Reserva tu vuelo directo con nuestro equipo.</p>
        <div className="mt-[5cqw] grid w-full grid-cols-2 gap-[3cqw] text-left text-[3.2cqw]">
          <div className="rounded-[3cqw] bg-bruma p-[4cqw]">
            <p className="text-grafito">Sitio web</p>
            <p className="font-medium text-azul">{domain}</p>
          </div>
          <div className="rounded-[3cqw] bg-bruma p-[4cqw]">
            <p className="text-grafito">Correo</p>
            <p className="truncate font-medium text-azul">{site.contact.email}</p>
          </div>
        </div>
        <div className="mt-[4cqw] flex w-full items-center justify-center gap-[2cqw] rounded-full bg-[#25D366] py-[3.4cqw] text-[3.8cqw] font-semibold text-white">
          <IconWhatsApp className="h-[5cqw] w-[5cqw]" /> Mensaje
        </div>
      </div>
    </div>
  );
}

export function GoogleBusinessCover({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[16/9] overflow-hidden rounded-[14px] bg-abismo ${className}`}>
      <div className="absolute left-[6%] top-1/2 w-[38%] -translate-y-1/2">
        <VelaWindow className="aspect-[4/4.6] w-[80%]">
          <Scene time="day" skyline="bocagrande" canopy="center" className="h-full w-full" />
        </VelaWindow>
      </div>
      <div className="absolute right-[6%] top-1/2 w-[46%] -translate-y-1/2 text-espuma">
        <div className="w-[46%]">
          <LogoFluid variant="negativo" />
        </div>
        <p className="display mt-[3cqw] text-[4.4cqw] leading-[0.95]">
          Parasail en
          <br />
          Cartagena de Indias.
        </p>
        <div className="mt-[3cqw] flex items-center gap-[1.6cqw]">
          <SunHorizon className="w-[10%]" line={false} />
          <span className="label text-[1.6cqw] text-espuma/70">Reserva directa · WhatsApp</span>
        </div>
      </div>
    </div>
  );
}
