import { useState } from 'react'
import { Plus, RotateCcw, Settings2 } from 'lucide-react'
import { api } from '../api'
import { DateField } from '../../components/DateField'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { day, todayIso } from '../format'
import { Button, Card, Empty, ErrorState, Field, Loading, Modal, Notice, Page, PageTitle, RefreshButton, Select, TextInput, cx } from '../ui'
import { PRODUCTS, cap, productLabel, turnLabel, type AdminSlot } from '../availability/model'
import { ProductTabs, SeatsGrid, SeatsLegend, SlotSheet, WeekPager, capacityText, useSeatsWeek } from '../availability/SeatsBoard'
import { SlotBookings } from '../availability/SlotBookings'

/**
 * Operación → Disponibilidad (administrador y asesores): el inventario ÚNICO que comparten la web, el panel de asesores, el de
 * disponibilidad y los proveedores. Disponibles = capacidad − reservas de la empresa (confirmadas + pagos en curso) − proveedores.
 * Los proveedores se ven solo en TOTAL: ni el administrador ve qué o cuánto vendió cada uno. Solo el administrador configura la capacidad.
 */

interface Config {
  turns: { experience_id: string; turn: string; capacity: number | null; active: boolean }[]
  overrides: { experience_id: string; date: string; turn: string; capacity: number; reason: string | null }[]
}

function TurnRow({ t, onDone }: { t: Config['turns'][number]; onDone: () => void }) {
  const [cap, setCap] = useState(t.capacity === null ? '' : String(t.capacity))
  const save = useAction(async (active: boolean) => {
    await api.rpc('admin_save_inventory_turn', { p_experience: t.experience_id, p_turn: t.turn, p_capacity: cap === '' ? null : Number(cap), p_active: active })
    onDone()
  })
  const changed = (cap === '' ? null : Number(cap)) !== t.capacity
  return (
    <li className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 py-2', !t.active && 'opacity-60')}>
      <span className="w-20 shrink-0 text-sm font-extrabold text-navy">{turnLabel(t.turn)}</span>
      {/* Campo angosto (el estilo base de los campos ocupa todo el ancho). */}
      <span className="w-28 shrink-0">
        <TextInput aria-label={`Capacidad de ${productLabel(t.experience_id)} a las ${turnLabel(t.turn)}`} inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="Sin límite" className="text-center font-extrabold" disabled={!t.active} />
      </span>
      <span className="text-xs font-semibold text-slate-600" aria-hidden>cupos</span>
      <span className="ml-auto flex items-center gap-1">
        {t.active && changed && <Button small variant="primary" busy={save.busy} onClick={() => void save.run(true)}>Guardar</Button>}
        <Button small variant="ghost" busy={save.busy} onClick={() => void save.run(!t.active)}>{t.active ? 'Retirar' : 'Reactivar'}</Button>
      </span>
      {save.error && <span role="alert" className="w-full text-xs font-bold text-coral-dark">{save.error}</span>}
    </li>
  )
}

/**
 * Configurar capacidad de UN producto a la vez: el de la pestaña desde la que se abrió (en Parasail abre Parasail), con las mismas pestañas
 * arriba para cambiarlo sin cerrar; la pestaña de la página cambia con ella. Así «Agregar horario» y «Cupos por fechas» no pueden quedar
 * en otro producto. El administrador ve los 3 productos; el admin del operador (panel de disponibilidad) solo los suyos (`products`).
 */
