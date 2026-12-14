import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useQuery } from '../hooks'
import { addDays, longDay, todayIso } from '../format'
import { Button, Modal, Notice, cx } from '../ui'
import { cap, productLabel, seatText, seatTone, soldSeats, turnClosed, turnLabel, type AdminSlot, type Board, type OwnSlot } from './model'

/**
 * Cupos para el celular: se elige UN producto y se ve una SEMANA como cuadrícula (días hacia abajo, salidas hacia el lado) con el número
 * de cupos libres en grande y en color. Tocar una casilla abre su detalle (de dónde sale el número). La comparten el panel del
 * administrador / asesores (Operación → Disponibilidad) y el del guía (Disponibilidad e Inicio). Las cuentas las hace la base.
 */

type AnySlot = AdminSlot | OwnSlot
const isOwn = (s: AnySlot): s is OwnSlot => 'mine' in s

/** Colores de estado del panel (los mismos de las insignias). */
export const TONE_CELL = {
  success: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-900 ring-amber-300',
  danger: 'bg-rose-50 text-rose-800 ring-rose-200',
  neutral: 'bg-slate-50 text-slate-500 ring-slate-200',
  info: 'bg-sky-50 text-sky-800 ring-sky-200',
} as const

/** Los 7 días que muestra la semana desde `start`, con la consulta del tablero (se actualiza sola cada 30 s). */
export function useSeatsWeek(product: string, start: string) {
  return useQuery<Board<AnySlot>>(product ? 'availability-board' : null, { from: start, to: addDays(start, 6), experience: product }, { refreshMs: 30_000 })
}

/** La llave de una salida (producto, día y hora), para cruzar el tablero con otros datos de esa salida. */
export const slotKey = (s: Pick<AnySlot, 'experience_id' | 'date' | 'turn'>): string => `${s.experience_id}|${s.date}|${s.turn}`

/**
 * Cupos que NO se presentaron en las salidas de HOY (reservas de Parasail Cartagena «no asistió» + ventas de aliados «no se presentó»), por salida.
 * Solo hace falta cuando alguna salida de hoy ya pasó (las casillas de días futuros no lo muestran). Si la consulta falla, se ve sin ese dato.
 */
export function useNoShows(enabled: boolean): Map<string, number> {
  const today = todayIso()
  const r = useQuery<{ rows: { experience_id: string; date: string; turn: string; units: number }[] }>(enabled ? 'availability-no-shows' : null, { from: today, to: today }, { refreshMs: 30_000 })
  return new Map((r.data?.rows ?? []).map((x) => [slotKey(x), x.units]))
}

/** «lun» + «9» (el mes va en el selector de semana). */
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-CO', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')
const dayNum = (iso: string) => Number(iso.slice(8, 10))
const monthShort = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-CO', { month: 'short', timeZone: 'UTC' }).replace('.', '')

// ---------------------------------------------------------------------------------------------------------------
export function ProductTabs({ products, value, onChange }: { products: string[]; value: string; onChange: (p: string) => void }) {
  if (products.length < 2) return null
  return (
    <div role="group" aria-label="Producto" className="grid gap-1 rounded-2xl bg-white p-1 shadow-card ring-1 ring-sea/15" style={{ gridTemplateColumns: `repeat(${products.length}, minmax(0, 1fr))` }}>
      {products.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={value === p}
          onClick={() => onChange(p)}
          // «Parasail» puede ir en 2 renglones en el celular: juntos y centrados, sin estirar la barra.
          className={cx('min-h-11 rounded-xl px-2 text-sm font-extrabold leading-tight transition', value === p ? 'bg-deep text-white shadow-sm' : 'text-deep hover:bg-sea-50')}
        >
          {productLabel(p)}
        </button>
      ))}
    </div>
  )
}

