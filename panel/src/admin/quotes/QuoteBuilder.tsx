import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowDown, ArrowUp, Camera, CheckCircle2, ChevronDown, Clock, FileDown, ImageIcon, MessageCircle, Phone, Plus, StickyNote, Trash2 } from 'lucide-react'
import { clock, itemGross, itemProblem, itemTotal, MAX_ITEMS, quoteTotal, whenLine } from '../../lib/quotes'
import { PAY_PLAN_HINT, PAY_PLAN_LABEL, quoteWaValueMessage, type PayPlan } from '../../lib/payPlans'
import { ReferralField, referralDiscount, type ReferralInfo } from '../referrals/ReferralField'
import { api, ApiFail, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { money, normalizeDocument, peopleText, relativeDay, todayIso } from '../format'
import { ERRORS } from '../labels'
import { LodgingPicker } from '../lodgings/LodgingsPage'
import { PeopleFields } from '../PeopleFields'
import { toJpeg } from '../photo'
import { ProspectBanner } from '../prospectSale'
import { CustomerSearch, PhoneMatch } from '../customers/CustomerSearch'
import { customerFill, type CustomerRow } from '../customers/model'
import { saveStayUntil, StayUntilField } from '../customers/StayFields'
import { TimeField, type Product } from '../pages/NewSale'
import { Button, Card, Field, Notice, Select, TextArea, TextInput, cx } from '../ui'
import {
  autoValidUntil, dateMissing, DEFAULT_DEPOSIT_PCT, DEPOSIT_PCTS, depositOf, digits, emptyQuote, firstActivity, fmtMoneyInput, newItem, takeQuotePrefill, toInput, toPayload,
  type ItemDraft, type QuoteDraft,
} from './model'
import { ActivityWhen, QuoteChecklist, shortDay, ValidityPicker, type QuoteCheck } from './QuoteWhen'
import { startPdfSend, startSend } from './send'
import { useConfirmSend } from '../ConfirmSend'

type Commission = { commission_cop: number; net_cop: number; priced_cop: number; missing: string[] }
/**
 * La comisión de Parasail Cartagena en los productos de la cotización (precio − neto del operador), calculada en la base con los netos de Productos.
 * Se vuelve a pedir solo cuando cambian productos, fechas, personas o valores. `null` mientras carga, si no hay productos o si la base aún
 * no tiene la migración (entonces «Solo comisión» se escribe a mano).
 */
function useCommission(items: ReturnType<typeof toInput>[]): Commission | null {
  const rows = items.filter((i) => i.product_id).map((i) => ({ product_id: i.product_id, date: i.date || null, adults: i.adults, children: i.children, total_cop: itemTotal(i), name: i.name }))
  const key = rows.length ? JSON.stringify(rows) : ''
  const [res, setRes] = useState<{ key: string; value: Commission } | null>(null)
  useEffect(() => {
    if (!key) return
    let alive = true
    const t = setTimeout(() => {
      void api.rpc<Commission>('quote_net_estimate', { p_items: JSON.parse(key) as unknown })
        .then((r) => { if (alive && r.result) setRes({ key, value: r.result }) })
        .catch(() => undefined)
    }, 400)
    return () => { alive = false; clearTimeout(t) }
  }, [key])
  return res && res.key === key ? res.value : null
}

type OnsiteCheck = { ok: boolean; no_shows: number; last_no_show: string | null; blocked: { name: string; reason: 'not_allowed' | 'max_pax'; max_pax?: number }[] }
/**
 * ¿Se permite «Todo en la actividad»? El historial de «No llegó» del celular del cliente (últimos 12 meses) y los límites de los productos
 * (Productos → «Todo en la actividad»). Solo se pregunta mientras esa forma de pago está elegida. `null` mientras carga o sin la migración
 * (entonces no hay límites: la base igual revisa al guardar).
 */
function useOnsiteCheck(on: boolean, phone: string, items: ReturnType<typeof toInput>[]): OnsiteCheck | null {
  const rows = items.filter((i) => i.product_id).map((i) => ({ product_id: i.product_id, name: i.name, adults: i.adults, children: i.children }))
  const key = on ? JSON.stringify([phone.replace(/\D/g, ''), rows]) : ''
  const [res, setRes] = useState<{ key: string; value: OnsiteCheck } | null>(null)
  useEffect(() => {
    if (!key) return
    let alive = true
    const [p_phone, p_items] = JSON.parse(key) as [string, unknown]
    const t = setTimeout(() => {
      void api.rpc<OnsiteCheck>('onsite_check', { p_phone, p_items })
        .then((r) => { if (alive && r.result) setRes({ key, value: r.result }) })
        .catch(() => undefined)
    }, 400)
    return () => { alive = false; clearTimeout(t) }
  }, [key])
  return res && res.key === key ? res.value : null
}

/** Por qué no se permite, en una lista para el asesor. */
function onsiteReasons(c: OnsiteCheck): string[] {
  return [
    ...(c.no_shows > 0 ? [`El cliente no llegó a ${c.no_shows === 1 ? 'una reserva' : `${c.no_shows} reservas`}${c.last_no_show ? ` (la última el ${shortDay(c.last_no_show)})` : ''}.`] : []),
    ...c.blocked.map((b) => (b.reason === 'not_allowed' ? `${b.name}: no se reserva sin pagar.` : `${b.name}: sin pagar, máximo ${b.max_pax} ${b.max_pax === 1 ? 'persona' : 'personas'}.`)),
  ]
}

const chip = (on: boolean) => cx('min-h-9 rounded-full px-3 text-xs font-bold ring-1 transition', on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')

/** Dos (o tres) opciones excluyentes grandes (como el canal de «Nueva venta»). */
function Pair<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { v: T; label: string; icon?: typeof Phone }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('grid gap-2', options.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
      {options.map(({ v, label: l, icon: Icon }) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={cx('flex min-h-11 items-center justify-center gap-2 rounded-2xl border-2 px-3 text-sm font-bold transition', value === v ? 'border-deep bg-deep text-white shadow' : 'border-sea/40 bg-white text-ink hover:border-deep')}>
          {Icon && <Icon className="size-4" aria-hidden />} {l}
        </button>
      ))}
    </div>
  )
}

