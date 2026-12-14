/**
 * Metas del mes (team_month en la base): los tipos y las dos reglas que comparten Metas y la cifra del mes de Pendientes,
 * para que el avance y el color (a tiempo, cerca, corto) se calculen igual en las dos pantallas.
 */

export interface TeamRow {
  advisor_id: string; name: string; goal_cop: number | null; sales_count: number; sales_cop: number; commission_cop: number
  projection_cop: number; rank: number; paid_at: string | null
}
export interface Sale { booking_id: string; sold_at: string; holder_name: string; plan: string; date: string | null; net: number; percent: number | string; commission: number }
export interface Rate { advisor_id: string | null; advisor_name?: string | null; product_id: string | null; product_name?: string | null; percent: number | string }
export interface TeamMonthData {
  month: string; closed: boolean; days_elapsed: number; days_total: number; can_close: boolean; team_size: number
  me: TeamRow | null; sales: Sale[]; team?: TeamRow[]; settings?: { default_percent: number | string; rates: Rate[] }
}

/** % de avance contra la meta (sin meta: null). */
export const progress = (sales: number, goal: number | null | undefined): number | null => (goal ? Math.round((sales / goal) * 100) : null)
/**
 * Cómo va contra la meta, al ritmo actual (no por el % solo: el día 18 de 30, llevar el 66 % es ir bien). Verde: llega o ya llegó; amarillo:
 * se queda cerca (85 % o más); rojo: se queda corto.
 */
export function paceTone(projection: number, goal: number | null | undefined): 'good' | 'close' | 'behind' | null {
  if (!goal) return null
  return projection >= goal ? 'good' : projection >= goal * 0.85 ? 'close' : 'behind'
}
