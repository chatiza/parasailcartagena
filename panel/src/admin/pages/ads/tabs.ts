import { ArrowLeftRight, BarChart3, CalendarHeart, Compass, FlaskConical, Filter, GitCompareArrows, LayoutDashboard, type LucideIcon, MessagesSquare, NotebookPen, Receipt, Rocket, Target, Users } from 'lucide-react'

/**
 * Las secciones de «Anuncios», agrupadas por la pregunta que responden. Arriba se elige el grupo (4 tarjetas) y debajo la sección de ese
 * grupo: así nunca hay más de cuatro opciones a la vista. El «Reporte diario» ya no vive aquí: es un aviso por WhatsApp (Comunicación → WhatsApp).
 * Las campañas y el remarketing por WhatsApp (envío masivo a una base) tampoco: viven en Comunicación → Campañas.
 */
export interface AdsTab {
  id: string
  label: string
  icon: LucideIcon
  /** Qué muestra, en una frase; también es el texto de las que todavía están en construcción. */
  about: string
  /** `true` mientras la sección no está construida (se ve «En construcción»). */
  soon?: boolean
  /** La sección usa el periodo elegido (las demás no muestran el selector de fechas). */
  period?: boolean
}

export interface AdsGroup {
  id: string
  label: string
  /** La pregunta que responde el grupo. */
  hint: string
  icon: LucideIcon
  /** Color de la marca de su ícono (clases de Tailwind). */
  color: string
  tabs: AdsTab[]
}

export const GROUPS: AdsGroup[] = [
  {
    id: 'resultados', label: 'Resultados', hint: '¿Cómo vamos?', icon: BarChart3, color: 'bg-lagoon text-navy',
    tabs: [
      { id: 'resumen', label: 'Resumen', icon: LayoutDashboard, period: true, about: 'Lo esencial del periodo: ROAS, gasto, ventas y cómo va la meta del mes.' },
      { id: 'atribucion', label: 'Atribución', icon: Target, period: true, about: 'Campaña → conjunto → anuncio: cuánto gastó, cuánto vendió y qué hacer con cada uno.' },
      { id: 'informe', label: 'Informe', icon: BarChart3, period: true, about: 'De dónde salen las ventas: por origen, por experiencia, por día y la venta cruzada.' },
      { id: 'ventas', label: 'Ventas', icon: Receipt, period: true, about: 'Las ventas del periodo, una por una, con el anuncio que trajo cada una.' },
    ],
  },
  {
    id: 'leads', label: 'Leads', hint: '¿Quién escribe?', icon: MessagesSquare, color: 'bg-bubble text-navy',
    tabs: [
      { id: 'leads', label: 'Leads', icon: Users, period: true, about: 'Quién escribió, por cuál anuncio entró y en qué etapa va.' },
      { id: 'funnel', label: 'Funnel', icon: Filter, period: true, about: 'El camino de los leads: fríos → en proceso → calientes → cierre, y lo que queda por fuera.' },
      { id: 'canales', label: 'Canales web', icon: Compass, period: true, about: 'Las ventas de la web por el canal por el que llegó el cliente: Google búsqueda, ficha, Instagram, recomendado, anuncios…' },
    ],
  },
  {
    id: 'cambios', label: 'Cambios', hint: '¿Qué movimos?', icon: ArrowLeftRight, color: 'bg-sand text-navy',
    tabs: [
      { id: 'bitacora', label: 'Bitácora', icon: NotebookPen, period: true, about: 'Todo lo que se movió en la cuenta de Meta, día por día, más las notas del equipo.' },
      { id: 'comparador', label: 'Comparador de cambios', icon: GitCompareArrows, about: 'Elige un cambio de la bitácora y mira el ANTES y el DESPUÉS con ventanas de igual duración.' },
      { id: 'ab-testing', label: 'A/B Testing', icon: FlaskConical, about: 'Cada atributo test_… de Superchat aparece solo como prueba; la decisión es por ventas pagadas.', soon: true },
    ],
  },
  {
    id: 'reactivar', label: 'Reactivar', hint: 'Volver a vender', icon: Rocket, color: 'bg-palm text-navy',
    tabs: [
      { id: 'proximas', label: 'Próximas experiencias', icon: CalendarHeart, about: 'Ventas con experiencia en los próximos días, para ofrecer las otras experiencias y el consumo en el club.', soon: true },
    ],
  },
]

/** Todas las secciones, en el orden de los grupos. */
export const TABS: AdsTab[] = GROUPS.flatMap((g) => g.tabs)

export const groupOf = (tab: AdsTab): AdsGroup => GROUPS.find((g) => g.tabs.includes(tab)) ?? GROUPS[0]!

/** Dirección de una sección («Resumen» es la de entrada: sin sufijo). */
export const tabHref = (id: string): string => `#/admin/anuncios${id === 'resumen' ? '' : `/${id}`}`
