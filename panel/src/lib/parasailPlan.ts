/**
 * Lo que incluye el plan de Parasail y de dónde sale, para el PDF de la cotización y de la reserva. Datos confirmados: son los mismos de la
 * web (`src/config/site.ts` del sitio). Si cambian allá, se cambian aquí.
 */
export const PARASAIL_PLAN = {
  includes: ['2 horas navegando en lancha por la bahía', '10 a 13 minutos en el aire', 'Hasta 3 personas por vuelo', 'Arnés y chaleco salvavidas'],
  notIncluded: 'No incluye hospedaje ni transporte',
  meetingPoint: 'Muelle de los Pegasos',
  flightArea: 'Volamos frente a las playas de Castillogrande',
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Muelle%20de%20los%20Pegasos%2C%20Cartagena',
} as const

/** ¿Lleva el vuelo? Un producto libre (p. ej. solo el video con drone) no muestra lo que incluye el plan. */
export const hasParasail = (items: readonly { name: string }[]): boolean => items.some((i) => /parasail/i.test(i.name))
