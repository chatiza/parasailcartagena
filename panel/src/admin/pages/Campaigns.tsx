import { Contact, History, Repeat, Settings2, Sparkles, type LucideIcon } from 'lucide-react'
import { Mascot } from '../../components/brand/Mascot'
import { useAdmin } from '../context'
import { useQuery } from '../hooks'
import { num } from '../format'
import { Badge, ErrorState, Loading, PageTitle, cx } from '../ui'
import CampaignBuilder from '../campaigns/Builder'
import CampaignContacts from '../campaigns/Contacts'
import CampaignDetail from '../campaigns/Detail'
import CampaignHistory from '../campaigns/History'
import CampaignSettingsPage from '../campaigns/Settings'
import AutoCrossSell from '../campaigns/AutoCrossSell'
import { pct, type Overview } from '../campaigns/types'

/**
 * «Comunicación → Campañas» (solo el administrador): envío masivo de plantillas de WhatsApp de Marketing con Superchat.
 *  · #/admin/campanas            → historial: cada campaña con su avance y resultados.
 *  · #/admin/campanas/<id>       → una campaña: resultados, ventas después del envío y sus destinatarios.
 *  · #/admin/campanas/nueva      → constructor: base, filtros, plantilla, variables, vista previa, prueba y envío.
 *  · #/admin/campanas/contactos  → contactos: cargar Excel/CSV, la base, las cargas y la lista de «no contactar».
 *  · #/admin/campanas/ajustes    → interruptor general, topes, ritmo, horario y conexión con Superchat.
 *  · #/admin/campanas/automatica → campañas automáticas: venta cruzada (una al día con los clientes en Cartagena sin otra actividad) y
 *    recompra (una al día con los que viajaron hace un año y no han vuelto).
 */
type SectionId = 'historial' | 'nueva' | 'automatica' | 'contactos' | 'ajustes'
const SECTIONS: { id: SectionId; href: string; label: string; hint: string; icon: LucideIcon; color: string; title: string; sub: string }[] = [
  { id: 'historial', href: '#/admin/campanas', label: 'Campañas', hint: 'Avance y resultados', icon: History, color: 'bg-lagoon text-navy', title: 'Campañas de WhatsApp', sub: 'El avance y los resultados de cada campaña' },
  { id: 'nueva', href: '#/admin/campanas/nueva', label: 'Nueva campaña', hint: 'Arma y envía', icon: Sparkles, color: 'bg-bubble text-navy', title: 'Nueva campaña', sub: 'A quién, con qué plantilla y a qué ritmo' },
  { id: 'automatica', href: '#/admin/campanas/automatica', label: 'Automática', hint: 'Venta cruzada y recompra', icon: Repeat, color: 'bg-sun text-navy', title: 'Campañas automáticas', sub: 'Cada día: venta cruzada a quien sigue en Cartagena y recompra a quien viajó hace un año' },
  { id: 'contactos', href: '#/admin/campanas/contactos', label: 'Contactos', hint: 'Carga tu Excel o CSV', icon: Contact, color: 'bg-palm text-navy', title: 'Contactos para campañas', sub: 'Tu base de clientes: quién autorizó y quién no quiere mensajes' },
  { id: 'ajustes', href: '#/admin/campanas/ajustes', label: 'Ajustes', hint: 'Topes, horario y conexión', icon: Settings2, color: 'bg-sand text-navy', title: 'Ajustes de campañas', sub: 'Encendido, topes, ritmo y horario de envío' },
]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** La cuota del mes y del día, con el estado del interruptor: siempre a la vista, porque es lo que limita cada campaña. */
export function QuotaStrip({ data }: { data: Overview }) {
  const s = data.settings
  if (!s) return null
  const month = pct(data.usage.month, s.monthly_cap)
  return (
    <section aria-label="Cuota de mensajes" className="relative mb-4 overflow-hidden rounded-[1.75rem] bg-navy p-4 text-cream shadow-card sm:p-5">
      <Mascot name="paracaidas" motion="bob" className="pointer-events-none absolute -bottom-3 right-3 hidden w-24 opacity-90 sm:block" />
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-brand text-lg">Cuota del mes</p>
        <Badge tone={s.enabled ? 'success' : 'warning'}>{s.enabled ? 'Envío encendido' : 'Envío apagado'}</Badge>
        {!data.ready.superchat && <Badge tone="danger">Superchat sin conectar</Badge>}
      </div>
      {/* En el celular: lo del mes a lo ancho y debajo, lado a lado, entregados y hoy (menos alto). */}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-[calc(100%-7rem)] sm:grid-cols-[2fr_1fr_1fr]">
        <div className="col-span-2 sm:col-span-1">
          <p className="text-xs font-extrabold text-cream/75">Enviados este mes</p>
          <p className="font-brand text-2xl tabular-nums">{num(data.usage.month)} <span className="text-base text-cream/70">de {num(s.monthly_cap)}</span></p>
          <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label="Cuota del mes usada" aria-valuenow={month} aria-valuemin={0} aria-valuemax={100}>
            <div className={cx('h-full rounded-full transition-all', month >= 90 ? 'bg-coral' : month >= 70 ? 'bg-sand' : 'bg-palm')} style={{ width: `${Math.min(month, 100)}%` }} />
          </div>
        </div>
        <div>
          <p className="text-xs font-extrabold text-cream/75">Entregados este mes</p>
          <p className="font-brand text-2xl tabular-nums">{num(data.usage.month_delivered)}</p>
          <p className="text-xs font-bold text-cream/75">Meta cobra solo los entregados</p>
        </div>
        <div>
          <p className="text-xs font-extrabold text-cream/75">Hoy</p>
          <p className="font-brand text-2xl tabular-nums">{num(data.usage.today)} <span className="text-base text-cream/70">de {num(s.daily_cap)}</span></p>
          <p className="text-xs font-bold text-cream/75">Tope diario</p>
        </div>
      </div>
    </section>
  )
}

