import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { BedDouble, LocateFixed, MapPin, Pencil, Plus } from 'lucide-react'
import { api } from '../api'
import { useAdmin } from '../context'
import { useAction, useDebounced, usePage } from '../hooks'
import { Badge, Button, Card, Empty, Field, FilterBar, Loading, Modal, Notice, PageTitle, Pagination, SearchInput, Select, TextInput, cx } from '../ui'
import { KINDS, KIND_LABEL, SECTORS, guessKind, lodgingKey, lodgingMapUrl, parseLocation, type Lodging, type LodgingKind } from './model'

/**
 * Hoteles y alojamientos de Cartagena: buscar y, si no está, agregarlo (todo el equipo). El administrador corrige o desactiva.
 * Lo usan el panel principal (Operación → Hoteles), el de disponibilidad, el del conductor y «Nueva venta» (buscador del hotel).
 */

/** Búsqueda en el catálogo (con espera corta mientras se escribe). */
export function useLodgingSearch(q: string, opts: { limit?: number; all?: boolean; enabled?: boolean } = {}) {
  const dq = useDebounced(q, 250)
  const [state, setState] = useState<{ key: string; rows: Lodging[] | null; error: string | null }>({ key: '', rows: null, error: null })
  const [tick, setTick] = useState(0)
  const key = `${dq}|${opts.limit ?? 20}|${opts.all ? 1 : 0}|${tick}`
  const enabled = opts.enabled !== false
  useEffect(() => {
    if (!enabled) return
    let off = false
    api
      .rpc<Lodging[]>('search_lodgings', { p_q: dq.trim() || null, p_limit: opts.limit ?? 20, ...(opts.all ? { p_all: true } : {}) })
      .then((r) => { if (!off) setState({ key, rows: r.result ?? [], error: null }) })
      .catch((e: unknown) => { if (!off) setState({ key, rows: [], error: e instanceof Error ? e.message : 'No se pudo buscar.' }) })
    return () => { off = true }
  }, [key, enabled, dq, opts.limit, opts.all])
  return { rows: state.rows, loading: enabled && state.key !== key, error: state.error, reload: () => setTick((t) => t + 1) }
}

/** Ubicación: «Usar mi ubicación» (GPS del celular, estando en el hotel) o pegar coordenadas / enlace de Google Maps. */
function LocationField({ value, onChange }: { value: { lat: number; lng: number } | null; onChange: (v: { lat: number; lng: number } | null) => void }) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = useId()
  const gps = () => {
    if (!navigator.geolocation) return setMsg('Este celular no permite compartir la ubicación.')
    setBusy(true)
    setMsg(null)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setBusy(false)
        const v = parseLocation(`${p.coords.latitude},${p.coords.longitude}`)
        if (v) onChange(v)
        else setMsg('Tu ubicación no está en Cartagena. Pega el enlace de Google Maps del hotel.')
      },
      () => { setBusy(false); setMsg('No se pudo leer la ubicación (revisa el permiso del navegador).') },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }
  return (
    <fieldset className="space-y-2 rounded-2xl bg-sea-50/60 p-3 ring-1 ring-sea/20">
      <legend className="sr-only">Ubicación</legend>
      <p className="text-xs font-extrabold text-navy">Ubicación <span className="font-semibold text-slate-600">· opcional, para la ruta del conductor</span></p>
      {value ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <MapPin className="size-4 text-emerald-700" aria-hidden /> <b className="tabular-nums">{value.lat.toFixed(5)}, {value.lng.toFixed(5)}</b>
          <a className="font-bold text-deep underline" href={lodgingMapUrl({ name: '', ...value })} target="_blank" rel="noopener noreferrer">Ver en el mapa</a>
          <button type="button" className="font-bold text-coral-strong underline" onClick={() => onChange(null)}>Quitar</button>
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button onClick={gps} busy={busy}><LocateFixed className="size-4" aria-hidden /> Usar mi ubicación</Button>
            <span className="text-xs font-semibold text-slate-600">Si estás en el hotel.</span>
          </div>
          <label htmlFor={id} className="block text-xs font-semibold text-slate-600">O pega las coordenadas o el enlace de Google Maps:</label>
          <div className="flex gap-2">
            <TextInput id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="10.3997, -75.5514" />
            <Button onClick={() => { const v = parseLocation(text); if (v) { onChange(v); setText(''); setMsg(null) } else setMsg('No reconozco esa ubicación (debe ser de Cartagena). En Google Maps, mantén presionado el punto y copia los números.') }}>Usar</Button>
          </div>
        </>
      )}
      {msg && <p className="text-xs font-semibold text-amber-800">{msg}</p>}
    </fieldset>
  )
}