export function WeekPager({ start, onChange }: { start: string; onChange: (d: string) => void }) {
  const today = todayIso()
  const end = addDays(start, 6)
  const label = monthShort(start) === monthShort(end) ? `${dayNum(start)} – ${dayNum(end)} ${monthShort(end)}` : `${dayNum(start)} ${monthShort(start)} – ${dayNum(end)} ${monthShort(end)}`
  const btn = 'grid size-11 shrink-0 place-items-center rounded-full bg-white text-deep ring-2 ring-deep/15 transition hover:ring-deep/40 disabled:opacity-35'
  return (
    <div className="flex items-center gap-2">
      <button type="button" className={btn} aria-label="Semana anterior" disabled={start <= today} onClick={() => onChange(addDays(start, -7) < today ? today : addDays(start, -7))}>
        <ChevronLeft className="size-5" aria-hidden />
      </button>
      <div className="min-w-0 flex-1 text-center">
        <p className="font-brand text-lg leading-tight text-navy">{label}</p>
        {start === today ? <p className="text-xs font-bold text-slate-500">Desde hoy</p> : (
          <button type="button" className="text-xs font-extrabold text-deep underline" onClick={() => onChange(today)}>Volver a hoy</button>
        )}
      </div>
      <button type="button" className={btn} aria-label="Semana siguiente" onClick={() => onChange(addDays(start, 7))}>
        <ChevronRight className="size-5" aria-hidden />
      </button>
    </div>
  )
}

export function SeatsLegend() {
  const item = (tone: keyof typeof TONE_CELL, label: string) => (
    <span className="inline-flex items-center gap-1.5"><span className={cx('size-3 rounded ring-1 ring-inset', TONE_CELL[tone])} aria-hidden />{label}</span>
  )
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-600">
      {item('success', 'Hay cupo')}
      {item('warning', 'Pocos')}
      {item('danger', 'Agotado')}
      <span className="text-slate-500">· Toca un número para ver el detalle</span>
    </p>
  )
}

