import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { BarChart3, CalendarCheck, ClipboardList, CreditCard, FileBarChart, LayoutDashboard, LogOut, Menu, MessageCircle, ScrollText, Truck, Users, Wallet, X, BellRing, PhoneCall, Package, Plus, PlusCircle, Settings, Sun, CalendarClock, Megaphone, Gauge, UserCog, Bus, BedDouble, Handshake, Send, FileText, Contact, Filter, Flame, Star, Target, Gift, Bot, Radar, Globe, Landmark, Columns3, Search, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useAdmin } from './context'
import { ROLES } from './labels'
import { QuickSearch, openQuickSearch } from './QuickSearch'
import { CelebrationHost } from './home/Celebrate'
import { cx } from './ui'
import { day, todayIso } from './format'
import { RefreshButton } from './RefreshButton'
import { CrabyLauncher } from './craby/CrabyLauncher'
import { CreateMenu, PendingBell } from './HeaderActions'
import { PeriodStrip } from './PeriodStrip'
import { CustomerDrawerHost } from './customers/CustomerDrawer'
import { pendingCount, useAttended } from './attended'
import type { TodayData } from './pages/Today'
import { useQuery } from './hooks'
import type { Me, Page } from './api'

/**
 * Menú lateral corporativo: cada opción abre una pantalla (o un grupo de pantallas que se muestran como pestañas arriba de la página). Las
 * pantallas, sus direcciones (#/admin/pagos…) y sus permisos no cambian: solo el nombre con el que aparecen en el menú y cómo se agrupan.
 * `main`: las pantallas que el nombre del menú representa. Si un rol solo ve OTRA pantalla del grupo, el menú muestra el nombre de esa pantalla
 * (el asesor ve «Metas» en vez de «Reportes»).
 * `short`: el nombre en la barra de abajo del celular, donde no caben los largos.
 */
export const GROUPS = {
  // El panel abre aquí: los indicadores del negocio (administrador) o los suyos (asesor y proveedor, con el nombre de su pantalla).
  inicio: { label: 'Indicadores del negocio', short: 'Resumen', icon: LayoutDashboard, section: 'general', main: ['resumen'] },
  // «Mi jornada» (lo urgente de hoy) no va en el menú: se abre desde la bandeja de pendientes del encabezado, que dice cuántos hay.
  hoy: { label: 'Mi jornada', short: 'Jornada', icon: Sun, section: 'oculto', main: ['hoy'] },
  estatus: { label: 'Seguimiento de ventas', short: 'Ventas', icon: Columns3, section: 'comercial', main: ['estatus'] },
  // Los clientes por contactar: los potenciales de Superchat y, para el administrador, las reservas web que no se pagaron.
  potenciales: { label: 'Prospectos', short: 'Prospectos', icon: CalendarClock, section: 'comercial', main: ['potenciales'] },
  radar: { label: 'Conversaciones', short: 'Chats', icon: Radar, section: 'comercial', main: ['radar'] },
  // «Nueva venta» vive aquí (vender o cotizar): se abre desde el botón «Crear» y desde el botón central del celular.
  cotizaciones: { label: 'Cotizaciones', short: 'Cotizaciones', icon: FileText, section: 'comercial', main: ['cotizaciones'] },
  reservas: { label: 'Reservas', short: 'Reservas', icon: ClipboardList, section: 'operaciones', main: ['reservas', 'consulta'] },
  // La agenda del día, los cupos y lo que venden los aliados.
  operacion: { label: 'Agenda operativa', short: 'Agenda', icon: CalendarCheck, section: 'operaciones', main: ['operacion'] },
  // Pagos (donde se verifican las transferencias, con su contador de pendientes), lo cobrado en línea, los cierres de caja y los proveedores.
  finanzas: { label: 'Finanzas', short: 'Finanzas', icon: Wallet, section: 'administracion', main: [] },
  // Reportes de ventas, embudo y metas (el asesor: solo sus metas).
  reportes: { label: 'Reportes', short: 'Reportes', icon: FileBarChart, section: 'administracion', main: ['reportes'] },
  // La base de clientes y lo que trae clientes (anuncios, campañas, postventa y referidos). El asesor solo ve «Clientes».
  marketing: { label: 'Clientes y marketing', short: 'Clientes', icon: Megaphone, section: 'administracion', main: [] },
  ajustes: { label: 'Configuración', short: 'Ajustes', icon: Settings, section: 'config', main: [] },
} as const
type GroupId = keyof typeof GROUPS

/**
 * Las secciones del menú, cada una con su título. Con una sola sección no se muestran títulos. `mine`: el título para quien no es
 * administrador (el asesor no ve finanzas ni marketing: ahí solo tiene sus metas y su base de clientes).
 */
export const SECTIONS = [
  { id: 'general', label: 'Resumen' },
  { id: 'comercial', label: 'Gestión comercial' },
  { id: 'operaciones', label: 'Operaciones' },
  { id: 'administracion', label: 'Administración', mine: 'Mi espacio' },
  { id: 'config', label: 'Configuración' },
] as const

