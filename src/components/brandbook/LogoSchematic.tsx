/**
 * Esquema analítico de construcción del logo.
 * Es un diagrama de lectura (trazos y etiquetas), NO una versión del logo.
 */
export function LogoSchematic({ className = "" }: { className?: string }) {
  const label = (x: number, y: number, id: string, tx: number, ty: number) => (
    <g>
      <line x1={x} y1={y} x2={tx} y2={ty} stroke="#8E909C" strokeWidth="1" />
      <circle cx={tx} cy={ty} r="13" fill="#2E3257" />
      <text x={tx} y={ty + 4.5} textAnchor="middle" fontFamily="var(--font-mono)" fontSize="12" fill="#fff">
        {id}
      </text>
    </g>
  );
  return (
    <svg viewBox="0 0 640 460" className={className} role="img" aria-label="Esquema de construcción del logo: arco, banda, gota-ola, cabos, tripulante, medio sol y logotipo">
      {/* retícula */}
      {Array.from({ length: 17 }, (_, i) => (
        <line key={`v${i}`} x1={i * 40} y1="0" x2={i * 40} y2="460" stroke="#2E3257" strokeOpacity=".06" />
      ))}
      {Array.from({ length: 12 }, (_, i) => (
        <line key={`h${i}`} x1="0" y1={i * 40} x2="640" y2={i * 40} stroke="#2E3257" strokeOpacity=".06" />
      ))}
      {/* circunferencias de construcción */}
      <circle cx="300" cy="250" r="170" fill="none" stroke="#8E909C" strokeDasharray="4 6" />
      <circle cx="300" cy="250" r="128" fill="none" stroke="#8E909C" strokeDasharray="4 6" />
      <circle cx="402" cy="168" r="64" fill="none" stroke="#8E909C" strokeDasharray="4 6" />

      {/* A · arco exterior */}
      <path d="M 150 300 C 130 170, 230 78, 330 80 C 410 82, 470 120, 492 168" fill="none" stroke="#015CA2" strokeWidth="26" strokeLinecap="round" opacity=".9" />
      {/* B · banda lima */}
      <path d="M 196 304 C 186 220, 228 150, 290 128" fill="none" stroke="#9DCE3C" strokeWidth="24" strokeLinecap="round" opacity=".9" />
      {/* C · gota-ola */}
      <path d="M 300 120 C 380 100, 466 130, 470 196 C 474 244, 430 262, 404 240 C 386 224, 400 200, 420 206" fill="none" stroke="#4DB7CD" strokeWidth="24" strokeLinecap="round" opacity=".9" />
      {/* D · cabos */}
      {[[214, 300], [236, 250], [262, 208], [300, 186]].map(([x, y], i) => (
        <line key={i} x1={x} y1={y} x2="268" y2="318" stroke="#8E909C" strokeWidth="2" />
      ))}
      {/* E · tripulante */}
      <circle cx="268" cy="326" r="10" fill="#8E909C" />
      {/* F · medio sol + horizonte */}
      <path d="M 352 352 A 34 34 0 0 1 420 352 Z" fill="#F7C304" />
      <line x1="120" y1="352.5" x2="520" y2="352.5" stroke="#2E3257" strokeDasharray="2 4" />
      {/* G · logotipo */}
      <rect x="170" y="358" width="300" height="52" rx="6" fill="none" stroke="#2E3257" strokeWidth="1.5" />
      <text x="320" y="392" textAnchor="middle" fontFamily="var(--font-mono)" fontSize="14" letterSpacing="3" fill="#2E3257">
        LOGOTIPO
      </text>
      <rect x="230" y="418" width="180" height="20" rx="4" fill="none" stroke="#2E3257" strokeOpacity=".5" />
      <text x="320" y="432" textAnchor="middle" fontFamily="var(--font-mono)" fontSize="10" letterSpacing="5" fill="#2E3257" fillOpacity=".7">
        CARTAGENA
      </text>

      {label(170, 170, "A", 96, 120)}
      {label(206, 250, "B", 96, 250)}
      {label(470, 200, "C", 560, 170)}
      {label(250, 270, "D", 150, 330)}
      {label(268, 326, "E", 196, 380)}
      {label(400, 340, "F", 560, 320)}
      {label(470, 384, "G", 560, 400)}
    </svg>
  );
}
