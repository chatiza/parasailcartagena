import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarClock, Contact, CornerDownLeft, FileText, Search, X } from 'lucide-react'
import { useAdmin } from './context'
import { useDebounced, useQuery } from './hooks'
import { NAV } from './Shell'
import { expLabel } from './labels'
import { day, money } from './format'
import { cx } from './ui'
import type { Page } from './api'
import { customerFacts } from './customers/CustomerSearch'
import type { CustomerRow } from './customers/model'
import { openCustomer } from './customers/CustomerDrawer'

interface Row { id: string; holder_name: string; holder_phone: string | null; experience_id: string; plan_name?: string | null; hotel_name?: string | null; date: string; pax: number; balance_due_cop: number | null }

const EVENT = 'parasail:quick-search'
/** Abre la búsqueda rápida desde cualquier botón del panel. */
export const openQuickSearch = (): void => void window.dispatchEvent(new Event(EVENT))

/** Sin tildes ni mayúsculas, para comparar «Operación» con «operacion». */
const plain = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

interface QuoteHit { id: string; number: number; status: string; first_name: string; last_name: string | null; phone: string | null; total_cop: number; valid_until: string; online_paid_cop: number | null }
interface ProspectHit { id: string; holder_name: string; holder_phone: string | null; wa_username: string | null; plan: string | null; plan_date: string | null }

type Hit = { key: string; kind: 'page' | 'booking' | 'customer' | 'quote' | 'prospect'; run: () => void }

const QUOTE_STATUS: Record<string, string> = { open: 'Abierta', sold: 'Vendida', cancelled: 'Anulada' }

/**
 * Búsqueda rápida del panel (buscador del menú, lupa del encabezado o Ctrl/⌘ + K): salta a una pantalla o encuentra un cliente (su ficha), una
 * reserva, una cotización (también por su número: 123 o COT-123) o un potencial abierto, por nombre o celular.
 * El proveedor y Recepción solo ven los saltos a pantallas (las reservas con datos del cliente no son suyas).
 */
