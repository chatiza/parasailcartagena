/**
 * Señalización: tótem de punto de encuentro, señal direccional, tablero de seguridad
 * y bandera de playa. Los datos operativos no confirmados van entre corchetes.
 */
import { LogoFluid } from "@/components/brand/Logo";
import { Coordinate, Currents, Feston, SunHorizon, VelaBands } from "@/components/brand/graphics";
import { IconArrow, IconShield, IconVest, IconWhatsApp } from "@/components/ui/icons";
import { site } from "@/config/site";

export function Totem({ className = "" }: { className?: string }) {
  const place = site.location.meetingPointName ?? "[Nombre del punto]";
  return (
    <div className={`@container relative ${className}`}>
      <div className="arco-vela relative aspect-[60/170] overflow-hidden bg-profundo text-espuma shadow-2xl shadow-abismo/30">
        <VelaBands className="absolute left-1/2 top-[1.5%] w-[118%] -translate-x-1/2" />
        <div className="absolute left-1/2 top-[19%] w-[70%] -translate-x-1/2">
          <LogoFluid variant="negativo" />
        </div>
        <div className="absolute inset-x-[10%] top-[44%]">
          <SunHorizon className="w-[40%]" lineColor="rgba(255,255,255,.4)" />
          <p className="display mt-[5cqw] text-[9.4cqw] leading-[0.95]">
            Punto de
            <br />
            encuentro
          </p>
          <p className="mt-[4cqw] text-[5.4cqw] text-espuma/80">{place}</p>
        </div>
        <div className="absolute inset-x-[10%] bottom-[7%] flex items-center gap-[3cqw] rounded-full bg-sol px-[6cqw] py-[3.4cqw] text-[5cqw] font-semibold text-marino">
          <IconWhatsApp className="h-[7cqw] w-[7cqw]" /> Check-in
        </div>
      </div>
      <div className="mx-auto h-[4cqw] w-[70%] rounded-b-[2cqw] bg-[#7C8288]" />
    </div>
  );
}

export function DirectionalSign({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative ${className}`}>
      <div className="relative flex aspect-[5/1.3] items-center overflow-hidden rounded-l-[3cqw] bg-espuma shadow-xl shadow-abismo/20 [clip-path:polygon(0_0,88%_0,100%_50%,88%_100%,0_100%)]">
        <div className="h-full w-[3%] bg-gradient-vela" />
        <div className="ml-[5%] w-[22%]">
          <LogoFluid variant="positivo" />
        </div>
        <div className="ml-[6%]">
          <p className="display text-[5.6cqw] leading-none text-marino">Parasail</p>
          <p className="label mt-[1.4cqw] text-[2.2cqw] text-azul">[Distancia] · Punto de encuentro</p>
        </div>
        <IconArrow className="absolute right-[15%] h-[8cqw] w-[8cqw] text-marino" />
      </div>
    </div>
  );
}

export function SafetyBoard({ className = "" }: { className?: string }) {
  const items = [
    { k: "Chaleco salvavidas", v: "Obligatorio durante toda la experiencia." },
    { k: "Peso por vuelo", v: "[Mínimo y máximo · por confirmar]" },
    { k: "Edad mínima", v: "[Por confirmar]" },
    { k: "Condiciones del mar y viento", v: "[Política de reprogramación · por confirmar]" },
  ];
  return (
    <div className={`@container relative aspect-[4/4.6] overflow-hidden rounded-[16px] bg-espuma shadow-xl shadow-abismo/15 ring-1 ring-marino/10 ${className}`}>
      <div className="relative bg-profundo px-[7%] pb-[6%] pt-[7%] text-espuma">
        <Currents className="absolute inset-0 h-full w-full text-turquesa" lines={6} opacity={0.4} />
        <div className="relative flex items-start justify-between">
          <div>
            <Coordinate className="text-[2.6cqw] text-espuma/70">Antes de volar</Coordinate>
            <p className="display mt-[2cqw] text-[7cqw] leading-none">Vuela tranquilo.</p>
          </div>
          <div className="w-[24%]">
            <LogoFluid variant="negativo" />
          </div>
        </div>
      </div>
      <Feston color="#00456F" flip size={30} />
      <ul className="space-y-[3cqw] px-[7%] pt-[2cqw]">
        {items.map((it, i) => (
          <li key={it.k} className="flex gap-[3cqw]">
            <span className="grid h-[8cqw] w-[8cqw] shrink-0 place-items-center rounded-full bg-cielo text-marino">
              {i === 0 ? <IconVest className="h-[4.6cqw] w-[4.6cqw]" /> : <IconShield className="h-[4.6cqw] w-[4.6cqw]" />}
            </span>
            <span>
              <span className="block text-[3.6cqw] font-semibold text-marino">{it.k}</span>
              <span className="block text-[3cqw] text-tinta/70">{it.v}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="absolute inset-x-[7%] bottom-[4%] text-[2.4cqw] text-grafito">Contenido final validado por la operación y la autoridad marítima.</p>
    </div>
  );
}

export function BeachFlag({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[40/120] ${className}`}>
      <svg viewBox="0 0 40 120" className="absolute inset-0 h-full w-full" aria-hidden>
        <line x1="5" y1="4" x2="5" y2="118" stroke="#7C8288" strokeWidth="1.2" />
        <path d="M 5.6 6 C 22 4, 36 14, 36 34 C 36 60, 26 82, 5.6 92 Z" fill="#00456F" />
        <path d="M 5.6 70 C 16 66, 26 60, 31 52" stroke="#fff" strokeWidth="3.4" fill="none" />
        <path d="M 5.6 70 C 16 66, 26 60, 31 52" stroke="#9DCE3C" strokeWidth="2.2" fill="none" />
        <path d="M 5.6 78 C 18 74, 28 66, 33 56" stroke="#fff" strokeWidth="3.4" fill="none" />
        <path d="M 5.6 78 C 18 74, 28 66, 33 56" stroke="#4DB7CD" strokeWidth="2.2" fill="none" />
        <path d="M 1 118 L 9 118" stroke="#7C8288" strokeWidth="2" />
      </svg>
      <div className="absolute left-[24%] top-[9%] w-[48%] rotate-90 origin-center translate-y-[110%]">
        <LogoFluid variant="negativo" />
      </div>
    </div>
  );
}
