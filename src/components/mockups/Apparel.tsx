/**
 * Mockups de textiles: camisetas, polo, gorra, chaleco y toallas.
 * Siluetas vectoriales planas (estilo ficha técnica) + gráficos reales del sistema.
 * El logo se toma siempre de los archivos oficiales (LogoFluid).
 */
import { useId, type ReactNode } from "react";
import { LogoFluid } from "@/components/brand/Logo";
import { Coordinate, Feston, Roseton, SunHorizon, VelaBands } from "@/components/brand/graphics";
import { cityCoordinates } from "@/config/site";

const uid = (s: string) => s.replace(/[^a-zA-Z0-9]/g, "");

/* ---------------------------------------------------------------- Camiseta / Polo */
export function Tee({
  color = "#2E3257",
  view = "front",
  polo = false,
  sleeveBand = false,
  children,
  className = "",
}: {
  color?: string;
  view?: "front" | "back";
  polo?: boolean;
  sleeveBand?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const id = "tee" + uid(useId());
  const neck = view === "front" ? "C 168 62, 232 62, 262 22" : "C 175 38, 225 38, 262 22";
  const body = `M 138 22 ${neck} L 342 52 L 396 152 L 334 180 L 318 152 L 318 432 L 82 432 L 82 152 L 66 180 L 4 152 L 58 52 Z`;
  const light = ["#FFFFFF", "#F5F0E6", "#EEF6F8", "#CDE8F4", "#F7C304", "#9DCE3C"].includes(color.toUpperCase());
  const seam = light ? "rgba(29,29,27,.14)" : "rgba(255,255,255,.16)";
  return (
    <div className={`@container relative aspect-[400/440] w-full ${className}`}>
      <svg viewBox="0 0 400 440" className="absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <clipPath id={`${id}-c`}>
            <path d={body} />
          </clipPath>
          <linearGradient id={`${id}-s`} x1="0" x2="1">
            <stop offset="0" stopColor="#000" stopOpacity=".10" />
            <stop offset=".22" stopColor="#000" stopOpacity="0" />
            <stop offset=".78" stopColor="#000" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity=".10" />
          </linearGradient>
        </defs>
        <path d={body} fill={color} stroke={light ? "rgba(29,29,27,.18)" : "none"} strokeWidth="1.5" />
        <g clipPath={`url(#${id}-c)`}>
          <rect width="400" height="440" fill={`url(#${id}-s)`} />
          {sleeveBand && (
            <>
              <path d="M 50 150 L 100 128" stroke="#fff" strokeWidth="14" />
              <path d="M 50 150 L 100 128" stroke="#9DCE3C" strokeWidth="9" />
              <path d="M 350 150 L 300 128" stroke="#fff" strokeWidth="14" />
              <path d="M 350 150 L 300 128" stroke="#4DB7CD" strokeWidth="9" />
            </>
          )}
        </g>
        <path d="M 82 152 L 82 432 M 318 152 L 318 432" stroke={seam} strokeWidth="1.2" fill="none" />
        <path d="M 58 52 L 100 150 M 342 52 L 300 150" stroke={seam} strokeWidth="1.2" fill="none" />
        {polo ? (
          <>
            <path d="M 138 22 C 150 44, 170 70, 200 78 C 230 70, 250 44, 262 22 L 246 18 C 236 40, 222 56, 200 60 C 178 56, 164 40, 154 18 Z" fill={light ? "#2E3257" : "#FFFFFF"} opacity=".95" />
            {view === "front" && (
              <>
                <path d="M 192 78 L 192 132 L 208 132 L 208 78" fill="none" stroke={seam} strokeWidth="1.5" />
                <circle cx="200" cy="96" r="2.6" fill={seam} />
                <circle cx="200" cy="116" r="2.6" fill={seam} />
              </>
            )}
          </>
        ) : (
          <path d={`M 138 22 ${neck}`} fill="none" stroke={light ? "rgba(29,29,27,.25)" : "rgba(255,255,255,.35)"} strokeWidth="7" />
        )}
      </svg>
      <div className="absolute inset-0">{children}</div>
    </div>
  );
}

/** Posiciones de estampado sobre la camiseta (en % del lienzo 400×440) */
export function PrintArea({ area, children }: { area: "chest-left" | "chest-center" | "back" | "back-top" | "back-yoke"; children: ReactNode }) {
  const pos: Record<string, string> = {
    "chest-left": "left-[59%] top-[24%] w-[17%]",
    "chest-center": "left-[29%] top-[24%] w-[42%]",
    back: "left-[27%] top-[26%] w-[46%]",
    "back-top": "left-[30%] top-[14%] w-[40%]",
    "back-yoke": "left-[38%] top-[11%] w-[24%]",
  };
  return <div className={`absolute ${pos[area]}`}>{children}</div>;
}

/* ---------------------------------------------------------------- Gorra */
export function Cap({ crown = "#2E3257", brim = "#2E3257", underBrim = "#9DCE3C", children, className = "" }: { crown?: string; brim?: string; underBrim?: string; children?: ReactNode; className?: string }) {
  const light = ["#FFFFFF", "#F5F0E6"].includes(crown.toUpperCase());
  const seam = light ? "rgba(29,29,27,.16)" : "rgba(255,255,255,.18)";
  return (
    <div className={`@container relative aspect-[320/230] w-full ${className}`}>
      <svg viewBox="0 0 320 230" className="absolute inset-0 h-full w-full" aria-hidden>
        <path d="M 34 150 C 30 62, 100 22, 160 22 C 220 22, 290 62, 286 150 Z" fill={crown} stroke={light ? "rgba(29,29,27,.18)" : "none"} />
        <path d="M 160 22 L 160 150 M 160 22 C 118 40, 96 92, 92 150 M 160 22 C 202 40, 224 92, 228 150" stroke={seam} strokeWidth="1.4" fill="none" />
        <circle cx="160" cy="22" r="6" fill={crown} stroke={seam} strokeWidth="1.5" />
        {[60, 260].map((x) => (
          <circle key={x} cx={x} cy={70} r="3" fill={seam} />
        ))}
        <path d="M 24 150 C 70 136, 250 136, 296 150 C 300 176, 250 204, 160 206 C 70 204, 20 176, 24 150 Z" fill={underBrim} />
        <path d="M 24 150 C 70 136, 250 136, 296 150 C 290 166, 240 186, 160 188 C 80 186, 30 166, 24 150 Z" fill={brim} />
        <path d="M 40 156 C 90 176, 230 176, 280 156" stroke={seam} strokeWidth="1.2" strokeDasharray="3 4" fill="none" />
      </svg>
      <div className="absolute left-[30%] top-[38%] w-[40%]">{children}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- Chaleco salvavidas */
export function Vest({ view = "front", className = "", children }: { view?: "front" | "back"; className?: string; children?: ReactNode }) {
  const body =
    view === "front"
      ? "M 112 14 C 124 84, 176 84, 188 14 L 238 30 C 234 82, 246 110, 272 126 L 264 340 L 36 340 L 28 126 C 54 110, 66 82, 62 30 Z"
      : "M 112 14 C 124 40, 176 40, 188 14 L 238 30 C 234 82, 246 110, 272 126 L 264 340 L 36 340 L 28 126 C 54 110, 66 82, 62 30 Z";
  return (
    <div className={`@container relative aspect-[300/360] ${className}`}>
      <svg viewBox="0 0 300 360" className="absolute inset-0 h-full w-full" aria-hidden>
        <path d={body} fill="#F7C304" />
        <path d={body} fill="none" stroke="#2E3257" strokeWidth="5" />
        {/* cintas retrorreflectivas */}
        <rect x="40" y="150" width={view === "front" ? 92 : 220} height="16" fill="#D9DEE3" />
        {view === "front" && <rect x="168" y="150" width="92" height="16" fill="#D9DEE3" />}
        {view === "front" && <path d="M 150 80 L 150 340" stroke="#2E3257" strokeWidth="5" />}
        {/* correas y hebillas */}
        {[236, 296].map((y) => (
          <g key={y}>
            <rect x="32" y={y} width="236" height="14" fill="#2E3257" />
            {view === "front" && <rect x="134" y={y - 5} width="32" height="24" rx="5" fill="#1D1D1B" />}
          </g>
        ))}
      </svg>
      <div className="absolute inset-0">{children}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- Toallas */
export function TowelRoseton({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[5/8] overflow-hidden rounded-[14px] bg-profundo shadow-xl shadow-marino/20 ${className}`}>
      <div className="absolute inset-x-0 top-0">
        <div className="h-[3cqw] bg-lima" />
        <Feston color="#9DCE3C" flip size={36} />
      </div>
      <Roseton className="absolute left-1/2 top-[40%] w-[82%] -translate-x-1/2 -translate-y-1/2" />
      <div className="absolute bottom-[12%] left-1/2 w-[46%] -translate-x-1/2">
        <LogoFluid variant="negativo" />
      </div>
      <div className="absolute inset-x-0 bottom-0">
        <Feston color="#4DB7CD" size={36} />
        <div className="h-[3cqw] bg-turquesa" />
      </div>
    </div>
  );
}

export function TowelStripes({ className = "" }: { className?: string }) {
  const stripes = ["#2E3257", "#015CA2", "#4DB7CD", "#6FC2A9", "#9DCE3C", "#FFFFFF", "#9DCE3C", "#6FC2A9", "#4DB7CD", "#015CA2", "#2E3257"];
  return (
    <div className={`@container relative aspect-[5/8] overflow-hidden rounded-[14px] shadow-xl shadow-marino/20 ${className}`}>
      <div className="absolute inset-0 flex">
        {stripes.map((c, i) => (
          <div key={i} className="h-full flex-1 border-x-[0.5cqw] border-white" style={{ background: c }} />
        ))}
      </div>
      <div className="absolute bottom-[8%] left-1/2 w-[52%] -translate-x-1/2 rounded-[1.5cqw] bg-profundo px-[5%] py-[4%]">
        <LogoFluid variant="negativo" />
      </div>
      <div className="absolute inset-x-0 top-0 h-[2cqw] bg-white" />
    </div>
  );
}

/* ---------------------------------------------------------------- Composiciones listas */
export function TeeCrewFront() {
  return (
    <Tee color="#00456F" sleeveBand>
      <PrintArea area="chest-left">
        <LogoFluid variant="negativo" />
      </PrintArea>
    </Tee>
  );
}

export function TeeCrewBack() {
  return (
    <Tee color="#00456F" view="back" sleeveBand>
      <PrintArea area="back-yoke">
        <LogoFluid variant="negativo" />
      </PrintArea>
      <div className="absolute left-[24%] top-[34%] w-[52%] text-center text-espuma">
        <VelaBands className="mx-auto w-full" weight={1.1} />
        <p className="display mt-[2cqw] text-[5.4cqw] leading-none">Tripulación</p>
        <p className="label mt-[2cqw] text-[2.2cqw] text-espuma/70">{cityCoordinates}</p>
      </div>
    </Tee>
  );
}

export function PoloFront() {
  return (
    <Tee color="#FFFFFF" polo>
      <PrintArea area="chest-left">
        <LogoFluid variant="positivo" />
      </PrintArea>
    </Tee>
  );
}

export function TeeClaim() {
  return (
    <Tee color="#F5F0E6">
      <div className="absolute left-[24%] top-[25%] w-[52%] text-marino">
        <SunHorizon className="w-[34%]" lineColor="#2E3257" />
        <p className="display mt-[2cqw] text-[5.2cqw] leading-[0.95]">
          Cartagena
          <br />
          se ve diferente
          <br />
          desde el cielo.
        </p>
        <div className="mt-[3cqw] w-[40%]">
          <LogoFluid variant="positivo" />
        </div>
      </div>
    </Tee>
  );
}

export function TeeRoseton() {
  return (
    <Tee color="#FFFFFF">
      <div className="absolute left-[33%] top-[23%] w-[34%]">
        <Roseton className="w-full" />
        <div className="mt-[2cqw] flex justify-center whitespace-nowrap">
          <Coordinate className="text-[1.7cqw] text-marino" sun={false}>
            Cartagena · desde el cielo
          </Coordinate>
        </div>
      </div>
    </Tee>
  );
}

export function VestFront() {
  return (
    <Vest>
      <div className="absolute left-[60%] top-[29%] w-[24%]">
        <LogoFluid variant="mono-negro" />
      </div>
    </Vest>
  );
}

export function VestBack() {
  return (
    <Vest view="back">
      <div className="absolute left-[24%] top-[11%] w-[52%] text-center">
        <LogoFluid variant="mono-negro" />
      </div>
      <p className="absolute inset-x-0 top-[49%] text-center font-display text-[13cqw] font-black leading-none text-marino [font-stretch:125%]">00</p>
    </Vest>
  );
}

export function CapNavy() {
  return (
    <Cap crown="#00456F" brim="#00456F" underBrim="#9DCE3C">
      <LogoFluid variant="negativo" />
    </Cap>
  );
}

export function CapSun() {
  return (
    <Cap crown="#F5F0E6" brim="#2E3257" underBrim="#4DB7CD">
      <div className="mx-auto w-[56%]">
        <SunHorizon className="w-full" lineColor="#2E3257" />
      </div>
    </Cap>
  );
}