interface NavItem {
  page: string
  label: string
  icon: typeof BarChart3
  roles: Me['role'][]
  group: GroupId
  /** La pantalla trabaja con el periodo del panel: arriba sale el selector de fechas (uno solo, igual en todas). */
  usesPeriod?: boolean
  /** Además, se elige cómo se miden las fechas (cuándo se vendió o el día de la actividad). */
  basis?: boolean
  /** Nombre de una sola palabra para la barra del celular (donde no cabe el largo); el menú lateral usa `label`. */
  short?: string
  /** Nombre completo para la búsqueda rápida, cuando la pestaña lleva uno corto que se repite en otro grupo. */
  full?: string
  /** Acción frecuente: en las pestañas sale aparte, resaltada y a la derecha. */
  action?: boolean
}
export const NAV: NavItem[] = [
  // ---- Inicio: lo que no puede esperar va primero; por eso el administrador y el asesor entran a «Pendientes».
  // Cotizaciones abiertas por el cliente, por vencer, seguimientos de hoy y clientes nuevos (crm_today).
  // El orden de esta lista decide la primera pantalla: todos entran a su Resumen.
  { page: 'resumen', label: 'Resumen', full: 'Resumen del negocio', icon: LayoutDashboard, roles: ['admin'], group: 'inicio', usesPeriod: true, basis: true },
  { page: 'inicio', label: 'Mis indicadores', short: 'Resumen', icon: LayoutDashboard, roles: ['advisor', 'provider'], group: 'inicio' },
  { page: 'hoy', label: 'Mi jornada', full: 'Mi jornada: pendientes, lo que no puede esperar', icon: Flame, roles: ['admin', 'advisor'], group: 'hoy' },

  // ---- Vender: del potencial a la venta.
  { page: 'potenciales', label: 'Potenciales', icon: CalendarClock, roles: ['admin', 'advisor'], group: 'potenciales' },
  // Estatus: tablero y calendario del avance de cada venta (cotizada → preconfirmada → confirmada → reconfirmada, o cancelada).
  { page: 'estatus', label: 'Estatus', full: 'Estatus: avance de cada venta (tablero y calendario)', icon: Columns3, roles: ['admin', 'advisor'], group: 'estatus' },
  // Radar de chats (Cometa): de todos los chats de WhatsApp, los sin responder, los que nos dejaron en visto y los que están o llegan.
  { page: 'radar', label: 'Radar de chats', short: 'Radar', icon: Radar, roles: ['admin', 'advisor'], group: 'radar' },
  { page: 'cotizaciones', label: 'Cotizaciones', icon: FileText, roles: ['admin', 'advisor'], group: 'cotizaciones' },
  { page: 'seguimiento', label: 'Sin pagar (web)', full: 'Sin pagar: reservas web sin pago', icon: PhoneCall, roles: ['admin'], group: 'potenciales' },
  // Directorio de clientes: se llena solo (ventas, cotizaciones, potenciales y «Sin pagar»), uno por celular.
  { page: 'clientes', label: 'Clientes', icon: Contact, roles: ['admin', 'advisor'], group: 'marketing' },
  { page: 'nueva-venta', label: 'Nueva venta', short: 'Venta', icon: PlusCircle, roles: ['admin', 'advisor'], group: 'cotizaciones', action: true },

  // ---- Operar: lo ya vendido.
  { page: 'reservas', label: 'Todas', full: 'Reservas', icon: ClipboardList, roles: ['admin'], group: 'reservas', usesPeriod: true, basis: true },
  { page: 'consulta', label: 'Reservas', icon: ClipboardList, roles: ['advisor', 'provider'], group: 'reservas' },
  { page: 'novedades', label: 'Novedades', full: 'Novedades: cambios y reprogramaciones', icon: BellRing, roles: ['admin', 'advisor', 'provider'], group: 'reservas' },
  { page: 'operacion', label: 'Agenda del día', full: 'Operación: agenda del día', icon: CalendarCheck, roles: ['admin', 'advisor', 'provider'], group: 'operacion' },
  // Inventario único (web, asesores, proveedores y panel de disponibilidad). Solo el administrador configura la capacidad.
  { page: 'disponibilidad', label: 'Cupos', full: 'Cupos y disponibilidad', icon: Gauge, roles: ['admin', 'advisor'], group: 'operacion' },
  // Todo lo que registran vendedores, guías y operadores en su panel de disponibilidad, con el detalle (solo el administrador).
  { page: 'ventas-aliados', label: 'Ventas de aliados', icon: Handshake, roles: ['admin'], group: 'operacion' },

  // ---- Finanzas: la plata que entra y la que se le paga a cada proveedor.
  { page: 'pagos', label: 'Pagos', icon: CreditCard, roles: ['admin'], group: 'finanzas', usesPeriod: true },
  // Solo lo cobrado por pasarela (Bold y Wompi): cuál cobra hoy, el cambio con un clic y el comparativo de rentabilidad.
  { page: 'transacciones-en-linea', label: 'En línea', full: 'Transacciones en línea (Bold y Wompi)', icon: Globe, roles: ['admin'], group: 'finanzas', usesPeriod: true },
  // A qué cuentas transfiere el cliente que toca «Transferencia» en la cotización: se agregan, se prenden o apagan y valen al instante.
  { page: 'cuentas-para-recibir', label: 'Cuentas para recibir', full: 'Cuentas para recibir transferencias', icon: Landmark, roles: ['admin'], group: 'finanzas' },
  { page: 'cierres', label: 'Cierres de caja', icon: Wallet, roles: ['admin'], group: 'finanzas' },
  { page: 'proveedores', label: 'Proveedores', icon: Truck, roles: ['admin'], group: 'finanzas', usesPeriod: true },

  // ---- Marketing: traer clientes nuevos y que los de antes vuelvan y recomienden.
  { page: 'anuncios', label: 'Anuncios', icon: Megaphone, roles: ['admin'], group: 'marketing' },
  // Envío masivo de plantillas de Marketing por WhatsApp (Superchat) a la base de clientes cargada en Excel/CSV.
  { page: 'campanas', label: 'Campañas', full: 'Campañas de WhatsApp', icon: Send, roles: ['admin'], group: 'marketing' },
  // Después de la venta: la encuesta al cliente, cómo califica (por experiencia y proveedor) y a quién rescatar (reviews_summary).
  { page: 'postventa', label: 'Postventa', full: 'Postventa: encuesta y reseñas', icon: Star, roles: ['admin'], group: 'marketing', usesPeriod: true },
  // Cada cliente feliz recomienda con su código: amigos que compraron, premios por pagar y los ajustes del programa (referrals_board).
  { page: 'referidos', label: 'Referidos', full: 'Referidos: clientes que recomiendan', icon: Gift, roles: ['admin'], group: 'marketing' },

  // ---- Reportes: cómo va el negocio y cada asesor.
  { page: 'reportes', label: 'Reportes', full: 'Reportes de ventas', icon: FileBarChart, roles: ['admin'], group: 'reportes', usesPeriod: true, basis: true },
  // Del potencial a la venta: embudo, desempeño por asesor, motivos de pérdida y venta cruzada (crm_funnel).
  { page: 'embudo', label: 'Embudo y asesores', icon: Filter, roles: ['admin'], group: 'reportes', usesPeriod: true },
  // Meta del mes de cada asesor, avance, puesto y comisión; el administrador cierra el mes y marca los pagos (team_month).
  { page: 'metas', label: 'Metas', full: 'Metas y comisiones', icon: Target, roles: ['admin', 'advisor'], group: 'reportes' },

  // ---- Configuración (engranaje abajo): lo que se arma una vez y se toca poco.
  { page: 'usuarios', label: 'Equipo', full: 'Usuarios del equipo', icon: Users, roles: ['admin'], group: 'ajustes' },
  { page: 'usuarios-disponibilidad', label: 'Aliados', full: 'Usuarios aliados (panel de disponibilidad)', icon: UserCog, roles: ['admin'], group: 'ajustes' },
  { page: 'conductores', label: 'Transporte', full: 'Conductores y transporte', icon: Bus, roles: ['admin'], group: 'ajustes' },
  { page: 'productos', label: 'Productos', full: 'Productos y precios', icon: Package, roles: ['admin'], group: 'ajustes' },
  // Catálogo de hoteles de Cartagena: lo usan por dentro los buscadores de hotel (Nueva venta, Disponibilidad). Aquí solo el administrador
  // corrige nombres, une repetidos o desactiva; el equipo agrega al escribir un hotel nuevo en el buscador.
  { page: 'hoteles', label: 'Hoteles', full: 'Hoteles (catálogo)', icon: BedDouble, roles: ['admin'], group: 'ajustes' },
  // Todo lo que el panel manda solo por WhatsApp (avisos, reportes programados, conductores, plantillas): se arma una vez.
  { page: 'avisos', label: 'WhatsApp', full: 'Mensajes y avisos de WhatsApp', icon: MessageCircle, roles: ['admin'], group: 'ajustes' },
  // Asistente de ventas con IA (Claude): encendido, tope diario por persona, guía de ventas y gasto del mes (ai_usage_summary).
  { page: 'asistente-ia', label: 'Asistente IA', full: 'Asistente de ventas con IA', icon: Bot, roles: ['admin'], group: 'ajustes' },
  { page: 'auditoria', label: 'Auditoría', icon: ScrollText, roles: ['admin'], group: 'ajustes' },
]