/** Formulario para agregar (todo el equipo) o corregir (administrador) un alojamiento. */
export function LodgingForm({ initial, name: startName, onDone, onClose }: { initial?: Lodging; name?: string; onDone: (l: Lodging, existing: boolean) => void; onClose: () => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? startName ?? '',
    kind: (initial?.kind ?? guessKind(startName ?? '')) as LodgingKind,
    sector: initial?.sector ?? '',
    address: initial?.address ?? '',
    phone: initial?.phone ?? '',
    active: initial?.active ?? true,
  })
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(initial?.lat != null && initial.lng != null ? { lat: initial.lat, lng: initial.lng } : null)
  const listId = useId()
  const save = useAction(async () => {
    if (initial) {
      const r = await api.rpc<Lodging>('admin_update_lodging', { p_id: initial.id, p_name: f.name, p_kind: f.kind, p_sector: f.sector || null, p_address: f.address || null, p_lat: loc?.lat ?? null, p_lng: loc?.lng ?? null, p_phone: f.phone || null, p_active: f.active })
      onDone(r.result, false)
    } else {
      const r = await api.rpc<{ existing: boolean; lodging: Lodging }>('add_lodging', { p_name: f.name, p_kind: f.kind, p_sector: f.sector || null, p_address: f.address || null, p_lat: loc?.lat ?? null, p_lng: loc?.lng ?? null, p_phone: f.phone || null })
      onDone(r.result.lodging, r.result.existing)
    }
  })
  return (
    <Modal title={initial ? `Corregir · ${initial.name}` : 'Agregar alojamiento'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <Field label="Nombre">{(id) => <TextInput id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} autoFocus={!initial} placeholder="Ej.: Posada Nativa Miss Trinie" />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Tipo">{(id) => <Select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LodgingKind })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</Select>}</Field>
          <Field label="Sector">
            {(id) => (
              <>
                <TextInput id={id} list={listId} value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value })} maxLength={60} placeholder="Opcional" />
                <datalist id={listId}>{SECTORS.map((s) => <option key={s} value={s} />)}</datalist>
              </>
            )}
          </Field>
        </div>
        <Field label="Dirección o referencia (opcional)">{(id) => <TextInput id={id} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} maxLength={200} placeholder="Ej.: frente a Spratt Bight" />}</Field>
        <Field label="Teléfono (opcional)">{(id) => <TextInput id={id} type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={30} />}</Field>
        <LocationField value={loc} onChange={setLoc} />
        {initial && (
          <label className="flex items-start gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="mt-0.5 size-4" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
            <span>Activo <span className="block text-xs font-medium text-slate-600">Si lo desmarcas, no sale en las búsquedas.</span></span>
          </label>
        )}
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={save.busy}>{initial ? 'Guardar' : 'Agregar'}</Button></div>
      </form>
    </Modal>
  )
}