export default function Campaigns() {
  const { route } = useAdmin()
  const detailId = route.id && UUID.test(route.id) ? route.id : null
  const current = detailId ? SECTIONS[0]! : (SECTIONS.find((s) => s.id === route.id) ?? SECTIONS[0]!)
  const overview = useQuery<Overview>('campaigns', {}, { refreshMs: 30_000 })

  return (
    <>
      <PageTitle title={detailId ? 'Resultados de la campaña' : current.title} sub={detailId ? 'Cómo va el envío y qué pasó con cada mensaje' : current.sub} />
      <nav aria-label="Secciones de Campañas" className="mb-4">
        <ul className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-5">
          {SECTIONS.map((s) => {
            const on = s.id === current.id
            return (
              <li key={s.id}>
                <a
                  href={s.href}
                  aria-current={on ? 'page' : undefined}
                  className={cx(
                    'flex h-full items-center gap-2.5 rounded-3xl p-2.5 transition duration-150 sm:gap-3 sm:p-3',
                    on ? 'bg-navy-soft text-white shadow-md' : 'bg-white text-navy ring-2 ring-navy/10 hover:-translate-y-0.5 hover:ring-navy/30 hover:shadow-md',
                  )}
                >
                  <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-2xl sm:size-11', s.color)}><s.icon className="size-5" /></span>
                  <span className="min-w-0">
                    <b className="block font-brand text-base font-normal leading-tight sm:text-lg">{s.label}</b>
                    <span className={cx('hidden text-xs font-bold sm:block', on ? 'text-white/90' : 'text-navy/60')}>{s.hint}</span>
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
      {overview.loading && !overview.data ? (
        <Loading rows={3} />
      ) : overview.error && !overview.data ? (
        <ErrorState message={overview.error.message} onRetry={overview.reload} />
      ) : overview.data ? (
        <>
          <QuotaStrip data={overview.data} />
          {detailId ? (
            <CampaignDetail id={detailId} onChanged={overview.reload} settings={overview.data.settings} />
          ) : current.id === 'nueva' ? (
            <CampaignBuilder overview={overview.data} onLaunched={overview.reload} />
          ) : current.id === 'automatica' ? (
            <AutoCrossSell />
          ) : current.id === 'contactos' ? (
            <CampaignContacts />
          ) : current.id === 'ajustes' ? (
            <CampaignSettingsPage overview={overview.data} onSaved={overview.reload} />
          ) : (
            <CampaignHistory overview={overview.data} />
          )}
        </>
      ) : null}
    </>
  )
}