/** `triggerClassName`: clases del botón de la lupa (p. ej. esconderlo en el computador, donde el buscador ya está en el menú lateral). */
export function QuickSearch({ triggerClassName }: { triggerClassName?: string } = {}) {
  const { me, go } = useAdmin()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const term = useDebounced(text.trim().length >= 2 ? text.trim() : '', 250)
  const canFind = me.role === 'admin' || me.role === 'advisor'
  const res = useQuery<Page<Row>>(open && canFind && term ? 'ops-bookings' : null, { q: term || undefined, size: 6, sort: 'date.desc' })
  // Directorio de clientes (Reservas → Clientes). Si no responde (p. ej. falta su migración), la búsqueda de reservas sigue igual.
  const cus = useQuery<Page<CustomerRow>>(open && canFind && term ? 'customers' : null, { q: term || undefined, size: 4 })
  const quo = useQuery<Page<QuoteHit>>(open && canFind && term ? 'quotes' : null, { q: term || undefined, size: 4 })
  const pro = useQuery<Page<ProspectHit>>(open && canFind && term ? 'prospects' : null, { status: 'open', q: term || undefined, size: 3 })

  const close = () => {
    setOpen(false)
    setText('')
    setActive(0)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    const onOpen = () => setOpen(true)
    document.addEventListener('keydown', onKey)
    window.addEventListener(EVENT, onOpen)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener(EVENT, onOpen)
    }
  }, [])
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  const pages = useMemo(() => {
    const mine = NAV.filter((n) => n.roles.includes(me.role))
    const t = plain(text.trim())
    return t ? mine.filter((n) => plain(n.full ?? n.label).includes(t)) : mine
  }, [me.role, text])
  const bookings = canFind && term && res.data ? res.data.rows : []
  const customers = canFind && term && Array.isArray(cus.data?.rows) ? cus.data!.rows : []
  const quotes = canFind && term && Array.isArray(quo.data?.rows) ? quo.data!.rows : []
  const prospects = canFind && term && Array.isArray(pro.data?.rows) ? pro.data!.rows : []

  const hits: Hit[] = [
    // El cliente abre su ficha en el panel lateral, sin salir de la pantalla en la que se estaba.
    ...customers.map((c): Hit => ({ key: `c${c.id}`, kind: 'customer', run: () => openCustomer({ id: c.id, name: c.name }) })),
    ...bookings.map((b): Hit => ({ key: `b${b.id}`, kind: 'booking', run: () => go(me.role === 'admin' ? 'reservas' : 'consulta', b.id) })),
    ...quotes.map((q): Hit => ({ key: `q${q.id}`, kind: 'quote', run: () => go('cotizaciones', q.id) })),
    // El potencial se abre en su agenda, ya buscado por su celular (o su nombre).
    ...prospects.map((p): Hit => ({ key: `r${p.id}`, kind: 'prospect', run: () => go('potenciales', encodeURIComponent(p.holder_phone || p.holder_name || p.wa_username || '')) })),
    ...pages.map((n): Hit => ({ key: `p${n.page}`, kind: 'page', run: () => go(n.page) })),
  ]
  const pick = (h: Hit | undefined) => {
    if (!h) return
    close()
    h.run()
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') close()
    else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, hits.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(hits[Math.min(active, hits.length - 1)])
    }
  }
  const idx = Math.min(active, Math.max(hits.length - 1, 0))

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Buscar (Ctrl K)"
        className={cx('inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full bg-white px-3 text-sm font-extrabold text-deep ring-2 ring-navy/15 transition hover:ring-navy/40 sm:px-4', triggerClassName)}
      >
        <Search className="size-4" aria-hidden />
        <span className="hidden sm:inline">Buscar</span>
        <kbd className="hidden rounded-md bg-navy/10 px-1.5 py-0.5 font-sans text-[11px] font-extrabold text-navy lg:inline">Ctrl K</kbd>
      </button>

      {open && (
        <div className="fixed inset-0 z-[60] bg-navy/60 px-3 pt-[8vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div role="dialog" aria-modal="true" aria-label="Búsqueda rápida" className="pop-in mx-auto flex max-h-[80dvh] w-full max-w-xl flex-col overflow-hidden rounded-[1.75rem] border-[3px] border-navy bg-cream shadow-card">
            <div className="flex items-center gap-2 border-b-2 border-navy/10 px-4 py-3">
              <Search className="size-5 shrink-0 text-crab" aria-hidden />
              <input
                ref={input}
                role="combobox"
                aria-expanded
                aria-controls="quick-results"
                aria-activedescendant={hits[idx] ? `qs-${hits[idx]!.key}` : undefined}
                aria-label="Buscar reserva, cotización, cliente o pantalla"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
                placeholder={canFind ? 'Nombre, celular o # de cotización, o una pantalla…' : 'Ir a una pantalla…'}
                className="min-w-0 flex-1 bg-transparent font-brand text-lg text-navy outline-none placeholder:font-sans placeholder:text-base placeholder:font-semibold placeholder:text-navy/45"
              />
              <button type="button" onClick={close} aria-label="Cerrar búsqueda" className="grid size-8 shrink-0 place-items-center rounded-full text-navy hover:bg-navy/10">
                <X className="size-5" />
              </button>
            </div>
            <ul id="quick-results" role="listbox" aria-label="Resultados" className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2">
              {canFind && term && res.loading && <li className="px-3 py-2 text-sm font-bold text-deep">Buscando…</li>}
              {canFind && term && res.error && !res.data && <li className="px-3 py-2 text-sm font-bold text-crab-strong">No se pudo buscar. Intenta de nuevo.</li>}
              {canFind && term && res.data && bookings.length === 0 && <li className="px-3 py-2 text-sm font-bold text-deep">{customers.length ? `No hay reservas con «${term}» (sí clientes).` : `No hay reservas con «${term}».`}</li>}
              {hits.map((h, i) => {
                const b = h.kind === 'booking' ? bookings.find((x) => `b${x.id}` === h.key)! : null
                const n = h.kind === 'page' ? pages.find((x) => `p${x.page}` === h.key)! : null
                const c = h.kind === 'customer' ? customers.find((x) => `c${x.id}` === h.key)! : null
                const q = h.kind === 'quote' ? quotes.find((x) => `q${x.id}` === h.key)! : null
                const r = h.kind === 'prospect' ? prospects.find((x) => `r${x.id}` === h.key)! : null
                return (
                  <li key={h.key} role="presentation">
                    {i === 0 && h.kind === 'customer' && <p className="px-3 pb-1 pt-1 text-[11px] font-extrabold uppercase tracking-wide text-deep/70">Clientes</p>}
                    {h.kind === 'booking' && (i === 0 || hits[i - 1]!.kind !== 'booking') && <p className="px-3 pb-1 pt-1 text-[11px] font-extrabold uppercase tracking-wide text-deep/70">Reservas</p>}
                    {h.kind === 'quote' && (i === 0 || hits[i - 1]!.kind !== 'quote') && <p className="px-3 pb-1 pt-1 text-[11px] font-extrabold uppercase tracking-wide text-deep/70">Cotizaciones</p>}
                    {h.kind === 'prospect' && (i === 0 || hits[i - 1]!.kind !== 'prospect') && <p className="px-3 pb-1 pt-1 text-[11px] font-extrabold uppercase tracking-wide text-deep/70">Potenciales</p>}
                    {h.kind === 'page' && (i === 0 || hits[i - 1]!.kind !== 'page') && <p className="px-3 pb-1 pt-2 text-[11px] font-extrabold uppercase tracking-wide text-deep/70">Ir a</p>}
                    <button
                      id={`qs-${h.key}`}
                      type="button"
                      role="option"
                      aria-selected={i === idx}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => pick(h)}
                      className={cx('flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition', i === idx ? 'bg-sand text-navy shadow-sm' : 'bg-white/70 text-ink hover:bg-white')}
                    >
                      {n && <n.icon className="size-[18px] shrink-0 text-deep" aria-hidden />}
                      {c && <Contact className="size-[18px] shrink-0 text-deep" aria-hidden />}
                      {q && <FileText className="size-[18px] shrink-0 text-deep" aria-hidden />}
                      {r && <CalendarClock className="size-[18px] shrink-0 text-deep" aria-hidden />}
                      <span className="min-w-0 flex-1">
                        {q ? (
                          <>
                            <b className="block truncate">#{q.number} · {`${q.first_name} ${q.last_name ?? ''}`.trim()}</b>
                            <span className="block truncate text-xs font-bold text-deep/80">{money(q.total_cop)} · {q.status === 'open' && q.online_paid_cop ? 'Pagada en línea' : QUOTE_STATUS[q.status] ?? q.status}{q.status === 'open' ? ` · vence ${day(q.valid_until, false)}` : ''}</span>
                          </>
                        ) : r ? (
                          <>
                            <b className="block truncate">{r.holder_name || r.wa_username || 'Sin nombre'}{r.holder_phone ? <span className="font-semibold text-deep/80"> · {r.holder_phone}</span> : null}</b>
                            <span className="block truncate text-xs font-bold text-deep/80">{r.plan || 'Potencial'}{r.plan_date ? ` · llega ${day(r.plan_date, false)}` : ''}</span>
                          </>
                        ) : c ? (
                          <>
                            <b className="block truncate">{c.name || 'Sin nombre'} <span className="font-semibold text-deep/80">· {c.phone}</span></b>
                            <span className="block truncate text-xs font-bold text-deep/80">{customerFacts(c)}</span>
                          </>
                        ) : b ? (
                          <>
                            <b className="block truncate">{b.holder_name}</b>
                            <span className="block truncate text-xs font-bold text-deep/80">{expLabel(b.experience_id, b.plan_name, b.hotel_name)} · {day(b.date, false)} · {b.pax} pax</span>
                          </>
                        ) : (
                          <b>{n!.full ?? n!.label}</b>
                        )}
                      </span>
                      {b && (b.balance_due_cop ?? 0) > 0 && <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-extrabold text-amber-700 ring-1 ring-amber-300">Debe {money(b.balance_due_cop)}</span>}
                      <ArrowRight className={cx('size-4 shrink-0', i === idx ? 'text-navy' : 'text-navy/30')} aria-hidden />
                    </button>
                  </li>
                )
              })}
              {hits.length === 0 && !(canFind && term) && <li className="px-3 py-2 text-sm font-bold text-deep">No hay pantallas con ese nombre.</li>}
            </ul>
            <p className="hidden items-center gap-3 border-t-2 border-navy/10 px-4 py-2 text-[11px] font-bold text-deep/80 sm:flex">
              <span>↑ ↓ para moverte</span>
              <span className="inline-flex items-center gap-1"><CornerDownLeft className="size-3" aria-hidden /> abrir</span>
              <span>Esc para cerrar</span>
            </p>
          </div>
        </div>
      )}
    </>
  )
}