function LodgingRow({ l, admin, onEdit }: { l: Lodging; admin: boolean; onEdit: () => void }) {
  return (
    <li className={cx('flex min-w-0 items-center gap-3 border-b border-navy/5 px-4 py-2.5', !l.active && 'bg-slate-50 opacity-70')}>
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sea-50 text-deep"><BedDouble className="size-5" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <b className="block text-navy">{l.name} {!l.active && <Badge tone="danger">Inactivo</Badge>}</b>
        {/* Tipo, sector y enlaces en un solo renglón: la fila queda baja y las 6 de cada columna caben sin bajar. */}
        <span className="flex flex-wrap items-baseline gap-x-3 text-xs">
          <span className="font-medium text-slate-600">{KIND_LABEL[l.kind]}{l.sector ? ` · ${l.sector}` : ''}{l.address ? ` · ${l.address}` : ''}</span>
          <a className="font-bold text-deep underline" href={lodgingMapUrl(l)} target="_blank" rel="noopener noreferrer">{l.lat !== null ? 'Ver en el mapa' : 'Buscar en el mapa'}</a>
          {l.lat === null && <span className="font-bold text-amber-700">Sin ubicación</span>}
          {l.phone && <a className="font-bold text-deep underline" href={`tel:${l.phone.replace(/[^\d+]/g, '')}`}>{l.phone}</a>}
        </span>
      </span>
      {admin && <button type="button" onClick={onEdit} aria-label={`Corregir ${l.name}`} className="grid size-9 shrink-0 place-items-center rounded-full text-deep hover:bg-sea-50"><Pencil className="size-4" aria-hidden /></button>}
    </li>
  )
}

/** Pantalla ancha (computador): la lista va en dos columnas. */
const WIDE = '(min-width: 1024px)'
function useWide(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia?.(WIDE)
      m?.addEventListener('change', cb)
      return () => m?.removeEventListener('change', cb)
    },
    () => window.matchMedia?.(WIDE).matches ?? false,
    () => false,
  )
}

/** Alojamientos por columna: la lista no se alarga hacia abajo, se pasa de página (6 en el celular, 6 y 6 en el computador). */
export const PER_COLUMN = 6

/** Pantalla «Hoteles»: buscar y, si no está, agregarlo. `compact` = dentro de un panel del celular (sin título grande). */
export default function LodgingsPage({ compact }: { compact?: boolean }) {
  const { me } = useAdmin()
  const admin = me.role === 'admin'
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [form, setForm] = useState<{ edit?: Lodging; name?: string } | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const s = useLodgingSearch(q, { limit: q.trim() ? 50 : 500, all: admin && all })
  const wide = useWide()
  const size = wide ? PER_COLUMN * 2 : PER_COLUMN
  const total = s.rows?.length ?? 0
  const [wanted, setPage] = usePage(`${q}|${all}|${size}`)
  const page = Math.min(wanted, Math.max(1, Math.ceil(total / size)))
  const shown = s.rows?.slice((page - 1) * size, page * size) ?? []
  // En dos columnas se lee hacia abajo: primero la izquierda, luego la derecha (repartidas por igual si la página no está llena).
  const twoCols = wide && shown.length > 1
  const exact = !!q.trim() && (s.rows ?? []).some((l) => lodgingKey(l.name) === lodgingKey(q))
  return (
    <div className="space-y-4">
      {!compact && <PageTitle title="Hoteles y alojamientos" sub="Busca el lugar de recogida; si no está, agrégalo para todo el equipo" />}
      <FilterBar className="!mb-0" label="Buscar alojamiento">
        <SearchInput label="Buscar hotel, posada o sector" value={q} onChange={(e) => { setQ(e.target.value); setDone(null) }} placeholder="Buscar hotel, posada o sector" autoComplete="off" className="basis-full sm:basis-auto" />
        {admin && (
          <label className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-bold text-navy hover:bg-sea-50">
            <input type="checkbox" className="size-4" checked={all} onChange={(e) => setAll(e.target.checked)} /> Ver inactivos
          </label>
        )}
      </FilterBar>
      {done && <Notice tone="success">{done}</Notice>}
      {q.trim().length >= 2 && !exact && !s.loading && (
        <button type="button" onClick={() => setForm({ name: q.trim() })} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-deep/30 bg-white px-4 text-sm font-extrabold text-deep">
          <Plus className="size-5" aria-hidden /> ¿No está? Agregar «{q.trim()}»
        </button>
      )}
      <Card pad={false}>
        {s.loading && !s.rows && <Loading rows={3} />}
        {s.error && <div className="p-4"><Notice tone="danger">{s.error}</Notice></div>}
        {s.rows && s.rows.length === 0 && <Empty title={q.trim() ? 'No encontramos ese nombre' : 'Todavía no hay alojamientos'} hint={q.trim() ? 'Revisa cómo se escribe o agrégalo.' : undefined} />}
        <div className={cx('relative overflow-hidden', twoCols && 'before:absolute before:inset-y-0 before:left-1/2 before:w-px before:bg-navy/5')}>
          <ul className={cx('-mb-px', twoCols && 'grid grid-flow-col grid-cols-2')} style={twoCols ? { gridTemplateRows: `repeat(${Math.ceil(shown.length / 2)}, auto)` } : undefined}>
            {shown.map((l) => <LodgingRow key={l.id} l={l} admin={admin} onEdit={() => setForm({ edit: l })} />)}
          </ul>
        </div>
        {total > size && <Pagination page={page} size={size} total={total} onPage={setPage} />}
      </Card>
      <p className="px-1 text-center text-xs font-medium text-slate-600">
        {s.rows ? `${total} ${total === 1 ? 'alojamiento' : 'alojamientos'} · ` : ''}Datos iniciales: © colaboradores de OpenStreetMap
        {!compact && !admin && <span className="block">¿Un nombre está mal escrito o repetido? Avísale al administrador para corregirlo.</span>}
      </p>
      {form && (
        <LodgingForm
          initial={form.edit}
          name={form.name}
          onClose={() => setForm(null)}
          onDone={(l, existing) => {
            setForm(null)
            setQ(l.name)
            setDone(form.edit ? `Guardado: ${l.name}` : existing ? `«${l.name}» ya estaba en la lista.` : `Agregado: ${l.name}. Ya lo ve todo el equipo.`)
            s.reload()
          }}
        />
      )}
    </div>
  )
}

