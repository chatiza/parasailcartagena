/**
 * PARASAIL CARTAGENA — Sistema de elementos gráficos
 * ------------------------------------------------------------
 * Todos los recursos derivan del símbolo oficial y del parasail real:
 *
 *  01 BANDAS DE VELA   — arcos concéntricos marino / lima→turquesa con filete
 *                        blanco (el arco del símbolo + los anillos del parasail).
 *  02 SOL HORIZONTE    — el medio sol amarillo apoyado en la línea del mar.
 *  03 LÍNEAS DE VUELO  — los cabos del símbolo que convergen en un punto: el tripulante.
 *  04 ROSETÓN          — el parasail visto desde abajo: centro marino, gajos, festón.
 *  05 FESTÓN           — el borde ondulado del parasail. Ritmo para bordes y cintas.
 *  06 CORRIENTES       — curvas de viento y estela. Fondos y transiciones.
 *  07 VENTANA DE VELA  — máscara en arco para fotos (cúpula del parasail = arco colonial).
 *  08 COORDENADA       — etiqueta técnica en mono: la voz de instrumento de vuelo.
 */

import { useId, type CSSProperties, type ReactNode } from "react";

const hashId = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
};

type Common = { className?: string; style?: CSSProperties; title?: string };

const a11y = (title?: string) =>
  title ? { role: "img" as const, "aria-label": title } : { "aria-hidden": true as const };

/* -------------------------------------------------------------
   01 · BANDAS DE VELA
   ------------------------------------------------------------- */
export function VelaBands({
  className,
  style,
  title,
  variant = "arc",
  weight = 1,
  tone = "color",
}: Common & { variant?: "arc" | "corner" | "rise"; weight?: number; tone?: "color" | "white" | "navy" }) {
  const id = "vb" + hashId(variant + weight + tone) + useId().replace(/[^a-zA-Z0-9]/g, "");
  const w = 34 * weight;
  const gap = 7 * weight;
  const outer = tone === "white" ? "#fff" : tone === "navy" ? "#1B3A8C" : "#0B5EAF";
  const inner = tone === "color" ? `url(#${id}-g)` : tone === "white" ? "rgba(255,255,255,.55)" : "#1B3A8C";
  const filete = tone === "white" ? "transparent" : "#fff";

  if (variant === "corner") {
    // cuarto de arco para esquinas de foto / portadas
    const r1 = 300, r2 = r1 - w - gap;
    return (
      <svg viewBox="0 0 320 320" className={className} style={style} {...a11y(title)}>
        <defs>
          <linearGradient id={`${id}-g`} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#8DC63F" />
            <stop offset=".45" stopColor="#5EC7A5" />
            <stop offset="1" stopColor="#36B5D2" />
          </linearGradient>
        </defs>
        <path d={`M ${320 - r1} 320 A ${r1} ${r1} 0 0 1 320 ${320 - r1}`} fill="none" stroke={outer} strokeWidth={w} strokeLinecap="round" />
        <path d={`M ${320 - r1 + w / 2 + gap / 2} 320 A ${r1 - w / 2 - gap / 2} ${r1 - w / 2 - gap / 2} 0 0 1 320 ${320 - r1 + w / 2 + gap / 2}`} fill="none" stroke={filete} strokeWidth={gap * 0.6} />
        <path d={`M ${320 - r2} 320 A ${r2} ${r2} 0 0 1 320 ${320 - r2}`} fill="none" stroke={inner} strokeWidth={w} strokeLinecap="round" />
      </svg>
    );
  }

  if (variant === "rise") {
    // banda que sube como la trayectoria de despegue
    return (
      <svg viewBox="0 0 1200 300" preserveAspectRatio="none" className={className} style={style} {...a11y(title)}>
        <defs>
          <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8DC63F" />
            <stop offset=".5" stopColor="#5EC7A5" />
            <stop offset="1" stopColor="#36B5D2" />
          </linearGradient>
        </defs>
        <path d="M -20 300 C 300 300, 600 220, 1220 30" fill="none" stroke={outer} strokeWidth={w} />
        <path d={`M -20 ${300 - w - gap} C 300 ${300 - w - gap}, 600 ${220 - w - gap}, 1220 ${30 - w - gap}`} fill="none" stroke={inner} strokeWidth={w} />
      </svg>
    );
  }

  // arc — semicírculo completo (cúpula)
  const R = 280;
  const r2 = R - w - gap;
  return (
    <svg viewBox="0 0 600 320" className={className} style={style} {...a11y(title)}>
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8DC63F" />
          <stop offset=".3" stopColor="#8DC63F" />
          <stop offset=".55" stopColor="#5EC7A5" />
          <stop offset="1" stopColor="#36B5D2" />
        </linearGradient>
      </defs>
      <path d={`M ${300 - R} 310 A ${R} ${R} 0 0 1 ${300 + R} 310`} fill="none" stroke={outer} strokeWidth={w} />
      <path d={`M ${300 - R + w / 2 + gap / 2} 310 A ${R - w / 2 - gap / 2} ${R - w / 2 - gap / 2} 0 0 1 ${300 + R - w / 2 - gap / 2} 310`} fill="none" stroke={filete} strokeWidth={gap * 0.7} />
      <path d={`M ${300 - r2} 310 A ${r2} ${r2} 0 0 1 ${300 + r2} 310`} fill="none" stroke={inner} strokeWidth={w} />
    </svg>
  );
}

