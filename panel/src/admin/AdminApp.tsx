import { Suspense, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { api, ApiFail, type Me } from './api'
import { AdminProvider, useAdmin } from './context'
import { Shell, NAV } from './Shell'
import { Button, Field, Loading, Notice, TextInput } from './ui'
import { lazyPage, PageBoundary, preloadPages, type LazyPage } from './lazyPage'
import { CrabyLauncher } from './craby/CrabyLauncher'

// Cada página se descarga al abrirla (y las del rol, después, con el navegador libre): el panel entra mucho más rápido.
const Dashboard = lazyPage(() => import('./pages/Dashboard'))
const Bookings = lazyPage(() => import('./pages/Bookings'))
const Operation = lazyPage(() => import('./pages/Operation'))
const Payments = lazyPage(() => import('./pages/Payments'))
const OnlineTransactions = lazyPage(() => import('./pages/OnlineTransactions'))
const TransferAccounts = lazyPage(() => import('./pages/TransferAccounts'))
const Changes = lazyPage(() => import('./pages/Changes'))
const Providers = lazyPage(() => import('./pages/Providers'))
const Closings = lazyPage(() => import('./pages/Closings'))
const Reports = lazyPage(() => import('./pages/Reports'))
const Audit = lazyPage(() => import('./pages/Audit'))
const SalesAlerts = lazyPage(() => import('./pages/SalesAlerts'))
const Users = lazyPage(() => import('./pages/Users'))
const OpsHome = lazyPage(() => import('./pages/OpsHome'))
const AdvisorBookings = lazyPage(() => import('./pages/AdvisorBookings'))
const NewSale = lazyPage(() => import('./pages/NewSale'))
const Products = lazyPage(() => import('./pages/Products'))
const Leads = lazyPage(() => import('./pages/Leads'))
const Prospects = lazyPage(() => import('./pages/Prospects'))
const ChatRadar = lazyPage(() => import('./pages/ChatRadar'))
const Customers = lazyPage(() => import('./pages/Customers'))
const CrmFunnel = lazyPage(() => import('./pages/CrmFunnel'))
const Today = lazyPage(() => import('./pages/Today'))
const PostSale = lazyPage(() => import('./pages/PostSale'))
const Goals = lazyPage(() => import('./pages/Goals'))
const Referrals = lazyPage(() => import('./pages/Referrals'))
const AiSettings = lazyPage(() => import('./pages/AiSettings'))
const Availability = lazyPage(() => import('./pages/Availability'))
const AvailabilityUsers = lazyPage(() => import('./pages/AvailabilityUsers'))
const AvailabilityApp = lazyPage(() => import('./availability/AvailabilityApp'))
const DriverApp = lazyPage(() => import('./driver/DriverApp'))
const LodgingsPage = lazyPage(() => import('./lodgings/LodgingsPage'))
const PartnerSales = lazyPage(() => import('./pages/PartnerSales'))
const AnnouncementsKpis = lazyPage(() => import('./pages/AnnouncementsKpis'))
const Campaigns = lazyPage(() => import('./pages/Campaigns'))
const Quotes = lazyPage(() => import('./pages/Quotes'))
const Status = lazyPage(() => import('./pages/Status'))

function NoAccess({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  return (
    <main className="panel-bg grid min-h-dvh place-items-center p-4">
      <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 text-center shadow-card">
        <img src="/brand/parasail-cartagena-positivo.webp" alt="Parasail Cartagena" width={640} height={388} className="mx-auto h-14 w-auto" />
        <h1 className="font-brand text-xl uppercase text-navy">Sin pantallas para tu usuario</h1>
        <p className="text-sm text-slate-600">
          {name ? `${name.split(' ')[0]}, tu` : 'Tu'} usuario no tiene un rol con acceso a este panel. Pídele al administrador que te asigne uno en Usuarios.
        </p>
        <Button variant="primary" className="w-full" onClick={onSignOut}>Cerrar sesión</Button>
      </div>
    </main>
  )
}

function Login({ onIn }: { onIn: (me: Me) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onIn((await api.post<{ me: Me }>('auth/login', { email, password })).me)
    } catch (err) {
      setError(err instanceof ApiFail ? err.message : 'No se pudo iniciar sesión.')
    } finally {
      setBusy(false)
    }
  }
  // En pantallas táctiles no se abre el teclado solo: en iOS eso mueve la página y hace zoom apenas carga.
  const touch = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
  return (
    // Fijo a la pantalla (no se arrastra ni rebota) y centrado también en el celular: el recuadro usa `m-auto`, así se centra
    // cuando cabe y, si no cabe (teléfono horizontal o teclado abierto), se desplaza en vez de cortarse por arriba.
    // Fondo: la foto oficial del vuelo sobre Cartagena con el degradado «profundo» de la marca encima, para que el recuadro se lea.
    <div className="fixed inset-0 flex overflow-y-auto overscroll-none bg-noche p-4">
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <img src="/photos/parasail.webp" alt="" className="absolute inset-0 size-full object-cover" />
        <span className="absolute inset-0 bg-[linear-gradient(180deg,rgb(0_31_53/0.62)_0%,rgb(0_54_90/0.42)_45%,rgb(0_69_111/0.88)_100%)]" />
      </div>
      <form onSubmit={submit} className="relative m-auto w-full max-w-sm space-y-4 rounded-[2rem] bg-white px-5 pb-6 pt-6 shadow-2xl ring-1 ring-black/5 sm:px-7 sm:pb-7">
        <div className="flex flex-col items-center text-center">
          <img src="/brand/parasail-cartagena-positivo.webp" alt="Parasail Cartagena" width={640} height={388} className="h-24 w-auto sm:h-28" />
          <p className="mt-4 font-mono text-[0.72rem] font-medium uppercase tracking-[0.14em] text-azul">Panel de reservas</p>
          <h1 className="mt-1 font-brand text-[1.55rem] uppercase leading-tight text-navy">¡Hola, equipo!</h1>
        </div>
        <Field label="Correo">{(id) => <TextInput id={id} type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" className="min-h-12" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" autoFocus={!touch} />}</Field>
        <Field label="Contraseña">
          {(id) => (
            <div className="relative">
              <TextInput id={id} type={show ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" className="min-h-12 pr-12" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
              <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Ocultar la clave' : 'Mostrar la clave'} aria-pressed={show} className="absolute right-1 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full text-navy/60 transition hover:bg-navy/10 hover:text-navy">
                {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
              </button>
            </div>
          )}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" variant="cta" className="min-h-[3.25rem] w-full text-lg active:translate-y-0.5" busy={busy}>Entrar</Button>
        <p className="text-center text-xs font-semibold text-navy/55">Acceso solo para el equipo de Parasail Cartagena</p>
      </form>
    </div>
  )
}

/** Cada opción del menú y su página. «Conductores» usa la misma de usuarios de disponibilidad, para choferes. */
const PAGES: Record<string, LazyPage> = {
  inicio: OpsHome,
  consulta: AdvisorBookings,
  resumen: Dashboard,
  reservas: Bookings,
  'nueva-venta': NewSale,
  productos: Products,
  cotizaciones: Quotes,
  estatus: Status,
  seguimiento: Leads,
  potenciales: Prospects,
  radar: ChatRadar,
  clientes: Customers,
  embudo: CrmFunnel,
  hoy: Today,
  postventa: PostSale,
  referidos: Referrals,
  'asistente-ia': AiSettings,
  metas: Goals,
  operacion: Operation,
  disponibilidad: Availability,
  pagos: Payments,
  'transacciones-en-linea': OnlineTransactions,
  'cuentas-para-recibir': TransferAccounts,
  novedades: Changes,
  proveedores: Providers,
  cierres: Closings,
  reportes: Reports,
  anuncios: AnnouncementsKpis,
  avisos: SalesAlerts,
  campanas: Campaigns,
  auditoria: Audit,
  usuarios: Users,
  'usuarios-disponibilidad': AvailabilityUsers,
  hoteles: LodgingsPage,
  'ventas-aliados': PartnerSales,
  conductores: AvailabilityUsers,
}

function Pages() {
  const { me, route, go } = useAdmin()
  const allowed = NAV.filter((n) => n.roles.includes(me.role))
  // «Notificaciones» se mudó a «Comunicación → WhatsApp → Avisos por producto»: los enlaces viejos llegan ahí.
  const moved = route.page === 'notificaciones' && allowed.some((n) => n.page === 'avisos')
  const page = allowed.find((n) => n.page === (moved ? 'avisos' : route.page)) ?? allowed[0]!
  // Si la dirección no corresponde al rol (o está vacía), se normaliza.
  useEffect(() => {
    if (moved) go('avisos', 'productos')
    else if (route.page !== page.page) go(page.page)
  }, [route.page, page.page, go, moved])
  // Con la primera pantalla ya a la vista, se adelantan las demás páginas del rol (de a una, con el navegador libre): al tocarlas en
  // el menú abren al instante, como antes, y una versión nueva del panel no deja a nadie a mitad de camino.
  const role = me.role
  useEffect(() => {
    const mine = [...new Set(NAV.filter((n) => n.roles.includes(role)).map((n) => PAGES[n.page]).filter((p) => p !== undefined))]
    return preloadPages(mine)
  }, [role])
  const Page = PAGES[page.page]
  if (!Page) return null
  return (
    <PageBoundary key={page.page}>
      <Suspense fallback={<Loading rows={6} />}>
        {page.page === 'conductores' ? <AvailabilityUsers kind="driver" /> : <Page />}
      </Suspense>
    </PageBoundary>
  )
}

const Spinner = () => <div className="grid min-h-dvh place-items-center text-slate-400" role="status" aria-label="Cargando"><Loader2 className="size-6 animate-spin" /></div>

type State = { status: 'loading' } | { status: 'out'; notice?: string } | { status: 'in'; me: Me }

/** Punto de entrada del dashboard (se carga solo en #/admin; no pesa en la web pública). */
export default function AdminApp() {
  const [state, setState] = useState<State>({ status: 'loading' })
  // El panel conserva su aspecto de siempre: la marca pública (colores y tipografía del manual) no lo toca.
  useLayoutEffect(() => {
    document.body.classList.add('admin-theme')
    return () => document.body.classList.remove('admin-theme')
  }, [])
  useEffect(() => {
    document.title = 'Administración · Parasail Cartagena'
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])
  useEffect(() => {
    api.get<{ me: Me }>('auth/me')
      .then((r) => setState({ status: 'in', me: r.me }))
      .catch((e: unknown) => setState({ status: 'out', notice: e instanceof ApiFail && e.code === 'no_role' ? e.message : undefined }))
  }, [])
  useEffect(() => {
    const out = () => setState({ status: 'out', notice: 'Tu sesión venció. Inicia sesión de nuevo.' })
    window.addEventListener('admin:unauthorized', out)
    return () => window.removeEventListener('admin:unauthorized', out)
  }, [])
  const signOut = useCallback(() => {
    void api.post('auth/logout').finally(() => setState({ status: 'out' }))
  }, [])

  if (state.status === 'loading') return <Spinner />
  if (state.status === 'out') {
    return (
      <>
        {state.notice && <div className="fixed inset-x-0 top-0 z-10 p-3"><div className="mx-auto max-w-sm"><Notice tone="warning">{state.notice}</Notice></div></div>}
        <Login onIn={(me) => setState({ status: 'in', me })} />
      </>
    )
  }
  return (
    <AdminProvider me={state.me} signOut={signOut}>
      {/* Control de disponibilidad: un panel aparte (no el de asesores), con su propio menú y pensado para el celular. */}
      {state.me.role === 'availability' || state.me.role === 'driver' ? (
        <PageBoundary>
          <Suspense fallback={<Spinner />}>{state.me.role === 'availability' ? <AvailabilityApp /> : <DriverApp />}</Suspense>
        </PageBoundary>
      ) : NAV.some((n) => n.roles.includes(state.me.role)) ? (
        <Shell>
          <Pages />
          <CrabyLauncher />
        </Shell>
      ) : (
        // Un rol sin pantallas en este panel (p. ej. una cuenta antigua de Recepción): se dice claro en vez de dejar la pantalla en blanco.
        <NoAccess name={state.me.full_name} onSignOut={signOut} />
      )}
    </AdminProvider>
  )
}
