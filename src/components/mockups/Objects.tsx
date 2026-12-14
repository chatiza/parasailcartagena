/**
 * Mockups de objetos: botellas, stickers y embarcación.
 */
import { useId } from "react";
import { LogoFluid } from "@/components/brand/Logo";
import { Currents, FlightLines, Roseton, SunHorizon, VelaBands } from "@/components/brand/graphics";
import { site } from "@/config/site";

const uid = (s: string) => s.replace(/[^a-zA-Z0-9]/g, "");

/* ---------------------------------------------------------------- Botella */
export function Bottle({ body = "#2E3257", cap = "#F7C304", variant = "sun", className = "" }: { body?: string; cap?: string; variant?: "sun" | "bands"; className?: string }) {
  const id = "bt" + uid(useId());
  const shape = "M 46 70 C 46 52, 58 46, 60 40 L 60 28 L 100 28 L 100 40 C 102 46, 114 52, 114 70 L 114 372 C 114 384, 106 390, 96 390 L 64 390 C 54 390, 46 384, 46 372 Z";
  const light = body.toUpperCase() === "#FFFFFF" || body.toUpperCase() === "#F5F0E6";
  return (
    <div className={`@container relative aspect-[160/400] ${className}`}>
      <svg viewBox="0 0 160 400" className="absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <clipPath id={`${id}-c`}>
            <path d={shape} />
          </clipPath>
          <linearGradient id={`${id}-l`} x1="0" x2="1">
            <stop offset="0" stopColor="#000" stopOpacity=".16" />
            <stop offset=".3" stopColor="#fff" stopOpacity=".16" />
            <stop offset=".42" stopColor="#fff" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity=".18" />
          </linearGradient>
        </defs>
        <rect x="56" y="6" width="48" height="26" rx="6" fill={cap} />
        <rect x="70" y="0" width="20" height="10" rx="4" fill={cap} />
        <path d={shape} fill={body} stroke={light ? "rgba(29,29,27,.18)" : "none"} />
        <g clipPath={`url(#${id}-c)`}>
          {variant === "sun" ? (
            <>
              <rect x="0" y="300" width="160" height="100" fill="#015CA2" />
              <path d="M 52 300 A 28 28 0 0 1 108 300 Z" fill="#F7C304" />
              <line x1="0" y1="300.5" x2="160" y2="300.5" stroke="#fff" strokeWidth="2" />
            </>
          ) : (
            <>
              <path d="M -10 330 C 40 290, 120 290, 170 250" stroke="#015CA2" strokeWidth="18" fill="none" />
              <path d="M -10 352 C 40 312, 120 312, 170 272" stroke="#fff" strokeWidth="18" fill="none" />
              <path d="M -10 352 C 40 312, 120 312, 170 272" stroke="#9DCE3C" strokeWidth="12" fill="none" />
            </>
          )}
          <rect width="160" height="400" fill={`url(#${id}-l)`} />
        </g>
      </svg>
      <div className="absolute left-1/2 top-[48%] w-[150%] -translate-x-1/2 -translate-y-1/2 -rotate-90">
        <div className="mx-auto w-[30%]">
          <LogoFluid variant={light ? "positivo" : "negativo"} />
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Stickers */
export function StickerSun({ className = "" }: { className?: string }) {
  const id = "st" + uid(useId());
  return (
    <div className={`@container relative aspect-square ${className}`}>
      <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full drop-shadow-md" aria-label="Sticker: Cartagena se vive desde el cielo">
        <defs>
          <path id={`${id}-p`} d="M 100 100 m -72 0 a 72 72 0 1 1 144 0 a 72 72 0 1 1 -144 0" />
        </defs>
        <circle cx="100" cy="100" r="98" fill="#fff" />
        <circle cx="100" cy="100" r="92" fill="#2E3257" />
        <text fill="#fff" style={{ font: "600 13px var(--font-plex-mono)", letterSpacing: "0.22em" }}>
          <textPath href={`#${id}-p`} startOffset="2%">
            CARTAGENA SE VIVE DESDE EL CIELO · 10°25′N ·
          </textPath>
        </text>
        <path d="M 62 122 A 38 38 0 0 1 138 122 Z" fill="#F7C304" />
        <line x1="50" y1="122.5" x2="150" y2="122.5" stroke="#fff" strokeWidth="2" />
      </svg>
    </div>
  );
}

export function StickerRoseton({ className = "" }: { className?: string }) {
  return (
    <div className={`relative aspect-square rounded-full bg-white p-[4%] shadow-md ${className}`}>
      <Roseton className="h-full w-full" />
    </div>
  );
}

export function StickerPill({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative flex aspect-[5/2] items-center justify-center rounded-full border-[6px] border-white bg-sol shadow-md ${className}`}>
      <p className="display text-center text-[8.4cqw] leading-[0.95] text-marino">
        Quiero
        <br />
        volar.
      </p>
    </div>
  );
}

export function StickerCoord({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative flex aspect-[2/1] items-center justify-center rounded-[18px] border-[5px] border-white bg-gradient-caribe shadow-md ${className}`}>
      <p className="label text-center text-[10cqw] leading-tight text-marino">
        10°25′N
        <br />
        75°32′W
      </p>
    </div>
  );
}

export function StickerLogo({ className = "" }: { className?: string }) {
  return (
    <div className={`relative grid aspect-square place-items-center rounded-[32px] border-[6px] border-white bg-espuma shadow-md ${className}`}>
      <div className="w-[74%]">
        <LogoFluid variant="simbolo" />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Embarcación */
export function BoatSide({ className = "" }: { className?: string }) {
  const id = "bo" + uid(useId());
  const hull = "M 40 132 L 742 132 C 806 132, 860 120, 892 96 L 870 168 C 836 206, 780 226, 712 228 L 70 228 C 52 228, 40 216, 40 200 Z";
  return (
    <div className={`@container relative aspect-[900/300] ${className}`}>
      <svg viewBox="0 0 900 300" className="absolute inset-0 h-full w-full" aria-label="Embarcación con la identidad de Parasail Cartagena, vista lateral">
        <defs>
          <clipPath id={`${id}-h`}>
            <path d={hull} />
          </clipPath>
        </defs>
        {/* T-top y consola */}
        <path d="M 430 132 L 446 70 L 560 70 L 572 132" fill="none" stroke="#8E909C" strokeWidth="5" />
        <rect x="410" y="54" width="190" height="18" rx="6" fill="#2E3257" />
        <path d="M 470 132 L 478 96 L 540 96 L 548 132 Z" fill="#EEF6F8" stroke="#8E909C" strokeWidth="2" />
        <path d="M 540 96 L 560 112 L 548 132" fill="#CDE8F4" opacity=".8" />
        {/* plataforma / torre de remolque en popa */}
        <path d="M 120 132 L 140 84 L 210 84 L 228 132" fill="none" stroke="#8E909C" strokeWidth="5" />
        <rect x="132" y="76" width="88" height="10" rx="4" fill="#1D1D1B" />
        <circle cx="176" cy="70" r="9" fill="#1D1D1B" />
        <line x1="176" y1="62" x2="60" y2="-20" stroke="#8E909C" strokeWidth="2" />
        {/* barandas */}
        <path d="M 600 132 L 600 112 L 820 112 L 860 106" fill="none" stroke="#8E909C" strokeWidth="3" />
        {/* casco */}
        <path d={hull} fill="#FFFFFF" />
        <g clipPath={`url(#${id}-h)`}>
          <rect x="0" y="196" width="900" height="60" fill="#00456F" />
          <path d="M 300 240 C 480 200, 700 170, 920 84" stroke="#FFFFFF" strokeWidth="30" fill="none" />
          <path d="M 300 240 C 480 200, 700 170, 920 84" stroke="#015CA2" strokeWidth="22" fill="none" />
          <path d="M 240 252 C 450 220, 690 196, 920 116" stroke="#FFFFFF" strokeWidth="24" fill="none" />
          <path d="M 240 252 C 450 220, 690 196, 920 116" stroke="#9DCE3C" strokeWidth="16" fill="none" />
          <path d="M 40 132 L 900 132" stroke="#1D1D1B" strokeWidth="6" />
        </g>
        <path d={hull} fill="none" stroke="rgba(29,29,27,.25)" strokeWidth="2" />
        {/* agua */}
        <path d="M 0 236 C 150 226, 300 246, 450 236 S 750 226, 900 236 L 900 300 L 0 300 Z" fill="#4DB7CD" opacity=".35" />
        <path d="M 0 250 C 150 240, 300 260, 450 250 S 750 240, 900 250" stroke="#fff" strokeWidth="2" fill="none" opacity=".7" />
      </svg>
      <div className="absolute left-[34%] top-[44.6%] w-[11%]">
        <LogoFluid variant="positivo" />
      </div>
      <p className="label absolute left-[9%] top-[50%] text-[1.2cqw] text-marino">{site.url.replace("https://", "")}</p>
      <p className="label absolute left-[9%] top-[56%] text-[1cqw] text-grafito">[Matrícula Dimar]</p>
    </div>
  );
}

export function BoatTop({ className = "" }: { className?: string }) {
  return (
    <div className={`@container relative aspect-[900/300] overflow-hidden rounded-[14px] bg-turquesa/30 ${className}`}>
      <Currents className="absolute inset-0 h-full w-full text-espuma" lines={8} opacity={0.6} />
      <svg viewBox="0 0 900 300" className="absolute inset-0 h-full w-full" aria-label="Embarcación vista cenital">
        <path d="M 120 90 L 640 90 C 760 90, 840 130, 860 150 C 840 170, 760 210, 640 210 L 120 210 C 104 210, 96 200, 96 186 L 96 114 C 96 100, 104 90, 120 90 Z" fill="#fff" />
        <path d="M 640 90 C 760 90, 840 130, 860 150 C 840 170, 760 210, 640 210 Z" fill="#2E3257" />
        <rect x="420" y="112" width="110" height="76" rx="12" fill="#2E3257" />
        <rect x="150" y="110" width="120" height="80" rx="14" fill="#EEF6F8" stroke="#8E909C" />
        <circle cx="210" cy="150" r="18" fill="#1D1D1B" />
      </svg>
      <div className="absolute left-[70%] top-[50%] w-[10%] -translate-y-1/2">
        <SunHorizon className="w-full" line={false} />
      </div>
      <div className="absolute left-[34%] top-[40%] w-[10%]">
        <FlightLines className="h-auto w-full" color="#2E3257" dot="#2E3257" count={5} />
      </div>
    </div>
  );
}

export { VelaBands };