/* -------------------------------------------------------------
   02 · SOL HORIZONTE
   ------------------------------------------------------------- */
export function SunHorizon({
  className,
  style,
  title,
  line = true,
  lineColor = "currentColor",
  rings = false,
}: Common & { line?: boolean; lineColor?: string; rings?: boolean }) {
  return (
    <svg viewBox="0 0 200 104" className={className} style={style} {...a11y(title)}>
      {rings &&
        [74, 88].map((r, i) => (
          <path key={r} d={`M ${100 - r} 100 A ${r} ${r} 0 0 1 ${100 + r} 100`} fill="none" stroke="#F8C20E" strokeOpacity={0.45 - i * 0.2} strokeWidth="2" />
        ))}
      <path d="M 40 100 A 60 60 0 0 1 160 100 Z" fill="#F8C20E" />
      {line && <line x1="0" y1="100.5" x2="200" y2="100.5" stroke={lineColor} strokeWidth="1.5" />}
    </svg>
  );
}

/** Marcador mínimo (bullet) — medio sol */
export function SunDot({ className, size = 14 }: { className?: string; size?: number }) {
  return (
    <svg viewBox="0 0 20 11" width={size} height={size * 0.55} className={className} aria-hidden>
      <path d="M 0 10.5 A 10 10 0 0 1 20 10.5 Z" fill="#F8C20E" />
    </svg>
  );
}

/* -------------------------------------------------------------
   03 · LÍNEAS DE VUELO
   ------------------------------------------------------------- */
export function FlightLines({
  className,
  style,
  title,
  count = 5,
  color = "#8B98A6",
  dot = "#8B98A6",
  spread = 1,
}: Common & { count?: number; color?: string; dot?: string; spread?: number }) {
  const lines = Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const x = 100 + (t - 0.5) * 180 * spread;
    const y = 10 + Math.abs(t - 0.5) * 50;
    return { x, y };
  });
  return (
    <svg viewBox="0 0 200 200" className={className} style={style} {...a11y(title)}>
      {lines.map((p, i) => (
        <line key={i} x1={p.x} y1={p.y} x2="100" y2="176" stroke={color} strokeWidth="1.25" strokeLinecap="round" />
      ))}
      <circle cx="100" cy="184" r="9" fill={dot} />
    </svg>
  );
}

/* -------------------------------------------------------------
   04 · ROSETÓN (parasail desde abajo)
   ------------------------------------------------------------- */
const polar = (r: number, a: number) => [r * Math.cos(a), r * Math.sin(a)] as const;

function sector(r1: number, r2: number, a1: number, a2: number) {
  const [x1, y1] = polar(r2, a1);
  const [x2, y2] = polar(r2, a2);
  const [x3, y3] = polar(r1, a2);
  const [x4, y4] = polar(r1, a1);
  return `M ${x1} ${y1} A ${r2} ${r2} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${r1} ${r1} 0 0 0 ${x4} ${y4} Z`;
}

function scallop(r1: number, r2: number, a1: number, a2: number) {
  const [x1, y1] = polar(r1, a1);
  const [x2, y2] = polar(r1, a2);
  const am = (a1 + a2) / 2;
  const [cx1, cy1] = polar(r2 * 1.04, a1 + (am - a1) * 0.2);
  const [cx2, cy2] = polar(r2 * 1.04, a2 - (a2 - am) * 0.2);
  return `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2} Z`;
}

