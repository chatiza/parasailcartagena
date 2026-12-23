import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BellRing, CalendarClock, ChevronDown, CreditCard, FilePlus2, Flame, Globe, Hourglass, Inbox, Plus, PlusCircle, ReceiptText, Sparkles, type LucideIcon } from 'lucide-react'
import { useAdmin } from './context'
import { num } from './format'
import { cx } from './ui'

/** Cierra un menú desplegable al tocar fuera o con Escape. */
function useDismiss(open: boolean, close: () => void) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return root
}

const POP = 'fixed inset-x-3 top-14 z-40 max-h-[75dvh] overflow-y-auto rounded-2xl bg-white shadow-xl ring-2 ring-navy/15 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2'

/** Lo que cuenta la campana de pendientes. Cada número sale de una consulta que el encabezado ya hace (se refresca cada minuto). */
export interface PendingCounts {
  hot: number
  expiring: number
  due: number
  late: number
  fresh: number
  leads: number
  /** Solo administrador: pagos por verificar y cambios de reserva por aprobar. */
  payments: number
  /** Solo administrador: comprobantes de pago que la IA detectó en el chat. */
  receipts: number
  changes: number
}

interface Row { key: string; label: string; n: number; icon: LucideIcon; urgent: boolean; page: string; anchor?: string }

/**
 * La bandeja de pendientes: TODO lo que espera a alguien, en un solo lugar y en cualquier pantalla. Rojo = ahora (el cliente acaba de
 * abrir su cotización, seguimientos atrasados, plata por verificar); amarillo = hoy. Cada fila lleva a donde se resuelve.
 *
 * El número NO se borra al abrir la bandeja: cada pendiente cuenta hasta que se resuelve (el cliente paga, se hace el seguimiento, se
 * verifica el pago…) o hasta que la persona lo marca «Ya lo atendí» en Pendientes (cotizaciones y «Sin pagar»; ver attended.ts).
 */
