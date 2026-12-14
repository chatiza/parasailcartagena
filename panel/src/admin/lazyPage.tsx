import { Component, lazy, useState, type ComponentType, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button, Notice } from './ui'

type Module<P> = { default: ComponentType<P> }

export type LazyPage<P extends object = object> = ((props: P) => ReactNode) & {
  /** Descarga la página sin mostrarla (para que después abra al instante). Se puede llamar varias veces: descarga una sola. */
  preload: () => Promise<unknown>
}

/**
 * Una página del panel que se descarga cuando se abre, no al entrar al panel: así el primer ingreso pesa una fracción de lo que pesaba
 * (antes se bajaban todas las páginas juntas, ~1 MB). Con `preload` se trae antes, cuando el navegador está libre, y una vez traída se
 * muestra directo, sin pasar por «Cargando».
 */
export function lazyPage<P extends object>(load: () => Promise<Module<P>>): LazyPage<P> {
  let ready: ComponentType<P> | undefined
  let pending: Promise<Module<P>> | undefined
  const preload = () =>
    (pending ??= load().then(
      (m) => {
        ready = m.default
        return m
      },
      (e: unknown) => {
        // Si falló (sin señal, o salió una versión nueva del panel), el próximo intento la vuelve a pedir.
        pending = undefined
        throw e
      },
    ))
  const Lazy = lazy(preload)
  function Page(props: P) {
    // Se decide una sola vez por apertura: cambiar de componente a mitad de camino reiniciaría la página (y lo que se esté escribiendo).
    const [C] = useState<ComponentType<P>>(() => ready ?? Lazy)
    return <C {...props} />
  }
  return Object.assign(Page, { preload })
}

/** Las del rol, cuando el navegador queda libre y de a una (no compite con lo que se está viendo). Con «ahorro de datos» no se adelanta nada. */
export function preloadPages(pages: LazyPage[]): () => void {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData) return () => {}
  let stopped = false
  const run = async () => {
    for (const p of pages) {
      if (stopped) return
      // Una que no baje ahora se intenta al abrirla.
      await p.preload().catch(() => undefined)
    }
  }
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(() => void run(), { timeout: 4000 })
    return () => {
      stopped = true
      w.cancelIdleCallback?.(id)
    }
  }
  const id = window.setTimeout(() => void run(), 1500)
  return () => {
    stopped = true
    window.clearTimeout(id)
  }
}

/** Si la página no se pudo descargar: casi siempre es que salió una versión nueva del panel (o se fue la señal). */
export function isLoadError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e)
  return /dynamically imported module|module script failed|Failed to fetch|Load failed|ChunkLoadError|Unable to preload/i.test(m)
}

/**
 * Si una página falla al mostrarse, el resto del panel (menú, encabezado) sigue en pie y se ofrece recargar, en vez de dejar la
 * pantalla en blanco. Se reinicia al cambiar de página (`key`).
 */
export class PageBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null }
  static getDerivedStateFromError(error: unknown) {
    return { error }
  }
  render() {
    if (this.state.error == null) return this.props.children
    const load = isLoadError(this.state.error)
    return (
      <div className="space-y-3 p-2" role="alert">
        <Notice tone="warning">
          {load
            ? 'Hay una versión nueva del panel (o se fue la señal). Recarga para seguir.'
            : 'Esta pantalla tuvo un problema al mostrarse. Recarga para intentarlo de nuevo.'}
        </Notice>
        <Button onClick={() => window.location.reload()}>
          <RefreshCw className="size-4" aria-hidden /> Recargar
        </Button>
      </div>
    )
  }
}
