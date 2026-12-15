import { useEffect } from 'react'
import { CalendarDays, ClipboardList, History, Home, LogOut, Plus, UserRound } from 'lucide-react'
import { useAdmin } from '../context'
import { cx } from '../ui'
import { day, longDay, todayIso } from '../format'
import { cap } from './model'
import { RefreshButton } from '../RefreshButton'
import { Bookings, History as HistoryPage, Home as HomePage, Profile, Register, Seats } from './pages'

/**
 * Panel «Control de disponibilidad»: guías, proveedores y responsables de cada experiencia. Es un panel APARTE del de asesores
 * (minimalista, rápido y hecho para el celular): consultan cupos y las reservas de la empresa de sus productos, marcan la asistencia y
 * registran las unidades que venden por fuera. Sin métricas, ingresos, comisiones ni gráficos. La base aplica los permisos.
 */
export const AV_PAGES = [
  { page: 'inicio', label: 'Inicio', icon: Home },
  { page: 'disponibilidad', label: 'Disponibilidad', short: 'Cupos', icon: CalendarDays },
  { page: 'reservas', label: 'Reservas', short: 'Reservas', icon: ClipboardList },
  { page: 'registrar', label: 'Registrar unidades vendidas', short: 'Registrar', icon: Plus, action: true },
  { page: 'historial', label: 'Historial de movimientos', short: 'Historial', icon: History },
  { page: 'perfil', label: 'Mi perfil', short: 'Perfil', icon: UserRound },
] as const

/** Iniciales para el círculo del usuario: «Ana Pérez» → «AP». */
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?'

const MOBILE_TITLE: Partial<Record<(typeof AV_PAGES)[number]['page'], string>> = { registrar: 'Registrar venta', historial: 'Historial' }

/** Barra de abajo del celular: sin «Mi perfil» (va arriba) y con «Registrar» en el medio. */
const MOBILE_NAV = (() => {
  const rest = AV_PAGES.filter((p) => p.page !== 'perfil' && !('action' in p))
  const action = AV_PAGES.filter((p) => 'action' in p)
  const mid = Math.ceil(rest.length / 2)
  return [...rest.slice(0, mid), ...action, ...rest.slice(mid)]
})()

