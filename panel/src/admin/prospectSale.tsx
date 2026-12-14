import { UserRound } from 'lucide-react'
import type { Product } from './pages/NewSale'
import { day } from './format'
import { newItem, type QuoteDraft } from './quotes/model'

/**
 * «Vender» desde un potencial (Reservas → Potenciales): los datos del cliente pasan a «Nueva venta» o a «Cotizar» para no volver a
 * escribirlos, y al guardar la venta o la cotización queda enlazada al potencial por su id (rpc link_prospect).
 */

/** Lo que la tarjeta del potencial le pasa al formulario (y lo que el formulario muestra arriba como recordatorio). */
export interface ProspectRef {
  id: string
  name: string
  plan: string
  planDate: string | null
  pax: number | null
  notes: string | null
}

/** Datos del potencial que se usan para llenar el formulario. */
export interface ProspectSource {
  id: string
  holder_name: string
  holder_phone: string
  wa_username: string | null
  /** Chat de WhatsApp del contacto en Superchat (`ch_…`): por ahí se le envía la cotización si no muestra su número. */
  wa_handle_id?: string | null
  plan: string
  plan_date: string | null
  pax: number | null
  notes: string | null
  note: string | null
}

/** Sin tildes, mayúsculas ni espacios de más: «Parasail  al Atardecer» → «parasail al atardecer». */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Nombre real del cliente. Superchat, cuando el contacto no tiene nombre, guarda el celular, el usuario de WhatsApp o «Sin nombre»: eso no
 * se copia como nombre (el asesor lo escribe).
 */
export function realName(p: Pick<ProspectSource, 'holder_name' | 'holder_phone' | 'wa_username'>): string {
  const n = p.holder_name.trim()
  if (!n || plain(n) === 'sin nombre') return ''
  const noAt = (x: string) => x.trim().replace(/^@+/, '').toLowerCase()
  if (n === p.holder_phone.trim() || (p.wa_username && noAt(n) === noAt(p.wa_username))) return ''
  if (!/\p{L}/u.test(n)) return ''
  return n
}

/**
 * Nombre y apellido por separado (la venta los pide aparte). Una palabra: solo nombre. Dos: nombre y apellido. Tres: el primer nombre y
 * los dos apellidos. Cuatro o más: los dos últimos son los apellidos. El asesor lo revisa antes de guardar.
 */
export function splitName(full: string): { first: string; last: string } {
  const w = full.trim().split(/\s+/).filter(Boolean)
  if (w.length === 0) return { first: '', last: '' }
  const cut = w.length === 1 ? 1 : w.length <= 3 ? 1 : w.length - 2
  return { first: w.slice(0, cut).join(' ').slice(0, 60), last: w.slice(cut).join(' ').slice(0, 60) }
}

/** Celular para el formulario: uno colombiano va sin el +57 (como lo escribe el equipo); los demás con su indicativo. */
export function phoneForForm(phone: string): string {
  const t = phone.trim()
  const co = /^\+57(3\d{9})$/.exec(t.replace(/[\s-]/g, ''))
  return co ? co[1]! : t
}

/**
 * Productos del catálogo que corresponden a la «experiencia» del potencial («Parasail»…), en el mismo orden y sin
 * repetir. Igual de nombre gana; si no, el producto cuyo nombre contiene lo escrito («parasail» → «Parasail al atardecer») o al revés. Si lo
 * escrito sirve para dos productos (p. ej. dos productos parecidos), no se adivina: el asesor elige.
 */
export function matchProducts(plan: string, products: Pick<Product, 'id' | 'name'>[]): string[] {
  const out: string[] = []
  const parts = plan.split(/[,;/+]|\by\b/).map(plain).filter((x) => x.length >= 3)
  for (const part of parts) {
    const exact = products.filter((p) => plain(p.name) === part)
    const loose = products.filter((p) => plain(p.name).includes(part) || part.includes(plain(p.name)))
    const pick = exact.length === 1 ? exact[0] : exact.length === 0 && loose.length === 1 ? loose[0] : undefined
    if (pick && !out.includes(pick.id)) out.push(pick.id)
  }
  return out
}

/** Recordatorio del potencial para la cabecera del formulario. */
export function refOf(p: ProspectSource): ProspectRef {
  return { id: p.id, name: realName(p) || p.holder_phone || p.wa_username || 'Cliente potencial', plan: p.plan, planDate: p.plan_date, pax: p.pax, notes: p.notes ?? p.note }
}

/** Pasajeros del potencial como adultos (1 a 200, lo que acepta la venta). */
export const adultsOf = (pax: number | null): number => Math.min(Math.max(pax ?? 1, 1), 200)