/**
 * Campo «Hotel o alojamiento» con buscador del catálogo (para Nueva venta): al escribir sugiere los del catálogo; se puede dejar un texto
 * libre (dirección) y, si no está, agregarlo al catálogo sin salir del formulario.
 */
export function LodgingPicker({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const s = useLodgingSearch(value, { limit: 8, enabled: open && value.trim().length >= 2 })
  const exact = (s.rows ?? []).some((l) => lodgingKey(l.name) === lodgingKey(value))
  const listId = useId()
  return (
    <div className="relative">
      <Field label={label} hint={hint}>
        {(id) => (
          <TextInput
            id={id}
            value={value}
            role="combobox"
            aria-expanded={open && !!s.rows?.length}
            aria-controls={listId}
            aria-autocomplete="list"
            autoComplete="off"
            maxLength={120}
            placeholder="Escribe para buscar (vacío = lo confirmo después)"
            onChange={(e) => { onChange(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          />
        )}
      </Field>
      {open && value.trim().length >= 2 && (s.rows?.length || !exact) && !s.loading && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-2xl bg-white py-1 shadow-xl ring-1 ring-slate-200">
          {s.rows?.map((l) => (
            <li key={l.id} role="option" aria-selected={l.name === value}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(l.name); setOpen(false) }} className="flex w-full items-baseline justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sea-50">
                <b className="truncate">{l.name}</b>
                <span className="shrink-0 text-xs text-slate-500">{KIND_LABEL[l.kind]}{l.sector ? ` · ${l.sector}` : ''}</span>
              </button>
            </li>
          ))}
          {!exact && (
            <li role="option" aria-selected={false}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setAdding(true); setOpen(false) }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-extrabold text-deep hover:bg-sea-50">
                <Plus className="size-4" aria-hidden /> Agregar «{value.trim()}» a la lista de hoteles
              </button>
            </li>
          )}
        </ul>
      )}
      {adding && <LodgingForm name={value.trim()} onClose={() => setAdding(false)} onDone={(l) => { onChange(l.name); setAdding(false) }} />}
    </div>
  )
}
