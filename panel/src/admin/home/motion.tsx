import { useEffect, useRef, useState } from 'react'

const reducedMotion = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Número que «sube» hasta su valor (sin movimiento si la persona lo pidió). */
export function useCountUp(target: number, ms = 800): number {
  const [value, setValue] = useState(0)
  const from = useRef(0)
  const still = reducedMotion() || typeof requestAnimationFrame === 'undefined'
  useEffect(() => {
    if (still) return
    const start = performance.now()
    const base = from.current
    let id = 0
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      const v = Math.round(base + (target - base) * (1 - Math.pow(1 - p, 3)))
      from.current = v
      setValue(v)
      if (p < 1) id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [target, ms, still])
  return still ? target : value
}

/**
 * Cifra animada. El valor final siempre queda escrito para lectores de pantalla (y para las pruebas);
 * lo que se ve mientras sube va en `aria-hidden`.
 */
export function Count({ value, format = (n: number) => String(n) }: { value: number; format?: (n: number) => string }) {
  const shown = useCountUp(value)
  return (
    <>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  )
}

/** Verdadero un instante después de montar: sirve para que las barras y anillos se «llenen» al aparecer. */
export function useMounted(): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setOn(true), 60)
    return () => window.clearTimeout(id)
  }, [])
  return on
}

/** Reloj que se actualiza solo (por defecto cada minuto). */
export function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return now
}