/** Una casilla: los cupos libres en grande y, debajo, «de 15». */
export function SeatCell({ s, onPick, wide, label, noShow = 0 }: { s: AnySlot; onPick: (s: AnySlot) => void; wide?: boolean; label: string; noShow?: number }) {
  const tone = seatTone(s.available, s.capacity)
  const over = !isOwn(s) && s.over > 0 ? s.over : 0
  const special = !isOwn(s) && s.overridden
  // La salida ya pasó (cierra 30 min después de su hora): se ve «Ya salió» en gris con los cupos con que salió (antes decía siempre
  // «sin ventas», aunque hubiera vendido) y, si los hubo, cuántos no se presentaron: esos SIGUEN contando como vendidos. Al tocarla se
  // ve el detalle, sin registrar.
  if (turnClosed(s.date, s.turn)) {
    const sold = soldSeats(s)
    const missed = Math.min(Math.max(noShow, 0), sold)
    const absent = missed > 0 ? `${missed} no se ${missed === 1 ? 'presentó' : 'presentaron'}` : ''
    const went = sold > 0 ? `${sold} ${sold === 1 ? 'cupo vendido' : 'cupos vendidos'}${absent ? ` · ${absent}` : ''}` : 'sin ventas'
    return (
      <button
        type="button"
        onClick={() => onPick(s)}
        aria-label={`${label}: ya salió ${sold > 0 ? `con ${went}` : went}`}
        className={cx('w-full rounded-xl ring-1 ring-inset transition active:scale-[0.97]', wide ? 'flex min-h-12 flex-col justify-center px-3 py-1.5 text-left' : 'flex min-h-14 flex-col items-center justify-center px-1', TONE_CELL.neutral, sold > 0 && 'text-slate-700')}
      >
        {wide ? (
          <>
            <span className="text-xs font-extrabold">Ya salió <span className="font-bold">· {sold > 0 ? `con ${sold} ${sold === 1 ? 'cupo vendido' : 'cupos vendidos'}` : 'sin ventas'}</span></span>
            {missed > 0 && <span className="text-xs font-bold text-rose-700">{absent}</span>}
          </>
        ) : (
          <>
            <span className="text-xs font-extrabold">Ya salió</span>
            <span className="mt-0.5 text-center text-[10px] font-bold leading-tight opacity-80">{sold > 0 ? `${sold} ${sold === 1 ? 'cupo' : 'cupos'}` : 'sin ventas'}{missed > 0 && <span className="block text-rose-700">{missed} no llegó</span>}</span>
          </>
        )}
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={() => onPick(s)}
      aria-label={`${label}: ${seatText(s.available, s.capacity)}${s.capacity !== null ? ` de ${s.capacity}` : ''}`}
      className={cx(
        'relative w-full rounded-xl ring-1 ring-inset transition active:scale-[0.97]',
        wide ? 'flex min-h-12 items-center justify-between gap-3 px-3 text-left' : 'flex min-h-14 flex-col items-center justify-center px-1',
        TONE_CELL[tone],
        special && 'outline outline-2 outline-offset-1 outline-navy/40',
      )}
    >
      {s.capacity === null ? (
        <span className="text-xs font-bold">Sin límite</span>
      ) : wide ? (
        <>
          <span><b className="text-xl font-extrabold tabular-nums">{s.available}</b> <span className="text-sm font-bold">{s.available === 0 ? 'agotado' : s.available === 1 ? 'libre' : 'libres'}</span></span>
          <span className="text-xs font-bold opacity-80">de {s.capacity}</span>
        </>
      ) : (
        <>
          <b className="text-xl font-extrabold leading-none tabular-nums">{s.available}</b>
          <span className="mt-0.5 text-[10px] font-bold leading-none opacity-80">{s.available === 0 ? 'agotado' : `de ${s.capacity}`}</span>
        </>
      )}
      {over > 0 && <span className="absolute -right-1 -top-1.5 rounded-full bg-coral-strong px-1.5 text-[10px] font-extrabold leading-4 text-white">+{over}</span>}
    </button>
  )
}

/** La semana de UN producto: días hacia abajo y salidas hacia el lado. */
export function SeatsGrid({ slots, from, onPick }: { slots: AnySlot[]; from: string; onPick: (s: AnySlot) => void }) {
  const today = todayIso()
  const noShows = useNoShows(slots.some((s) => s.date === today && turnClosed(s.date, s.turn)))
  const turns = [...new Set(slots.map((s) => s.turn))].sort()
  const days = [...new Set(slots.map((s) => s.date))].sort()
  if (!turns.length) return null
  const wide = turns.length === 1
  const at = (d: string, t: string) => slots.find((s) => s.date === d && s.turn === t)
  return (
    <table className="w-full table-fixed border-separate border-spacing-x-1.5 border-spacing-y-1.5" aria-label={`Cupos libres desde ${from}`}>
      <thead>
        <tr>
          <th scope="col" className="w-16 text-left text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Día</th>
          {turns.map((t) => (
            <th key={t} scope="col" className="text-center text-xs font-extrabold leading-tight text-navy">
              {wide ? `Salida ${turnLabel(t)}` : <>{turnLabel(t).split(' ')[0]}<span className="block text-[10px] font-bold text-slate-500">{turnLabel(t).split(' ').slice(1).join(' ')}</span></>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {days.map((d) => (
          <tr key={d}>
            <th scope="row" className={cx('rounded-xl px-1.5 text-left align-middle', d === today && 'bg-sand')}>
              <span className="block text-[11px] font-bold uppercase text-slate-500">{d === today ? 'Hoy' : weekday(d)}</span>
              <span className="block text-lg font-extrabold leading-tight text-navy tabular-nums">{dayNum(d)}</span>
            </th>
            {turns.map((t) => {
              const s = at(d, t)
              return <td key={t}>{s ? <SeatCell s={s} onPick={onPick} wide={wide} label={`${cap(longDay(d))}, ${turnLabel(t)}`} noShow={noShows.get(slotKey(s))} /> : null}</td>
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** «15 cupos por salida» (o «varía según el día» si hay cupos especiales). */
export function capacityText(slots: AnySlot[]): string {
  const caps = [...new Set(slots.filter((s) => s.capacity !== null).map((s) => s.capacity))]
  if (!slots.length) return ''
  if (!caps.length) return 'Sin límite de cupos configurado'
  return caps.length === 1 ? `${caps[0]} cupos por salida` : 'Cupos por salida: varía según el día'
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * Detalle de una casilla: el número grande, una barra con de dónde sale y la lista con cada parte. `bookings`: la lista de reservas de la
 * salida (Operación → Disponibilidad), justo debajo del número, antes del desglose.
 */
export function SlotSheet({ s, onClose, onRegister, bookings }: { s: AnySlot; onClose: () => void; onRegister?: (s: OwnSlot) => void; bookings?: ReactNode }) {
  const parts = isOwn(s)
    ? [
        { label: 'Reservas de Parasail Cartagena', n: s.company, color: 'bg-deep' },
        { label: 'Tus unidades', n: s.mine, color: 'bg-coral-strong' },
        { label: 'Otros canales (en total)', n: s.others, color: 'bg-sun' },
      ]
    : [
        { label: `Reservas de Parasail Cartagena${s.company_n ? ` (${s.company_n} ${s.company_n === 1 ? 'reserva' : 'reservas'})` : ''}`, n: s.company, color: 'bg-deep' },
        { label: 'Pagando ahora en la web', n: s.held, color: 'bg-sea' },
        { label: 'Vendidas por proveedores (en total)', n: s.providers, color: 'bg-sun' },
      ]
  const used = parts.reduce((n, p) => n + p.n, 0)
  const scale = Math.max(s.capacity ?? 0, used, 1)
  const today = todayIso()
  return (
    <Modal title={`${productLabel(s.experience_id)} · ${turnLabel(s.turn)}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm font-bold text-slate-600">{cap(longDay(s.date))}</p>
        <div className={cx('rounded-2xl p-4 text-center ring-1 ring-inset', TONE_CELL[seatTone(s.available, s.capacity)])}>
          {s.capacity === null ? (
            <p className="text-lg font-extrabold">Sin límite de cupos</p>
          ) : (
            <>
              <p className="text-4xl font-extrabold tabular-nums">{s.available}</p>
              <p className="text-sm font-bold">{s.available === 0 ? 'Agotado' : `${s.available === 1 ? 'cupo libre' : 'cupos libres'} de ${s.capacity}`}</p>
            </>
          )}
        </div>
        {s.capacity !== null && (
          <div className="flex h-4 overflow-hidden rounded-full bg-slate-100 ring-1 ring-inset ring-slate-200" aria-hidden>
            {parts.map((p) => p.n > 0 && <span key={p.label} className={p.color} style={{ width: `${(p.n / scale) * 100}%` }} />)}
          </div>
        )}
        {bookings}
        <ul className="divide-y divide-slate-100 rounded-2xl bg-white ring-1 ring-slate-200">
          {s.capacity !== null && <li className="flex items-center justify-between px-3 py-2.5 text-sm"><span className="text-slate-600">Capacidad de la salida</span><b className="tabular-nums">{s.capacity}</b></li>}
          {parts.map((p) => (
            <li key={p.label} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
              <span className="flex items-center gap-2 text-slate-700"><span className={cx('size-3 shrink-0 rounded-sm', p.color)} aria-hidden />{p.label}</span>
              <b className="tabular-nums">{p.n}</b>
            </li>
          ))}
          {s.capacity !== null && <li className="flex items-center justify-between px-3 py-2.5 text-base"><b>Libres</b><b className="tabular-nums">{s.available}</b></li>}
        </ul>
        {!isOwn(s) && s.overridden && <Notice tone="warning">Este día tiene un cupo especial{s.override_reason ? `: ${s.override_reason}` : ''}.</Notice>}
        {!isOwn(s) && s.over > 0 && <Notice tone="danger">Sobrecupo: hay {s.over} {s.over === 1 ? 'persona' : 'personas'} más que la capacidad. Las reservas no se cancelan solas; solo se bloquea vender más.</Notice>}
        {!isOwn(s) && s.held > 0 && <p className="text-xs text-slate-500">«Pagando ahora»: clientes de la web con el link de pago abierto. Si no pagan en 45 minutos, el cupo se libera solo.</p>}
        {turnClosed(s.date, s.turn) && s.date >= today && <Notice tone="info">Esta salida ya salió: las ventas se reciben hasta 30 minutos después de su hora.</Notice>}
        {isOwn(s) && onRegister && s.date >= today && s.available !== 0 && !turnClosed(s.date, s.turn) && (
          <Button variant="primary" className="min-h-12 w-full text-base" onClick={() => onRegister(s)}>
            <Plus className="size-5" aria-hidden /> Registrar venta
          </Button>
        )}
        <p className="text-center text-xs text-slate-500">Libres = capacidad − reservas − ventas de proveedores. Es el mismo número de la web.</p>
      </div>
    </Modal>
  )
}
