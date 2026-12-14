/**
 * Escena ilustrada de marca.
 * Se muestra en cada espacio de foto/video mientras no exista el archivo real.
 * Es un recurso gráfico de la marca (no una foto de stock): cielo, horizonte,
 * sol, ciudad y el parasail estilizado en la paleta oficial.
 */

import { useId } from "react";

export type SceneProps = {
  time?: "day" | "golden" | "dusk";
  skyline?: "none" | "bocagrande" | "oldcity" | "castillogrande" | "both";
  canopy?: "none" | "hero" | "center" | "small" | "high" | "low" | "below";
  wake?: boolean;
  view?: "side" | "top";
  tone?: "color" | "mono";
  flyers?: 1 | 2 | 3;
  className?: string;
  title?: string;
};

const H = 660; // línea de horizonte

const hashId = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return "sc" + Math.abs(h).toString(36);
};

// Torres de Bocagrande (x, ancho, alto) — composición fija
const TOWERS: Array<[number, number, number]> = [
  [18, 46, 150], [70, 38, 205], [112, 54, 172], [170, 30, 248], [204, 48, 196], [256, 40, 120], [300, 58, 226],
  [362, 34, 262], [400, 46, 184], [450, 38, 140], [492, 52, 210], [548, 30, 120], [582, 44, 168], [630, 36, 96],
];
const CASTILLO: Array<[number, number, number]> = [
  [930, 40, 92], [975, 34, 128], [1014, 48, 104], [1066, 30, 140], [1100, 42, 86], [1146, 36, 116], [1186, 50, 74],
];

const PAL = {
  day: {
    sky: ["#015CA2", "#3C9AD6", "#BFE3F2"],
    sea: ["#0B4F96", "#1676B8", "#2AA5C9"],
    city: "#8DBEDD",
    cityDeep: "#6FA7CF",
    sun: { x: 1390, r: 58 },
    cloud: 0.55,
  },
  golden: {
    sky: ["#2E3257", "#4E7FC2", "#F7DA92"],
    sea: ["#21458F", "#2C5FA5", "#3E86BF"],
    city: "#2C4F94",
    cityDeep: "#223F7E",
    sun: { x: 1180, r: 112 },
    cloud: 0.25,
  },
  dusk: {
    sky: ["#001F35", "#2E3257", "#5E8FC8"],
    sea: ["#00365A", "#12286A", "#2E3257"],
    city: "#0E2152",
    cityDeep: "#00365A",
    sun: { x: 520, r: 92 },
    cloud: 0.12,
  },
} as const;

const MONO = {
  sky: ["#4B525B", "#9AA2AB", "#DCE0E4"],
  sea: ["#30353C", "#4A5058", "#646B74"],
  city: "#8C939B",
  cityDeep: "#767D86",
};