/** Una opción del menú: un grupo con sus pantallas (según el rol). */
interface Entry {
  id: GroupId
  label: string
  icon: typeof BarChart3
  short?: string
  /** Pantallas del grupo que este rol puede ver, en orden (las acciones al final). */
  pages: NavItem[]
  badge: number
}

/** «Karen Ríos» → «KR» (para el avatar). */
const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '·'

/** Avatar redondo con las iniciales: azul de la marca con contorno blanco. */
export const Avatar = ({ name, className = 'size-10 text-sm' }: { name: string; className?: string }) => (
  <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full border-2 border-white bg-azul font-brand text-white shadow-sm', className)}>{initials(name)}</span>
)

/** Pestañas de un grupo del menú (solo si el grupo tiene más de una pantalla). Las acciones frecuentes, como «Nueva venta», salen resaltadas a la derecha. */
function GroupTabs({ pages: all, active, go, badgeOf }: { pages: NavItem[]; active: string; go: (page: string) => void; badgeOf: (page: string) => number }) {
  // Las acciones (como «Nueva venta») ya están en el botón «Crear» del encabezado y en el botón central del celular: no se repiten aquí.
  const pages = all.filter((p) => !p.action)
  if (pages.length < 2) return null
  return (
    <nav aria-label="Secciones" className="mb-4 flex flex-wrap items-center gap-1.5">
      {pages.map((p) => {
        const on = p.page === active
        const n = badgeOf(p.page)
        return (
          <button
            key={p.page}
            type="button"
            onClick={() => go(p.page)}
            aria-current={on ? 'page' : undefined}
            className={cx(
              'inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-extrabold ring-1 ring-inset transition',
              p.action ? 'ml-auto bg-sol text-marino ring-sol hover:brightness-105 max-lg:hidden' : on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50',
              p.action && on && 'outline outline-[3px] outline-offset-2 outline-deep',
            )}
          >
            {p.action && <Plus className="size-4" aria-hidden />}
            {p.label}
            {n > 0 && <span aria-label={`${n} pendientes`} className="min-w-5 rounded-full bg-crab px-1.5 text-center text-[11px] font-extrabold leading-5 text-white">{n}</span>}
          </button>
        )
      })}
    </nav>
  )
}

