import { Suspense } from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isLoadError, lazyPage, PageBoundary, preloadPages } from './lazyPage'

const Hola = ({ who = 'equipo' }: { who?: string }) => <p>Hola, {who}</p>

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('lazyPage: cada página se descarga al abrirla', () => {
  it('muestra «Cargando» mientras baja y después la página (con sus datos)', async () => {
    const Page = lazyPage(() => Promise.resolve({ default: Hola }))
    render(<Suspense fallback={<p>Cargando</p>}><Page who="Laura" /></Suspense>)
    expect(screen.getByText('Cargando')).toBeInTheDocument()
    expect(await screen.findByText('Hola, Laura')).toBeInTheDocument()
  })

  it('adelantada, abre al instante (sin «Cargando») y se descarga una sola vez', async () => {
    const load = vi.fn(() => Promise.resolve({ default: Hola }))
    const Page = lazyPage(load)
    await Page.preload()
    await Page.preload()
    render(<Suspense fallback={<p>Cargando</p>}><Page /></Suspense>)
    expect(screen.queryByText('Cargando')).not.toBeInTheDocument()
    expect(screen.getByText('Hola, equipo')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('si falló al adelantarla, la vuelve a pedir al abrirla', async () => {
    const load = vi.fn<() => Promise<{ default: typeof Hola }>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValue({ default: Hola })
    const Page = lazyPage(load)
    await expect(Page.preload()).rejects.toThrow()
    render(<Suspense fallback={<p>Cargando</p>}><Page /></Suspense>)
    expect(await screen.findByText('Hola, equipo')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('PageBoundary: si la página falla, el panel sigue en pie', () => {
  it('versión nueva del panel (la página ya no está en el servidor): pide recargar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Page = lazyPage<object>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/Campaigns-x.js')))
    render(<PageBoundary><Suspense fallback={<p>Cargando</p>}><Page /></Suspense></PageBoundary>)
    expect(await screen.findByText(/Hay una versión nueva del panel/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Recargar/ })).toBeInTheDocument()
  })

  it('otro error al mostrarse: aviso propio en vez de la pantalla en blanco', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = () => {
      throw new Error('x is undefined')
    }
    render(<PageBoundary><Broken /></PageBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('Esta pantalla tuvo un problema al mostrarse')
  })

  it('reconoce los errores de descarga de los navegadores', () => {
    expect(isLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js'))).toBe(true) // Chrome
    expect(isLoadError(new TypeError('error loading dynamically imported module'))).toBe(true) // Firefox
    expect(isLoadError(new TypeError('Importing a module script failed.'))).toBe(true) // Safari
    expect(isLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true) // Vite
    expect(isLoadError(new TypeError("Cannot read properties of undefined (reading 'length')"))).toBe(false)
  })
})

describe('preloadPages: adelanta las del rol con el navegador libre', () => {
  const page = () => Object.assign(() => null, { preload: vi.fn(() => Promise.resolve()) })

  it('las trae todas, de a una, cuando el navegador queda libre', async () => {
    vi.useFakeTimers()
    const a = page()
    const b = page()
    preloadPages([a, b])
    expect(a.preload).not.toHaveBeenCalled()
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    expect(a.preload).toHaveBeenCalledTimes(1)
    expect(b.preload).toHaveBeenCalledTimes(1)
  })

  it('una que falla no frena a las demás', async () => {
    vi.useFakeTimers()
    const a = Object.assign(() => null, { preload: vi.fn(() => Promise.reject(new Error('sin señal'))) })
    const b = page()
    preloadPages([a, b])
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    expect(b.preload).toHaveBeenCalledTimes(1)
  })

  it('al salir antes de tiempo no descarga nada', async () => {
    vi.useFakeTimers()
    const a = page()
    preloadPages([a])()
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    expect(a.preload).not.toHaveBeenCalled()
  })

  it('con «ahorro de datos» no adelanta nada', async () => {
    vi.useFakeTimers()
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    try {
      const a = page()
      preloadPages([a])
      await act(async () => {
        await vi.runAllTimersAsync()
      })
      expect(a.preload).not.toHaveBeenCalled()
    } finally {
      delete (navigator as { connection?: unknown }).connection
    }
  })
})
