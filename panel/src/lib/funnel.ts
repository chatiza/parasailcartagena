/**
 * Etapas del funnel de leads (Leads y Funnel de «Anuncios»), la misma regla para el servidor (sincronización con Superchat) y la pantalla.
 *
 * La etapa de un lead sale de las ETIQUETAS de su conversación en Superchat (ya no se guardan las etiquetas: solo la etapa que dan). Con varias
 * etiquetas gana la más avanzada. «Cierre» no es una etiqueta: lo define una venta (reserva) del cliente, así el funnel cuadra con las ventas.
 *
 * MAPEO PROVISIONAL (el del tablero original, 8-nov-2026): sale de las etiquetas que hoy se usan en los chats del equipo y se cambia aquí cuando
 * Jaider defina el funnel de etiquetas de Parasail Cartagena. La pantalla lo muestra como provisional.
 */
export type Stage = 'frios' | 'en_proceso' | 'calientes' | 'cierre' | 'rechazada' | 'basura' | 'otros'
/** Las etapas que se guardan con el lead (cierre se calcula con las ventas). */
export type StoredStage = Exclude<Stage, 'cierre'>

export const STORED_STAGES: StoredStage[] = ['frios', 'en_proceso', 'calientes', 'rechazada', 'basura', 'otros']
/** El flujo, en orden; lo demás va aparte. */
export const FLOW: Stage[] = ['frios', 'en_proceso', 'calientes', 'cierre']
export const OUTSIDE: Stage[] = ['rechazada', 'basura', 'otros']

export const FUNNEL_PROVISIONAL = true

/** Qué etiquetas (por una parte de su texto, sin mayúsculas ni tildes) dan cada etapa. */
export const FUNNEL_KEYWORDS: { stage: StoredStage; keys: string[] }[] = [
  { stage: 'rechazada', keys: ['rechazada', 'cancelada', 'devolucion'] },
  { stage: 'basura', keys: ['basura', 'spam'] },
  { stage: 'calientes', keys: ['confirmada', 'reconfirmada', 'potencial', 'pago pendiente', 'abono'] },
  { stage: 'en_proceso', keys: ['parasail', 'seguimiento', 'cotizada'] },
  { stage: 'frios', keys: ['sin respuesta', 'no interesado', 'sin interaccion'] },
]

/** Avance de cada etapa: con varias etiquetas gana la más alta (lo terminal —basura y rechazada— por encima de todo). */
const RANK: Record<Stage, number> = { otros: 0, frios: 1, en_proceso: 2, calientes: 3, cierre: 4, basura: 5, rechazada: 6 }

export const STAGE_LABEL: Record<Stage, string> = {
  frios: 'Fríos',
  en_proceso: 'En proceso',
  calientes: 'Calientes',
  cierre: 'Cierre',
  rechazada: 'Rechazada / Devolución',
  basura: 'Lead basura',
  otros: 'Otros (fuera del flujo)',
}
export const STAGE_DESC: Record<Stage, string> = {
  frios: 'Sin respuesta, no interesado',
  en_proceso: 'Pidió información del parasail',
  calientes: 'Potencial, pago pendiente o confirmada',
  cierre: 'Tiene una venta registrada: cuadra con las ventas del Resumen',
  rechazada: 'Rechazada, cancelada o con devolución',
  basura: 'Lead basura o spam',
  otros: 'Sin etiqueta o con etiquetas sin criterio',
}
/** Escala de temperatura (frío celeste → cierre verde); solo como acento, nunca como color de texto. */
export const STAGE_COLOR: Record<Stage, string> = {
  frios: '#38bdf8',
  en_proceso: '#f59e0b',
  calientes: '#f97316',
  cierre: '#22c55e',
  rechazada: '#a855f7',
  basura: '#78716c',
  otros: '#a1a1aa',
}

export const isStoredStage = (v: unknown): v is StoredStage => typeof v === 'string' && (STORED_STAGES as string[]).includes(v)

const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** La etapa que dan las etiquetas de una conversación (la más avanzada); sin etiqueta o sin criterio, «otros». */
export function stageOfLabels(labels: (string | null | undefined)[]): StoredStage {
  let best: StoredStage = 'otros'
  for (const raw of labels) {
    const l = norm(typeof raw === 'string' ? raw : '')
    if (!l) continue
    for (const { stage, keys } of FUNNEL_KEYWORDS) if (keys.some((k) => l.includes(k)) && RANK[stage] > RANK[best]) best = stage
  }
  return best
}

/** De dos etapas, la más avanzada (un cliente con varias conversaciones se queda con la mejor). */
export const furthest = (a: StoredStage, b: StoredStage): StoredStage => (RANK[b] > RANK[a] ? b : a)
