import type { CampaignFilters } from '../../lib/campaigns'
import { todayIso } from '../format'
import { phoneForForm, splitName } from '../prospectSale'

/** Un cliente del directorio (vista customers_panel): uno por celular, con sus cifras. */
export interface CustomerRow {
  id: string
  name: string
  phone: string
  phone_key: string
  email: string | null
  hotel: string | null
  first_seen_at: string
  last_seen_at: string
  /** Reservas confirmadas, reprogramadas o realizadas. */
  purchases: number
  spent_cop: number | null
  last_purchase_date: string | null
  last_plan_name: string | null
  last_experience_id: string | null
  open_quotes: number
  open_prospects: number
  /** Estadía en Cartagena (viaje más reciente): llegada y salida. */
  stay_from?: string | null
  stay_until?: string | null
  /** Compras con actividad desde hoy. */
  upcoming_purchases?: number
  expired_quotes?: number
  /** Grupos en los que está hoy (los arma la base). */
  segments?: SegmentKey[]
}

export type SegmentKey = 'en_isla' | 'en_isla_sin_plan' | 'llegan_sin_comprar' | 'cotizacion_vencida' | 'recompra' | 'sin_compra'

/**
 * Grupos de clientes (Reservas → Clientes), en el orden en que se muestran: primero los que más venden. `campaign`: cómo se arma ese grupo
 * en Campañas (solo el administrador; con la base «Directorio» que el directorio mantiene sola en los contactos de Campañas).
 */
export const SEGMENTS: { key: SegmentKey; label: string; help: string; campaign?: { name: string; filters: Partial<CampaignFilters> } }[] = [
  {
    key: 'en_isla_sin_plan', label: 'En Cartagena sin plan', help: 'Están en Cartagena y no tienen otra actividad comprada: ofréceles otra antes de que se vayan.',
    campaign: { name: 'Venta cruzada · en Cartagena sin plan', filters: { dates: 'in_island', days: 5, tags: ['Directorio'], excludeBuyers: true } },
  },
  {
    key: 'llegan_sin_comprar', label: 'Llegan esta semana', help: 'Llegan en los próximos 7 días y todavía no han comprado.',
    campaign: { name: 'Llegan esta semana sin comprar', filters: { dates: 'upcoming', days: 7, tags: ['Directorio'], excludeBuyers: true } },
  },
  { key: 'cotizacion_vencida', label: 'Cotización vencida', help: 'Su cotización venció sin pagar: escríbeles o cotiza de nuevo.' },
  {
    key: 'recompra', label: 'Para volver', help: 'Su última compra fue hace 3 meses o más: invítalos a volver.',
    campaign: { name: 'Recompra · clientes de antes', filters: { dates: 'past', days: 90, tags: ['Ya compró'], excludeBuyers: true } },
  },
  { key: 'en_isla', label: 'En Cartagena', help: 'Llegaron y no han salido (sin fecha de salida: si llegaron hace 5 días o menos).' },
  {
    key: 'sin_compra', label: 'Nunca han comprado', help: 'Escribieron, cotizaron o dejaron sus datos, pero no han comprado.',
    campaign: { name: 'Interesados que no han comprado', filters: { dates: 'all', tags: ['No ha comprado'], excludeBuyers: true } },
  },
]

export interface CustomerBooking {
  id: string; created_at: string; date: string; start_time: string | null; experience_id: string; plan_name: string | null
  adults: number; children: number; infants: number | null; booking_status: string; status: string; sale_channel: string | null
  payable_cop: number; is_sale: boolean
}
export interface CustomerQuote {
  id: string; number: number; status: 'open' | 'sold' | 'cancelled'; total_cop: number; created_at: string; sent_at: string | null
  first_viewed_at: string | null; views: number; valid_until: string; online_paid_cop: number | null
}
export interface CustomerProspect { id: string; status: 'open' | 'won' | 'lost'; plan: string; plan_date: string | null; pax: number | null; followup_date: string; created_at: string; closed_at: string | null }
export interface CustomerLead { id: string; status: string; summary: string; activity_date: string | null; total_cop: number; created_at: string }

/** GET /api/admin/customers/:id */
export interface CustomerDetail {
  customer: CustomerRow
  bookings: CustomerBooking[]
  quotes: CustomerQuote[]
  prospects: CustomerProspect[]
  leads: CustomerLead[]
}

/** «Sin compras» · «1 compra» · «3 compras». */
export const purchasesText = (n: number): string => (n === 0 ? 'Sin compras' : n === 1 ? '1 compra' : `${n} compras`)

/** Lo que se copia de la ficha a «Registrar venta» o «Cotizar». */
export interface CustomerFill { first: string; last: string; phone: string; email: string; hotel: string; stayUntil: string }
/** Datos de la ficha para el formulario. La salida de Cartagena solo si aún no pasó. */
export function customerFill(c: Pick<CustomerRow, 'name' | 'phone' | 'email' | 'hotel' | 'stay_until'>, today: string = todayIso()): CustomerFill {
  const { first, last } = splitName(c.name)
  return { first, last, phone: phoneForForm(c.phone), email: c.email ?? '', hotel: c.hotel ?? '', stayUntil: c.stay_until && c.stay_until >= today ? c.stay_until : '' }
}

/** Sin tildes ni mayúsculas, para comparar nombres. */
export const plainName = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
