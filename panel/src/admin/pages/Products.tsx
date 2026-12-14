import { useRef, useState } from 'react'
import { Camera, Crop, ImageIcon, Pencil, Plus, Trash2, X } from 'lucide-react'
import { api, type Page } from '../api'
import { useAction, useQuery } from '../hooks'
import { ERRORS, EXPERIENCES } from '../labels'
import { PhotoCropper } from '../PhotoCropper'
import { CROP_SIDE, toJpeg } from '../photo'
import { money, timeLabel } from '../format'
import { Badge, Button, Card, Empty, ErrorState, Field, Loading, Modal, Notice, PageTitle, SearchInput, Segmented, Select, TextInput, cx } from '../ui'
import { useProviders, type Provider } from '../Actions'
import type { Product } from './NewSale'

/** Proveedor y valor neto de un producto (solo administrador). */
export interface ProductNet { product_id: string; provider_id: string; kind: 'fixed_per_pax' | 'fixed_per_booking'; amount_cop: number }
/** «Todo en la actividad» de un producto (sin fila = se permite, sin tope). */
export interface OnsiteRule { product_id: string; allowed: boolean; max_pax: number | null }

const duration = (min: number | null): string => (min === null ? '' : min % 60 === 0 ? `${min / 60} h` : `${min} min`)

