import { useEffect, useState } from 'react'
import { MapPin, Pencil } from 'lucide-react'
import { api } from './api'
import { useAction } from './hooks'
import { expLabel } from './labels'
import { day } from './format'
import { ModalFooter } from './Actions'
import { LodgingPicker } from './lodgings/LodgingsPage'
import { Button, Modal, Notice, cx } from './ui'

/** Otra reserva próxima del mismo cliente (misma compra o mismo celular) que puede cambiar junto con esta. */
export interface LodgingSibling { id: string; experience_id: string; plan_name: string | null; hotel_name: string | null; date: string; lodging: string | null }

/**
 * Cambiar el hotel (lugar de recogida) de una reserva, directo y sin aprobación. Si el cliente tiene otras reservas próximas (una venta de
 * varios productos son varias reservas), las muestra y por defecto las cambia también: así el conductor de cada actividad lo recoge en el
 * mismo sitio.
 */
export function LodgingModal({ bookingId, name, current, onClose, onDone }: { bookingId: string; name: string; current: string | null; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(current ?? '')
  const [siblings, setSiblings] = useState<LodgingSibling[] | null>(null)
  const [others, setOthers] = useState(true)
  const [saved, setSaved] = useState<number | null>(null)
  useEffect(() => {
    let off = false
    api.rpc<LodgingSibling[]>('booking_lodging_siblings', { p_booking: bookingId }).then((r) => { if (!off) setSiblings(Array.isArray(r.result) ? r.result : []) }, () => { if (!off) setSiblings([]) })
    return () => { off = true }
  }, [bookingId])
  const many = (siblings?.length ?? 0) > 0
  const act = useAction(async () => {
    const r = await api.rpc<string[]>('set_booking_lodging', { p_booking: bookingId, p_lodging: value.trim(), p_others: many && others })
    setSaved(r.result?.length ?? 0)
    onDone()
  })
  const same = value.trim() === (current ?? '').trim()

  if (saved !== null) {
    return (
      <Modal title={`Hotel de ${name}`} onClose={onClose}>
        <Notice tone="success">
          {saved === 0 ? 'Ya tenía ese hotel: no hubo nada que cambiar.' : saved === 1 ? <>Listo: la recogida ahora es en <b>{value.trim()}</b>.</> : <>Listo: <b>{saved} reservas</b> quedaron con la recogida en <b>{value.trim()}</b>.</>}
        </Notice>
        <ModalFooter><Button variant="primary" onClick={onClose}>Cerrar</Button></ModalFooter>
      </Modal>
    )
  }
  return (
    <Modal title={`Cambiar hotel · ${name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <LodgingPicker label="Hotel o alojamiento del cliente" hint="Lugar donde se recoge al cliente. Si no está en la lista, agrégalo." value={value} onChange={setValue} />
        {many && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-white px-4 py-3 ring-2 ring-navy/10">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={others} onChange={(e) => setOthers(e.target.checked)} />
            <span className="min-w-0">
              <span className="block text-sm font-bold text-navy">Cambiarlo también en sus otras reservas</span>
              <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                {siblings!.map((s) => (
                  <li key={s.id}>{expLabel(s.experience_id, s.plan_name, s.hotel_name)} · {day(s.date, false)}{s.lodging ? ` · hoy: ${s.lodging}` : ' · sin hotel'}</li>
                ))}
              </ul>
            </span>
          </label>
        )}
        <Notice tone="info">El cambio queda guardado de una vez (sin aprobación) y se registra en el historial de la reserva.</Notice>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={value.trim().length < 2 || siblings === null || (same && !(many && others))}>Guardar hotel</Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

/** Renglón «Recogida: Hotel X · Cambiar» (o «Sin hotel · Agregar hotel») para las listas y fichas de reservas. */
export function LodgingLine({ lodging, onEdit, className }: { lodging: string | null; onEdit?: () => void; className?: string }) {
  return (
    <p className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-700', className)}>
      <MapPin className="size-4 shrink-0 text-crab-strong" aria-hidden />
      <span className={lodging ? undefined : 'font-semibold text-amber-700'}>{lodging ? <>Recogida: {lodging}</> : 'Sin hotel registrado'}</span>
      {onEdit && (
        <button type="button" onClick={onEdit} className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-xs font-extrabold text-deep underline hover:bg-sea-50">
          <Pencil className="size-3.5" aria-hidden /> {lodging ? 'Cambiar' : 'Agregar hotel'}
        </button>
      )}
    </p>
  )
}
