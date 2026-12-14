/**
 * «¿Quién recibió el dinero?»: nosotros (Parasail Cartagena) o el proveedor (Marine Parasail).
 * El tipo conserva «owner» (dueño de la embarcación que recibe pagos) porque la base lo admite, pero en Parasail no aplica:
 * ninguna experiencia lo usa y la base de Parasail lo rechaza.
 */
export type Receiver = 'us' | 'provider' | 'owner'

/** Nombre del dueño que recibe pagos (sin uso en Parasail). */
export const VELERO_OWNER = 'Dueño'

/** ¿Esta experiencia tiene un dueño aparte que recibe pagos? En Parasail, ninguna. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- se conserva la firma: quienes llaman pasan la experiencia.
export const hasOwner = (_experienceId?: string | null): boolean => false

/** Las opciones, en orden, con su nombre: Nosotros · Proveedor. */
export function receiverOptions(_experienceId?: string | null, providerName?: string | null): [Receiver, string][] {
  return [['us', 'Nosotros'], ['provider', providerName ? `Proveedor · ${providerName}` : 'El proveedor']]
}

/** El nombre de quien recibió un pago, para las etiquetas («Proveedor · Marine Parasail», «Nosotros»…). */
export function receiverLabel(r: string | null | undefined, experienceId?: string | null, providerName?: string | null): string {
  const v: Receiver = r === 'provider' || r === 'owner' ? r : 'us'
  if (v === 'owner') return VELERO_OWNER
  return receiverOptions(experienceId, providerName).find(([k]) => k === v)![1]
}

/** Color de la etiqueta: nosotros azul, el proveedor ámbar. */
export const RECEIVER_TONE: Record<Receiver, string> = {
  us: 'bg-sky-50 text-deep ring-sea/40',
  provider: 'bg-amber-50 text-amber-800 ring-amber-200',
  owner: 'bg-violet-50 text-violet-800 ring-violet-200',
}
export const receiverTone = (r: string | null | undefined): string => RECEIVER_TONE[r === 'provider' || r === 'owner' ? r : 'us']

/** Cómo se acomodan las opciones: dos, en fila con el círculo a la izquierda (tres, en columnas). */
export const receiverLayout = (n: number): { grid: string; label: string } =>
  n === 3 ? { grid: 'grid-cols-3', label: 'flex-col items-center justify-center gap-1 px-1.5 py-2 text-center' } : { grid: 'grid-cols-2', label: 'items-center gap-2 px-3' }