/**
 * Foto del producto en esta cotización. Un libre (hotel, traslado…) puede llevar la suya; uno del catálogo usa la del catálogo o, si el
 * asesor sube otra, esa (solo en esta cotización). El navegador la achica y la convierte a JPG antes de subirla.
 */
function ItemPhoto({ n, photo, catalogPhoto, onChange }: { n: number; photo: string; catalogPhoto: string | null; onChange: (photo: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const upload = useAction(async (file: File) => {
    setError(null)
    let jpg: Blob
    try {
      jpg = await toJpeg(file)
    } catch {
      setError(ERRORS.invalid_photo!)
      return
    }
    const r = await api.upload<{ photo_url: string }>('quote-photos', jpg)
    onChange(r.photo_url)
  })
  const shown = photo || catalogPhoto
  return (
    <div className="flex items-center gap-3 rounded-xl bg-sky-50 p-2.5">
      {shown ? (
        <img src={shown} alt={`Foto del producto ${n}`} className="size-16 shrink-0 rounded-xl object-cover ring-2 ring-navy/20" />
      ) : (
        <span className="grid size-16 shrink-0 place-items-center rounded-xl border-2 border-dashed border-navy/20 bg-white text-navy/40"><ImageIcon className="size-6" aria-hidden /></span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-ink">Foto (opcional)</p>
        <p className="text-xs text-slate-500">{photo ? 'Foto propia de esta cotización.' : catalogPhoto ? 'La del catálogo. Puedes poner otra solo para esta cotización.' : 'Sale en el enlace y en el PDF.'}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <Button small busy={upload.busy} onClick={() => input.current?.click()}><Camera className="size-4" aria-hidden /> {shown ? 'Cambiar foto' : 'Subir foto'}</Button>
          {photo && <Button small onClick={() => onChange('')}>{catalogPhoto ? 'Usar la del catálogo' : 'Quitar foto'}</Button>}
        </div>
        {(error || upload.error) && <p role="alert" className="mt-1 text-xs font-semibold text-red-700">{error ?? upload.error}</p>}
      </div>
      <input ref={input} type="file" accept="image/*,.heic,.heif" className="sr-only" aria-label={`Foto del producto ${n}`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload.run(f) }} />
    </div>
  )
}

/**
 * Un producto de la cotización: del catálogo (toma nombre, precio y horarios) o LIBRE («Otro producto o servicio»: hotel, traslado,
 * paquete… cualquier cosa que se le venda al cliente). Precio por persona o fijo, descuento y su valor.
 */
function ItemEditor({ item, n, total, products, open, onToggle, onChange, onRemove, onMove }: {
  item: ItemDraft; n: number; total: number; products: Product[]; open: boolean; onToggle: () => void
  onChange: (patch: Partial<ItemDraft>) => void; onRemove: () => void; onMove: (d: -1 | 1) => void
}) {
  const product = products.find((p) => p.id === item.productId)
  const today = todayIso()
  const input = toInput(item)
  const problem = item.productId ? itemProblem(input, today) : null
  const gross = itemGross(input)
  const noDate = dateMissing(item)
  // Nombre (de un producto del catálogo), foto y «qué incluye»: opcionales, plegados para que el producto se arme en pocos toques.
  const [extras, setExtras] = useState(() => !!(item.photo || item.description))
  const pickProduct = (id: string) => {
    const p = products.find((x) => x.id === id)
    if (p) onChange({ productId: id, name: p.name, perPerson: true, time: p.times.length === 1 ? p.times[0]! : '', ...(item.priceTouched ? {} : { price: String(p.price_cop) }) })
    else onChange({ productId: id, name: id === '__other' ? '' : item.name, time: '' })
  }
  return (
    <section id={`q-item-${item.key}`} aria-label={`Producto ${n}`} className={cx('scroll-mt-24 rounded-2xl bg-white p-2.5 ring-2 sm:p-4', !open && noDate ? 'ring-amber-300' : 'ring-navy/10')}>
      {/* Acordeón: cerrado, el producto es una línea de resumen (toca para editarlo); así la página no se alarga con cada producto. */}
      <header className={cx('flex items-center gap-2', open && 'mb-3')}>
        <button type="button" aria-expanded={open} aria-label={`${open ? 'Cerrar' : 'Editar'} producto ${n}: ${item.name.trim() || 'sin elegir'}`} onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl text-left">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sea font-brand text-sm text-navy ring-2 ring-navy">{n}</span>
          {/* Miniatura solo cerrado: abierto, la foto se ve abajo y aquí le quitaría espacio al nombre en el celular. */}
          {!open && (item.photo || product?.photo_url) && <img src={item.photo || product?.photo_url || ''} alt="" className="size-10 shrink-0 rounded-lg object-cover ring-1 ring-navy/15" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold text-ink">{item.name.trim() || 'Elige el producto'}</span>
            {!open && (
              <span className={cx('block truncate text-xs', !item.productId || problem || noDate ? 'font-bold text-amber-700' : 'text-slate-500')}>
                {!item.productId ? 'Falta elegir el producto' : problem ?? `${noDate ? 'Falta la fecha' : whenLine({ date: item.date || null, start_time: item.time || null })} · ${peopleText(item.adults, item.children, item.infants)}`}
              </span>
            )}
          </span>
          <b className="shrink-0 tabular-nums text-navy">{money(itemTotal(input))}</b>
          <ChevronDown className={cx('size-4 shrink-0 text-navy transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        {total > 1 && (
          <span className="flex">
            <button type="button" aria-label={`Subir producto ${n}`} disabled={n === 1} onClick={() => onMove(-1)} className="grid size-8 place-items-center rounded-full text-navy hover:bg-navy/10 disabled:opacity-30"><ArrowUp className="size-4" /></button>
            <button type="button" aria-label={`Bajar producto ${n}`} disabled={n === total} onClick={() => onMove(1)} className="grid size-8 place-items-center rounded-full text-navy hover:bg-navy/10 disabled:opacity-30"><ArrowDown className="size-4" /></button>
            <button type="button" aria-label={`Quitar producto ${n}`} onClick={onRemove} className="grid size-8 place-items-center rounded-full text-rose-700 hover:bg-rose-50"><Trash2 className="size-4" /></button>
          </span>
        )}
      </header>
      {open && <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Producto" hint={product ? `${money(product.price_cop)} por persona` : item.productId === '__other' ? 'Producto o servicio libre: escribe el nombre y el precio.' : undefined}>
            {(id) => (
              <Select id={id} value={item.productId} onChange={(e) => pickProduct(e.target.value)} required>
                <option value="">Elige el producto</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price_cop)}</option>)}
                {item.productId && item.productId !== '__other' && !product && <option value={item.productId}>{item.name} (ya no está en el catálogo)</option>}
                <option value="__other">Otro producto o servicio…</option>
              </Select>
            )}
          </Field>
        </div>
        {item.productId && (
          <>
            {/* Libre (o ya no está en el catálogo): el nombre es obligatorio, va primero. */}
            {!product && (
              <div className="sm:col-span-2">
                <Field label="Nombre en la cotización" hint="Ej. Hotel Decameron 3 noches, Traslado aeropuerto, Tour en lancha.">
                  {(id) => <TextInput id={id} value={item.name} onChange={(e) => onChange({ name: e.target.value })} required minLength={2} maxLength={120} autoComplete="off" />}
                </Field>
              </div>
            )}
            {/* Lo que más se olvida, arriba y a un toque: el día (o «Por definir») y el horario. */}
            <div className="sm:col-span-2">
              <ActivityWhen anchor={`q-when-${item.key}`} date={item.date} tbd={item.dateTbd} today={today}
                onDate={(v) => onChange({ date: v, dateTbd: false })} onTbd={() => onChange({ date: '', dateTbd: true })}>
                <TimeField key={item.productId} times={product?.times ?? []} value={item.time} onChange={(v) => onChange({ time: v })} />
              </ActivityWhen>
            </div>
            <div className="sm:col-span-2">
              <PeopleFields adults={item.adults} children={item.children} infants={item.infants}
                onChange={(next) => onChange({ ...next, ...(!item.priceTouched && product ? { price: String(product.price_cop) } : {}) })} />
            </div>
            <div className="sm:col-span-2">
              <Pair label={`Cómo se cobra el producto ${n}`} value={item.perPerson ? 'pp' : 'fixed'} onChange={(v) => onChange({ perPerson: v === 'pp' })}
                options={[{ v: 'pp', label: 'Precio por persona' }, { v: 'fixed', label: 'Precio fijo' }]} />
            </div>
            <Field label={item.perPerson ? 'Precio por persona (COP)' : 'Precio del plan (COP)'}>
              {(id) => <TextInput id={id} inputMode="numeric" value={fmtMoneyInput(item.price)} onChange={(e) => onChange({ price: e.target.value, priceTouched: true })} required placeholder="0" />}
            </Field>
            <Field label="Descuento (COP, opcional)">
              {(id) => <TextInput id={id} inputMode="numeric" value={fmtMoneyInput(item.discount)} onChange={(e) => onChange({ discount: e.target.value })} placeholder="0" />}
            </Field>
            <div className="sm:col-span-2 rounded-xl bg-sky-50 px-3 py-2 text-sm text-slate-700">
              <div className="flex justify-between gap-2">
                <span>{item.perPerson ? `${peopleText(item.adults, item.children)} × ${money(digits(item.price))}` : `Precio fijo · ${peopleText(item.adults, item.children, item.infants)}`}</span>
                <span className="tabular-nums">{money(gross)}</span>
              </div>
              {digits(item.discount) > 0 && <div className="flex justify-between"><span>Descuento</span><span className="tabular-nums">− {money(digits(item.discount))}</span></div>}
            </div>
            <div className="sm:col-span-2">
              <button type="button" aria-expanded={extras} onClick={() => setExtras((v) => !v)}
                className="flex w-full items-center gap-2 rounded-xl px-1 py-1.5 text-left text-sm font-extrabold text-deep hover:bg-sea-50">
                <ImageIcon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">Personalizar <span className="font-semibold text-slate-500">· {product ? 'nombre, foto y qué incluye' : 'foto y qué incluye'} (opcional)</span></span>
                <ChevronDown className={cx('size-4 shrink-0 transition-transform', extras && 'rotate-180')} aria-hidden />
              </button>
              {extras && (
                <div className="mt-2 space-y-3">
                  {product && (
                    <Field label="Nombre en la cotización" hint="Puedes cambiarlo para el cliente (p. ej. «Parasail al atardecer»).">
                      {(id) => <TextInput id={id} value={item.name} onChange={(e) => onChange({ name: e.target.value })} required minLength={2} maxLength={120} autoComplete="off" />}
                    </Field>
                  )}
                  <ItemPhoto n={n} photo={item.photo} catalogPhoto={product?.photo_url ?? null} onChange={(photo) => onChange({ photo })} />
                  <Field label="Qué incluye (opcional)" hint="Sale en el PDF y en el enlace del cliente.">
                    {(id) => <TextArea id={id} value={item.description} onChange={(e) => onChange({ description: e.target.value })} maxLength={500} placeholder="Ej. Recogida en el hotel, guía y fotos" />}
                  </Field>
                </div>
              )}
            </div>
            {problem && <p role="alert" className="sm:col-span-2 text-xs font-semibold text-red-700">{problem}</p>}
            <div className="sm:col-span-2"><Button small className="w-full" onClick={onToggle}>Listo</Button></div>
          </>
        )}
      </div>}
    </section>
  )
}