export function CapacityModal({ product, onProduct, onClose, onDone, products = PRODUCTS }: { product: string; onProduct: (p: string) => void; onClose: () => void; onDone: () => void; products?: readonly string[] }) {
  const today = todayIso()
  const cfg = useQuery<Config>('inventory-config')
  const reload = () => {
    cfg.reload()
    onDone()
  }
  const name = productLabel(product)
  const turns = (cfg.data?.turns ?? []).filter((t) => t.experience_id === product)
  const activeTurns = turns.filter((t) => t.active)
  const overrides = (cfg.data?.overrides ?? []).filter((o) => o.experience_id === product)
  const [add, setAdd] = useState({ turn: '', capacity: '' })
  const addTurn = useAction(async () => {
    await api.rpc('admin_save_inventory_turn', { p_experience: product, p_turn: add.turn, p_capacity: add.capacity === '' ? null : Number(add.capacity), p_active: true })
    setAdd({ turn: '', capacity: '' })
    reload()
  })
  const [ov, setOv] = useState({ from: today, to: today, turn: '', capacity: '', reason: '' })
  // Un horario elegido con otro producto no existe en este: vuelve a «Todos los horarios».
  const ovTurn = activeTurns.some((t) => t.turn === ov.turn) ? ov.turn : ''
  const saveOv = useAction(async (remove: boolean) => {
    await api.rpc('admin_set_inventory_override', {
      p_experience: product, p_from: ov.from, p_to: ov.to, p_turn: ovTurn || null, p_capacity: remove ? null : Number(ov.capacity), p_reason: ov.reason.trim() || null,
    })
    reload()
  })
  const removeOne = useAction(async (o: Config['overrides'][number]) => {
    await api.rpc('admin_set_inventory_override', { p_experience: o.experience_id, p_from: o.date, p_to: o.date, p_turn: o.turn, p_capacity: null })
    reload()
  })
  const pick = (p: string) => {
    // Un error de otro producto no se queda pegado en este.
    addTurn.clear()
    saveOv.clear()
    removeOne.clear()
    onProduct(p)
  }
  return (
    <Modal title="Configurar capacidad" onClose={onClose} wide>
      <div className="space-y-5">
        <ProductTabs products={[...products]} value={product} onChange={pick} />
        <Notice>
          <b>Capacidad base</b>: cupos de cada salida, todos los días. Vacía = sin límite (no se bloquea nada). Las reservas web con el pago en curso retienen su cupo 45 minutos.
        </Notice>
        {cfg.loading && <Loading rows={3} />}
        {cfg.error && !cfg.data && <ErrorState message={cfg.error.message} onRetry={cfg.reload} />}
        {cfg.data && (
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wide text-navy/60">Capacidad base · {name}</h3>
            {turns.length === 0 ? (
              <p className="py-2 text-sm text-slate-600">{name} todavía no tiene horarios: agrégale uno abajo.</p>
            ) : (
              <ul className="divide-y divide-navy/5">
                {turns.map((t) => <TurnRow key={`${t.experience_id}|${t.turn}|${t.capacity}|${t.active}`} t={t} onDone={reload} />)}
              </ul>
            )}
          </section>
        )}
        <form className="space-y-2 rounded-2xl bg-sea-50/60 p-3 ring-1 ring-sea/20" onSubmit={(e) => { e.preventDefault(); void addTurn.run() }}>
          <h3 className="text-xs font-bold uppercase tracking-wide text-navy/60">Agregar horario a {name}</h3>
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[10rem_8rem_auto] sm:justify-start">
            <Field label="Hora">{(id) => <TextInput id={id} type="time" value={add.turn} onChange={(e) => setAdd({ ...add, turn: e.target.value })} required />}</Field>
            <Field label="Cupos">{(id) => <TextInput id={id} inputMode="numeric" value={add.capacity} onChange={(e) => setAdd({ ...add, capacity: e.target.value.replace(/\D/g, '') })} placeholder="Sin límite" />}</Field>
            <Button type="submit" variant="primary" className="col-span-2 sm:col-span-1" busy={addTurn.busy}><Plus className="size-4" aria-hidden /> Agregar</Button>
          </div>
          {addTurn.error && <p role="alert" className="text-xs font-bold text-coral-dark">{addTurn.error}</p>}
        </form>

        <section className="space-y-3 rounded-2xl bg-amber-50/60 p-3 ring-1 ring-amber-200">
          <h3 className="text-xs font-bold uppercase tracking-wide text-amber-900">Cupos por fechas · {name}</h3>
          <p className="text-xs text-slate-700">Para cerrar un día (0 cupos) o cambiar el cupo esas fechas (p. ej. menos caballos). Las reservas que ya existen no se cancelan solas.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Desde">{(id) => <DateField id={id} min={today} value={ov.from} placeholder="Elige el día" onChange={(v) => setOv({ ...ov, from: v, to: v > ov.to ? v : ov.to })} />}</Field>
            <Field label="Hasta">{(id) => <DateField id={id} min={ov.from || today} value={ov.to} placeholder="Elige el día" onChange={(v) => setOv({ ...ov, to: v })} />}</Field>
            <Field label="Horario">{(id) => <Select id={id} value={ovTurn} onChange={(e) => setOv({ ...ov, turn: e.target.value })}><option value="">Todos los horarios</option>{activeTurns.map((t) => <option key={t.turn} value={t.turn}>{turnLabel(t.turn)}</option>)}</Select>}</Field>
            <Field label="Cupos ese día">{(id) => <TextInput id={id} inputMode="numeric" value={ov.capacity} onChange={(e) => setOv({ ...ov, capacity: e.target.value.replace(/\D/g, '') })} placeholder="0 = cerrado" />}</Field>
            <div className="sm:col-span-2"><Field label="Motivo (opcional)">{(id) => <TextInput id={id} maxLength={200} value={ov.reason} onChange={(e) => setOv({ ...ov, reason: e.target.value })} placeholder="Ej.: mantenimiento" />}</Field></div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button busy={saveOv.busy} onClick={() => void saveOv.run(true)} title="Esas fechas vuelven a la capacidad base"><RotateCcw className="size-4" aria-hidden /> Restablecer</Button>
            <Button variant="primary" busy={saveOv.busy} disabled={ov.capacity === '' || !ov.from || !ov.to} onClick={() => void saveOv.run(false)}>Aplicar</Button>
          </div>
          {saveOv.error && <Notice tone="danger">{saveOv.error}</Notice>}
          {removeOne.error && <Notice tone="danger">{removeOne.error}</Notice>}
          {overrides.length > 0 && (
            <ul className="divide-y divide-amber-200 text-sm">
              {overrides.map((o) => (
                <li key={`${o.experience_id}${o.date}${o.turn}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><b>{cap(day(o.date, false))}</b> · {turnLabel(o.turn)} → <b>{o.capacity === 0 ? 'cerrado' : `${o.capacity} cupos`}</b>{o.reason ? ` · ${o.reason}` : ''}</span>
                  <Button small variant="ghost" busy={removeOne.busy} onClick={() => void removeOne.run(o)}>Quitar</Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  )
}

export default function Availability() {
  const { me } = useAdmin()
  const today = todayIso()
  const [product, setProduct] = useState<string>(PRODUCTS[0])
  const [start, setStart] = useState(today)
  const [config, setConfig] = useState(false)
  const [picked, setPicked] = useState<AdminSlot | null>(null)
  const board = useSeatsWeek(product, start)
  const slots = (board.data?.slots ?? []) as AdminSlot[]
  const controlled = slots.some((s) => s.capacity !== null)
  // Horarios activos del producto (para repartir sus reservas por hora como la base).
  const turns = [...new Set(slots.map((s) => s.turn))]
  return (
    // Centrada, con el título en el mismo ancho que el tablero: todo alineado y sin huecos a un lado.
    <Page width="medium">
      <PageTitle
        title="Disponibilidad"
        sub="Cupos libres por salida: los mismos que ven la web, los asesores y los guías."
        actions={
          <>
            <RefreshButton onClick={board.reload} busy={board.refreshing} />
            {me.role === 'admin' && <Button small variant="primary" onClick={() => setConfig(true)}><Settings2 className="size-4" aria-hidden /> Configurar capacidad</Button>}
          </>
        }
      />
      <div className="space-y-4">
        <ProductTabs products={[...PRODUCTS]} value={product} onChange={setProduct} />
        <WeekPager start={start} onChange={setStart} />
        {board.data && !controlled && (
          <Notice tone="warning">{productLabel(product)} todavía no tiene cupos configurados: no se bloquea nada por cupos.{me.role === 'admin' ? ' Usa «Configurar capacidad».' : ''}</Notice>
        )}
        {(board.data?.unassigned.length ?? 0) > 0 && (
          <Notice tone="warning">
            Reservas sin hora de salida (no descuentan cupo). Ábrelas y asígnales la hora:{' '}
            {board.data!.unassigned.map((u) => `${cap(day(u.date, false))} (${u.bookings} ${u.bookings === 1 ? 'reserva' : 'reservas'} · ${u.pax} pers.)`).join(' · ')}
          </Notice>
        )}
        {board.loading && <Loading />}
        {board.error && !board.data && <ErrorState message={board.error.message} onRetry={board.reload} />}
        {board.data && slots.length === 0 && <Empty title="Este producto no tiene salidas activas" />}
        {slots.length > 0 && (
          <Card>
            <p className="mb-2 text-sm font-bold text-navy">{capacityText(slots)}</p>
            <SeatsGrid slots={slots} from={start} onPick={(s) => setPicked(s as AdminSlot)} />
            <div className="mt-3"><SeatsLegend /></div>
          </Card>
        )}
      </div>
      {picked && <SlotSheet s={picked} onClose={() => setPicked(null)} bookings={<SlotBookings s={picked} turns={turns} />} />}
      {config && <CapacityModal product={product} onProduct={setProduct} onClose={() => setConfig(false)} onDone={board.reload} />}
    </Page>
  )
}
