import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiFail } from './api'

type Params = Record<string, string | number | boolean | undefined | null>

export interface QueryState<T> {
  data: T | null
  error: ApiFail | null
  /** Primera carga (sin datos todavía). */
  loading: boolean
  /** Hay una recarga en curso (los datos anteriores se siguen mostrando). */
  refreshing: boolean
  reload: () => void
}

/**
 * Consulta con recarga automática: mientras la pestaña esté visible vuelve a pedir los datos cada `refreshMs`
 * (alternativa a Supabase Realtime, que exigiría exponer una llave y una conexión en el navegador).
 * Conserva los datos anteriores durante la recarga y cancela la petición si cambian los parámetros.
 */
export function useQuery<T>(path: string | null, params: Params = {}, opts: { refreshMs?: number } = {}): QueryState<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiFail | null>(null)
  const [loading, setLoading] = useState(path !== null)
  const [refreshing, setRefreshing] = useState(false)
  const [tick, setTick] = useState(0)
  const key = `${path}|${JSON.stringify(params)}`
  const lastKey = useRef('')

  useEffect(() => {
    if (path === null) return
    const ctl = new AbortController()
    const fresh = lastKey.current !== key
    lastKey.current = key
    if (fresh) setLoading(true)
    else setRefreshing(true)
    api
      .get<T>(path, params, ctl.signal)
      .then((d) => {
        setData(d)
        setError(null)
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return
        setError(e instanceof ApiFail ? e : new ApiFail(0, 'server_error'))
      })
      .finally(() => {
        if (!ctl.signal.aborted) {
          setLoading(false)
          setRefreshing(false)
        }
      })
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick])

  useEffect(() => {
    if (!opts.refreshMs || path === null) return
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1)
    }, opts.refreshMs)
    const onVisible = () => document.visibilityState === 'visible' && setTick((t) => t + 1)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [opts.refreshMs, path])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, refreshing, reload }
}

/** Ejecuta una acción que cambia datos, con estado de "enviando" y error legible. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>): { run: (...args: A) => Promise<R | undefined>; busy: boolean; error: string | null; clear: () => void } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(fn)
  useEffect(() => {
    latest.current = fn
  })
  const run = useCallback(async (...args: A) => {
    setBusy(true)
    setError(null)
    try {
      return await latest.current(...args)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Algo salió mal.')
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  return { run, busy, error, clear: () => setError(null) }
}

/** «Actualizar» de una página con varias secciones: cuando `signal` cambia (el botón sube el número), la sección vuelve a pedir sus datos. */
export function useRefreshOn(signal: number, reload: () => void): void {
  useEffect(() => {
    if (signal > 0) reload()
  }, [signal, reload])
}

export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(id)
  }, [value, ms])
  return v
}

/** Página actual de un listado; vuelve a 1 sola cuando cambia la clave (los filtros), sin efectos. */
export function usePage(key: string): [number, (p: number) => void] {
  const [state, setState] = useState({ key, page: 1 })
  return [state.key === key ? state.page : 1, (page) => setState({ key, page })]
}