export default function AvailabilityApp() {
  const { me, route, go, signOut } = useAdmin()
  const current = AV_PAGES.find((p) => p.page === route.page) ?? AV_PAGES[0]
  useEffect(() => {
    if (route.page !== current.page) go(current.page)
  }, [route.page, current.page, go])
  useEffect(() => {
    document.title = 'Control de disponibilidad · Parasail Cartagena'
  }, [])

  return (
    // Celular: la pantalla no se corre hacia el lado (overflow-x-clip, que no rompe el encabezado fijo) ni hace zoom con
    // doble toque (touch-action: manipulation). Los campos tienen letra de 16 px, así el iPhone no acerca al escribir.
    <div className="panel-legible min-h-dvh overflow-x-clip bg-sand/60 text-ink [touch-action:manipulation]">
      <header className="sticky top-0 z-30 border-b-[3px] border-navy bg-navy text-cream">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5 md:py-3 lg:px-6">
          <img src="/brand/parasail-paracaidas-96.webp" alt="Parasail Cartagena" width={96} height={72} className="size-9 shrink-0 rounded-xl bg-white object-contain p-1 md:size-11" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-extrabold text-white md:text-base">
              {/* En el celular, la sección (con un nombre corto para que no se corte); en el computador, el nombre del panel. */}
              <span className="md:hidden">{MOBILE_TITLE[current.page] ?? current.label}</span>
              <span className="hidden md:inline">Control de disponibilidad</span>
            </p>
            <p className="truncate text-xs font-bold text-sea md:text-sm">
              <span className="hidden md:inline">Parasail Cartagena · </span>
              <span className="md:hidden">{cap(day(todayIso(), false))}</span>
              <span className="hidden md:inline">{cap(longDay(todayIso()))}</span>
            </p>
          </div>
          <RefreshButton tone="dark" />
          {/* Computador: quién está conectado y «Salir» con texto, juntos a la derecha (antes era un ícono suelto). */}
          <div className="hidden items-center gap-2 md:flex">
            <button
              type="button"
              onClick={() => go('perfil')}
              aria-current={current.page === 'perfil' ? 'page' : undefined}
              title="Mi perfil"
              className={cx('flex min-h-10 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-extrabold transition', current.page === 'perfil' ? 'bg-sky-200 text-navy' : 'bg-white/10 text-white hover:bg-white/20')}
            >
              <span className="grid size-8 place-items-center rounded-full bg-sea text-sm font-extrabold text-navy" aria-hidden>{initials(me.full_name)}</span>
              <span className="max-w-[12rem] truncate">{me.full_name}</span>
            </button>
            <button type="button" onClick={signOut} className="flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-extrabold text-white ring-1 ring-inset ring-white/30 transition hover:bg-white/10">
              <LogOut className="size-4" aria-hidden /> Salir
            </button>
          </div>
          {/* Celular: «Mi perfil» y salir arriba (la barra de abajo deja «Registrar» al centro). */}
          <button
            type="button"
            onClick={() => go('perfil')}
            aria-label="Mi perfil"
            aria-current={current.page === 'perfil' ? 'page' : undefined}
            title="Mi perfil"
            className={cx('grid size-10 shrink-0 place-items-center rounded-full transition md:hidden', current.page === 'perfil' ? 'bg-sky-200 text-navy' : 'bg-white/10 text-cream hover:bg-white/20')}
          >
            <UserRound className="size-[18px]" aria-hidden />
          </button>
          <button type="button" onClick={signOut} aria-label="Cerrar sesión" title="Cerrar sesión" className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-cream transition hover:bg-white/20 md:hidden">
            <LogOut className="size-[18px]" aria-hidden />
          </button>
        </div>
        {/* Computador: las secciones como pestañas, centradas (en el celular van abajo). «Mi perfil» va con el nombre, arriba. */}
        <div className="hidden border-t border-white/10 md:block">
          <nav aria-label="Secciones" className="mx-auto flex max-w-6xl justify-center gap-1.5 px-4 py-2 lg:px-6">
            {/* El mismo orden que la barra del celular: «Registrar» justo al centro. */}
            {MOBILE_NAV.map((p) => (
              <button
                key={p.page}
                type="button"
                onClick={() => go(p.page)}
                aria-current={p.page === current.page ? 'page' : undefined}
                className={cx(
                  'inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-extrabold transition',
                  // Seleccionada: azul claro. «Registrar» es un botón de acción (sol) y no se confunde con la pestaña en la que estás.
                  p.page === current.page ? ('action' in p ? 'bg-sol text-marino ring-2 ring-white' : 'bg-cielo text-navy') : 'action' in p ? 'bg-sol text-marino hover:brightness-105' : 'text-cream/85 hover:bg-white/10',
                )}
              >
                <p.icon className="size-[18px]" aria-hidden /> {'short' in p ? p.short : p.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 sm:px-4 md:pb-10 md:pt-6 lg:px-6">
        {current.page === 'inicio' && <HomePage name={me.full_name} />}
        {current.page === 'disponibilidad' && <Seats />}
        {current.page === 'reservas' && <Bookings />}
        {current.page === 'registrar' && <Register />}
        {current.page === 'historial' && <HistoryPage />}
        {current.page === 'perfil' && <Profile />}
      </main>

      {/* Celular: barra de abajo con 5 secciones y «Registrar» justo al centro, como botón de app (es lo que más se usa).
          «Mi perfil» va arriba, junto a salir. */}
      <nav aria-label="Menú" className="fixed inset-x-0 bottom-0 z-30 flex rounded-t-[1.5rem] bg-navy px-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-8px_24px_-10px_rgb(0_0_0/0.45)] md:hidden">
        {MOBILE_NAV.map((p) => {
          const on = p.page === current.page
          if ('action' in p)
            return (
              <button key={p.page} type="button" onClick={() => go(p.page)} aria-label={p.label} aria-current={on ? 'page' : undefined} className="flex min-w-0 flex-1 flex-col items-center">
                <span className={cx('-mt-6 grid size-13 place-items-center rounded-full border-[3px] border-white bg-sol text-marino shadow-md', on && 'ring-4 ring-cielo')}>
                  <Plus className="size-7" aria-hidden />
                </span>
                <span className="mt-0.5 text-[10px] font-extrabold text-cream/85">{p.short}</span>
              </button>
            )
          return (
            <button
              key={p.page}
              type="button"
              onClick={() => go(p.page)}
              aria-label={p.label}
              aria-current={on ? 'page' : undefined}
              className={cx('flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[10px] font-extrabold transition', on ? 'bg-sky-200 text-navy' : 'text-cream/85')}
            >
              <p.icon className="size-5" aria-hidden />
              {'short' in p ? p.short : p.label}
            </button>
          )
        })}
      </nav>
    </div>
  )
}
