import type { ExperienceConfig, ExperienceId } from './types.js'

/**
 * Catálogo comercial de la web: Parasail Cartagena vende UN solo producto, el vuelo en parasail, operado por Marine Parasail.
 *
 * Regla: nada se inventa. Tarifas, horarios y duración son datos PENDIENTES de la operación (`null` = «Consultar tarifa» y no se calcula
 * total). Lo que cobra el panel (cotizaciones y ventas manuales) sale de Configuración → Productos (`sale_products`), que el administrador
 * edita sin tocar el código. Este archivo solo alimenta un eventual pago en línea desde la web.
 */
export const experiences: ExperienceConfig[] = [
  {
    id: 'parasail',
    // Foto oficial del vuelo (la misma de la página de espera de parasailcartagena.com).
    photo: '/photos/parasail.jpg',
    artPosition: 'center',
    photoPosition: 'center 40%',
    // PENDIENTE: duración real del vuelo y tarifa por persona (la tarifa también se fija en Configuración → Productos).
    durations: [{ id: 'vuelo', minutes: 60, rates: { adult: null, child: null, group: null } }],
    // PENDIENTE: horarios de salida (se configuran en el panel: Productos y Cupos).
    slots: [],
    maxPassengers: null,
    childMaxAge: null,
    extras: [],
  },
]

export const experienceById = (id: ExperienceId | ''): ExperienceConfig | undefined =>
  experiences.find((e) => e.id === id)
