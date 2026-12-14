/**
 * Adornos de la marca Parasail Cartagena en los PDF. `simbolo` (paracaídas y sol, versión negativa) va sobre las bandas oscuras;
 * `paracaidas` (solo el paracaídas, a color) va sobre las tarjetas claras; `sol` es el medio sol del logo, dibujado como vector.
 * Las imágenes viven en report-assets.ts; el lienzo (report-canvas.ts) las dibuja con su proporción.
 */
export type Art = 'simbolo' | 'paracaidas' | 'sol'

export const MASCOTS = { simbolo: 'simbolo', paracaidas: 'paracaidas', sol: 'sol' } as const satisfies Record<string, Art>
