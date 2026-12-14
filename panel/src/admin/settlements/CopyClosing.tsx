import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ClipboardCopy } from 'lucide-react'
import { api } from '../api'
import { copyText } from '../CopyReport'
import { Button } from '../ui'
import { buildClosingReport, type ClosingBooking, type ClosingPayment, type ClosingSettlement } from './closingReport'

interface SettlementDetail { settlement: { status: string; paid_at: string | null; payment_method: string | null; payment_reference: string | null; net_cop?: number | null; total_cop: number }; bookings: unknown[] }
const settlementOf = (id: string): Promise<ClosingSettlement | null> =>
  api.get<SettlementDetail>(`settlements/${id}`).then(
    ({ settlement: s, bookings }) => ({ status: s.status, paid_at: s.paid_at, payment_method: s.payment_method, payment_reference: s.payment_reference, net_cop: s.net_cop ?? s.total_cop, bookings_n: bookings.length }),
    () => null,
  )

/**
 * «Copiar para el grupo»: copia el cierre de la reserva (cada pago con quién lo recibió, las cuentas con el proveedor y, si ya se
 * liquidó, cuándo y con qué se pagó) para pegarlo en el grupo de WhatsApp; las fotos de los comprobantes las adjunta quien lo pega. Lee
 * la ficha del administrador (`bookings/:id`) y, si la reserva ya está en una liquidación, esa liquidación (`settlements/:id`).
 *
 * En el celular el navegador solo deja copiar dentro del mismo toque, así que el texto se prepara antes:
 *  · `eager` (la reserva abierta en la revisión): apenas se muestra el botón, y otra vez si cambia `version` (p. ej. se corrigió quién
 *    recibió un pago);
 *  · si no (la lista de una liquidación, con muchas reservas): al acercar el dedo o el mouse. Si aún no estaba listo al tocar, se copia
 *    en cuanto llega y, si el navegador no lo deja, el botón pide tocar otra vez (ya está listo).
 */
export function CopyClosingButton({ bookingId, eager = false, version = '', small = true, label = 'Copiar para el grupo' }: {
  bookingId: string; eager?: boolean; version?: string; small?: boolean; label?: string
}) {
  const key = `${bookingId}|${version}`
  const [text, setText] = useState<{ key: string; value: string } | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'copied' | 'again' | 'failed'>('idle')
  const pending = useRef<Promise<string | null> | null>(null)
  const pendingKey = useRef('')

  const load = useCallback((): Promise<string | null> => {
    if (pending.current && pendingKey.current === key) return pending.current
    pendingKey.current = key
    pending.current = api.get<{ booking: ClosingBooking; payments: ClosingPayment[] }>(`bookings/${bookingId}`)
      .then(async (d) => {
        // Ya liquidada: el mensaje dice cuándo se pagó, con qué y la referencia (si no se puede leer la liquidación, sale sin eso).
        const settlement = d.booking.settlement_id ? await settlementOf(d.booking.settlement_id) : null
        const value = buildClosingReport({ ...d, settlement })
        setText({ key, value })
        return value
      })
      .catch(() => { pending.current = null; return null })
    return pending.current
  }, [bookingId, key])

  useEffect(() => { if (eager) void load() }, [eager, load])

  const ready = text?.key === key ? text.value : null
  const flash = (s: typeof state) => { setState(s); window.setTimeout(() => setState('idle'), 2500) }
  const copy = async () => {
    if (ready) { flash((await copyText(ready)) ? 'copied' : 'failed'); return }
    setState('loading')
    const value = await load()
    if (!value) { flash('failed'); return }
    flash((await copyText(value)) ? 'copied' : 'again')
  }

  return (
    <Button
      small={small}
      busy={state === 'loading'}
      onPointerEnter={() => void load()}
      onFocus={() => void load()}
      onTouchStart={() => void load()}
      onClick={() => void copy()}
      title="Copia la reserva completa (cliente, actividad, pagos con quién los recibió y la liquidación) para pegarla en el grupo de WhatsApp"
    >
      {state === 'copied' ? <Check className="size-4" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}
      <span role="status">{state === 'copied' ? '¡Copiado! Pégalo en el grupo' : state === 'again' ? 'Listo: toca otra vez para copiar' : state === 'failed' ? 'No se pudo copiar' : label}</span>
    </Button>
  )
}
