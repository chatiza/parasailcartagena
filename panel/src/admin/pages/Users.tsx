import { useState } from 'react'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import { api } from '../api'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { ROLES } from '../labels'
import { stamp } from '../format'
import { useProviders } from '../Actions'
import { Badge, Button, Card, Empty, ErrorState, Field, FilterBar, Loading, Modal, Notice, PageTitle, SearchInput, Segmented, Select, TextInput, cx } from '../ui'
import { DeleteUserModal } from './UsersDelete'

interface U { user_id: string; email: string; role: 'admin' | 'advisor' | 'provider' | 'availability' | 'driver'; full_name: string; provider_id: string | null; provider_name: string | null; active: boolean; created_at: string
  /** WhatsApp (E.164): ahí le llega «el cliente abrió tu cotización» (administrador y asesores). */
  whatsapp?: string | null }

function UserModal({ u, onClose, onDone, onDelete }: { u: U | null; onClose: () => void; onDone: () => void; onDelete?: () => void }) {
  const providers = useProviders()
  const [f, setF] = useState({ email: u?.email ?? '', password: '', full_name: u?.full_name ?? '', role: u?.role ?? 'advisor', provider_id: u?.provider_id ?? '', active: u?.active ?? true, whatsapp: u?.whatsapp ?? '' })
  const sells = f.role === 'admin' || f.role === 'advisor'
  const act = useAction(async () => {
    let id = u?.user_id
    if (u) await api.post(`users/${u.user_id}`, { role: f.role, full_name: f.full_name, provider_id: f.provider_id || null, active: f.active, ...(f.email.trim().toLowerCase() !== u.email.toLowerCase() ? { email: f.email.trim() } : {}), ...(f.password ? { password: f.password } : {}) })
    else id = (await api.post<{ id?: string }>('users', { email: f.email, password: f.password, full_name: f.full_name, role: f.role, provider_id: f.provider_id || null })).id
    // El WhatsApp de los avisos (solo quien vende): se guarda aparte y solo si cambió.
    if (id && sells && f.whatsapp.trim() !== (u?.whatsapp ?? '')) await api.rpc('set_staff_whatsapp', { p_user: id, p_phone: f.whatsapp.trim() })
    onDone(); onClose()
  })
  return (
    <Modal title={u ? `Editar · ${u.full_name}` : 'Nuevo usuario'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Nombre">{(id) => <TextInput id={id} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} required minLength={2} />}</Field>
        <Field label="Correo" hint={u ? 'Si lo cambias, entra con el correo nuevo.' : undefined}>{(id) => <TextInput id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="off" />}</Field>
        <Field label={u ? 'Nueva contraseña (opcional)' : 'Contraseña inicial'} hint={`${u ? 'Vacía = no cambia. ' : ''}Mínimo 10 caracteres; compártela por un canal seguro. Quien ya tenga la sesión abierta la conserva hasta que venza.`}>{(id) => <TextInput id={id} type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required={!u} minLength={10} autoComplete="new-password" />}</Field>
        <Field label="Rol" hint={f.role === 'driver' ? 'Ve su ruta de recogidas (cliente, celular, personas y hotel; sin dinero), marca a quién recogió, le escribe por WhatsApp y consulta los cupos. No vende. Sus productos: Configuración → Transporte.' : f.role === 'availability' ? 'Guía o proveedor: ve los cupos y las reservas de sus productos (sin cambiar dinero), marca asistencia y reporta lo vendido por fuera. Sus productos: Configuración → Disponibilidad.' : f.role === 'provider' ? 'La operación: ve TODAS las reservas con toda su información (cliente, celular, hotel, valor, abonos y saldo), marca asistencia, reporta novedades y registra abonos (quedan por verificar). No vende ni ve potenciales ni cotizaciones.' : f.role === 'advisor' ? 'Vendedor: vende y cotiza, y solo ve lo suyo (sus ventas, sus potenciales asignados, sus cotizaciones y sus clientes). No ve lo del administrador ni el de otros asesores.' : 'Control total.'}>
          {(id) => <Select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as U['role'] })}>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}
        </Field>
        {sells && (
          <Field label="WhatsApp para avisos (opcional)" hint="Aquí le llega «el cliente abrió tu cotización». Celular colombiano o con indicativo (+1…).">
            {(id) => <TextInput id={id} type="tel" inputMode="tel" value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} placeholder="300 123 4567" autoComplete="off" />}
          </Field>
        )}
        {f.role === 'provider' && <Field label="Proveedor">{(id) => <Select id={id} value={f.provider_id} onChange={(e) => setF({ ...f, provider_id: e.target.value })} required><option value="">Elige…</option>{providers.data?.rows.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>}
        {u && <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" className="size-4" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Cuenta activa</label>}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-wrap items-center gap-2">
          {u && onDelete && <Button variant="danger" onClick={onDelete}><Trash2 className="size-4" aria-hidden /> Eliminar</Button>}
          <div className="ml-auto flex gap-2"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={act.busy}>{u ? 'Guardar' : 'Crear usuario'}</Button></div>
        </div>
      </form>
    </Modal>
  )
}

/** Color del avatar según el rol: se reconoce de un vistazo quién es quién. */
const ROLE_COLOR: Record<U['role'], string> = { admin: 'bg-navy text-cream', advisor: 'bg-lagoon text-navy', provider: 'bg-sand text-navy', availability: 'bg-palm text-navy', driver: 'bg-aguamarina text-navy' }
const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('')

export default function Users() {
  const { me } = useAdmin()
  const q = useQuery<{ rows: U[] }>('users')
  const [edit, setEdit] = useState<U | null | 'new'>(null)
  const [del, setDel] = useState<U | null>(null)
  const [role, setRole] = useState<'' | U['role']>('')
  const [text, setText] = useState('')
  const all = q.data?.rows ?? []
  const needle = text.trim().toLowerCase()
  const rows = all.filter((u) => (!role || u.role === role) && (!needle || `${u.full_name} ${u.email} ${u.provider_name ?? ''}`.toLowerCase().includes(needle)))
  // Solo los roles que existen en la lista, con cuántas cuentas hay de cada uno.
  // El número va junto al nombre, discreto (la burbuja roja del control es para pendientes, no para contar cuentas).
  const roleTabs = [{ id: '' as const, text: 'Todos', n: all.length }, ...(Object.keys(ROLES) as U['role'][]).filter((r) => all.some((u) => u.role === r)).map((r) => ({ id: r, text: ROLES[r] ?? r, n: all.filter((u) => u.role === r).length }))]
    .map((t) => ({ ...t, label: <>{t.text} <span className="tabular-nums opacity-60">{t.n}</span></> }))
  return (
    <>
      <PageTitle title="Usuarios y permisos" sub="No hay registro público: solo tú creas cuentas" actions={<Button small variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> Nuevo usuario</Button>} />
      {all.length > 0 && (
        <FilterBar>
          {/* Computador: los roles a la vista; celular: una lista (seis roles no caben en una fila). */}
          <div className="hidden md:block"><Segmented label="Rol" value={role} onChange={setRole} options={roleTabs} /></div>
          <div className="w-full md:hidden">
            <Select aria-label="Filtrar por rol" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>{roleTabs.map((t) => <option key={t.id} value={t.id}>{t.text} · {t.n}</option>)}</Select>
          </div>
          <SearchInput label="Buscar usuario" value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar por nombre, correo o proveedor" />
        </FilterBar>
      )}
      {(q.loading || (q.error && !q.data) || (q.data && rows.length === 0)) && (
        <Card pad={false}>
          {q.loading && <Loading />}
          {q.error && !q.data && <ErrorState message={q.error.message} onRetry={q.reload} />}
          {q.data && rows.length === 0 && <Empty title={all.length ? 'Nadie con estos filtros' : 'Sin usuarios'} />}
        </Card>
      )}
      {/* Tarjetas en columnas: llenan el ancho y cada persona se lee de un vistazo. */}
      {rows.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((u) => (
            <li key={u.user_id}>
              <button type="button" onClick={() => setEdit(u)} className={cx('group flex h-full w-full items-center gap-3 rounded-[1.5rem] p-4 text-left shadow-card ring-2 ring-navy/10 transition hover:-translate-y-0.5 hover:ring-navy/25', u.active ? 'bg-white' : 'bg-slate-50')}>
                <span aria-hidden className={cx('grid size-11 shrink-0 place-items-center rounded-full font-brand text-sm', ROLE_COLOR[u.role], !u.active && 'opacity-60')}>{initials(u.full_name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate"><b className="font-extrabold text-navy">{u.full_name}</b>{u.user_id === me.id && <span className="ml-1.5 text-xs font-bold text-navy/60">(tú)</span>}</span>
                  <span className="block truncate text-xs font-semibold text-slate-600">{u.email}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge tone={u.role === 'admin' ? 'info' : 'neutral'}>{ROLES[u.role]}{u.provider_name ? ` · ${u.provider_name}` : ''}</Badge>
                    {!u.active && <Badge tone="danger">Desactivada</Badge>}
                  </span>
                  <span className="mt-1 block text-xs text-slate-600">Desde {stamp(u.created_at)}{u.whatsapp ? ` · WhatsApp ${u.whatsapp}` : ''}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-navy/40 transition group-hover:translate-x-0.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {edit && <UserModal u={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={q.reload} onDelete={edit !== 'new' && edit.user_id !== me.id ? () => { setDel(edit); setEdit(null) } : undefined} />}
      {del && <DeleteUserModal u={del} onClose={() => setDel(null)} onDone={q.reload} />}
    </>
  )
}
