import { Suspense, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Mascot } from '../../components/brand/Mascot'
import { api } from '../api'
import { useAdmin } from '../context'
import { lazyPage, PageBoundary } from '../lazyPage'

/**
 * Cometa · su botón va en la barra de arriba (administrador y asesores), junto a Recargar y Crear: así no tapa nada de la pantalla, ni en el
 * computador ni en la app del celular. En el computador es una píldora con su nombre; en el celular, solo el ícono (redondo, como los demás).
 * Es liviano: el panel con el chat se descarga recién al abrirlo. Solo aparece si Cometa está encendido y la llave de Claude está puesta.
 * El panel sale por un portal al <body>: el encabezado tiene desenfoque de fondo y eso encerraría a un `fixed` dentro de él.
 */

export interface CrabyStatus { enabled: boolean; configured: boolean; daily_limit: number; used_today: number }

const CrabyPanel = lazyPage(() => import('./CrabyPanel'))

export function CrabyLauncher() {
  const { me } = useAdmin()
  const [status, setStatus] = useState<CrabyStatus | null>(null)
  const [open, setOpen] = useState(false)
  const allowed = me.role === 'admin' || me.role === 'advisor'
  useEffect(() => {
    if (!allowed) return
    let off = false
    api.get<CrabyStatus>('craby/status').then((s) => { if (!off) setStatus(s) }, () => undefined)
    return () => { off = true }
  }, [allowed])
  if (!allowed || !status?.enabled || !status.configured) return null
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Abrir Cometa, tu asistente"
        aria-expanded={open}
        title="Cometa, tu asistente"
        className="inline-flex size-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-white text-navy ring-2 ring-navy/15 transition hover:ring-navy/40 active:scale-95 aria-expanded:ring-navy/40 lg:w-auto lg:pl-2.5 lg:pr-3.5"
      >
        <Mascot name="paracaidas" className="w-[26px] shrink-0" />
        <span aria-hidden className="hidden font-brand text-[15px] leading-none lg:inline">Cometa</span>
      </button>
      {open && createPortal(
        // Si el panel de Cometa no baja (versión nueva publicada o sin señal), el aviso sale aquí y el resto del panel sigue en pie.
        <div className="fixed inset-x-3 bottom-[calc(5.75rem+max(1.25rem,env(safe-area-inset-bottom)))] z-50 lg:bottom-6 lg:left-auto lg:right-6 lg:w-96">
          <PageBoundary>
            <Suspense fallback={null}>
              <CrabyPanel status={status} onStatus={setStatus} onClose={() => setOpen(false)} />
            </Suspense>
          </PageBoundary>
        </div>,
        document.body,
      )}
    </>
  )
}
