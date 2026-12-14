import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import { reloadApp } from './reload'
import { cx } from './ui'

/**
 * «Actualizar»: recarga la app completa (datos nuevos y la versión más reciente del panel). Va en el encabezado de TODOS los paneles
 * (administrador, asesores, recepción, disponibilidad y conductor), en el celular y en el computador: instalada en la pantalla de
 * inicio la app no tiene barra de dirección ni botón de recargar del navegador. Se queda en la misma pantalla.
 * `tone`: 'dark' sobre encabezados azules (disponibilidad, conductor); 'light' sobre el encabezado claro (asesores y administrador).
 */
export function RefreshButton({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      onClick={() => { setBusy(true); reloadApp() }}
      aria-label="Recargar la app"
      title="Actualizar"
      className={cx(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-extrabold transition active:scale-95',
        tone === 'dark' ? 'bg-white/10 text-cream hover:bg-white/20' : 'bg-white text-deep ring-2 ring-navy/15 hover:ring-navy/40',
        className,
      )}
    >
      <RotateCw className={cx('size-[18px]', busy && 'animate-spin')} aria-hidden />
      {/* Solo el ícono (redondo, como la bandeja y la campana); el nombre sale al pasar el mouse. */}
    </button>
  )
}