/**
 * Armar o editar una cotización (Nueva venta → Cotizar). Varios productos (del catálogo o libres), vigencia, cuánto paga el cliente para
 * confirmar y una nota que sale en el PDF. Al guardar queda el enlace para el cliente y el PDF.
 */
export function QuoteBuilder({ quoteId, initial, onSaved, onCancel, header }: {
  quoteId?: string; initial?: QuoteDraft; onSaved: (id: string) => void; onCancel?: () => void
  /** Título de la página: en el computador va sobre el formulario (columna izquierda) y el resumen queda fijo a la derecha. */
  header?: ReactNode
}) {
  const [d, setD] = useState<QuoteDraft>(() => initial ?? { ...emptyQuote(), ...(takeQuotePrefill() ?? {}) })
  // Solo un producto abierto a la vez. Una cotización nueva abre el primero; al editar una guardada, todos empiezan cerrados.
  const [openKey, setOpenKey] = useState<string | null>(() => (initial ? null : d.items[0]?.key ?? null))
  const products = useQuery<Page<Product>>('sale-products', { size: 100, active: 1 })
  const list = (products.data?.rows ?? []).filter((p) => p.active)
  const set = <K extends keyof QuoteDraft>(k: K, v: QuoteDraft[K]) => setD((x) => ({ ...x, [k]: v }))
  // Quien escribe sin mostrar su número: en vez del celular, su usuario de WhatsApp (la cotización se le envía por su chat de Superchat).
  const [byUser, setByUser] = useState(() => !d.phone.trim() && !!(d.waUsername ?? '').trim())
  const contactByUser = (on: boolean) => {
    setByUser(on)
    if (on) set('phone', '')
  }
  // Un cliente del directorio (buscador o «este celular ya es de…»): sus datos llenan la cotización; correo y hotel solo si están vacíos.
  const fillFromCustomer = (c: CustomerRow) => {
    const f = customerFill(c)
    setD((x) => ({ ...x, first: f.first, last: f.last, phone: f.phone, email: x.email.trim() ? x.email : f.email, hotel: x.hotel.trim() ? x.hotel : f.hotel, stayUntil: x.stayUntil || f.stayUntil }))
  }
  // Referidos: el código que trae el cliente. Al aplicarlo, el descuento del programa se pone en cada producto (el asesor lo puede ajustar);
  // al quitarlo, se quita de los productos donde sigue igual. El código se guarda después de la cotización (set_quote_referral).
  const [refInfo, setRefInfo] = useState<ReferralInfo | null>(null)
  const withReferral = (items: ItemDraft[], percent: number | string, on: boolean): ItemDraft[] =>
    items.map((i) => {
      const dc = referralDiscount(itemGross(toInput(i)), percent)
      if (on) return { ...i, discount: dc > 0 ? String(dc) : i.discount }
      return dc > 0 && digits(i.discount) === dc ? { ...i, discount: '' } : i
    })
  const applyReferral = (r: ReferralInfo) => {
    setRefInfo(r)
    setD((x) => ({ ...x, referral: r.code, items: Number(r.percent) > 0 ? withReferral(x.items, r.percent, true) : x.items }))
  }
  const removeReferral = () => {
    setD((x) => ({ ...x, referral: '', items: refInfo ? withReferral(x.items, refInfo.percent, false) : x.items }))
    setRefInfo(null)
  }
  const setItem = (key: string, patch: Partial<ItemDraft>) => setD((x) => ({ ...x, items: x.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }))
  const move = (idx: number, dir: -1 | 1) => setD((x) => {
    const items = [...x.items]
    const [it] = items.splice(idx, 1)
    items.splice(idx + dir, 0, it!)
    return { ...x, items }
  })

  const today = todayIso()
  const inputs = d.items.map(toInput)
  const total = quoteTotal(inputs)
  // Forma de pago. El resto SIEMPRE se lo paga al guía del operador el día de la actividad; cambia cuánto paga hoy para reservar:
  //  · Abono: un % del total (con un porcentaje elegido sale del total de este momento: cambiar productos o personas lo recalcula solo).
  //  · Solo comisión: precio − neto del operador (se recalcula solo mientras el asesor no escriba otra cifra).
  //  · Todo en la actividad: $0 hoy; el cliente confirma su asistencia en el enlace.
  const plan: PayPlan = d.payPlan ?? 'deposit'
  const commission = useCommission(inputs)
  const { me } = useAdmin()
  const onsiteCheck = useOnsiteCheck(plan === 'onsite', byUser ? '' : d.phone, inputs)
  // El asesor no puede dejar «En la actividad» si el cliente no llegó antes o los productos no lo permiten; el administrador sí (decide él).
  const onsiteBlocked = plan === 'onsite' && !!onsiteCheck && !onsiteCheck.ok
  const commissionAuto = plan === 'commission' && d.depositAuto !== false && !!commission && commission.commission_cop > 0
  const deposit = plan === 'onsite' ? 0 : commissionAuto ? Math.min(commission.commission_cop, total) : depositOf(plan === 'commission' ? { ...d, payMode: 'deposit', depositPct: null } : d, total)
  const pickPlan = (v: PayPlan) => setD((x) => ({
    ...x, payPlan: v,
    ...(v === 'commission' ? { payMode: 'deposit' as const, depositAuto: true, depositPct: null }
      : v === 'deposit' ? { depositAuto: undefined, ...(x.payPlan === 'commission' ? { payMode: 'deposit' as const, depositPct: DEFAULT_DEPOSIT_PCT } : {}) } : {}),
  }))
  const doc = normalizeDocument(d.document)
  const depositOk = plan === 'onsite' || (deposit >= 1 && deposit <= total)
  // Con el abono que paga hoy, ¿alcanza a cubrir lo de Parasail Cartagena? Si no, el guía del operador cobra plata de Parasail Cartagena y toca cobrársela en la
  // liquidación. Solo se avisa (los netos pueden no estar al día): no frena el envío.
  const shortOfCommission = plan !== 'onsite' && commission && commission.commission_cop > 0 && deposit < total && deposit < commission.commission_cop
    ? commission.commission_cop - deposit : 0
  const payDetail = plan === 'onsite' ? `Todo en la actividad · ${money(total)} al guía`
    : deposit >= total ? `Paga todo · ${money(total)}`
      : `${PAY_PLAN_LABEL[plan]}${plan === 'deposit' && d.depositPct ? ` del ${d.depositPct}%` : ''} · ${money(deposit)} hoy, ${money(total - deposit)} al guía`
  // Vigencia automática en una cotización nueva (3 días, o hasta la primera actividad si es antes) hasta que el asesor la elija.
  // Al editar una guardada se respeta la suya.
  const [validAuto, setValidAuto] = useState(() => !initial)
  const first = firstActivity(d.items, today)
  const validUntil = validAuto ? autoValidUntil(d.items, today) : d.validUntil
  const pickValid = (v: string) => { setValidAuto(false); set('validUntil', v) }

  // «Antes de enviar»: lo que falta (no deja guardar), avisos y lo que ya está. Cada punto lleva a donde se arregla.
  const contact = byUser ? (d.waUsername ?? '').trim() : d.phone.trim()
  const clientIssue: [string, string] | null = !d.first.trim() ? ['Falta el nombre', 'el nombre']
    : !contact ? [byUser ? 'Falta su usuario de WhatsApp' : 'Falta el celular', byUser ? 'el usuario' : 'el celular']
      : !doc.valid ? ['El documento no es válido', 'el documento']
        : d.stayUntil && d.stayUntil < today ? ['«Se va de Cartagena» ya pasó', 'la salida'] : null
  const checks: QuoteCheck[] = [
    { key: 'client', anchor: 'q-client', label: 'Cliente', state: clientIssue ? 'missing' : 'ok', short: clientIssue?.[1],
      detail: clientIssue?.[0] ?? [`${d.first} ${d.last}`.trim(), byUser ? `@${contact.replace(/^@/, '')}` : contact].join(' · ') },
    ...d.items.map((it, idx): QuoteCheck => {
      const base = { key: `item-${it.key}`, itemKey: it.key, label: `Producto ${idx + 1}${it.name.trim() ? ` · ${it.name.trim()}` : ''}` }
      const problem = it.productId ? itemProblem(inputs[idx]!, today) : 'Elige el producto'
      if (problem) return { ...base, anchor: `q-item-${it.key}`, detail: problem, short: 'un producto', state: 'missing' }
      if (dateMissing(it)) return { ...base, anchor: `q-when-${it.key}`, detail: 'Falta la fecha', short: 'la fecha', state: 'missing' }
      if (!it.date) return { ...base, anchor: `q-when-${it.key}`, detail: 'Fecha por definir', state: 'info' }
      return { ...base, anchor: `q-when-${it.key}`, detail: [shortDay(it.date), clock(it.time), peopleText(it.adults, it.children, it.infants)].filter(Boolean).join(' · '), state: 'ok' }
    }),
    !validUntil || validUntil < today
      ? { key: 'valid', anchor: 'q-valid', label: 'Vigencia', detail: 'Ya venció: elige otra fecha', short: 'la vigencia', state: 'missing' }
      : first && validUntil > first
        ? { key: 'valid', anchor: 'q-valid', label: 'Vigencia', detail: `Vence ${shortDay(validUntil)}, después de la actividad`, state: 'warn' }
        : { key: 'valid', anchor: 'q-valid', label: 'Vigencia', detail: `Vence ${shortDay(validUntil)} · ${relativeDay(validUntil, today)}`, state: 'ok' },
    onsiteBlocked && me.role !== 'admin'
      ? { key: 'pay', anchor: 'q-pay', label: 'Para confirmar', detail: '«En la actividad» no se permite: pídele abono', short: 'la forma de pago', state: 'missing' }
    : total <= 0 || !depositOk
      ? { key: 'pay', anchor: 'q-pay', label: 'Para confirmar', detail: total <= 0 ? 'El total está en $0' : 'El abono debe ser mayor que 0 y no superar el total', short: 'el pago', state: 'missing' }
      : shortOfCommission
        ? { key: 'pay', anchor: 'q-pay', label: 'Para confirmar', detail: `${payDetail} · no cubre la comisión (faltan ${money(shortOfCommission)})`, state: 'warn' }
        : { key: 'pay', anchor: 'q-pay', label: 'Para confirmar', detail: payDetail, state: 'ok' },
  ]
  const missing = checks.filter((c) => c.state === 'missing')
  const ready = missing.length === 0
  const goTo = (c: QuoteCheck) => {
    if (c.itemKey) setOpenKey(c.itemKey)
    // Tras abrir el producto (si estaba cerrado), lleva la vista al bloque.
    requestAnimationFrame(() => document.getElementById(c.anchor)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }))
  }
  // Notas: plegadas hasta que se usan (al editar una que ya tiene, abiertas).
  const [notesOpen, setNotesOpen] = useState(() => ({ client: !!d.message.trim(), internal: !!d.notes.trim() }))

  // «Guardar y enviar» (lo normal: un solo clic) o «Guardar». Al guardar abre la ficha y, si es para enviar, el envío por Superchat
  // (presentación con el enlace, PDF, pregunta y abono) arranca y la ficha muestra su progreso; si no sale, la cotización igual queda guardada.
  const save = useAction(async (send: false | 'all' | 'pdf') => {
    // «Todo en la actividad»: save_quote pide un abono de al menos $1; se guarda con el total y set_quote_pay_plan lo deja en $0.
    const pay = plan === 'onsite' ? { payMode: 'total' as const } : { payMode: 'deposit' as const, depositPct: null, deposit: String(deposit) }
    const r = await api.rpc<string>('save_quote', { p_id: quoteId ?? null, p_data: toPayload({ ...d, validUntil, ...pay }, total) })
    const id = r.result ?? quoteId!
    // La forma de pago. Sin la migración, la base no la conoce: la cotización queda como «Abono» (con lo que se guardó) y se avisa en la
    // ficha. «Todo en la actividad» sí necesita la migración: si falla, se dice (si no, el cliente vería un abono por el total).
    const planError = await api.rpc('set_quote_pay_plan', { p_quote: id, p_plan: plan }).then(() => null, (e: unknown) => e)
    if (planError && plan === 'onsite') {
      // Cliente que no llegó antes o productos que no lo permiten: la cotización quedó guardada; el asesor elige otra forma de pago.
      if (planError instanceof ApiFail && (planError.code === 'onsite_no_show' || planError.code === 'onsite_not_allowed')) throw planError
      throw new Error(ERRORS.pay_plan_failed ?? 'No se pudo guardar «Todo en la actividad».')
    }
    // Hecha desde un potencial: queda en su tarjeta y, al venderse, lo cierra. La cotización ya está guardada: si el enlace falla no se
    // repite el guardado (el cierre por celular de siempre sigue como respaldo).
    if (d.prospect && !quoteId) await api.rpc('link_prospect', { p_id: d.prospect.id, p_quote: id }).catch(() => undefined)
    // El código de referido (si cambió). Ya se revisó al aplicarlo; si ahora falla, la cotización igual queda guardada (su ficha muestra el código).
    if ((d.referral ?? '') !== (initial?.referral ?? '')) await api.rpc('set_quote_referral', { p_quote: id, p_code: d.referral ?? '' }).catch(() => undefined)
    if (d.phone.trim()) await saveStayUntil(d.phone, d.stayUntil ?? '')
    if (send === 'all') startSend(id)
    if (send === 'pdf') void startPdfSend(id)
    onSaved(id)
  })
  const [sending, setSending] = useState(false)
  const [pdfOnly, setPdfOnly] = useState(false)
  const confirm = useConfirmSend()
  const who = [`${d.first} ${d.last}`.trim(), byUser ? (d.waUsername ? `@${d.waUsername.replace(/^@/, '')}` : '') : d.phone.trim()].filter(Boolean).join(' · ')
  const sendAll = () => confirm.ask({ to: who, what: plan === 'onsite' ? 'Cotización completa: la propuesta con el enlace, el PDF y el valor (confirma su asistencia en el enlace).' : 'Cotización completa: la propuesta con el enlace, el PDF, el valor y los botones para elegir cómo pagar (en línea o transferencia).' }, () => { setSending(true); void save.run('all').finally(() => setSending(false)) })
  const sendPdf = () => confirm.ask({ to: who, what: 'Solo el PDF, sin mensajes.' }, () => { setPdfOnly(true); void save.run('pdf').finally(() => setPdfOnly(false)) })

  return (
    <form className="mx-auto max-w-xl lg:grid lg:max-w-none lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]"
      onSubmit={(e) => { e.preventDefault(); sendAll() }}>
      <div className="mb-4 min-w-0 space-y-4 lg:mb-0">
      {header}
      {d.prospect && !quoteId && <ProspectBanner prospect={d.prospect} kind="quote" />}
      <Card>
        <Pair label="Canal de la cotización" value={d.channel} onChange={(v) => set('channel', v)} options={[{ v: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }, { v: 'call', label: 'Llamada', icon: Phone }]} />
      </Card>

      <Card title="Cliente">
        <div id="q-client" className="grid scroll-mt-24 gap-3 sm:grid-cols-2">
          <div className="min-w-0 sm:col-span-2"><CustomerSearch onPick={fillFromCustomer} /></div>
          <Field label="Nombre">{(id) => <TextInput id={id} value={d.first} onChange={(e) => set('first', e.target.value)} required maxLength={60} autoComplete="off" autoCapitalize="words" />}</Field>
          <Field label="Apellido (opcional)">{(id) => <TextInput id={id} value={d.last} onChange={(e) => set('last', e.target.value)} maxLength={60} autoComplete="off" autoCapitalize="words" />}</Field>
          <div className="sm:col-span-2">
            {byUser ? (
              <>
                <Field label="Usuario de WhatsApp" hint={d.waHandleId ? 'Escribe sin mostrar su número: la cotización se le envía por su chat de Superchat.' : 'Escribe sin mostrar su número. La cotización se le envía por su chat de Superchat: lo buscamos por su usuario y, si no aparece, pegas el enlace de su chat. Pídele también su celular.'}>
                  {(id) => <TextInput id={id} value={d.waUsername ?? ''} onChange={(e) => set('waUsername', e.target.value)} required maxLength={101} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="@usuario" />}
                </Field>
                <button type="button" onClick={() => contactByUser(false)} className="mt-1 text-xs font-extrabold text-deep underline">Tengo su celular</button>
              </>
            ) : (
              <>
                <Field label="Número de celular" hint="Con indicativo si no es de Colombia. Ej. 3001234567">{(id) => <TextInput id={id} type="tel" inputMode="tel" value={d.phone} onChange={(e) => set('phone', e.target.value)} required maxLength={20} autoComplete="off" />}</Field>
                <PhoneMatch phone={d.phone} name={`${d.first} ${d.last}`} onPick={fillFromCustomer} />
                <button type="button" onClick={() => contactByUser(true)} className="mt-1 text-xs font-extrabold text-deep underline">No muestra su número: usar su usuario de WhatsApp</button>
              </>
            )}
          </div>
          <Field label="Documento (opcional)">{(id) => <TextInput id={id} value={d.document} onChange={(e) => set('document', e.target.value)} maxLength={30} autoComplete="off" autoCapitalize="characters" aria-invalid={!doc.valid} />}</Field>
          <Field label="Correo (opcional)">{(id) => <TextInput id={id} type="email" inputMode="email" value={d.email} onChange={(e) => set('email', e.target.value)} maxLength={120} autoComplete="off" />}</Field>
          {!doc.valid && <p role="alert" className="sm:col-span-2 -mt-2 text-xs font-semibold text-red-700">{ERRORS.invalid_document}</p>}
          <div className="sm:col-span-2">
            <LodgingPicker label="Hotel o alojamiento (opcional)" hint="Sale en la cotización y es el lugar de recogida al venderla." value={d.hotel} onChange={(v) => set('hotel', v)} />
          </div>
          <div className="sm:col-span-2">
            <StayUntilField value={d.stayUntil ?? ''} min={today} onChange={(v) => set('stayUntil', v)} />
          </div>
          <div className="sm:col-span-2">
            <ReferralField code={d.referral ?? ''} info={refInfo} phone={byUser ? '' : d.phone} onApply={applyReferral} onRemove={removeReferral} />
          </div>
        </div>
      </Card>

      {/* Sin el relleno de la tarjeta: cada producto ya trae el suyo (en el celular, el doble relleno aprieta los contadores de personas). */}
      <Card title={`Productos (${d.items.length})`} pad={false}>
        <div className="space-y-3 p-1.5 sm:p-4">
          {d.items.map((it, idx) => (
            <ItemEditor key={it.key} item={it} n={idx + 1} total={d.items.length} products={list} open={openKey === it.key} onToggle={() => setOpenKey((k) => (k === it.key ? null : it.key))}
              onChange={(p) => setItem(it.key, p)} onMove={(dir) => move(idx, dir)}
              onRemove={() => setD((x) => ({ ...x, items: x.items.filter((i) => i.key !== it.key) }))} />
          ))}
          {d.items.length < MAX_ITEMS && (
            <Button className="min-h-11 w-full border-2 border-dashed border-sea/60" onClick={() => { const it = newItem(); setD((x) => ({ ...x, items: [...x.items, it] })); setOpenKey(it.key) }}>
              <Plus className="size-4" aria-hidden /> Agregar otro producto
            </Button>
          )}
        </div>
      </Card>

      <Card title="Vigencia y pago">
        <div className="grid gap-4">
          <ValidityPicker value={validUntil} auto={validAuto} today={today} firstActivity={first} onPick={pickValid} />
          <div id="q-pay" className="scroll-mt-24 space-y-2 border-t-2 border-dashed border-navy/10 pt-4">
            <p className="text-xs font-extrabold text-navy">Forma de pago</p>
            <Pair label="Forma de pago" value={plan} onChange={pickPlan}
              options={[{ v: 'deposit', label: 'Abono' }, { v: 'commission', label: 'Solo comisión' }, { v: 'onsite', label: 'En la actividad' }]} />
            <p className="text-xs font-semibold text-navy/70">{PAY_PLAN_HINT[plan]}</p>
            {plan === 'deposit' && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5" aria-label="Cuánto paga para reservar">
                  {DEPOSIT_PCTS.map((pc) => {
                    const on = d.payMode === 'deposit' && d.depositPct === pc
                    return (
                      <button key={pc} type="button" aria-pressed={on} onClick={() => setD((x) => ({ ...x, payMode: 'deposit', depositPct: pc, deposit: String(Math.round((total * pc) / 100)) }))}
                        className={chip(on)}>{pc}%</button>
                    )
                  })}
                  <button type="button" aria-pressed={d.payMode === 'total'} onClick={() => setD((x) => ({ ...x, payMode: 'total' }))} className={chip(d.payMode === 'total')}>Todo</button>
                </div>
                {d.payMode === 'deposit' && (
                  <Field label="Abono para reservar (COP)"
                    hint={d.depositPct ? `${d.depositPct}% del total: se ajusta solo si cambias productos o personas.` : 'Cifra fija: no cambia con el total.'}>
                    {(id) => <TextInput id={id} inputMode="numeric" value={d.depositPct ? fmtMoneyInput(String(deposit)) : fmtMoneyInput(d.deposit)}
                      onChange={(e) => setD((x) => ({ ...x, deposit: e.target.value, depositPct: null }))} required placeholder="0" />}
                  </Field>
                )}
              </div>
            )}
            {plan === 'commission' && (
              <div className="space-y-2">
                <Field label="Paga a Parasail Cartagena para reservar (COP)"
                  hint={commissionAuto ? 'La comisión (precio − neto del operador): se ajusta sola si cambias productos o personas.' : commission && commission.commission_cop > 0 ? 'Cifra escrita a mano.' : 'Escribe la comisión: no hay neto cargado para calcularla.'}>
                  {(id) => <TextInput id={id} inputMode="numeric" value={commissionAuto ? fmtMoneyInput(String(deposit)) : fmtMoneyInput(d.deposit)}
                    onChange={(e) => setD((x) => ({ ...x, payMode: 'deposit', deposit: e.target.value, depositPct: null, depositAuto: false }))} required placeholder="0" />}
                </Field>
                {!commissionAuto && commission && commission.commission_cop > 0 && (
                  <button type="button" onClick={() => setD((x) => ({ ...x, depositAuto: true }))} className={chip(false)}>Usar la comisión · {money(Math.min(commission.commission_cop, total))}</button>
                )}
              </div>
            )}
            {plan !== 'onsite' && commission && commission.missing.length > 0 && (
              <Notice tone="warning">Sin neto cargado: {commission.missing.join(', ')}. {plan === 'commission' ? 'La comisión no los incluye: súmala a mano o carga el neto en Productos.' : 'No se puede revisar si el abono cubre su comisión.'}</Notice>
            )}
            {shortOfCommission > 0 && (
              <Notice tone="warning">Este abono no cubre la comisión de Parasail Cartagena ({money(commission!.commission_cop)}): el guía del operador cobraría {money(shortOfCommission)} que son de Parasail Cartagena y habría que cobrárselos en la liquidación.</Notice>
            )}
            {onsiteBlocked && onsiteCheck && (
              <Notice tone={me.role === 'admin' ? 'warning' : 'danger'}>
                {me.role === 'admin' ? 'Ojo: ' : 'No se puede reservar sin pagar: '}{onsiteReasons(onsiteCheck).join(' ')}{' '}
                {me.role === 'admin' ? 'Como administrador puedes dejarlo igual.' : 'Elige «Abono» o «Solo comisión».'}
              </Notice>
            )}
            {plan === 'onsite' && (
              <Notice tone="warning">Los cupos NO quedan bloqueados al enviar: se bloquean cuando el cliente toca «Confirmo mi asistencia» en su enlace. Úsalo con clientes de confianza: si no llega, el cupo se pierde.</Notice>
            )}
            {total > 0 && (
              <div className="rounded-xl bg-sea-50 px-3 py-2 text-xs font-semibold text-deep">
                <p>El cliente recibe:</p>
                <p className="mt-1 whitespace-pre-line font-medium">{quoteWaValueMessage(plan, deposit, total).replace(/\*/g, '')}</p>
                {plan !== 'onsite' && <p className="mt-1 text-deep/75">Y después, los botones «En línea» y «Transferencia».</p>}
              </div>
            )}
          </div>
          <div className="space-y-3 border-t-2 border-dashed border-navy/10 pt-4">
            {notesOpen.client ? (
              <Field label="Nota para el cliente (opcional)" hint="Sale en el PDF y en el enlace. Ej. formas de pago, qué llevar, condiciones.">
                {(id) => <TextArea id={id} value={d.message} onChange={(e) => set('message', e.target.value)} maxLength={1000} />}
              </Field>
            ) : null}
            {notesOpen.internal ? (
              <Field label="Nota interna (opcional)" hint="Solo la ve el equipo.">
                {(id) => <TextArea id={id} value={d.notes} onChange={(e) => set('notes', e.target.value)} maxLength={500} />}
              </Field>
            ) : null}
            {(!notesOpen.client || !notesOpen.internal) && (
              <div className="flex flex-wrap gap-2">
                {!notesOpen.client && <Button small onClick={() => setNotesOpen((x) => ({ ...x, client: true }))}><StickyNote className="size-4" aria-hidden /> Nota para el cliente</Button>}
                {!notesOpen.internal && <Button small variant="ghost" onClick={() => setNotesOpen((x) => ({ ...x, internal: true }))}><Plus className="size-4" aria-hidden /> Nota interna</Button>}
              </div>
            )}
          </div>
        </div>
      </Card>
      </div>

      {/* Celular: la barra del total queda fija abajo y la lista y los botones al final. Computador: todo junto, fijo a la derecha. */}
      <aside className="contents space-y-4 lg:sticky lg:top-20 lg:block lg:space-y-3">
        <div className="sticky bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-10 rounded-2xl bg-navy px-4 py-3 text-white shadow-lg lg:static lg:rounded-[1.5rem] lg:px-5 lg:py-4"
          role="status" aria-label="Total de la cotización">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">Total</span>
            <b className="font-brand text-2xl tabular-nums">{money(total)}</b>
          </div>
          {deposit < total && (
            <div className={cx('flex items-center justify-between text-sm', depositOk ? 'text-sun' : 'text-rose-200')}>
              <span>{!depositOk ? 'El abono debe ser mayor que 0 y no superar el total' : plan === 'onsite' ? 'Hoy no paga · todo al guía' : `${PAY_PLAN_LABEL[plan]} · paga hoy${plan === 'deposit' && d.depositPct ? ` (${d.depositPct}%)` : ''}`}</span>
              <b className="tabular-nums">{money(deposit)}</b>
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-white/15 pt-1.5 text-xs font-semibold">
            <span className={cx('flex items-center gap-1.5', !validUntil || validUntil < today ? 'text-rose-200' : 'text-cream/85')}>
              <Clock className="size-3.5" aria-hidden />
              {!validUntil || validUntil < today ? 'Vigencia vencida' : `Vence ${shortDay(validUntil)} · ${relativeDay(validUntil, today)}`}
            </span>
            {missing.length > 0 ? (
              <button type="button" onClick={() => goTo(missing[0]!)} className="flex items-center gap-1 rounded-full bg-sun px-2.5 py-1 text-xs font-extrabold text-navy lg:hidden">
                <AlertCircle className="size-3.5" aria-hidden /> {missing.length > 1 ? `Faltan ${missing.length} cosas` : `Falta ${missing[0]!.short ?? 'algo'}`}
              </button>
            ) : (
              <span className="flex items-center gap-1 font-extrabold text-palm lg:hidden"><CheckCircle2 className="size-3.5" aria-hidden /> Lista para enviar</span>
            )}
          </div>
        </div>

        <QuoteChecklist checks={checks} onGo={goTo} />

        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="space-y-2">
          <Button type="submit" variant="whatsapp" busy={save.busy && sending} disabled={!ready || save.busy} className="min-h-14 w-full text-base">
            <MessageCircle className="size-5" aria-hidden /> Guardar y enviar
          </Button>
          <div className="flex gap-2">
            {onCancel && <Button className="min-h-12 flex-1" onClick={onCancel} disabled={save.busy}>Cancelar</Button>}
            <Button className="min-h-12 flex-1" busy={save.busy && !sending && !pdfOnly} disabled={!ready || save.busy} onClick={() => void save.run(false)}>Guardar</Button>
          </div>
          {/* Cliente con quien ya se conversa (p. ej. ya compró y ahora se le cotiza otra cosa): solo el PDF, sin los mensajes de siempre. */}
          <Button variant="secondary" className="min-h-12 w-full" busy={save.busy && pdfOnly} disabled={!ready || save.busy}
            onClick={sendPdf}>
            <FileDown className="size-4" aria-hidden /> Guardar y enviar solo el PDF
          </Button>
          {confirm.dialog}
          <p className="text-center text-xs font-medium text-slate-600">
            {ready ? '«Guardar y enviar» manda el mensaje, el PDF, la pregunta y el abono. «Solo el PDF», para un cliente con quien ya conversas: tú le escribes. El cliente debe haber escrito en las últimas 24 h.'
              : 'Completa lo que falta en «Antes de enviar» (toca cada punto para ir allá).'}
          </p>
        </div>
      </aside>
    </form>
  )
}
