import { useEffect, useState } from 'react'
import { Mascot, type MascotName } from '../../components/brand/Mascot'

/** Momentos que merecen una pequeña fiesta: la gente que trabaja todo el día también quiere ver que avanza. */
export type Celebration = 'attended' | 'paid' | 'day'

const EVENT = 'parasail:celebrate'

const COPY: Record<Celebration, { title: string; text: string; mascot: MascotName; pieces: number }> = {
  attended: { title: '¡Asistencia marcada!', text: 'Una actividad menos por cerrar.', mascot: 'paracaidas', pieces: 18 },
  paid: { title: '¡Saldo cobrado!', text: 'Esa reserva quedó al día.', mascot: 'sol', pieces: 34 },
  day: { title: '¡Día completo!', text: 'Marcaste todas las actividades de hoy. ¡Buen trabajo!', mascot: 'paracaidas', pieces: 70 },
}
/** Colores de la marca para el confeti. */
const COLORS = ['#f7c304', '#4db7cd', '#015ca2', '#9dce3c', '#6fc2a9', '#2e3257', '#cde8f4']

interface Piece { x: number; dx: number; rot: number; delay: number; time: number; w: number; h: number; c: string }
interface Show { id: number; kind: Celebration; pieces: Piece[] }

/** Dispara la celebración desde cualquier parte del panel (la muestra `CelebrationHost`). */
export function celebrate(kind: Celebration): void {
  window.dispatchEvent(new CustomEvent<Celebration>(EVENT, { detail: kind }))
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a)

/** Confeti de colores de la marca y una calcomanía con la mascota que aparece unos segundos. Respeta «reducir movimiento». */
export function CelebrationHost() {
  const [show, setShow] = useState<Show | null>(null)

  useEffect(() => {
    let timer = 0
    const onCelebrate = (e: Event) => {
      const kind = (e as CustomEvent<Celebration>).detail
      if (!COPY[kind]) return
      const pieces = Array.from({ length: COPY[kind].pieces }, (_, i): Piece => ({
        x: rnd(2, 98), dx: rnd(-90, 90), rot: rnd(300, 900), delay: rnd(0, kind === 'day' ? 0.9 : 0.4), time: rnd(1.8, 3), w: rnd(7, 12), h: rnd(10, 18), c: COLORS[i % COLORS.length]!,
      }))
      setShow({ id: Date.now() + Math.random(), kind, pieces })
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setShow(null), kind === 'day' ? 4200 : 3000)
    }
    window.addEventListener(EVENT, onCelebrate)
    return () => {
      window.removeEventListener(EVENT, onCelebrate)
      window.clearTimeout(timer)
    }
  }, [])

  if (!show) return null
  const copy = COPY[show.kind]
  return (
    <>
      <div key={`c${show.id}`} aria-hidden className="pointer-events-none fixed inset-0 z-[70] overflow-hidden motion-reduce:hidden">
        {show.pieces.map((p, i) => (
          <span key={i} className="confetti-piece" style={{ '--x': `${p.x}%`, '--dx': `${p.dx}px`, '--rot': `${p.rot}deg`, '--d': `${p.delay}s`, '--t': `${p.time}s`, '--w': `${p.w}px`, '--h': `${p.h}px`, '--c': p.c } as React.CSSProperties} />
        ))}
      </div>
      <div key={`t${show.id}`} role="status" className="pointer-events-none fixed inset-x-0 bottom-28 z-[71] flex justify-center px-4 lg:bottom-8 lg:pl-64">
        <div className="pop-in relative flex max-w-sm items-center gap-3 rounded-[1.75rem] border-[3px] border-navy bg-cream py-3 pl-20 pr-5 shadow-card">
          <Mascot name={copy.mascot} className="absolute -left-1 -top-6 w-[4.5rem]" rotate={-8} motion="bob" />
          <div>
            <p className="font-brand text-xl leading-tight text-navy">{copy.title}</p>
            <p className="text-sm font-bold text-deep">{copy.text}</p>
          </div>
        </div>
      </div>
    </>
  )
}
