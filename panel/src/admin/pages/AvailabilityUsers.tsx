import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { stamp } from '../format'
import { Badge, Button, Card, Empty, ErrorState, Field, Loading, Modal, Notice, PageTitle, TextInput, cx } from '../ui'
import { PRODUCTS, productLabel } from '../availability/model'
import { Switch } from './AlertRecipients'

/**
 * Configuración → Usuarios de disponibilidad: guías, proveedores y responsables de cada experiencia. El administrador crea la cuenta, le da
 * sus credenciales, la activa o desactiva y le autoriza los productos uno por uno. Por privacidad, aquí NO se ve qué ni cuánto vende
 * cada uno: solo cuándo actualizó la disponibilidad por última vez (la base no se lo entrega al administrador).
 */

type Level = 'seller' | 'guide' | 'operator'
interface AvUser { user_id: string; email: string | null; full_name: string; active: boolean; created_at: string; products: string[]; last_update: string | null; vehicle?: string | null; plate?: string | null; level?: Level }

/** Niveles de un usuario de disponibilidad: qué ve y qué puede hacer (la base lo hace cumplir). */
export const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: 'seller', label: 'Vendedor', hint: 'Registra sus ventas y ve solo su información y los cupos libres. No ve reservas de Parasail Cartagena, ni ventas de otros, ni dinero.' },
  { id: 'guide', label: 'Guía', hint: 'Registra ventas y ve TODAS las reservas de sus productos (web, manuales y de todos los vendedores), con dinero para cobrar saldos. Marca asistencia.' },
  { id: 'operator', label: 'Admin del operador', hint: 'Todo lo del guía y además cambia la capacidad y bloquea días de sus productos (p. ej. Marine Parasail).' },
]
export const levelLabel = (l: string | undefined): string => LEVELS.find((x) => x.id === (l ?? 'guide'))?.label ?? 'Guía'

