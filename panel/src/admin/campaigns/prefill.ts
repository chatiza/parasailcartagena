import type { CampaignFilters } from '../../lib/campaigns'

/**
 * «Crear campaña con este grupo» (Reservas → Clientes): el grupo viaja a Campañas → Nueva campaña ya armado (filtros y nombre). Vive en
 * memoria, como «Nueva cotización para este cliente»: se usa una sola vez.
 */
export interface CampaignPrefill {
  name: string
  filters: Partial<CampaignFilters>
  /** Qué grupo del directorio es (se muestra arriba del constructor). */
  group: string
}

let prefill: CampaignPrefill | null = null
export const setCampaignPrefill = (p: CampaignPrefill): void => {
  prefill = p
}
export const takeCampaignPrefill = (): CampaignPrefill | null => {
  const p = prefill
  prefill = null
  return p
}
