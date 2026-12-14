import type { CSSProperties } from 'react'

/**
 * Adornos de la marca Parasail Cartagena: el paracaídas del símbolo oficial y el sol del logo (medio sol en el horizonte).
 * Son adorno: se pintan como fondo CSS y quedan fuera del árbol de accesibilidad (no son imágenes de contenido).
 */
const ART = {
  paracaidas: { image: 'url(/brand/parasail-cartagena-paracaidas.webp)', ratio: '1600 / 1149' },
  sol: { image: 'radial-gradient(circle at 50% 100%, #f7c304 0 69%, transparent 70%)', ratio: '2 / 1' },
} as const

export type MascotName = keyof typeof ART

interface Props {
  name: MascotName
  /** Ancho y posición con clases de Tailwind (p. ej. «w-20 absolute -top-4 right-2»). */
  className?: string
  /** Giro en grados (el dibujo «respira» alrededor de este ángulo). */
  rotate?: number
  /** Movimiento suave: «bob» (sube y baja) o «sway» (se mece). Se apaga con «reducir movimiento». */
  motion?: 'bob' | 'sway'
  /** Retraso de la animación en segundos (para que no se muevan todas a la vez). */
  delay?: number
}

export function Mascot({ name, className = '', rotate = 0, motion, delay = 0 }: Props) {
  const art = ART[name]
  const style = {
    backgroundImage: art.image,
    aspectRatio: art.ratio,
    '--r': `${rotate}deg`,
    '--d': `${delay}s`,
    transform: `rotate(${rotate}deg)`,
  } as CSSProperties
  return <span aria-hidden="true" className={`mascot ${motion ?? ''} ${className}`} style={style} />
}

/**
 * Borde ondulado entre dos secciones, dibujado con el color de la sección de abajo (`className="text-sun"`).
 * `edge="top"`: va arriba de la sección de ese color; `edge="bottom"`: va al final de la sección de arriba.
 */
export function WaveEdge({ className = '', edge = 'top' }: { className?: string; edge?: 'top' | 'bottom' }) {
  const place = edge === 'top' ? 'top-0 -translate-y-[calc(100%-1px)]' : 'bottom-0 translate-y-px'
  return (
    <svg aria-hidden="true" viewBox="0 0 1440 48" preserveAspectRatio="none" className={`pointer-events-none absolute inset-x-0 block h-5 w-full sm:h-8 ${place} ${className}`}>
      <path fill="currentColor" d="M0 26C140 2 280 50 430 26s290-24 440 0 290 24 440 0l130-6V48H0Z" />
    </svg>
  )
}
