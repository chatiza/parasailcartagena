/**
 * Mockups de papelería y material publicitario.
 * Solo datos confirmados (teléfono, correo, dominio). Lo pendiente va entre corchetes.
 */
import { LogoFluid } from "@/components/brand/Logo";
import { Coordinate, FlightLines, Roseton, SunDot, SunHorizon, VelaBands, VelaWindow } from "@/components/brand/graphics";
import { Scene } from "@/components/media/Scene";
import { IconMail, IconPhone, IconWhatsApp } from "@/components/ui/icons";
import { cityCoordinates, site } from "@/config/site";
import { momentos } from "@/config/content";

const domain = site.url.replace("https://", "");

/* ---------------------------------------------------------------- Tarjetas */
export function CardFront({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[85/55] overflow-hidden rounded-[16px] bg-profundo shadow-xl shadow-abismo/30 ${className}`}>
      <VelaBands variant="corner" className="absolute -bottom-[6%] -right-[6%] w-[52%]" />
      <div className="absolute left-[8%] top-[14%] w-[40%]">
        <LogoFluid variant="negativo" />
      </div>
      <Coordinate className="absolute bottom-[10%] left-[8%] text-[2.6cqw] text-espuma/70">{cityCoordinates}</Coordinate>
    </div>
  );
}

export function CardBack({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[85/55] overflow-hidden rounded-[16px] bg-espuma shadow-xl shadow-abismo/15 ring-1 ring-marino/10 ${className}`}>
      <div className="absolute inset-y-0 left-0 w-[2.2%] bg-gradient-vela" />
      <div className="absolute left-[9%] top-[12%]">
        <p className="font-display text-[5.6cqw] font-bold leading-none text-marino [font-stretch:115%]">Nombre Apellido</p>
        <p className="label mt-[1.6cqw] text-[2.4cqw] text-azul">[Cargo]</p>
      </div>
      <ul className="absolute bottom-[12%] left-[9%] space-y-[1.4cqw] text-[3cqw] text-tinta">
        <li className="flex items-center gap-[1.6cqw]">
          <IconPhone size={14} className="h-[3.4cqw] w-[3.4cqw] text-azul" /> {site.contact.phoneDisplay}
        </li>
        <li className="flex items-center gap-[1.6cqw]">
          <IconMail size={14} className="h-[3.4cqw] w-[3.4cqw] text-azul" /> {site.contact.email}
        </li>
        <li className="flex items-center gap-[1.6cqw]">
          <SunDot size={14} className="w-[3.4cqw]" /> {domain}
        </li>
      </ul>
      <div className="absolute bottom-[12%] right-[7%] grid aspect-square w-[22%] place-items-center rounded-[1.6cqw] border-[0.4cqw] border-dashed border-marino/40 text-center">
        <div>
          <IconWhatsApp className="mx-auto h-[6cqw] w-[6cqw] text-marino" />
          <p className="label mt-[1cqw] text-[1.8cqw] text-marino">QR WhatsApp</p>
        </div>
      </div>
      <div className="absolute right-[7%] top-[12%] w-[16%]">
        <LogoFluid variant="simbolo" />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Afiche A3 */
export function Poster({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[297/420] overflow-hidden rounded-[8px] bg-profundo text-espuma shadow-2xl shadow-abismo/30 ${className}`}>
      <div className="absolute left-1/2 top-[7%] w-[64%] -translate-x-1/2">
        <VelaWindow className="aspect-[4/4.4] w-full">
          <Scene time="golden" skyline="both" canopy="center" className="h-full w-full" />
        </VelaWindow>
      </div>
      <div className="absolute inset-x-[9%] top-[55%]">
        <p className="display text-[6.6cqw] leading-[0.96]">
          Cartagena
          <br />
          se ve diferente
          <br />
          <span className="text-gradient-caribe">desde el cielo.</span>
        </p>
      </div>
      <div className="absolute inset-x-[9%] bottom-[6%] flex items-end justify-between gap-[4cqw]">
        <div>
          <p className="label text-[2.4cqw] text-sol">Reserva por WhatsApp</p>
          <p className="mt-[1cqw] font-display text-[5cqw] font-bold [font-stretch:115%]">{site.contact.phoneDisplay}</p>
          <p className="mt-[0.6cqw] text-[2.6cqw] text-espuma/70">{domain}</p>
        </div>
        <div className="w-[30%]">
          <LogoFluid variant="negativo" />
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Volante (reverso: 5 momentos) */
export function FlyerBack({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[148/210] overflow-hidden rounded-[8px] bg-arena shadow-2xl shadow-abismo/20 ${className}`}>
      <div className="absolute inset-x-[9%] top-[7%]">
        <Coordinate className="text-[2.8cqw] text-azul">Cómo se vive</Coordinate>
        <p className="display mt-[2cqw] text-[7cqw] leading-[0.95] text-marino">Cinco momentos.</p>
      </div>
      <ol className="absolute inset-x-[9%] top-[24%] space-y-[2.2cqw]">
        {momentos.map((m) => (
          <li key={m.n} className="grid grid-cols-[9cqw_1fr] items-baseline gap-[2cqw] border-t border-marino/15 pt-[2cqw]">
            <span className="font-mono text-[3cqw] text-azul">{m.n}</span>
            <span>
              <span className="block font-display text-[3.8cqw] font-bold leading-tight text-marino [font-stretch:115%]">{m.title}</span>
              <span className="mt-[0.6cqw] block text-[2.45cqw] leading-snug text-tinta/70">{m.text}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="absolute bottom-[4.5%] left-[9%] w-[22%]">
        <LogoFluid variant="positivo" />
      </div>
      <div className="absolute bottom-[6%] right-[9%] flex items-center gap-[1.6cqw] rounded-full bg-sol px-[3.4cqw] py-[1.8cqw] text-[2.8cqw] font-semibold text-marino">
        <IconWhatsApp className="h-[3.6cqw] w-[3.6cqw]" /> {site.contact.phoneDisplay}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Pendón / roll-up 85×200 */
export function RollUp({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative ${className}`}>
      <div className="relative aspect-[85/200] overflow-hidden rounded-t-[1.4cqw] bg-gradient-brisa">
        <div className="absolute left-1/2 top-[6%] w-[64%] -translate-x-1/2">
          <LogoFluid variant="mono-blanco" />
        </div>
        <Roseton className="absolute left-1/2 top-[44%] w-[110%] -translate-x-1/2 -translate-y-1/2 opacity-90" />
        <div className="absolute inset-x-[8%] bottom-[14%] text-center text-profundo">
          <p className="display text-[11cqw] leading-[0.95]">
            Quiero
            <br />
            volar.
          </p>
          <p className="mt-[3cqw] text-[4.4cqw] font-semibold">WhatsApp {site.contact.phoneDisplay}</p>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-[7%] bg-profundo" />
        <p className="label absolute inset-x-0 bottom-[2.2%] text-center text-[3.4cqw] text-espuma">{domain}</p>
      </div>
      <div className="mx-auto h-[1.6cqw] w-[104%] -translate-x-[2%] rounded-full bg-[#9AA0A6]" />
      <div className="mx-auto flex w-[70%] justify-between">
        <span className="block h-[2cqw] w-[6%] bg-[#7C8288]" />
        <span className="block h-[2cqw] w-[6%] bg-[#7C8288]" />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Voucher / pase de abordar */
export function BoardingPass({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative grid aspect-[21/8] grid-cols-[1fr_30%] overflow-hidden rounded-[16px] bg-espuma shadow-xl shadow-abismo/15 ring-1 ring-marino/10 ${className}`}>
      <div className="relative p-[4%]">
        <div className="w-[26%]">
          <LogoFluid variant="positivo" />
        </div>
        <p className="label mt-[3cqw] text-[1.6cqw] text-azul">Pase de vuelo</p>
        <div className="mt-[1cqw] grid grid-cols-3 gap-[2cqw] text-marino">
          {[
            ["Pasajeros", "[N.º]"],
            ["Fecha", "[dd/mm]"],
            ["Hora", "[00:00]"],
          ].map(([k, v]) => (
            <div key={k}>
              <p className="label text-[1.3cqw] text-grafito">{k}</p>
              <p className="font-display text-[3cqw] font-bold [font-stretch:115%]">{v}</p>
            </div>
          ))}
        </div>
        <FlightLines className="absolute bottom-[8%] right-[6%] w-[12%]" color="#B4B4B4" dot="#B4B4B4" count={5} />
      </div>
      <div className="relative border-l-[0.4cqw] border-dashed border-marino/20 bg-profundo p-[8%] text-espuma">
        <SunHorizon className="w-[60%]" lineColor="rgba(255,255,255,.5)" />
        <p className="label mt-[3cqw] text-[1.4cqw] text-espuma/70">Punto de encuentro</p>
        <p className="text-[2cqw] font-semibold">[Por confirmar]</p>
        <p className="label mt-[2cqw] text-[1.4cqw] text-espuma/70">Código</p>
        <p className="font-mono text-[2.4cqw]">PC-0000</p>
      </div>
    </div>
  );
}
