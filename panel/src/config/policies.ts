/** Reglas comerciales de las políticas. Los textos legales usan estos valores (`{h}`, `{n}`, `{p}`), así no quedan desactualizados. */
export const policyRules = {
  /** Horas de anticipación mínimas para tener reembolso al cancelar (y reservas hechas con menos tiempo no tienen reembolso). */
  refundCutoffHours: 12,
  /** Penalidad por no asistencia (no show), como % del valor de la reserva. Corresponde al anticipo ya pagado. */
  noShowPenaltyPercent: 20,
} as const

export type LegalDocId = 'terminos' | 'cancelacion' | 'privacidad'
export const LEGAL_DOCS: LegalDocId[] = ['terminos', 'cancelacion', 'privacidad']

/** Rutas dentro de la web (hash, sin servidor): se abren en una pestaña nueva y se pueden compartir. */
export const legalPath = (id: LegalDocId) => `/#/legal/${id}`