function ProductModal({ p, net, onsite, providers, onClose, onDone }: { p: Product | null; net: ProductNet | null; onsite: OnsiteRule | null; providers: Provider[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    name: p?.name ?? '',
    price: p ? String(p.price_cop) : '',
    duration: p?.duration_min ? String(p.duration_min) : '',
    experience: p?.experience_id ?? '',
    active: p?.active ?? true,
    provider: net?.provider_id ?? '',
    kind: net?.kind ?? 'fixed_per_pax',
    net: net ? String(net.amount_cop) : '',
    onsiteAllowed: onsite?.allowed ?? true,
    onsiteMax: onsite?.max_pax ? String(onsite.max_pax) : '',
  })
  // Un proveedor ya inactivo sigue apareciendo para no perderlo de vista al editar.
  const options = net && !providers.some((x) => x.id === net.provider_id) ? [{ id: net.provider_id, name: 'Proveedor inactivo', active: false } as Provider, ...providers] : providers
  const price = Number(f.price.replace(/\D/g, '')) || 0
  const netValue = Number(f.net.replace(/\D/g, '')) || 0
  const [times, setTimes] = useState<string[]>(p?.times ?? [])
  const act = useAction(async () => {
    const saved = await api.rpc<string>('admin_save_product', {
      p_id: p?.id ?? null,
      p_name: f.name.trim(),
      p_price: Number(f.price.replace(/\D/g, '')) || 0,
      p_duration: f.duration ? Number(f.duration.replace(/\D/g, '')) || null : null,
      p_times: times.filter(Boolean),
      p_experience: f.experience || null,
      p_active: f.active,
    })
    const id = p?.id ?? saved.result
    // Solo se toca el valor neto si cambió (cada cambio queda en la auditoría).
    const changed = (net?.provider_id ?? '') !== f.provider || (f.provider && ((net?.kind ?? '') !== f.kind || (net?.amount_cop ?? -1) !== netValue))
    if (id && changed) {
      await api.rpc('admin_set_product_provider_net', { p_id: id, p_provider: f.provider || null, p_kind: f.provider ? f.kind : null, p_amount: f.provider ? netValue : null })
    }
    // «Todo en la actividad»: solo si cambió.
    const maxPax = Number(f.onsiteMax.replace(/\D/g, '')) || null
    if (id && ((onsite?.allowed ?? true) !== f.onsiteAllowed || (onsite?.max_pax ?? null) !== (f.onsiteAllowed ? maxPax : null))) {
      await api.rpc('admin_set_product_onsite', { p_id: id, p_allowed: f.onsiteAllowed, p_max_pax: f.onsiteAllowed ? maxPax : null })
    }
    onDone()
    onClose()
  })
  return (
    <Modal title={p ? 'Editar producto' : 'Nuevo producto'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Nombre">{(id) => <TextInput id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} autoComplete="off" />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Precio por persona (COP)">{(id) => <TextInput id={id} inputMode="numeric" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} required />}</Field>
          <Field label="Duración en minutos" hint="Opcional.">{(id) => <TextInput id={id} inputMode="numeric" value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value })} placeholder="Ej. 60" />}</Field>
        </div>
        <div>
          <p className="mb-1 text-xs font-extrabold text-navy">Horarios fijos <span className="font-semibold text-slate-600">· opcional</span></p>
          <div className="space-y-2">
            {times.map((t, i) => (
              <div key={i} className="flex items-center gap-2">
                <TextInput aria-label={`Horario ${i + 1}`} type="time" value={t} onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} required />
                <Button aria-label={`Quitar horario ${i + 1}`} className="size-11 shrink-0" onClick={() => setTimes(times.filter((_, j) => j !== i))}><X className="size-4" aria-hidden /></Button>
              </div>
            ))}
            {times.length < 8 && <Button small onClick={() => setTimes([...times, ''])}><Plus className="size-4" aria-hidden /> Agregar horario</Button>}
          </div>
          <p className="mt-1 text-xs font-medium text-slate-600">En Nueva venta el asesor elige uno (o escribe otra hora). Sin horarios, la hora es libre.</p>
        </div>
        <Field label="Experiencia de la web" hint="Opcional. Solo Parasail: sus ventas web toman el proveedor y el valor neto de este producto (si hay varios, el activo de menor orden).">
          {(id) => <Select id={id} value={f.experience} onChange={(e) => setF({ ...f, experience: e.target.value })}><option value="">Ninguna</option>{Object.entries(EXPERIENCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}
        </Field>
        <fieldset className="space-y-3 rounded-2xl bg-cream/60 p-3">
          <legend className="px-1 text-xs font-extrabold text-navy">Proveedor y valor neto <span className="font-semibold text-slate-600">· solo administrador</span></legend>
          <Field label="Proveedor" hint="Las ventas de este producto se le asignan solas y se le paga este valor neto.">
            {(id) => <Select id={id} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}><option value="">Sin proveedor</option>{options.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
          </Field>
          {f.provider && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Se paga">
                {(id) => (
                  <Select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ProductNet['kind'] })}>
                    <option value="fixed_per_pax">Por persona</option>
                    <option value="fixed_per_booking">Por reserva</option>
                  </Select>
                )}
              </Field>
              <Field label="Valor neto (COP)">{(id) => <TextInput id={id} inputMode="numeric" value={f.net} onChange={(e) => setF({ ...f, net: e.target.value })} required placeholder="Ej. 60000" />}</Field>
            </div>
          )}
          {f.provider && f.kind === 'fixed_per_pax' && price > 0 && f.net !== '' && (
            <p className={cx('text-sm font-bold', price - netValue < 0 ? 'text-red-700' : 'text-navy')}>Margen: {money(price - netValue)} por persona ({Math.round(((price - netValue) / price) * 100)} %)</p>
          )}
          <p className="text-xs font-medium text-slate-600">Cambiarlo no toca las reservas que ya tienen su pago calculado.</p>
        </fieldset>
        <fieldset className="space-y-2 rounded-2xl bg-cream/60 p-3">
          <legend className="px-1 text-xs font-extrabold text-navy">Pago «Todo en la actividad»</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.onsiteAllowed} onChange={(e) => setF({ ...f, onsiteAllowed: e.target.checked })} /> Se puede reservar sin pagar (paga todo al guía)</label>
          {f.onsiteAllowed && (
            <Field label="Máximo de personas sin pagar" hint="Vacío = sin tope. Más personas que esto: el asesor le pide abono.">
              {(id) => <TextInput id={id} inputMode="numeric" value={f.onsiteMax} onChange={(e) => setF({ ...f, onsiteMax: e.target.value })} placeholder="Ej. 6" />}
            </Field>
          )}
          <p className="text-xs font-medium text-slate-600">El administrador se puede saltar estos límites al cotizar.</p>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activo (se puede vender)</label>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={act.busy}>Guardar</Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Foto del producto: sale en las cotizaciones (enlace del cliente y PDF), cuadrada. Al elegir una foto se abre el recortador para escoger qué
 * parte se ve; la foto actual también se puede volver a encuadrar. Se recorta y se convierte a JPG en el navegador antes de subirla.
 */