export function PendingBell({ counts }: { counts: PendingCounts }) {
  const { me, go } = useAdmin()
  const [open, setOpen] = useState(false)
  const root = useDismiss(open, () => setOpen(false))
  const admin = me.role === 'admin'
  const all: Row[] = [
    ...(admin ? [{ key: 'receipts', label: 'Comprobantes por verificar', n: counts.receipts, icon: ReceiptText, urgent: true, page: 'hoy', anchor: 'hoy-receipts' }] : []),
    { key: 'hot', label: 'Abrieron su cotización', n: counts.hot, icon: Flame, urgent: true, page: 'hoy', anchor: 'hoy-hot' },
    { key: 'late', label: 'Seguimientos atrasados', n: counts.late, icon: CalendarClock, urgent: true, page: 'hoy', anchor: 'hoy-due' },
    ...(admin ? [{ key: 'payments', label: 'Pagos por verificar', n: counts.payments, icon: CreditCard, urgent: true, page: 'pagos' }] : []),
    { key: 'due', label: 'Seguimientos para hoy', n: Math.max(0, counts.due - counts.late), icon: CalendarClock, urgent: false, page: 'hoy', anchor: 'hoy-due' },
    { key: 'expiring', label: 'Cotizaciones que vencen', n: counts.expiring, icon: Hourglass, urgent: false, page: 'hoy', anchor: 'hoy-expiring' },
    ...(admin ? [{ key: 'changes', label: 'Cambios por aprobar', n: counts.changes, icon: BellRing, urgent: false, page: 'novedades' }] : []),
    { key: 'fresh', label: 'Potenciales nuevos por tomar', n: counts.fresh, icon: Sparkles, urgent: false, page: 'hoy', anchor: 'hoy-fresh' },
    ...(admin ? [{ key: 'leads', label: '«Sin pagar» de la web', n: counts.leads, icon: Globe, urgent: false, page: 'hoy', anchor: 'hoy-leads' }] : []),
  ]
  const rows = all.filter((r) => r.n > 0)

  const total = rows.reduce((s, r) => s + r.n, 0)
  const urgent = rows.some((r) => r.urgent)

  const openRow = (r: Row) => {
    setOpen(false)
    go(r.page)
    // La pantalla «Pendientes» tiene una sección por tipo: se baja directo a la que se tocó.
    if (r.anchor) window.setTimeout(() => document.getElementById(r.anchor!)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350)
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={total > 0 ? `Pendientes: ${total}` : 'Pendientes'}
        title="Pendientes"
        className={cx('relative grid size-10 place-items-center rounded-full transition', total > 0 ? 'bg-white text-deep ring-2 ring-navy/15 hover:ring-navy/40' : 'text-deep hover:bg-sea-50')}
      >
        <Inbox className="size-5" aria-hidden />
        {total > 0 && (
          <span className={cx('absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full px-1 text-[11px] font-extrabold leading-5', urgent ? 'bg-crab-strong text-white' : 'bg-sun text-navy')}>
            {total > 99 ? '99+' : total}
          </span>
        )}
      </button>
      {open && <div className="fixed inset-0 z-30 sm:hidden" aria-hidden onClick={() => setOpen(false)} />}
      {open && (
        <div role="dialog" aria-label="Pendientes" className={cx(POP, 'sm:w-96')}>
          <div className="flex items-center justify-between gap-2 border-b-2 border-navy/10 bg-cream/60 px-4 py-2.5">
            <h2 className="font-brand text-lg leading-tight text-navy">Pendientes</h2>
            <button type="button" onClick={() => { setOpen(false); go('hoy') }} className="text-sm font-extrabold text-deep hover:underline">Ver todo →</button>
          </div>
          {rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-600">Todo al día 🎉 Nadie espera respuesta.</p>
          ) : (
            <>
            <ul className="divide-y divide-navy/5">
              {rows.map((r) => (
                <li key={r.key}>
                  <button type="button" onClick={() => openRow(r)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sea-50">
                    <span className={cx('grid size-8 shrink-0 place-items-center rounded-full', r.urgent ? 'bg-crab/15 text-crab-strong' : 'bg-sun/30 text-navy')}>
                      <r.icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-navy">{r.label}</span>
                      <span className={cx('block text-xs font-bold', r.urgent ? 'text-crab-strong' : 'text-navy/60')}>
                        {r.urgent ? 'Ahora' : 'Hoy'}
                      </span>
                    </span>
                    <span className={cx('min-w-7 rounded-full px-2 text-center text-sm font-extrabold leading-7', r.urgent ? 'bg-crab-strong text-white' : 'bg-sun text-navy')}>{num(r.n)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="border-t-2 border-navy/5 bg-cream/40 px-4 py-2.5 text-xs font-semibold text-slate-600">Cada pendiente sigue aquí hasta que se resuelve (el cliente paga, haces el seguimiento, verificas el pago) o lo marcas «Ya lo atendí» en Pendientes.</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** El botón «Crear» del encabezado: lo que se hace muchas veces al día, a un toque desde cualquier pantalla. */
export function CreateMenu() {
  const { go } = useAdmin()
  const [open, setOpen] = useState(false)
  const root = useDismiss(open, () => setOpen(false))
  const item = (icon: LucideIcon, label: string, hint: string, onClick: () => void): ReactNode => {
    const Icon = icon
    return (
      <li>
        <button type="button" onClick={() => { setOpen(false); onClick() }} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sea-50">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-coral-strong/10 text-coral-strong"><Icon className="size-4" aria-hidden /></span>
          <span className="min-w-0">
            <span className="block text-sm font-extrabold text-navy">{label}</span>
            <span className="block text-xs text-slate-600">{hint}</span>
          </span>
        </button>
      </li>
    )
  }
  return (
    <div ref={root} className="relative hidden lg:block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-sol px-4 text-sm font-extrabold text-marino shadow-sm transition hover:bg-coral-dark"
      >
        <Plus className="size-4" aria-hidden /> Crear <ChevronDown className="size-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Crear" className={cx(POP, 'sm:w-72')}>
          <ul className="divide-y divide-navy/5">
            {item(PlusCircle, 'Nueva venta', 'Reserva con pago o abono', () => go('nueva-venta'))}
            {item(FilePlus2, 'Nueva cotización', 'Se la mandas al cliente por WhatsApp', () => go('nueva-venta', 'cotizar'))}
          </ul>
        </div>
      )}
    </div>
  )
}
