import type { CampaignFilters, CampaignStatus, CategoryGroup, PaceMode, RecipientStatus, VarMapping } from '../../lib/campaigns'
import type { Tone } from '../labels'

/** Lo que devuelve la API del panel para Comunicación → Campañas. */

export interface CampaignSettings {
  enabled: boolean
  daily_cap: number
  monthly_cap: number
  per_minute: number
  from_hour: number
  to_hour: number
  weekdays: number[]
  min_days_between: number
  /** Buzón de Superchat de las campañas (`ib_…`); vacío = las conversaciones no se mueven. */
  inbox_id?: string
  inbox_name?: string
  /** Etiqueta de Superchat (`la_…`) que se agrega a esas conversaciones. */
  label_id?: string
}

export interface Usage {
  today: number
  month: number
  month_delivered: number
  day: string
}

export interface CampaignStats {
  total: number
  pending: number
  sent: number
  delivered: number
  read: number
  failed: number
  unknown: number
  cancelled: number
  replied: number
  clicked: number
  errors: Record<string, number>
}

export interface CampaignRow {
  id: string
  name: string
  status: CampaignStatus
  template_id: string
  template_name: string
  template_category: string
  template_body: string
  mapping: VarMapping[]
  filters: Partial<CampaignFilters>
  summary: { matched?: number; excluded?: Record<string, number> }
  total: number
  paused_reason: string | null
  created_at: string
  started_at: string
  finished_at: string | null
  last_synced_at: string | null
  /** Cómo se reparten sus mensajes (ver `Pace` en src/lib/campaigns.ts). Pueden faltar si la base aún no tiene la migración del ritmo. */
  pace_mode?: PaceMode
  pace_minutes?: number | null
  batch_size?: number | null
  batch_every?: number | null
  start_at?: string
  stats: CampaignStats | null
}

/** El ritmo de una campaña guardada, en la forma del selector. */
export const paceOf = (c: CampaignRow): import('../../lib/campaigns').Pace => ({
  mode: c.pace_mode ?? 'fast',
  minutes: c.pace_minutes ?? null,
  batchSize: c.batch_size ?? null,
  batchEvery: c.batch_every ?? null,
  startAt: c.start_at && Date.parse(c.start_at) > Date.now() ? c.start_at : null,
})

export interface Overview {
  campaigns: CampaignRow[]
  settings: CampaignSettings | null
  usage: Usage
  ready: { superchat: boolean; site: boolean; cron: boolean; hook: { connected: boolean; since: string | null } }
}

export interface RecipientRow {
  id: string
  phone: string
  name: string
  variables: string[]
  status: RecipientStatus
  attempts: number
  error_type: string | null
  error_detail: string | null
  sent_at: string | null
  delivered_at: string | null
  read_at: string | null
  failed_at: string | null
  replied_at: string | null
  clicked_at: string | null
}

export interface DetailResponse {
  campaign: CampaignRow
  sales: { sales: number; net: number }
  recipients: { rows: RecipientRow[]; total: number; page: number; size: number }
}

export interface TemplateView {
  id: string
  name: string
  status: string
  category: string
  group: CategoryGroup
  blocker: string | null
  body: string
  positions: { body: number; buttons: number; total: number }
  variables: { position: number; display_name?: string }[]
  buttons: { type: string; title?: string }[]
  header: string | null
}

export interface Facets {
  total: number
  consent: Partial<Record<'yes' | 'no' | 'unknown', number>>
  optouts: number
  cities: { key: string; label: string; n: number }[]
  types: { label: string; n: number }[]
  statuses: { label: string; n: number }[]
  tags: { label: string; n: number }[]
  imports: { id: string; file_name: string; created_at: string; n: number }[]
  extra: string[]
}

export interface ContactRow {
  id: string
  phone: string
  name: string
  city: string
  arrival_date: string | null
  departure_date: string | null
  client_type: string
  contact_status: string
  notes: string
  tags: string[]
  extra: Record<string, string>
  consent: 'yes' | 'no' | 'unknown'
  consent_source: string
  import_id: string | null
  last_campaign_at: string | null
  created_at: string
  opted_out: boolean
}

export interface ContactsResponse {
  rows: ContactRow[]
  total: number
  page: number
  size: number
  facets: Facets
}

export const EXCLUSION_LABEL: Record<string, { label: string; help: string }> = {
  optout: { label: 'Pidieron no recibir mensajes', help: 'Están en «no contactar» o su autorización dice «No». Nunca entran.' },
  no_consent: { label: 'Sin autorización registrada', help: 'No sabemos si autorizaron mensajes comerciales.' },
  us_number: { label: 'Números de EE. UU. (+1)', help: 'Meta no entrega plantillas de marketing a Estados Unidos.' },
  buyer: { label: 'Ya compraron', help: 'Tienen una actividad comprada desde hoy: no se les ofrece lo que ya tienen.' },
  rest: { label: 'Recibieron una campaña hace poco', help: 'Respetan los días de descanso entre campañas (Ajustes).' },
  queued: { label: 'Ya están en otra campaña en curso', help: 'Esperan su mensaje en otra campaña: no se les escribe dos veces.' },
  missing_data: { label: 'Les falta un dato de la plantilla', help: 'Una variable quedaría vacía y no tiene texto de respaldo.' },
}

export const CAMPAIGN_STATUS_INFO: Record<CampaignStatus, { label: string; tone: Tone }> = {
  sending: { label: 'Enviando', tone: 'info' },
  paused: { label: 'En pausa', tone: 'warning' },
  done: { label: 'Terminada', tone: 'success' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
}

export const RECIPIENT_STATUS_INFO: Record<RecipientStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Pendiente', tone: 'neutral' },
  sending: { label: 'Enviando', tone: 'info' },
  sent: { label: 'Enviado', tone: 'info' },
  delivered: { label: 'Entregado', tone: 'success' },
  read: { label: 'Leído', tone: 'success' },
  failed: { label: 'Fallido', tone: 'danger' },
  unknown: { label: 'Sin confirmar', tone: 'warning' },
  cancelled: { label: 'Cancelado', tone: 'neutral' },
}

export const WEEKDAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const

/** «9» → «9:00 a. m.»; «19» → «7:00 p. m.»; «24» → «medianoche». */
export function hourText(h: number): string {
  if (h === 0 || h === 24) return 'medianoche'
  if (h === 12) return '12:00 m.'
  return h < 12 ? `${h}:00 a. m.` : `${h - 12}:00 p. m.`
}

/** Porcentaje entero de `part` sobre `total` (0 si no hay total). */
export const pct = (part: number, total: number): number => (total > 0 ? Math.round((part / total) * 100) : 0)