function PhotoModal({ p, onClose, onDone }: { p: Product; onClose: () => void; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [crop, setCrop] = useState<{ src: string; local: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const remove = useAction(async () => {
    await api.post(`products/${p.id}/photo/delete`, {})
    onDone()
    onClose()
  })
  const closeCrop = () => {
    if (crop?.local) URL.revokeObjectURL(crop.src)
    setCrop(null)
  }
  // Cualquier foto (JPG, PNG, HEIC del iPhone…): se achica y pasa a JPG antes de abrir el recortador, para que una foto pesada no trabe el celular.
  const pick = useAction(async (f: File) => {
    setError(null)
    let jpg: Blob
    try {
      jpg = await toJpeg(f, CROP_SIDE, 0.9, 6_000_000)
    } catch {
      setError(ERRORS.invalid_photo!)
      return
    }
    setCrop({ src: URL.createObjectURL(jpg), local: true })
  })
  if (crop) {
    return (
      <PhotoCropper
        src={crop.src}
        title={`Encuadre de la foto · ${p.name}`}
        onCancel={closeCrop}
        onSave={async (jpg) => {
          await api.upload(`products/${p.id}/photo`, jpg)
          closeCrop()
          onDone()
          onClose()
        }}
      />
    )
  }
  return (
    <Modal title={`Foto · ${p.name}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="mx-auto aspect-square w-full max-w-[280px] overflow-hidden rounded-2xl bg-cream ring-2 ring-navy/10">
          {p.photo_url ? (
            <img src={p.photo_url} alt={`Foto de ${p.name}`} className="size-full object-cover" />
          ) : (
            <span className="grid size-full place-items-center text-sm font-bold text-navy/50"><ImageIcon className="mb-1 size-8" aria-hidden />Sin foto</span>
          )}
        </div>
        <p className="text-center text-xs font-medium text-slate-600">Así sale en las cotizaciones (enlace y PDF).</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={() => input.current?.click()} busy={pick.busy} disabled={remove.busy}><Camera className="size-4" aria-hidden /> {pick.busy ? 'Preparando foto…' : p.photo_url ? 'Cambiar foto' : 'Subir foto'}</Button>
          {p.photo_url && <Button onClick={() => setCrop({ src: p.photo_url!, local: false })} disabled={remove.busy}><Crop className="size-4" aria-hidden /> Ajustar encuadre</Button>}
          {p.photo_url && <Button variant="danger" busy={remove.busy} onClick={() => void remove.run()}><Trash2 className="size-4" aria-hidden /> Quitar</Button>}
        </div>
        <input ref={input} type="file" accept="image/*,.heic,.heif" className="sr-only" aria-label={`Elegir foto de ${p.name}`}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick.run(f) }} />
        {(error || pick.error || remove.error) && <Notice tone="danger">{error ?? pick.error ?? remove.error}</Notice>}
      </div>
    </Modal>
  )
}

const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Catálogo de productos que se venden por WhatsApp o llamada (solo administrador). Lista compacta (una fila por producto) con buscador:
 * así sigue siendo cómoda con muchos productos. La foto se toca desde la miniatura.
 */
export default function Products() {
  const q = useQuery<Page<Product>>('sale-products', { size: 100 })
  const rows = q.data?.rows ?? []
  const nets = useQuery<Page<ProductNet>>('product-provider-net', { size: 200 })
  // Sin la migración la lista falla: los productos quedan como «se permite, sin tope».
  const onsiteRules = useQuery<Page<OnsiteRule>>('product-onsite-rules', { size: 200 })
  const providers = useProviders()
  const netOf = (id: string): ProductNet | null => nets.data?.rows?.find((n) => n.product_id === id) ?? null
  const providerName = (id: string): string => providers.data?.rows?.find((x) => x.id === id)?.name ?? 'Proveedor'
  const reload = () => { q.reload(); nets.reload(); onsiteRules.reload() }
  // El producto que usan las ventas de la web de cada experiencia: con valor neto, activo primero, menor orden y luego nombre (igual que la base).
  const webProduct = new Map<string, string>()
  for (const p of [...rows].filter((x) => x.experience_id && netOf(x.id)).sort((a, b) => Number(b.active) - Number(a.active) || (a.sort ?? 100) - (b.sort ?? 100) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (!webProduct.has(p.experience_id!)) webProduct.set(p.experience_id!, p.id)
  }
  const [edit, setEdit] = useState<Product | null | 'new'>(null)
  const [photo, setPhoto] = useState<Product | null>(null)
  const [search, setSearch] = useState('')
  const [show, setShow] = useState<'active' | 'all' | 'inactive'>('active')
  const inactive = rows.filter((p) => !p.active).length
  const term = norm(search.trim())
  const shown = rows.filter((p) => (show === 'all' || (show === 'active') === p.active) && (!term || norm(p.name).includes(term)))
  return (
    <>
      <PageTitle title="Productos" sub="Lo que se vende por WhatsApp o llamada" actions={<Button small variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> Nuevo producto</Button>} />
      {q.loading && <Card pad={false}><Loading rows={4} /></Card>}
      {q.error && !q.data && <Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card>}
      {q.data && rows.length === 0 && <Card><Empty title="Aún no hay productos" hint="Crea el primero con el botón «Nuevo producto»." /></Card>}
      {rows.length > 0 && (
        <Card pad={false}>
          <div className="flex flex-wrap items-center gap-2 border-b border-navy/5 p-3">
            <SearchInput label="Buscar producto" placeholder="Buscar producto" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Segmented
              label="Qué productos ver"
              value={show}
              onChange={setShow}
              options={[{ id: 'active', label: `Activos (${rows.length - inactive})` }, { id: 'all', label: `Todos (${rows.length})` }, ...(inactive ? [{ id: 'inactive' as const, label: `Inactivos (${inactive})` }] : [])]}
            />
          </div>
          {shown.length === 0 && <Empty title="Ningún producto coincide" hint="Prueba con otro nombre o mira «Todos»." />}
          <ul className="divide-y divide-navy/5">
            {shown.map((p) => {
              const n = netOf(p.id)
              const margin = n && n.kind === 'fixed_per_pax' ? p.price_cop - n.amount_cop : null
              const meta = [p.duration_min ? duration(p.duration_min) : '', p.experience_id ? `${EXPERIENCES[p.experience_id] ?? p.experience_id} (web)` : '', p.times.length ? p.times.map(timeLabel).join(', ') : 'Hora libre'].filter(Boolean).join(' · ')
              return (
                <li key={p.id} className={cx('flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-sea-50/70 sm:px-4', !p.active && 'opacity-60')}>
                  <button type="button" onClick={() => setPhoto(p)} aria-label={p.photo_url ? `Foto de ${p.name}: cambiar o ajustar` : `Subir foto de ${p.name}`}
                    className="group relative size-14 shrink-0 overflow-hidden rounded-xl bg-cream ring-2 ring-navy/10 focus-visible:outline-none focus-visible:ring-navy">
                    {p.photo_url ? <img src={p.photo_url} alt={`Foto de ${p.name}`} className="size-full object-cover" loading="lazy" /> : <span className="grid size-full place-items-center text-navy/40"><Camera className="size-5" aria-hidden /></span>}
                    <span aria-hidden className="absolute inset-0 grid place-items-center bg-navy/50 text-white opacity-0 transition-opacity group-hover:opacity-100"><Camera className="size-4" /></span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 font-extrabold leading-tight text-navy">
                      {/* En el celular el nombre se lee completo (hasta dos renglones); en pantallas anchas, en uno. */}
                      <span className="line-clamp-2 min-w-0 sm:line-clamp-1" title={p.name}>{p.name}</span>
                      {!p.active && <Badge>Inactivo</Badge>}
                      {p.experience_id && webProduct.get(p.experience_id) === p.id && <Badge tone="success">Valor de la web</Badge>}
                    </p>
                    <p className="truncate text-xs font-semibold text-slate-600">{meta}</p>
                    {/* En el celular el precio y el neto van debajo del nombre. */}
                    <p className="text-xs text-slate-600 sm:hidden">
                      <b className="tabular-nums text-navy">{money(p.price_cop)}</b>
                      {n ? <> · neto {money(n.amount_cop)}{n.kind === 'fixed_per_booking' ? ' por reserva' : ''}{margin !== null && <> · margen <b className={cx('tabular-nums', margin < 0 ? 'text-red-700' : 'text-navy')}>{money(margin)}</b></>}</> : <span className="font-semibold text-amber-700"> · sin valor neto</span>}
                    </p>
                  </div>
                  <div className="hidden w-28 shrink-0 text-right sm:block">
                    <p className="font-brand tabular-nums text-navy">{money(p.price_cop)}</p>
                    <p className="text-[11px] font-bold text-navy/60">por persona</p>
                  </div>
                  {/* El valor neto arriba (con el margen) y a quién se le paga debajo: nada queda cortado con «…». */}
                  <div className="hidden w-56 shrink-0 text-right text-xs sm:block">
                    {n ? (
                      <>
                        <p className="text-slate-600">Neto <b className="tabular-nums text-navy">{money(n.amount_cop)}</b>{n.kind === 'fixed_per_booking' ? ' por reserva' : ''}{margin !== null && <> · margen <b className={cx('tabular-nums', margin < 0 ? 'text-red-700' : 'text-navy')}>{money(margin)}</b></>}</p>
                        <p className="truncate font-semibold text-navy/70" title={providerName(n.provider_id)}>{providerName(n.provider_id)}</p>
                      </>
                    ) : (
                      <p className="font-semibold text-amber-700">Sin valor neto</p>
                    )}
                  </div>
                  <Button small variant="ghost" onClick={() => setEdit(p)} aria-label={`Editar ${p.name}`}><Pencil className="size-4" aria-hidden /><span className="hidden md:inline"> Editar</span></Button>
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      {edit && <ProductModal p={edit === 'new' ? null : edit} net={edit === 'new' ? null : netOf(edit.id)} onsite={edit === 'new' ? null : onsiteRules.data?.rows?.find((r) => r.product_id === edit.id) ?? null} providers={providers.data?.rows?.filter((x) => x.active) ?? []} onClose={() => setEdit(null)} onDone={reload} />}
      {photo && <PhotoModal p={photo} onClose={() => setPhoto(null)} onDone={reload} />}
    </>
  )
}
