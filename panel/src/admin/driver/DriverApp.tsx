import { useEffect } from 'react'
import { CalendarDays, LogOut, Route, UserRound } from 'lucide-react'
import { useAdmin } from '../context'
import { cx } from '../ui'
import { day, todayIso } from '../format'
import { cap } from '../availability/model'
import { ProfilePage, RoutePage, SeatsPage } from './pages'
import { RefreshButton } from '../RefreshButton'

/**
 * Panel del CONDUCTOR (transporte de los clientes): aparte de los demás, minimalista y hecho para el celular. Ve la ruta de recogidas
 * de sus productos (cliente, celular, personas y hotel; sin dinero), marca quién ya subió, le escribe a cada cliente por WhatsApp con
 * un mensaje listo y consulta los cupos. No vende ni registra unidades. La base aplica los permisos.
 */
export const DRIVER_PAGES = [
  { page: 'ruta', label: 'Mi ruta', short: 'Ruta', icon: Route },
  { page: 'cupos', label: 'Disponibilidad', short: 'Cupos', icon: CalendarDays },
  { page: 'perfil', label: 'Mi perfil', short: 'Perfil', icon: UserRound },
] as const

export default function DriverApp() {
  const { me, route, go, signOut } = useAdmin()
  const current = DRIVER_PAGES.find((p) => p.page === route.page) ?? DRIVER_PAGES[0]
  useEffect(() => {
    if (route.page !== current.page) go(current.page)
  }, [route.page, current.page, go])
  useEffect(() => {
    document.title = 'Conductor · Parasail Cartagena'
  }, [])

  return (
    <div className="panel-legible min-h-dvh bg-sand/60 text-ink">
      <header className="sticky top-0 z-30 border-b-[3px] border-navy bg-navy text-cream">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5 md:py-3.5">
          <img src="/brand/parasail-paracaidas-96.webp" alt="Parasail Cartagena" width={96} height={72} className="size-9 shrink-0 rounded-xl bg-white object-contain p-1 md:size-11" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-extrabold text-white md:text-lg">{current.label}</p>
            <p className="truncate text-xs font-bold text-sea md:text-sm"><span className="hidden sm:inline">Conductor · </span>{cap(day(todayIso(), false))}</p>
          </div>
          <RefreshButton tone="dark" />
          {/* Celular: solo el ícono; computador: «Salir» con texto, como en el panel de disponibilidad. */}
          <button type="button" onClick={signOut} aria-label="Cerrar sesión" title="Cerrar sesión" className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-white/10 text-sm font-extrabold text-cream transition hover:bg-white/20 max-md:w-10 md:bg-transparent md:px-4 md:ring-1 md:ring-inset md:ring-white/30 md:hover:bg-white/10">
            <LogOut className="size-[18px]" aria-hidden /><span className="max-md:sr-only">Salir</span>
          </button>
        </div>
        {/* Computador: las secciones centradas, como el contenido. */}
        <nav aria-label="Secciones" className="mx-auto hidden max-w-3xl justify-center gap-1.5 px-3 pb-3 md:flex">
          {DRIVER_PAGES.map((p) => (
            <button
              key={p.page}
              type="button"
              onClick={() => go(p.page)}
              aria-current={p.page === current.page ? 'page' : undefined}
              className={cx('inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-extrabold transition', p.page === current.page ? 'bg-sky-200 text-navy' : 'text-cream/85 hover:bg-white/10')}
            >
              <p.icon className="size-[18px]" aria-hidden /> {p.short}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 sm:px-4 md:pb-10 md:pt-6">
        {current.page === 'ruta' && <RoutePage name={me.full_name} />}
        {current.page === 'cupos' && <SeatsPage />}
        {current.page === 'perfil' && <ProfilePage />}
      </main>

      {/* Celular: barra de abajo con botones grandes (se usa con una mano, de madrugada y en movimiento). */}
      <nav aria-label="Menú" className="fixed inset-x-0 bottom-0 z-30 flex rounded-t-[1.5rem] bg-navy px-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-8px_24px_-10px_rgb(0_0_0/0.45)] md:hidden">
        {DRIVER_PAGES.map((p) => {
          const on = p.page === current.page
          return (
            <button
              key={p.page}
              type="button"
              onClick={() => go(p.page)}
              aria-label={p.label}
              aria-current={on ? 'page' : undefined}
              className={cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-extrabold transition', on ? 'bg-sky-200 text-navy' : 'text-cream/85')}
            >
              <p.icon className="size-6" aria-hidden />
              {p.short}
            </button>
          )
        })}
      </nav>
    </div>
  )
}
