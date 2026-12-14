import { useEffect, useId, useState } from 'react'
import { Check, ClipboardCopy } from 'lucide-react'
import { api, ApiFail } from './api'
import { buildSaleReport, type ReportBooking, type ReportPayment } from './saleReport'
import { Button, cx } from './ui'

/**
 * «Copiar reporte»: copia el reporte de la venta (todo ordenado, para pegar en el grupo de WhatsApp del equipo) SIN mostrar el texto.
 * El reporte se arma apenas se abre la pantalla (así el clic copia al instante: en el celular, el navegador solo deja copiar dentro del
 * mismo toque) con las reservas y abonos que esa persona ve en el panel.
 */

interface OpsDetail { booking: ReportBooking; payments: ReportPayment[] }

/** Copia un texto: el portapapeles del navegador y, si no está (sitio sin https o navegador viejo), el método clásico. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* se intenta el método clásico */
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

export function CopyReportButton({ ids, document: doc, quoteCode, label = 'Copiar reporte', variant = 'secondary', className }: {
  ids: string[]; document?: string | null; quoteCode?: string | null; label?: string; variant?: 'primary' | 'secondary' | 'whatsapp'; className?: string
}) {
  const key = ids.join(',')
  const [report, setReport] = useState<{ key: string; text: string | null; error: string | null } | null>(null)
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const helpId = useId()

  useEffect(() => {
    if (!key) return
    const ctl = new AbortController()
    Promise.all(key.split(',').map((id) => api.get<OpsDetail>(`ops-bookings/${id}`, undefined, ctl.signal)))
      .then((all) => {
        if (ctl.signal.aborted) return
        setReport({ key, text: buildSaleReport({ bookings: all.map((d) => d.booking), payments: all.flatMap((d) => d.payments), document: doc, quoteCode }), error: null })
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return
        setReport({ key, text: null, error: e instanceof ApiFail ? e.message : 'No se pudo preparar el reporte.' })
      })
    return () => ctl.abort()
  }, [key, doc, quoteCode])

  const ready = report?.key === key ? report : null
  const copy = async () => {
    if (!ready?.text) return
    const ok = await copyText(ready.text)
    setState(ok ? 'copied' : 'failed')
    window.setTimeout(() => setState('idle'), 2500)
  }

  return (
    <div className={cx('space-y-1', className)}>
      <Button variant={variant} className="w-full sm:w-auto" disabled={!ready?.text} busy={!ready} onClick={() => void copy()} aria-describedby={helpId}>
        {state === 'copied' ? <Check className="size-4" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}
        {state === 'copied' ? '¡Copiado!' : label}
      </Button>
      <p id={helpId} role="status" className={cx('text-xs font-semibold', state === 'failed' || ready?.error ? 'text-red-700' : 'text-slate-500')}>
        {ready?.error
          ? ready.error
          : state === 'failed'
            ? 'No se pudo copiar. Intenta de nuevo.'
            : state === 'copied'
              ? 'Listo: pégalo en el grupo de WhatsApp.'
              : 'Copia la reserva completa (cliente, actividad, pago y saldo) para pegarla en el grupo.'}
      </p>
    </div>
  )
}