function LevelPicker({ value, onChange, name }: { value: Level; onChange: (v: Level) => void; name: string }) {
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-extrabold text-navy">Nivel</legend>
      <div className="space-y-1.5" role="radiogroup" aria-label={`Nivel de ${name || 'el usuario'}`}>
        {LEVELS.map((l) => (
          <label key={l.id} className={cx('flex cursor-pointer items-start gap-2 rounded-2xl p-2.5 ring-2 ring-inset transition', value === l.id ? 'bg-sea-50 ring-deep/60' : 'bg-white ring-navy/10 hover:ring-navy/25')}>
            <input type="radio" name="nivel" className="mt-1 size-4" checked={value === l.id} onChange={() => onChange(l.id)} />
            <span><b className="block text-sm text-navy">{l.label}</b><span className="block text-xs text-slate-600">{l.hint}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** La misma pantalla administra a los usuarios de disponibilidad y a los conductores (mismos productos autorizados, otro panel). */
type Kind = 'availability' | 'driver'
const TEXT = {
  availability: {
    title: 'Usuarios de disponibilidad', sub: 'Vendedores, guías y operadores que registran ventas y operan cada producto', path: 'availability-users',
    newTitle: 'Nuevo usuario de disponibilidad', emptyTitle: 'Todavía no hay usuarios de disponibilidad', lastLabel: 'Última actualización de disponibilidad',
    access: 'Entra a /admin con su correo y ve solo su panel: el vendedor, lo suyo; el guía y el admin del operador, todo lo de sus productos.',
    notice: 'Registran sus ventas en su propio panel y descuentan del mismo inventario: nadie puede sobrevender. Tú ves todas sus ventas en Operación → Ventas de aliados.',
  },
  driver: {
    title: 'Transporte', sub: 'Conductores: ruta de recogidas, aviso por WhatsApp y cupos (solo lectura)', path: 'driver-users',
    newTitle: 'Nuevo conductor', emptyTitle: 'Todavía no hay conductores', lastLabel: 'Última actividad en la ruta',
    access: 'Entra a /admin con su correo y ve su ruta: cliente, celular, personas y hotel de recogida (sin dinero). Marca a quién recogió y le escribe por WhatsApp. Sin productos marcados ve TODAS las reservas; márcalos solo si debe ver únicamente esos.',
    notice: 'El conductor no vende: no crea reservas, no registra clientes ni pagos, no ve valores ni saldos y no cambia los cupos (solo los consulta). Sin productos marcados ve todas las reservas; si le marcas productos, solo las de esos.',
  },
} as const

function ProductPicker({ value, onChange, name }: { value: string[]; onChange: (v: string[]) => void; name: string }) {
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-extrabold text-navy">Productos autorizados</legend>
      <div className="flex flex-wrap gap-2">
        {PRODUCTS.map((p) => {
          const on = value.includes(p)
          return (
            <label key={p} className={cx('inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-sm font-bold ring-2 ring-inset transition', on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/20 hover:bg-sea-50')}>
              <input type="checkbox" className="size-4" checked={on} aria-label={`${productLabel(p)} para ${name || 'el usuario'}`} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
              {productLabel(p)}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

function UserModal({ kind, u, onClose, onDone }: { kind: Kind; u: AvUser | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ full_name: u?.full_name ?? '', email: u?.email ?? '', password: '', products: u?.products ?? [] as string[], level: (u?.level ?? 'seller') as Level })
  const act = useAction(async () => {
    if (u) {
      await api.post(`users/${u.user_id}`, {
        role: kind, full_name: f.full_name, active: u.active, provider_id: null,
        ...(f.email.trim().toLowerCase() !== (u.email ?? '').toLowerCase() ? { email: f.email.trim() } : {}),
        ...(f.password ? { password: f.password } : {}),
      })
      await api.rpc('admin_set_staff_products', { p_user: u.user_id, p_products: f.products })
      if (kind === 'availability' && f.level !== (u.level ?? 'guide')) await api.rpc('admin_set_staff_level', { p_user: u.user_id, p_level: f.level })
    } else {
      const r = await api.post<{ ok: true; id?: string }>('users', { role: kind, full_name: f.full_name, email: f.email, password: f.password, products: f.products })
      if (kind === 'availability' && r.id) await api.rpc('admin_set_staff_level', { p_user: r.id, p_level: f.level })
    }
    onDone()
    onClose()
  })
  return (
    <Modal title={u ? `Editar · ${u.full_name}` : TEXT[kind].newTitle} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Nombre">{(id) => <TextInput id={id} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} required minLength={2} />}</Field>
        <Field label="Correo de acceso">{(id) => <TextInput id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="off" />}</Field>
        <Field label={u ? 'Nueva contraseña (opcional)' : 'Contraseña inicial'} hint={u ? 'Vacía = no cambia. Mínimo 10 caracteres; compártela por un canal seguro.' : 'Mínimo 10 caracteres. Compártela por un canal seguro.'}>
          {(id) => <TextInput id={id} type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required={!u} minLength={10} autoComplete="new-password" />}
        </Field>
        <ProductPicker value={f.products} onChange={(products) => setF({ ...f, products })} name={f.full_name} />
        {kind === 'availability' && <LevelPicker value={f.level} onChange={(level) => setF({ ...f, level })} name={f.full_name} />}
        <p className="text-xs text-slate-600">{TEXT[kind].access}</p>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={act.busy}>{u ? 'Guardar' : 'Crear usuario'}</Button></div>
      </form>
    </Modal>
  )
}

function UserRow({ kind, u, onDone, onEdit }: { kind: Kind; u: AvUser; onDone: () => void; onEdit: () => void }) {
  const products = useAction(async (next: string[]) => {
    await api.rpc('admin_set_staff_products', { p_user: u.user_id, p_products: next })
    onDone()
  })
  const active = useAction(async (v: boolean) => {
    await api.post(`users/${u.user_id}`, { role: kind, full_name: u.full_name, active: v, provider_id: null })
    onDone()
  })
  return (
    <li className={cx('flex flex-col gap-3 rounded-[1.5rem] p-4 shadow-card ring-2 ring-navy/10', u.active ? 'bg-white' : 'bg-slate-50')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <b className="font-extrabold text-navy">{u.full_name}</b>
            {kind === 'availability' && <Badge tone={u.level === 'operator' ? 'info' : u.level === 'seller' ? 'neutral' : 'success'}>{levelLabel(u.level)}</Badge>}
            {!u.active && <Badge tone="danger">Desactivado</Badge>}
          </p>
          <p className="truncate text-sm text-slate-600">{u.email}</p>
        </div>
        <Button small onClick={onEdit}><Pencil className="size-4" aria-hidden /> Editar</Button>
      </div>
      <div className="space-y-0.5 text-sm text-slate-700">
        {kind === 'driver' && <p>Vehículo: <b className="text-navy">{[u.vehicle, u.plate].filter(Boolean).join(' · ') || 'sin registrar'}</b></p>}
        <p>{TEXT[kind].lastLabel}: <b className="text-navy">{u.last_update ? stamp(u.last_update) : 'nunca'}</b></p>
      </div>
      <div className="rounded-2xl bg-sea-50/60 p-3 ring-1 ring-sea/20">
        <p className="text-xs font-bold uppercase tracking-wide text-navy/60">Productos</p>
        {kind === 'driver' && <p className="mt-0.5 text-xs font-semibold text-slate-600">{u.products.length === 0 ? 'Ve todas las reservas (sin productos marcados).' : 'Ve solo las reservas de los productos marcados.'}</p>}
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2" role="group" aria-label={`Productos de ${u.full_name}`}>
          {PRODUCTS.map((p) => {
            const on = u.products.includes(p)
            return (
              <span key={p} className="inline-flex items-center gap-2 text-sm">
                <Switch checked={on} busy={products.busy} onChange={(v) => void products.run(v ? [...u.products, p] : u.products.filter((x) => x !== p))} label={`${productLabel(p)} para ${u.full_name}: ${on ? 'autorizado' : 'no autorizado'}`} />
                <b className={on ? 'text-navy' : 'font-semibold text-slate-600'}>{productLabel(p)}</b>
              </span>
            )
          })}
        </div>
      </div>
      <span className="mt-auto inline-flex items-center gap-2 text-sm font-bold text-slate-700">
        <Switch checked={u.active} busy={active.busy} onChange={(v) => void active.run(v)} label={`${u.active ? 'Desactivar' : 'Activar'} a ${u.full_name}`} />
        {u.active ? 'Cuenta activa' : 'Cuenta inactiva'}
      </span>
      {(products.error || active.error) && <Notice tone="danger">{products.error ?? active.error}</Notice>}
    </li>
  )
}

export default function AvailabilityUsers({ kind = 'availability' }: { kind?: Kind }) {
  const t = TEXT[kind]
  const q = useQuery<{ rows: AvUser[] }>(t.path)
  const [edit, setEdit] = useState<AvUser | 'new' | null>(null)
  const label = kind === 'driver' ? 'Nuevo conductor' : 'Nuevo usuario'
  return (
    <>
      <PageTitle title={t.title} sub={t.sub} actions={<Button small variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> {label}</Button>} />
      <div className="space-y-4">
        <Notice>{t.notice}</Notice>
        {/* Qué ve cada nivel, a la vista y en tres columnas (antes era un párrafo largo). */}
        {kind === 'availability' && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Niveles">
            {LEVELS.map((l) => (
              <li key={l.id} className="rounded-2xl bg-white p-3 ring-2 ring-navy/10">
                <Badge tone={l.id === 'operator' ? 'info' : l.id === 'seller' ? 'neutral' : 'success'}>{l.label}</Badge>
                <p className="mt-1.5 text-xs text-slate-600">{l.hint}</p>
              </li>
            ))}
          </ul>
        )}
        {(q.loading || (q.error && !q.data) || q.data?.rows.length === 0) && (
          <Card pad={false}>
            {q.loading && <Loading />}
            {q.error && !q.data && <ErrorState message={q.error.message} onRetry={q.reload} />}
            {q.data?.rows.length === 0 && <Empty title={t.emptyTitle} hint={`Crea el primero con «${label}».`} />}
          </Card>
        )}
        {!!q.data?.rows.length && (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
            {q.data.rows.map((u) => <UserRow key={u.user_id} kind={kind} u={u} onDone={q.reload} onEdit={() => setEdit(u)} />)}
          </ul>
        )}
        {kind === 'driver' && <p className="text-center text-xs font-medium text-slate-600">Los mensajes de WhatsApp de transporte se editan en <a href="#/admin/avisos/conductores" className="font-bold text-deep underline">Comunicación → WhatsApp → Transporte</a>.</p>}
      </div>
      {edit && <UserModal kind={kind} u={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={q.reload} />}
    </>
  )
}