/**
 * «Venta para el potencial …»: arriba del formulario, con lo que el cliente dijo en Superchat (experiencia, pasajeros, llegada y nota), para
 * revisarlo antes de guardar.
 */
export function ProspectBanner({ prospect, kind }: { prospect: ProspectRef; kind: 'sale' | 'quote' }) {
  const bits = [prospect.plan || 'Experiencia sin definir', prospect.pax ? `${prospect.pax} ${prospect.pax === 1 ? 'pasajero' : 'pasajeros'}` : null, prospect.planDate ? `llega el ${day(prospect.planDate, false)}` : null].filter(Boolean)
  return (
    <div className="flex gap-3 rounded-2xl bg-sun/25 px-3.5 py-3 text-sm ring-1 ring-inset ring-sun/60" role="status" aria-label="Cliente potencial">
      <UserRound className="mt-0.5 size-5 shrink-0 text-navy" aria-hidden />
      <div className="min-w-0">
        <p className="font-extrabold text-navy">{kind === 'sale' ? 'Venta' : 'Cotización'} para el potencial {prospect.name}</p>
        <p className="text-slate-700">{bits.join(' · ')}</p>
        {prospect.notes && <p className="mt-0.5 text-slate-600">«{prospect.notes}»</p>}
        <p className="mt-1 text-xs font-semibold text-slate-600">
          {kind === 'sale'
            ? 'Sus datos ya están llenos: revísalos y elige la fecha de la actividad. Al guardar, el potencial pasa a Vendidos.'
            : 'Sus datos ya están llenos: revísalos. La cotización queda en su tarjeta y, cuando se venda, el potencial pasa a Vendidos.'}
        </p>
      </div>
    </div>
  )
}

/**
 * Lo que viaja de la tarjeta del potencial a «Nueva venta» (como «Nueva cotización para este cliente»: en memoria, se usa una sola vez).
 */
export interface SalePrefill {
  /** Desde un potencial: la venta queda enlazada a él. Sin esto (p. ej. desde la ficha de un cliente) solo se llenan los datos. */
  prospect?: ProspectRef
  /** Hotel o alojamiento (desde la ficha de un cliente). */
  hotel?: string
  /** Se va de Cartagena (desde la ficha de un cliente). */
  stayUntil?: string
  first: string
  last: string
  phone: string
  productId: string
  price: string
  time: string
  adults: number
}
let salePrefill: SalePrefill | null = null
export const setSalePrefill = (p: SalePrefill): void => {
  salePrefill = p
}
export const takeSalePrefill = (): SalePrefill | null => {
  const p = salePrefill
  salePrefill = null
  return p
}

/** Datos del potencial → formulario de «Registrar venta» (el primer producto que coincide con su experiencia). */
export function salePrefillOf(p: ProspectSource, products: Pick<Product, 'id' | 'name' | 'price_cop' | 'times'>[]): SalePrefill {
  const { first, last } = splitName(realName(p))
  const product = products.find((x) => x.id === matchProducts(p.plan, products)[0])
  return {
    prospect: refOf(p), first, last, phone: phoneForForm(p.holder_phone),
    productId: product?.id ?? '', price: product ? String(product.price_cop) : '', time: product?.times.length === 1 ? product.times[0]! : '',
    adults: adultsOf(p.pax),
  }
}

/**
 * Datos del potencial → «Cotizar» (va por setQuotePrefill): un producto por cada experiencia que coincide con el catálogo, con su precio,
 * su horario si tiene uno solo y los pasajeros como adultos. Sin coincidencias, un producto vacío para elegir.
 */
export function quotePrefillOf(p: ProspectSource, products: Pick<Product, 'id' | 'name' | 'price_cop' | 'times'>[]): Partial<QuoteDraft> {
  const { first, last } = splitName(realName(p))
  const adults = adultsOf(p.pax)
  const items = matchProducts(p.plan, products).map((id) => {
    const prod = products.find((x) => x.id === id)!
    return { ...newItem(), productId: prod.id, name: prod.name, perPerson: true, price: String(prod.price_cop), time: prod.times.length === 1 ? prod.times[0]! : '', adults }
  })
  return {
    prospect: refOf(p), first, last, phone: phoneForForm(p.holder_phone),
    // Sin número a la vista: su usuario de WhatsApp y su chat, para enviarle la cotización por Superchat.
    ...(p.wa_username ? { waUsername: p.wa_username.replace(/^@+/, ''), waHandleId: p.wa_handle_id ?? '' } : {}),
    items: items.length ? items : [{ ...newItem(), adults }],
  }
}