function Canopy({ x, y, s, flyers = 2, tone, uid }: { x: number; y: number; s: number; flyers?: number; tone: "color" | "mono"; uid: string }) {
  const gores = ["#015CA2", "#9DCE3C", "#6FC2A9", "#4DB7CD", "#2E3257", "#4DB7CD", "#6FC2A9", "#9DCE3C", "#015CA2"];
  const sc = Array.from({ length: 7 }, (_, i) => -150 + (i * 300) / 6);
  const bottom = sc
    .slice(0, -1)
    .map((sx, i) => {
      const ex = sc[i + 1];
      return `Q ${(sx + ex) / 2} -26 ${sx} 0`;
    })
    .reverse();
  // contorno: cúpula + borde festoneado
  const dome = `M -150 0 C -156 -128, -84 -182, 0 -182 C 84 -182, 156 -128, 150 0 ${sc
    .slice()
    .reverse()
    .slice(1)
    .map((ex, i) => {
      const sx = sc[sc.length - 1 - i];
      return `Q ${(sx + ex) / 2} -30 ${ex} 0`;
    })
    .join(" ")} Z`;
  void bottom;
  const clip = `${uid}-cp`;
  const fig = flyers === 1 ? [0] : flyers === 2 ? [-14, 14] : [-24, 0, 24];
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <defs>
        <clipPath id={clip}>
          <path d={dome} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        {gores.map((c, i) => (
          <rect key={i} x={-150 + i * (300 / 9)} y={-190} width={300 / 9 + 0.5} height={200} fill={c} />
        ))}
        {/* panel central con anillo blanco (área del logo en el parasail real) */}
        <ellipse cx="0" cy="-104" rx="74" ry="62" fill="#2E3257" stroke="#fff" strokeWidth="6" />
        {gores.map((_, i) => (
          <line key={`f${i}`} x1={-150 + i * (300 / 9)} y1={-190} x2={-150 + i * (300 / 9)} y2={4} stroke="#fff" strokeWidth="2" strokeOpacity=".8" />
        ))}
      </g>
      <path d={dome} fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="2.5" />
      {/* cabos */}
      {sc.map((sx, i) => (
        <line key={`c${i}`} x1={sx} y1={-2} x2={sx < 0 ? -26 : sx > 0 ? 26 : 0} y2={150} stroke="#fff" strokeOpacity=".75" strokeWidth="1.3" />
      ))}
      {/* barra separadora */}
      <rect x="-34" y="148" width="68" height="7" rx="3.5" fill={tone === "mono" ? "#2E3257" : "#00365A"} />
      {fig.map((fx, i) => (
        <g key={`p${i}`} transform={`translate(${fx} 156)`}>
          <line x1="0" y1="0" x2="0" y2="22" stroke="#fff" strokeOpacity=".8" strokeWidth="1.3" />
          <circle cx="0" cy="28" r="6.5" fill="#00365A" />
          <rect x="-7.5" y="35" width="15" height="20" rx="6" fill="#00365A" />
          <path d="M -5 55 L -8 74 M 5 55 L 8 74" stroke="#00365A" strokeWidth="4.5" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

function Boat({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M -70 0 L 66 0 Q 86 0 92 -14 L -58 -14 Q -70 -14 -70 0 Z" fill="#fff" />
      <path d="M -66 -3 L 80 -3" stroke="#2E3257" strokeWidth="4" />
      <rect x="-34" y="-34" width="54" height="20" rx="4" fill="#fff" />
      <rect x="-26" y="-30" width="38" height="9" rx="2" fill="#00365A" opacity=".7" />
    </g>
  );
}

export function Scene({
  time = "day",
  skyline = "none",
  canopy = "center",
  wake = false,
  view = "side",
  tone = "color",
  flyers = 2,
  className,
  title,
}: SceneProps) {
  // id único por instancia: evita que una escena oculta (display:none) rompa los gradientes de otra
  const id = hashId(JSON.stringify({ time, skyline, canopy, wake, view, tone, flyers })) + useId().replace(/[^a-zA-Z0-9]/g, "");
  const P = PAL[time];
  const sky = tone === "mono" ? MONO.sky : P.sky;
  const sea = tone === "mono" ? MONO.sea : P.sea;
  const city = tone === "mono" ? MONO.city : P.city;
  const cityDeep = tone === "mono" ? MONO.cityDeep : P.cityDeep;
  const a11y = title ? { role: "img" as const, "aria-label": title } : { "aria-hidden": true as const };

  /* ---------- Vista cenital ---------- */
  if (view === "top") {
    return (
      <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" className={className} {...a11y}>
        <defs>
          <linearGradient id={`${id}-sea`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={tone === "mono" ? "#6E757E" : "#6FC2A9"} />
            <stop offset=".45" stopColor={tone === "mono" ? "#4A5058" : "#4DB7CD"} />
            <stop offset="1" stopColor={tone === "mono" ? "#2D3239" : "#015CA2"} />
          </linearGradient>
        </defs>
        <rect width="1600" height="1000" fill={`url(#${id}-sea)`} />
        {Array.from({ length: 22 }, (_, i) => (
          <path
            key={i}
            d={`M -20 ${i * 48} C 300 ${i * 48 - 18}, 700 ${i * 48 + 22}, 1000 ${i * 48} S 1450 ${i * 48 - 16}, 1620 ${i * 48 + 6}`}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.07 + (i % 3) * 0.03}
            strokeWidth="2"
          />
        ))}
        {skyline !== "none" && (
          <>
            <path d="M 0 0 L 360 0 C 300 220, 420 380, 330 560 C 260 720, 330 860, 280 1000 L 0 1000 Z" fill={tone === "mono" ? "#C9CDD2" : "#F5F0E6"} />
            <path d="M 360 0 C 300 220, 420 380, 330 560 C 260 720, 330 860, 280 1000" fill="none" stroke="#fff" strokeWidth="14" strokeOpacity=".8" />
            {TOWERS.slice(0, 8).map(([x, w], i) => (
              <rect key={i} x={40 + (i % 3) * 90} y={60 + i * 110} width={w * 1.3} height={w * 1.3} fill={tone === "mono" ? "#9AA1A9" : "#CDE8F4"} stroke="#fff" strokeWidth="3" />
            ))}
          </>
        )}
        {wake && (
          <g>
            <path d="M 1010 420 C 900 600, 760 760, 520 1040" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="46" strokeLinecap="round" />
            <path d="M 1010 420 C 940 640, 860 800, 760 1040" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="22" strokeLinecap="round" />
            <path d="M 1010 420 C 880 560, 640 700, 300 1000" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="12" strokeLinecap="round" />
          </g>
        )}
        <g transform="translate(1030 400) rotate(-58)">
          <path d="M -60 -22 L 50 -22 Q 92 0 50 22 L -60 22 Q -68 0 -60 -22 Z" fill="#fff" />
          <rect x="-30" y="-14" width="40" height="28" rx="5" fill="#2E3257" />
        </g>
      </svg>
    );
  }

  /* ---------- Vista desde abajo ---------- */
  if (canopy === "below") {
    const gores = ["#9DCE3C", "#6FC2A9", "#4DB7CD", "#015CA2"];
    const seg = 18;
    const step = (Math.PI * 2) / seg;
    return (
      <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" className={className} {...a11y}>
        <defs>
          <radialGradient id={`${id}-skyr`} cx=".5" cy=".5" r=".8">
            <stop offset="0" stopColor={sky[2]} />
            <stop offset="1" stopColor={sky[0]} />
          </radialGradient>
        </defs>
        <rect width="1600" height="1000" fill={`url(#${id}-skyr)`} />
        <g transform="translate(800 470)">
          {Array.from({ length: seg }, (_, i) => {
            const a1 = i * step, a2 = (i + 1) * step;
            const p = (r: number, a: number) => `${r * Math.cos(a)} ${r * Math.sin(a)}`;
            return (
              <g key={i}>
                <path d={`M ${p(360, a1)} C ${p(470, a1 + step * 0.2)}, ${p(470, a2 - step * 0.2)}, ${p(360, a2)} Z`} fill={gores[(i + 2) % 4]} stroke="#fff" strokeWidth="5" />
                <path d={`M ${p(360, a1)} A 360 360 0 0 1 ${p(360, a2)} L ${p(200, a2)} A 200 200 0 0 0 ${p(200, a1)} Z`} fill={gores[i % 4]} stroke="#fff" strokeWidth="5" />
              </g>
            );
          })}
          <circle r="200" fill="#2E3257" stroke="#fff" strokeWidth="12" />
          <circle r="64" fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="3" />
          {Array.from({ length: seg }, (_, i) => (
            <line key={i} x1={64 * Math.cos(i * step)} y1={64 * Math.sin(i * step)} x2={200 * Math.cos(i * step)} y2={200 * Math.sin(i * step)} stroke="#fff" strokeOpacity=".4" strokeWidth="2" />
          ))}
          {Array.from({ length: 10 }, (_, i) => {
            const a = (i / 10) * Math.PI * 2;
            return <line key={`c${i}`} x1={430 * Math.cos(a)} y1={430 * Math.sin(a)} x2="0" y2="560" stroke="#fff" strokeOpacity=".5" strokeWidth="2" />;
          })}
        </g>
        {tone === "mono" && <rect width="1600" height="1000" fill="#000" opacity=".0" />}
      </svg>
    );
  }

  /* ---------- Vista lateral ---------- */
  const canopyPos: Record<string, { x: number; y: number; s: number } | null> = {
    none: null,
    hero: { x: 1250, y: 300, s: 1.1 },
    center: { x: 800, y: 330, s: 1.15 },
    small: { x: 1150, y: 300, s: 0.46 },
    high: { x: 930, y: 250, s: 0.82 },
    low: { x: 930, y: 480, s: 0.7 },
  };
  const cp = canopyPos[canopy];
  const boat = cp ? { x: Math.max(130, cp.x - 560 * cp.s), y: 860 } : { x: 300, y: 880 };
  const sunX = P.sun.x;
  const sunR = P.sun.r;
  const sunColor = "#F7C304";

  return (
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" className={className} {...a11y}>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sky[0]} />
          <stop offset=".62" stopColor={sky[1]} />
          <stop offset="1" stopColor={sky[2]} />
        </linearGradient>
        <linearGradient id={`${id}-sea`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sea[0]} />
          <stop offset=".5" stopColor={sea[1]} />
          <stop offset="1" stopColor={sea[2]} />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx=".5" cy="1" r=".6">
          <stop offset="0" stopColor="#F7C304" stopOpacity={time === "day" ? 0.0 : 0.55} />
          <stop offset="1" stopColor="#F7C304" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* cielo */}
      <rect width="1600" height={H} fill={`url(#${id}-sky)`} />
      <rect x={sunX - 600} y={H - 420} width="1200" height="420" fill={`url(#${id}-glow)`} />

      {/* nubes estilizadas */}
      {P.cloud > 0.1 &&
        [
          [180, 150, 260], [520, 96, 180], [1220, 120, 300], [960, 210, 140], [80, 300, 160], [1380, 280, 200],
        ].map(([x, y, w], i) => (
          <rect key={i} x={x} y={y} width={w} height={18 + (i % 2) * 8} rx="14" fill="#fff" opacity={tone === "mono" ? 0.35 : P.cloud * (0.6 + (i % 3) * 0.2)} />
        ))}

      {/* sol en el horizonte */}
      <path d={`M ${sunX - sunR} ${H} A ${sunR} ${sunR} 0 0 1 ${sunX + sunR} ${H} Z`} fill={sunColor} />

      {/* ciudad */}
      {(skyline === "bocagrande" || skyline === "both") &&
        TOWERS.map(([x, w, h], i) => (
          <g key={`t${i}`}>
            <rect x={x} y={H - h} width={w} height={h} fill={i % 3 === 0 ? cityDeep : city} />
            {Array.from({ length: Math.floor(h / 22) }, (_, j) => (
              <line key={j} x1={x + 4} x2={x + w - 4} y1={H - h + 12 + j * 22} y2={H - h + 12 + j * 22} stroke="#fff" strokeOpacity=".18" strokeWidth="2" />
            ))}
          </g>
        ))}
      {skyline === "castillogrande" && (
        <>
          {CASTILLO.map(([x, w, h], i) => (
            <rect key={`c${i}`} x={x - 600} y={H - h} width={w} height={h} fill={i % 2 ? city : cityDeep} />
          ))}
          <path d={`M 200 ${H} q 30 -40 60 0 q 30 -50 70 0 q 25 -34 50 0 q 34 -44 66 0 Z`} fill={cityDeep} />
        </>
      )}
      {(skyline === "oldcity" || skyline === "both") && (
        <g fill={cityDeep}>
          <rect x="960" y={H - 18} width="640" height="18" />
          {[[990, 34, 30], [1030, 60, 22], [1096, 44, 36], [1146, 70, 26], [1300, 90, 30], [1400, 50, 40], [1456, 80, 24], [1540, 60, 34]].map(([x, w, h], i) => (
            <rect key={i} x={x} y={H - 18 - h} width={w} height={h} fill={i % 2 ? city : cityDeep} />
          ))}
          {/* cúpula y campanario */}
          <rect x="1222" y={H - 18 - 108} width="26" height="108" />
          <path d={`M 1222 ${H - 126} L 1235 ${H - 160} L 1248 ${H - 126} Z`} />
          <path d={`M 1240 ${H - 46} A 40 44 0 0 1 1320 ${H - 46} Z`} />
          <rect x="1236" y={H - 46} width="88" height="28" />
          <rect x="1276" y={H - 104} width="8" height="16" />
          <circle cx="1280" cy={H - 108} r="5" />
        </g>
      )}

      {/* mar */}
      <rect y={H} width="1600" height={1000 - H} fill={`url(#${id}-sea)`} />
      {/* reflejo del sol */}
      {time !== "day" &&
        Array.from({ length: 9 }, (_, i) => (
          <rect key={i} x={sunX - (sunR * (1 - i / 12)) / 1.4} y={H + 12 + i * 26} width={(sunR * 2 * (1 - i / 12)) / 1.4} height="5" rx="2.5" fill={sunColor} opacity={0.5 - i * 0.045} />
        ))}
      {/* corrientes */}
      {Array.from({ length: 8 }, (_, i) => {
        const y = H + 30 + i * 40;
        return (
          <path
            key={`w${i}`}
            d={`M -10 ${y} C 300 ${y - 10}, 600 ${y + 12}, 900 ${y} S 1400 ${y - 10}, 1610 ${y + 4}`}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.08 + i * 0.012}
            strokeWidth="2"
          />
        );
      })}
      <line x1="0" y1={H} x2="1600" y2={H} stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" />

      {/* estela */}
      {wake && (
        <g>
          <path d={`M ${boat.x - 70} ${boat.y - 4} C ${boat.x - 300} ${boat.y + 10}, ${boat.x - 520} ${boat.y + 60}, ${boat.x - 820} ${boat.y + 150}`} fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="26" strokeLinecap="round" />
          <path d={`M ${boat.x - 70} ${boat.y - 2} C ${boat.x - 260} ${boat.y + 40}, ${boat.x - 380} ${boat.y + 110}, ${boat.x - 480} ${boat.y + 200}`} fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="14" strokeLinecap="round" />
        </g>
      )}

      {/* lancha + cabo de remolque */}
      {cp && (
        <>
          <line x1={boat.x + 20} y1={boat.y - 20} x2={cp.x} y2={cp.y + 152 * cp.s} stroke="#fff" strokeOpacity=".85" strokeWidth={2.4} />
          <Boat x={boat.x} y={boat.y} s={0.9} />
        </>
      )}
      {cp && <Canopy x={cp.x} y={cp.y} s={cp.s} flyers={flyers} tone={tone} uid={id} />}
    </svg>
  );
}
