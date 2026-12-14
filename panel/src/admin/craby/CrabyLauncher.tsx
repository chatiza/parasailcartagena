import { Suspense, useEffect, useState } from 'react'
import { Mascot } from '../../components/brand/Mascot'
import { api } from '../api'
import { useAdmin } from '../context'
import { lazyPage, PageBoundary } from '../lazyPage'

/**
 * Copiloto · el botón flotante (administrador y asesores). Es liviano: el panel con el chat se descarga recién al abrirlo. Solo aparece si
 * Copiloto está encendido y la llave de Claude está puesta.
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
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir Copiloto, tu asistente"
          className="fixed bottom-[calc(5.75rem+max(1.25rem,env(safe-area-inset-bottom)))] right-3 z-40 flex items-center gap-2 rounded-full border-[3px] border-navy bg-sun py-1.5 pl-1.5 pr-4 font-brand text-navy shadow-card transition hover:-translate-y-0.5 active:translate-y-px lg:bottom-6 lg:right-6"
        >
          <span aria-hidden className="grid size-10 place-items-center rounded-full bg-white ring-2 ring-navy/15"><Mascot name="paracaidas" className="w-8" /></span>
          <span className="text-lg leading-none">Copiloto</span>
        </button>
      )}
      {open && (
        // Si el panel de Copiloto no baja (versión nueva publicada o sin señal), el aviso sale aquí y el resto del panel sigue en pie.
        <div className="fixed inset-x-3 bottom-[calc(5.75rem+max(1.25rem,env(safe-area-inset-bottom)))] z-50 lg:bottom-6 lg:left-auto lg:right-6 lg:w-96">
          <PageBoundary>
            <Suspense fallback={null}>
              <CrabyPanel status={status} onStatus={setStatus} onClose={() => setOpen(false)} />
            </Suspense>
          </PageBoundary>
        </div>
      )}
    </>
  )
}
