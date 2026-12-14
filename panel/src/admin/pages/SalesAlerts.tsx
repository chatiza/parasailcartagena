import { BellRing, Bus, FileBarChart, FileCode2, PackageCheck, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import { useAdmin } from '../context'
import { PageTitle, cx } from '../ui'
import { AlertRecipients, SALES_UI } from './AlertRecipients'
import CustomReports from './CustomReports'
import DailyReport from './DailyReport'
import DriverMessages from './DriverMessages'
import Notifications from './Notifications'
import WhatsappTemplates from './WhatsappTemplates'

/**
 * «Comunicación → WhatsApp» (solo el administrador): todo lo que el panel manda por WhatsApp — avisos, reportes, mensajes y sus
 * plantillas — en un solo sitio, para no tener que buscarlo en cada sección.
 *  · #/admin/avisos             → avisos de ventas: quién se entera de cada venta pagada o con pago pendiente.
 *  · #/admin/avisos/productos   → avisos por producto: qué producto le avisa a cada persona.
 *  · #/admin/avisos/reporte     → reporte diario (de anuncios): el PDF de cada mañana, a qué hora y a quién.
 *  · #/admin/avisos/reportes    → reportes a la medida: los PDF de ventas que se arman a gusto para aliados o gerencia.
 *  · #/admin/avisos/conductores → transporte: el texto de los mensajes de recogida de cada producto.
 *  · #/admin/avisos/plantillas  → plantillas: el ID en Superchat de las de ventas y recordatorios (y acceso a las demás).
 */
type SectionId = 'ventas' | 'productos' | 'reporte' | 'reportes' | 'conductores' | 'plantillas'
const SECTIONS: { id: SectionId; href: string; label: string; hint: string; icon: LucideIcon; color: string; title: string; sub: string }[] = [
  { id: 'ventas', href: '#/admin/avisos', label: 'Avisos de ventas', hint: 'Cada venta, al instante', icon: BellRing, color: 'bg-palm text-navy', title: 'Avisos de ventas por WhatsApp', sub: 'Quién recibe un aviso con cada venta' },
  { id: 'productos', href: '#/admin/avisos/productos', label: 'Avisos por producto', hint: 'Qué producto le avisa a cada uno', icon: PackageCheck, color: 'bg-palm/60 text-navy', title: 'Avisos de ventas por producto', sub: 'Qué productos le avisan a cada persona' },
  { id: 'reporte', href: '#/admin/avisos/reporte', label: 'Reporte diario', hint: 'El PDF de cada mañana', icon: FileBarChart, color: 'bg-sand text-navy', title: 'Reporte diario por WhatsApp', sub: 'El PDF de anuncios: hora de envío, contactos y plantilla' },
  { id: 'reportes', href: '#/admin/avisos/reportes', label: 'Reportes a la medida', hint: 'Ventas para aliados y gerencia', icon: SlidersHorizontal, color: 'bg-lagoon text-navy', title: 'Reportes a la medida por WhatsApp', sub: 'Reportes de ventas a tu gusto para aliados o gerencia' },
  { id: 'conductores', href: '#/admin/avisos/conductores', label: 'Transporte', hint: 'Los mensajes de cada producto', icon: Bus, color: 'bg-sea-50 text-navy', title: 'Mensajes de transporte por WhatsApp', sub: 'Los avisos de recogida que recibe el cliente de cada producto' },
  { id: 'plantillas', href: '#/admin/avisos/plantillas', label: 'Plantillas', hint: 'Cambiar el ID de cada plantilla', icon: FileCode2, color: 'bg-cream text-navy', title: 'Plantillas de WhatsApp', sub: 'El ID en Superchat de cada plantilla, sin entrar a Vercel' },
]

function Section({ id }: { id: SectionId }) {
  switch (id) {
    case 'productos': return <Notifications embedded />
    case 'reporte': return <DailyReport />
    case 'reportes': return <CustomReports />
    case 'conductores': return <DriverMessages />
    case 'plantillas': return <WhatsappTemplates />
    default: return <AlertRecipients ui={SALES_UI} />
  }
}

export default function SalesAlerts() {
  const { route } = useAdmin()
  const current = SECTIONS.find((s) => s.id === route.id) ?? SECTIONS[0]!
  return (
    <>
      <PageTitle title={current.title} sub={current.sub} />
      <nav aria-label="Secciones de WhatsApp" className="mb-4">
        {/* 7 secciones sin huecos: en pantallas anchas, todas en una fila (tarjetas compactas); en las demás, la última ocupa lo que sobra de su fila. */}
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-7">
          {SECTIONS.map((s, i) => {
            const on = s.id === current.id
            const last = i === SECTIONS.length - 1
            return (
              <li key={s.id} className={cx(last && 'col-span-2 sm:col-span-3 lg:col-span-2 xl:col-span-1')}>
                <a
                  href={s.href}
                  aria-current={on ? 'page' : undefined}
                  title={s.hint}
                  className={cx(
                    'flex h-full items-center gap-2.5 rounded-3xl p-2.5 transition duration-150 sm:gap-3 sm:p-3 xl:flex-col xl:justify-center xl:gap-1.5 xl:px-2 xl:text-center',
                    on ? 'bg-navy-soft text-white shadow-md' : 'bg-white text-navy ring-2 ring-navy/10 hover:-translate-y-0.5 hover:ring-navy/30 hover:shadow-md',
                  )}
                >
                  <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-2xl sm:size-11', s.color)}><s.icon className="size-5" /></span>
                  <span className="min-w-0">
                    <b className="block font-brand text-base font-normal leading-tight sm:text-lg xl:text-base">{s.label}</b>
                    {/* En el celular y en la fila de 7, solo el nombre: todas las tarjetas quedan del mismo tamaño. */}
                    <span className={cx('hidden text-xs font-bold sm:block xl:hidden', on ? 'text-white/90' : 'text-navy/60')}>{s.hint}</span>
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
      <Section id={current.id} />
    </>
  )
}