export function Roseton({
  className,
  style,
  title,
  segments = 16,
  tone = "color",
  spin = false,
}: Common & { segments?: number; tone?: "color" | "mono" | "line"; spin?: boolean }) {
  const palette =
    tone === "color"
      ? ["#8DC63F", "#5EC7A5", "#36B5D2", "#0B5EAF"]
      : tone === "mono"
        ? ["#ffffff22", "#ffffff14", "#ffffff22", "#ffffff0c"]
        : ["none", "none", "none", "none"];
  const stroke = tone === "line" ? "currentColor" : "#fff";
  const step = (Math.PI * 2) / segments;
  const center = tone === "color" ? "#1B3A8C" : tone === "mono" ? "#ffffff10" : "none";
  return (
    <svg viewBox="-100 -100 200 200" className={className} style={style} {...a11y(title)}>
      <g style={spin ? { transformOrigin: "0 0", animation: "spin 120s linear infinite" } : undefined}>
        {/* festón exterior */}
        {Array.from({ length: segments }, (_, i) => (
          <path key={`s${i}`} d={scallop(78, 96, i * step, (i + 1) * step)} fill={palette[(i + 2) % 4]} stroke={stroke} strokeWidth={tone === "line" ? 0.6 : 1.2} />
        ))}
        {/* anillo de gajos */}
        {Array.from({ length: segments }, (_, i) => (
          <path key={`g${i}`} d={sector(46, 78, i * step, (i + 1) * step)} fill={palette[i % 4]} stroke={stroke} strokeWidth={tone === "line" ? 0.6 : 1.2} />
        ))}
        {/* filete + centro */}
        <circle r="46" fill={center} stroke={stroke} strokeWidth={tone === "line" ? 0.6 : 2.4} />
        <circle r="14" fill="none" stroke={stroke} strokeOpacity=".7" strokeWidth={tone === "line" ? 0.6 : 1} />
        {Array.from({ length: segments }, (_, i) => {
          const [x, y] = polar(46, i * step);
          const [x2, y2] = polar(14, i * step);
          return <line key={`l${i}`} x1={x2} y1={y2} x2={x} y2={y} stroke={stroke} strokeOpacity=".55" strokeWidth={tone === "line" ? 0.5 : 0.8} />;
        })}
      </g>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){g{animation:none!important}}`}</style>
    </svg>
  );
}

/* -------------------------------------------------------------
   05 · FESTÓN (cinta de borde)
   ------------------------------------------------------------- */
export function Feston({
  className,
  style,
  color = "#1B3A8C",
  flip = false,
  size = 48,
}: Common & { color?: string; flip?: boolean; size?: number }) {
  const id = "fe" + hashId(color + flip + size) + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg className={className} style={{ display: "block", width: "100%", height: size / 2, ...style }} aria-hidden>
      <defs>
        <pattern id={id} width={size} height={size / 2} patternUnits="userSpaceOnUse">
          <path d={flip ? `M0 0 Q ${size / 2} ${size * 0.62} ${size} 0 Z` : `M0 ${size / 2} Q ${size / 2} ${-size * 0.12} ${size} ${size / 2} Z`} fill={color} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

/* -------------------------------------------------------------
   06 · CORRIENTES (viento y estela)
   ------------------------------------------------------------- */
export function Currents({
  className,
  style,
  color = "currentColor",
  lines = 7,
  opacity = 0.35,
}: Common & { color?: string; lines?: number; opacity?: number }) {
  return (
    <svg viewBox="0 0 1200 400" preserveAspectRatio="none" className={className} style={style} aria-hidden>
      {Array.from({ length: lines }, (_, i) => {
        const y = 40 + i * (320 / lines);
        const amp = 26 + i * 4;
        return (
          <path
            key={i}
            d={`M -10 ${y} C 200 ${y - amp}, 400 ${y + amp}, 600 ${y} S 1000 ${y - amp}, 1210 ${y}`}
            fill="none"
            stroke={color}
            strokeOpacity={opacity * (1 - i / (lines * 1.6))}
            strokeWidth="1.4"
          />
        );
      })}
    </svg>
  );
}

/* -------------------------------------------------------------
   07 · VENTANA DE VELA (máscara en arco con bandas)
   ------------------------------------------------------------- */
export function VelaWindow({
  children,
  className = "",
  bands = true,
  shape = "arch",
}: {
  children: ReactNode;
  className?: string;
  bands?: boolean;
  shape?: "arch" | "dome";
}) {
  return (
    <div className={`relative ${className}`}>
      {bands && (
        // Las bandas se centran exactamente sobre el semicírculo de la ventana (radio foto = 215 u.)
        <div
          className="pointer-events-none absolute z-0 aspect-[600/320]"
          style={{ left: "-19.77%", width: "139.53%", top: 0, transform: "translateY(-29.68%)" }}
        >
          <VelaBands className="h-full w-full" weight={0.9} />
        </div>
      )}
      <div className={`relative z-10 h-full w-full overflow-hidden ${shape === "arch" ? "arco-vela" : "arco-cupula"}`}>{children}</div>
    </div>
  );
}

/* -------------------------------------------------------------
   08 · COORDENADA / ETIQUETA TÉCNICA
   ------------------------------------------------------------- */
export function Coordinate({
  children,
  className = "",
  sun = true,
}: {
  children: ReactNode;
  className?: string;
  sun?: boolean;
}) {
  return (
    <span className={`label inline-flex items-center gap-2 ${className}`}>
      {sun && <SunDot size={14} />}
      {children}
    </span>
  );
}

/** Regla de altitud: marcas tipo altímetro */
export function AltitudeRule({ className = "", ticks = 24, color = "currentColor" }: { className?: string; ticks?: number; color?: string }) {
  return (
    <svg viewBox={`0 0 ${ticks * 10} 24`} preserveAspectRatio="none" className={className} aria-hidden>
      {Array.from({ length: ticks + 1 }, (_, i) => (
        <line key={i} x1={i * 10} x2={i * 10} y1={i % 6 === 0 ? 0 : i % 3 === 0 ? 8 : 14} y2="24" stroke={color} strokeWidth="1" strokeOpacity={i % 6 === 0 ? 0.9 : 0.45} />
      ))}
    </svg>
  );
}