/** Título bajo el logo según quién entra. */
const PANEL_TITLE: Record<Me['role'], string> = { admin: 'Panel de administración', advisor: 'Panel de reservas', provider: 'Panel de reservas', availability: 'Control de disponibilidad', driver: 'Ruta del conductor' }

/** Nombre de una opción al pasar el mouse sobre su icono (menú contraído). */
function Tip({ children }: { children: ReactNode }) {
  return (
    <span role="tooltip" className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 hidden -translate-y-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white shadow-lg group-hover/item:block group-focus-visible/item:block">
      {children}
    </span>
  )
}

const COLLAPSED_KEY = 'parasail:menu-contraido'
const readCollapsed = (): boolean => {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export function Shell({ children }: { children: ReactNode }) {
  const { me, route, go, signOut } = useAdmin()
  const [menu, setMenu] = useState(false)
  // Menú lateral contraído (solo iconos): se recuerda en este navegador.
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      try {
        window.localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1')
      } catch {
        /* sin almacenamiento (navegación privada): solo dura esta visita */
      }
      return !c
    })
  const items = NAV.filter((n) => n.roles.includes(me.role))
  const current = items.find((n) => n.page === route.page) ?? items[0]!

  // Contadores que no deben quedar escondidos dentro de un grupo: clientes por contactar y pagos por verificar.
  const canLeads = me.role === 'admin' || me.role === 'advisor'
  // «Sin pagar» (reservas web sin pagar) es solo del administrador.
  const leads = useQuery<Page<unknown>>(me.role === 'admin' ? 'leads' : null, { status: 'open', size: 1 }, { refreshMs: 60_000 })
  const pendingPay = useQuery<Page<unknown>>(me.role === 'admin' ? 'payments' : null, { status: 'pending_verification', size: 1 }, { refreshMs: 60_000 })
  // Potenciales de Superchat con seguimiento para hoy o atrasado: el recordatorio de la agenda.
  const dueProspects = useQuery<Page<unknown>>(canLeads ? 'prospects' : null, { status: 'open', due: 1, size: 1 }, { refreshMs: 60_000 })
  const due = dueProspects.data?.total ?? 0
  // «Pendientes» (crm_today): lo que espera a cada quien. El administrador ve los del equipo en la campana; en el menú, el contador es solo del asesor.
  const today = useQuery<Partial<Pick<TodayData, 'hot' | 'expiring' | 'leads'>> & { counts?: Partial<TodayData['counts']> }>(canLeads ? 'today' : null, {}, { refreshMs: 60_000 })
  // Cotizaciones y «Sin pagar» que la persona marcó «Ya lo atendí» no cuentan en la bandeja (attended.ts).
  const attended = useAttended(me.id)
  // Cambios de reserva (reprogramaciones, cancelaciones) que esperan la aprobación del administrador.
  const pendingChanges = useQuery<Page<unknown>>(me.role === 'admin' ? 'changes' : null, { status: 'pending', size: 1 }, { refreshMs: 60_000 })
  const tc = today.data?.counts ?? {}
  const hotN = today.data?.hot ? pendingCount(attended, 'hot', today.data.hot) : tc.hot ?? 0
  const expiringN = today.data?.expiring ? pendingCount(attended, 'expiring', today.data.expiring) : tc.expiring ?? 0
  const leadsN = today.data?.leads ? pendingCount(attended, 'leads', today.data.leads) : tc.leads ?? 0
  const todayTotal = Math.max(0, (tc.total ?? 0) - ((tc.hot ?? 0) - hotN) - ((tc.expiring ?? 0) - expiringN) - ((tc.leads ?? 0) - leadsN))
  const badgeOf = (page: string): number =>
    page === 'seguimiento' ? (leads.data?.total ?? 0)
      : page === 'potenciales' ? due
      : page === 'pagos' ? (pendingPay.data?.total ?? 0)
      : page === 'novedades' ? (pendingChanges.data?.total ?? 0)
      : page === 'hoy' && me.role === 'advisor' ? todayTotal
      : 0

  const entries: Entry[] = (Object.keys(GROUPS) as GroupId[]).flatMap((id) => {
    const pages = [...items.filter((n) => n.group === id && !n.action), ...items.filter((n) => n.group === id && n.action)]
    if (!pages.length) return []
    const g = GROUPS[id]
    // Si el rol solo ve una pantalla que no es la que da nombre al grupo, el menú usa el nombre (y el icono) de esa pantalla.
    const lone = pages.length === 1 && !(g.main as readonly string[]).includes(pages[0]!.page) ? pages[0]! : null
    return [{ id, label: lone?.label ?? g.label, icon: lone?.icon ?? g.icon, short: lone ? lone.short ?? lone.label : g.short, pages, badge: pages.reduce((n, p) => n + badgeOf(p.page), 0) }]
  })
  // «Configuración» es la última sección del menú (solo el administrador la tiene).
  const work = entries.filter((e) => e.id !== 'ajustes')
  const sections = SECTIONS.map((sec) => ({ ...sec, label: me.role !== 'admin' && 'mine' in sec ? sec.mine : sec.label, entries: entries.filter((e) => GROUPS[e.id].section === sec.id) })).filter((sec) => sec.entries.length > 0)
  const titled = sections.length > 1
  // Celular: quien puede vender (administrador y asesor) tiene «Nueva venta» al centro de la barra, como botón de app (es lo que más se usa);
  // a su lado, las 3 primeras opciones, y el resto en «Más». Los demás roles conservan la barra de siempre.
  // «Anuncios» va al final de las opciones de trabajo: no desplaza a las de la barra de siempre y en el celular se abre desde «Más».
  const sale = items.find((n) => n.page === 'nueva-venta')
  // En la barra: los indicadores, Seguimiento de ventas y Prospectos, que es lo que más se abre; si al rol le falta alguna, las primeras que tenga.
  const preferred = (['inicio', 'estatus', 'potenciales'] as GroupId[]).map((id) => work.find((e) => e.id === id)).filter((e): e is Entry => !!e)
  const bottom = sale ? (preferred.length === 3 ? preferred : work.slice(0, 3)) : entries.slice(0, entries.length > 5 ? 4 : entries.length)
  const more = sale ? entries.length > bottom.length : entries.length > 5
  const saleActive = current.page === 'nueva-venta'

  // Al volver a un grupo se abre la última pantalla que se estaba viendo en él.
  const lastIn = useRef<Record<string, string>>({})
  useEffect(() => {
    lastIn.current[current.group] = current.page
  }, [current.group, current.page])

  /**
   * `bar`: barra de abajo del celular · `side`: menú lateral (se reparte el alto, sin scroll; contraído, solo el icono con su nombre al pasar el
   * mouse) · `drawer`: menú del celular.
   */
  const link = (n: Entry, kind: 'side' | 'drawer' | 'bar' = 'side') => {
    const mobile = kind === 'bar'
    const active = n.id === current.group
    const iconOnly = kind === 'side' && collapsed
    return (
      <button
        key={n.id}
        type="button"
        onClick={() => {
          go(lastIn.current[n.id] && n.pages.some((p) => p.page === lastIn.current[n.id]) ? lastIn.current[n.id]! : n.pages[0]!.page)
          setMenu(false)
        }}
        aria-current={active ? 'page' : undefined}
        aria-label={(mobile && n.short) || iconOnly ? n.label : undefined}
        className={cx(
          'group/item relative transition-colors duration-150',
          kind === 'bar' && cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap rounded-[1.25rem] px-0 py-1.5 text-[11px] font-extrabold max-[360px]:text-[10px]', active ? 'bg-sand text-navy shadow-sm' : 'text-cream/90'),
          kind === 'drawer' && 'flex min-h-7 w-full max-h-11 flex-1 basis-0 items-center gap-3 rounded-lg px-3 text-sm font-semibold',
          // Menú lateral: cada opción toma su parte del alto disponible (hasta 36 px): todas caben en cualquier pantalla sin scroll.
          kind === 'side' && cx('flex min-h-[1.125rem] w-full max-h-9 flex-1 basis-0 items-center rounded-lg text-[13px] font-semibold [@media(max-height:600px)]:text-xs', iconOnly ? 'justify-center px-0' : 'gap-3 px-3'),
          kind !== 'bar' && (active ? 'bg-white/[0.12] text-white' : 'text-white/70 hover:bg-white/[0.06] hover:text-white'),
        )}
      >
        {/* La opción activa: fondo azul un poco más claro, texto blanco y una barra fina a la izquierda con el icono en celeste. */}
        {kind !== 'bar' && active && <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-sea" />}
        <span className="relative grid shrink-0 place-items-center">
          <n.icon className={cx(mobile ? 'size-5' : 'size-[18px]', kind !== 'bar' && (active ? 'text-sea' : 'text-white/55 group-hover/item:text-white/85'))} strokeWidth={kind === 'bar' ? 2 : 1.75} aria-hidden />
          {n.badge > 0 && (mobile || iconOnly) && <span aria-hidden className="absolute -right-2 -top-1.5 min-w-4 rounded-full bg-crab px-1 text-center text-[10px] font-extrabold leading-4 text-white">{n.badge}</span>}
        </span>
        {!iconOnly && <span className="min-w-0 truncate">{mobile ? (n.short ?? n.label) : n.label}</span>}
        {n.badge > 0 && !mobile && !iconOnly && <span aria-label={`${n.badge} pendientes`} className="ml-auto min-w-5 rounded-full bg-crab px-1.5 text-center text-[11px] font-bold leading-5 text-white">{n.badge}</span>}
        {iconOnly && <Tip>{n.label}{n.badge > 0 ? ` · ${n.badge}` : ''}</Tip>}
      </button>
    )
  }

  return (
    <div className="panel-bg min-h-dvh text-ink">
      <CelebrationHost />
      <CustomerDrawerHost />
      <aside className={cx('fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-white/10 bg-navy text-white transition-[width] duration-200 lg:flex', collapsed ? 'w-[4.5rem] px-2 py-3' : 'w-64 p-3')}>
        {/* Marca y el botón para contraer o expandir el menú. */}
        <div className={cx('flex shrink-0 items-center pb-3 [@media(max-height:700px)]:pb-2', collapsed ? 'flex-col gap-2' : 'gap-2.5 px-1')}>
          <img src="/brand/parasail-paracaidas-96.webp" alt="Parasail Cartagena" width={96} height={72} className="size-9 shrink-0 rounded-xl bg-white object-contain p-1" />
          {!collapsed && (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13px] font-bold tracking-tight text-white">Parasail Cartagena</p>
              <p className="truncate text-[11px] font-medium text-white/50">{PANEL_TITLE[me.role]}</p>
            </div>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expandir menú' : 'Contraer menú'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expandir menú' : 'Contraer menú'}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-white/55 transition hover:bg-white/[0.08] hover:text-white"
          >
            {collapsed ? <PanelLeftOpen className="size-[18px]" strokeWidth={1.75} aria-hidden /> : <PanelLeftClose className="size-[18px]" strokeWidth={1.75} aria-hidden />}
          </button>
        </div>
        {/* Buscar a la vista: una reserva, una cotización, un prospecto o un cliente se encuentran escribiendo, no navegando. */}
        {canLeads && (
          <button
            type="button"
            onClick={openQuickSearch}
            aria-label="Buscar reserva, cotización, potencial o cliente (Ctrl K)"
            className={cx('group/item relative mb-2 flex h-9 w-full shrink-0 items-center rounded-lg [@media(max-height:700px)]:mb-1 [@media(max-height:700px)]:h-8 bg-white/[0.06] text-left text-[13px] font-medium text-white/60 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.1] hover:text-white', collapsed ? 'justify-center' : 'gap-2.5 px-3')}
          >
            <Search className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
            {!collapsed && <span className="min-w-0 flex-1 truncate">Buscar…</span>}
            {!collapsed && <kbd className="rounded bg-white/10 px-1.5 font-sans text-[10px] font-semibold text-white/60">Ctrl K</kbd>}
            {collapsed && <Tip>Buscar (Ctrl K)</Tip>}
          </button>
        )}
        <nav aria-label="Principal" className="flex min-h-0 flex-1 flex-col">
          {/* Fijo y sin scroll en cualquier pantalla: las opciones se reparten el alto (y se compactan en ventanas bajas). Contraído, los nombres
              salen al lado de cada icono. */}
          <div className={cx('flex min-h-0 flex-1 flex-col gap-0.5', !collapsed && 'overflow-hidden')}>
            {sections.map((sec, i) => (
              <Fragment key={sec.id}>
                {/* Cada sección con su título (pequeño, en mayúsculas); en ventanas bajas o con el menú contraído queda solo una línea fina. */}
                {/* «Configuración» no repite su título (la opción ya lo dice): solo la línea. */}
                {titled && i > 0 && <span aria-hidden className={cx('mt-2 h-px shrink-0 bg-white/10', collapsed ? 'mx-2' : sec.id === 'config' ? 'mx-3 mb-1' : 'mx-3 [@media(min-height:620px)]:hidden')} />}
                {titled && !collapsed && sec.id !== 'config' && <p className="shrink-0 px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40 first:pt-1 [@media(max-height:760px)]:pb-0.5 [@media(max-height:760px)]:pt-2 [@media(max-height:700px)]:pt-1.5 [@media(max-height:619px)]:hidden">{sec.label}</p>}
                {sec.entries.map((n) => link(n))}
              </Fragment>
            ))}
          </div>
        </nav>
        {/* El perfil, abajo: avatar, nombre y rol, y cerrar sesión. */}
        <div className={cx('mt-2 flex shrink-0 items-center border-t border-white/10 pt-3 [@media(max-height:700px)]:mt-1 [@media(max-height:700px)]:pt-2', collapsed ? 'flex-col gap-2' : 'gap-2.5 px-1')}>
          <span className="group/item relative">
            <span aria-hidden className="grid size-9 place-items-center rounded-full bg-white/10 text-xs font-bold text-white ring-1 ring-white/15">{initials(me.full_name)}</span>
            {collapsed && <Tip>{me.full_name} · {ROLES[me.role]}</Tip>}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13px] font-semibold text-white">{me.full_name}</p>
              <p className="truncate text-[11px] font-medium text-white/50">{ROLES[me.role]}{me.provider_name ? ` · ${me.provider_name}` : ''}</p>
            </div>
          )}
          <button type="button" onClick={signOut} aria-label="Cerrar sesión" title="Cerrar sesión" className="group/item relative grid size-8 shrink-0 place-items-center rounded-lg text-white/55 transition hover:bg-white/[0.08] hover:text-white">
            <LogOut className="size-[18px]" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </aside>

      <div className={cx('transition-[padding] duration-200', collapsed ? 'lg:pl-[4.5rem]' : 'lg:pl-64')}>
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b-[3px] border-navy bg-cream/95 px-3 py-2 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={() => setMenu(true)} aria-label="Abrir menú" className="grid size-10 shrink-0 place-items-center rounded-full text-navy hover:bg-navy/10 lg:hidden">
              <Menu className="size-5" />
            </button>
            <img src="/brand/parasail-cartagena-positivo.webp" alt="" width={640} height={539} className="h-10 w-auto max-[359px]:hidden lg:hidden" />
            <span className="hidden font-brand text-lg text-navy lg:inline">{entries.find((e) => e.id === current.group)?.label ?? current.label}</span>
            <span className="ml-1 hidden items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3 py-1 text-xs font-extrabold text-deep ring-2 ring-navy/15 lg:inline-flex">
              <Sun className="size-3.5 shrink-0 text-crab" aria-hidden /> Hoy · {day(todayIso(), false)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {/* Instalada en la pantalla de inicio la app no tiene barra de dirección ni botón de recargar: este botón la recarga. */}
            <RefreshButton />
            {/* Cometa va aquí arriba (no flotando sobre la pantalla): así no tapa botones ni datos. Solo sale si está encendido. */}
            <CrabyLauncher />
            {canLeads && <CreateMenu />}
            <QuickSearch triggerClassName={canLeads ? 'lg:hidden' : undefined} />
            {canLeads && (
              <PendingBell
                counts={{
                  hot: hotN, expiring: expiringN, leads: leadsN,
                  due: tc.due ?? 0, late: tc.late ?? 0, fresh: tc.fresh ?? 0,
                  payments: pendingPay.data?.total ?? 0, changes: pendingChanges.data?.total ?? 0,
                }}
              />
            )}
            <span className="hidden items-center gap-2 text-right text-xs leading-tight text-slate-600 sm:flex lg:hidden">
              <span><b className="block text-navy">{me.full_name}</b>{ROLES[me.role]}</span>
              <Avatar name={me.full_name} className="size-9 text-xs" />
            </span>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-2 pb-[calc(4.75rem+max(1.25rem,env(safe-area-inset-bottom)))] pt-4 sm:px-4 lg:px-6 lg:pb-10 lg:pt-6">
          <div className="rounded-[1.75rem] bg-sheet p-3 shadow-card sm:p-5 lg:p-7">
            <GroupTabs pages={entries.find((e) => e.id === current.group)?.pages ?? []} active={current.page} go={go} badgeOf={badgeOf} />
            {current.usesPeriod && <PeriodStrip basis={current.basis} />}
            {(current.page === 'resumen' || current.page === 'inicio') && due > 0 && (
              <button
                type="button"
                onClick={() => go('potenciales')}
                className="mb-4 flex w-full items-center gap-2.5 rounded-2xl bg-crab-strong px-3.5 py-2.5 text-left text-white ring-2 ring-navy/15 transition hover:brightness-95 hover:ring-navy/40"
              >
                {/* Corto a propósito: en el celular cabe en una línea y solo avisa; el detalle está en la agenda. En rojo (blanco sobre
                    crab-strong: 4.8:1) para que no se confunda con los avisos amarillos: son clientes a los que hoy toca escribirles. */}
                <CalendarClock className="size-5 shrink-0" aria-hidden />
                <b className="min-w-0 flex-1 truncate text-sm font-extrabold">{due} {due === 1 ? 'seguimiento pendiente' : 'seguimientos pendientes'}</b>
                <span className="shrink-0 text-sm font-extrabold">Ver →</span>
              </button>
            )}
            {children}
          </div>
        </main>
      </div>

      {/* Pegada al borde de abajo y con fondo sólido hasta el borde: no queda hueco por donde se vea pasar la página. El relleno de abajo deja las opciones por encima de la barra de inicio de iPhone. */}
      <nav aria-label="Principal móvil" className="fixed inset-x-0 bottom-0 z-30 flex gap-0.5 rounded-t-[1.75rem] border-t-[3px] border-cream/30 bg-navy px-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-8px_24px_-10px_rgb(0_0_0/0.45)] lg:hidden">
        {bottom.slice(0, sale ? 2 : bottom.length).map((n) => link(n, 'bar'))}
        {sale && (
          <button
            type="button"
            onClick={() => go('nueva-venta')}
            aria-current={saleActive ? 'page' : undefined}
            aria-label="Nueva venta"
            className="relative flex min-w-0 flex-1 flex-col items-center px-0 pb-1.5 focus-visible:outline-none"
          >
            <span className={cx('-mt-7 grid size-14 place-items-center rounded-full border-[3px] border-white bg-sol text-marino shadow-md transition active:translate-y-0.5 active:shadow-none', saleActive && 'ring-4 ring-sand')}>
              <Plus className="size-7" aria-hidden />
            </span>
          </button>
        )}
        {sale && bottom.slice(2).map((n) => link(n, 'bar'))}
        {more && (
          <button type="button" onClick={() => setMenu(true)} className="flex min-w-0 flex-1 flex-col items-center gap-0.5 whitespace-nowrap rounded-[1.25rem] px-0 py-1.5 text-[11px] font-extrabold text-cream/85 max-[360px]:text-[10px]">
            <Menu className="size-5" aria-hidden /> Más
          </button>
        )}
      </nav>

      {menu && (
        <div className="fixed inset-0 z-50 bg-navy/60 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setMenu(false)}>
          <div className="flex h-full w-72 max-w-[85vw] flex-col bg-navy p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white shadow-xl" role="dialog" aria-modal="true" aria-label="Menú">
            <div className="flex shrink-0 items-center justify-between px-2 pb-2 pt-1">
              <div className="flex items-center gap-2.5">
                <img src="/brand/parasail-paracaidas-96.webp" alt="Parasail Cartagena" width={96} height={72} className="size-9 shrink-0 rounded-xl bg-white object-contain p-1" />
                <div className="min-w-0 text-xs">
                  <p className="truncate text-sm font-semibold text-white">{me.full_name}</p>
                  <p className="font-medium text-white/55">{ROLES[me.role]}</p>
                </div>
              </div>
              <button type="button" onClick={() => setMenu(false)} aria-label="Cerrar menú" className="grid size-9 place-items-center rounded-full hover:bg-white/10">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden">
              {sections.map((sec, i) => (
                <Fragment key={sec.id}>
                  {/* Sin scroll: en pantallas bajas el título de cada sección se cambia por una línea fina. Configuración no repite su título. */}
                  {titled && i > 0 && <span aria-hidden className={cx('mx-3 my-1 h-px shrink-0 bg-white/10', sec.id !== 'config' && '[@media(min-height:741px)]:hidden')} />}
                  {titled && sec.label && sec.id !== 'config' && <p className="shrink-0 px-3 pb-0.5 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40 [@media(max-height:740px)]:hidden">{sec.label}</p>}
                  {sec.entries.map((n) => link(n, 'drawer'))}
                </Fragment>
              ))}
            </div>
            {/* Abajo, cerrar sesión (Configuración ya es una opción del menú). */}
            <div className="mt-1 flex shrink-0 items-center justify-end border-t border-white/10 px-1 pt-2">
              <button type="button" onClick={signOut} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-white/70 transition hover:bg-white/[0.08] hover:text-white">
                <LogOut className="size-[18px]" strokeWidth={1.75} aria-hidden /> Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
