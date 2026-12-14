import { useCallback, useEffect, useState } from 'react'
import { api, type Page } from './api'
import { useQuery } from './hooks'

/**
 * «Ya lo atendí» en Pendientes: cotizaciones (abiertas por el cliente o por vencer) y «Sin pagar» de la web que la persona marca a mano.
 * Mientras no se marquen (o se resuelvan solas: el cliente paga, vence, se contacta), cuentan en la bandeja del encabezado.
 *
 * Cada marca guarda una «firma» del pendiente: si cambia, vuelve a contar. Así, si el cliente abre OTRA VEZ la cotización después de que
 * se marcó, vuelve a aparecer. Las marcas se guardan en la base (tabla pending_marks, migración 20270211000000), por persona: se ven
 * igual en el celular y en el computador. Las que había en el navegador (versión anterior) se suben solas la primera vez.
 */
export type AttendedKind = 'hot' | 'expiring' | 'leads'

interface MarkRow { kind: AttendedKind; item_id: string; sig: string; marked_at: string }

/** Avisa a las otras partes del panel (bandeja, Pendientes) que las marcas cambiaron, para que las vuelvan a leer. */
const EVENT = 'admin:attended'
const itemKey = (kind: AttendedKind, id: string) => `${kind}:${id}`
/** Donde la versión anterior guardaba las marcas (en el navegador). */
const legacyKey = (userId: string) => `parasail:pendientes-atendidos:${userId}`

/** La firma de cada tipo: lo que, si cambia, hace que el pendiente vuelva a contar. */
export function signature(kind: AttendedKind, item: { last_viewed_at?: string | null; valid_until?: string | null }): string {
  if (kind === 'hot') return item.last_viewed_at ?? ''
  if (kind === 'expiring') return item.valid_until ?? ''
  return ''
}

export interface Attended {
  isDone: (kind: AttendedKind, id: string, sig: string) => boolean
  mark: (kind: AttendedKind, id: string, sig: string) => void
  unmark: (kind: AttendedKind, id: string) => void
  /** El último error al guardar una marca (se deshizo el cambio en pantalla). */
  error: string | null
}

/** Sube a la base, una sola vez, las marcas que la versión anterior guardaba en este navegador, y las borra de aquí. */
async function migrateLegacy(userId: string): Promise<boolean> {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(legacyKey(userId))
  } catch {
    return false
  }
  if (!raw) return false
  let marks: Record<string, { s?: string }> = {}
  try {
    const v: unknown = JSON.parse(raw)
    if (v && typeof v === 'object') marks = v as Record<string, { s?: string }>
  } catch {
    // Dato dañado: no hay nada que subir.
  }
  for (const [k, m] of Object.entries(marks)) {
    const [kind, id] = k.split(':')
    if ((kind === 'hot' || kind === 'expiring' || kind === 'leads') && id) {
      await api.rpc('pending_mark', { p_kind: kind, p_id: id, p_sig: m?.s ?? '' }).catch(() => undefined)
    }
  }
  try {
    window.localStorage.removeItem(legacyKey(userId))
  } catch {
    // Sin almacenamiento: no hay nada que borrar.
  }
  return true
}

/** Las marcas de quien está en el panel. Se mantienen al día entre la bandeja, la pantalla Pendientes y otros equipos (cada minuto). */
export function useAttended(userId: string): Attended {
  const q = useQuery<Page<MarkRow>>('pending-marks', { size: 100 }, { refreshMs: 60_000 })
  // Cambios hechos aquí: se ven al instante, antes de que la base responda (`sig` = marcado con esa firma, `sig: null` = desmarcado).
  // `saving`: todavía en camino. Ya guardados, se sueltan cuando llega la próxima lectura de la base (que ya los trae).
  const [pending, setPending] = useState<Record<string, { sig: string | null; saving: boolean }>>({})
  const [seen, setSeen] = useState(q.data)
  if (q.data !== seen) {
    setSeen(q.data)
    setPending((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v.saving)))
  }
  const [error, setError] = useState<string | null>(null)
  const { reload } = q

  useEffect(() => {
    const sync = () => reload()
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [reload])

  useEffect(() => {
    let alive = true
    void migrateLegacy(userId).then((moved) => {
      if (moved && alive) window.dispatchEvent(new CustomEvent(EVENT))
    })
    return () => {
      alive = false
    }
  }, [userId])

  const data = q.data
  const isDone = useCallback(
    (kind: AttendedKind, id: string, sig: string) => {
      const k = itemKey(kind, id)
      if (k in pending) return pending[k]!.sig === sig
      return (Array.isArray(data?.rows) ? data.rows : []).some((r) => r.kind === kind && r.item_id === id && r.sig === sig)
    },
    [pending, data],
  )

  const save = useCallback((kind: AttendedKind, id: string, sig: string | null) => {
    const k = itemKey(kind, id)
    setError(null)
    setPending((p) => ({ ...p, [k]: { sig, saving: true } }))
    const call = sig !== null ? api.rpc('pending_mark', { p_kind: kind, p_id: id, p_sig: sig }) : api.rpc('pending_unmark', { p_kind: kind, p_id: id })
    void call
      .then(() => {
        setPending((p) => (p[k] ? { ...p, [k]: { ...p[k]!, saving: false } } : p))
        window.dispatchEvent(new CustomEvent(EVENT))
      })
      .catch(() => {
        // No se guardó: vuelve a lo que dice la base y se avisa.
        setPending((p) => {
          const rest = { ...p }
          delete rest[k]
          return rest
        })
        setError('No se pudo guardar. Revisa la conexión e inténtalo de nuevo.')
      })
  }, [])

  const mark = useCallback((kind: AttendedKind, id: string, sig: string) => save(kind, id, sig), [save])
  const unmark = useCallback((kind: AttendedKind, id: string) => save(kind, id, null), [save])
  return { isDone, mark, unmark, error }
}

/** Cuántos de cada tipo siguen sin atender (lo que cuenta la bandeja). */
export function pendingCount<T extends { id: string; last_viewed_at?: string | null; valid_until?: string | null }>(a: Attended, kind: AttendedKind, items: T[] | undefined): number {
  return (items ?? []).filter((i) => !a.isDone(kind, i.id, signature(kind, i))).length
}
