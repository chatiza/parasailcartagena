import { lazy, Suspense, useEffect, useState } from 'react'
import type { Page } from '../api'
import { useMaybeAdmin } from '../context'
import { useQuery } from '../hooks'
import { Empty, ErrorState, Loading, Modal, cx } from '../ui'
import type { CustomerRow } from './model'

/**
 * La ficha del cliente, a un toque desde cualquier pantalla: se toca el nombre de un cliente (en Reservas, Cotizaciones, Operación,
 * Pendientes…) y se abre su ficha en un panel lateral, sin salir de donde se estaba. Lo que se ve es la misma ficha de «Ventas → Clientes»:
 * datos, cifras, reservas, cotizaciones, potenciales, «Registrar venta» y «Cotizar».
 *
 * Se abre con `openCustomer()` desde cualquier componente (es un evento del navegador: no hay que pasar nada por props). La ficha la
 * pinta `CustomerDrawerHost`, que va una sola vez en el marco del panel. Solo administrador y asesor ven el directorio de clientes.
 */
export interface CustomerTarget {
  /** El id del directorio, si ya se conoce. */
  id?: string
  /** O el celular: se busca en el directorio (uno por celular). */
  phone?: string | null
  /** Para el título mientras se busca, o si el cliente todavía no está en el directorio. */
  name?: string
}

const EVENT = 'admin:customer'

// La ficha vive con la pantalla de Clientes: se carga solo cuando alguien abre una (no pesa en el arranque del panel).
const CustomerCard = lazy(() => import('../pages/Customers').then((m) => ({ default: m.CustomerCard })))

export function openCustomer(target: CustomerTarget): void {
  window.dispatchEvent(new CustomEvent<CustomerTarget>(EVENT, { detail: target }))
}

/** ¿Quien está en el panel puede abrir fichas de clientes? (administrador y asesor). */
export const canOpenCustomers = (role: string | undefined): boolean => role === 'admin' || role === 'advisor'

/** Lo que se le pasa a `ClientCell` (`onOpen`): abre la ficha si el rol puede verla; si no, el nombre queda como texto. */
export const customerOpener = (role: string | undefined, target: CustomerTarget): (() => void) | undefined =>
  canOpenCustomers(role) && (target.id || (target.phone ?? '').replace(/\D/g, '').length >= 7) ? () => openCustomer(target) : undefined

/**
 * El nombre de un cliente en una tarjeta (Operación, Potenciales, Pendientes…): si quien mira puede ver fichas y hay celular, es un botón
 * que abre la ficha; si no, el mismo texto de siempre. `className` es el estilo del nombre en esa tarjeta (no cambia al volverse botón).
 */
export function CustomerName({ name, phone, id, className }: { name: string; phone?: string | null; id?: string; className?: string }) {
  const admin = useMaybeAdmin()
  const open = customerOpener(admin?.me.role, { id, phone, name })
  if (!open) return <span className={className}>{name}</span>
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); open() }}
      title={name}
      className={cx(className, 'text-left underline decoration-navy/25 decoration-2 underline-offset-4 transition hover:text-deep hover:decoration-deep')}
    >
      {name}
    </button>
  )
}

/** Con solo el celular: busca al cliente en el directorio y abre su ficha. */
function ByPhone({ phone, name, onClose }: { phone: string; name?: string; onClose: () => void }) {
  const res = useQuery<Page<CustomerRow>>('customers', { phone, size: 1 })
  const row = Array.isArray(res.data?.rows) ? res.data.rows[0] : undefined
  if (row) return <CustomerCard id={row.id} onClose={onClose} />
  return (
    <Modal title={name || 'Cliente'} onClose={onClose} drawer>
      {res.loading && <Loading rows={4} />}
      {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {res.data && !row && <Empty title="Todavía no está en el directorio" hint={`No hay un cliente con el celular ${phone}. Se agrega solo cuando compra, cotiza o escribe.`} />}
    </Modal>
  )
}

export function CustomerDrawerHost() {
  const admin = useMaybeAdmin()
  const [target, setTarget] = useState<CustomerTarget | null>(null)
  const allowed = canOpenCustomers(admin?.me.role)
  useEffect(() => {
    if (!allowed) return
    const onOpen = (e: Event) => setTarget((e as CustomEvent<CustomerTarget>).detail)
    // Si desde la ficha se abre otra pantalla (una reserva, una cotización), la ficha se cierra sola.
    const onNav = () => setTarget(null)
    window.addEventListener(EVENT, onOpen)
    window.addEventListener('hashchange', onNav)
    return () => {
      window.removeEventListener(EVENT, onOpen)
      window.removeEventListener('hashchange', onNav)
    }
  }, [allowed])
  if (!target || !allowed) return null
  const close = () => setTarget(null)
  const key = target.id ?? target.phone ?? ''
  const digits = (target.phone ?? '').replace(/\D/g, '')
  if (target.id || digits.length >= 7) {
    const fallback = <Modal title={target.name || 'Cliente'} onClose={close} drawer><Loading rows={4} /></Modal>
    return (
      <Suspense fallback={fallback}>
        {target.id ? <CustomerCard key={key} id={target.id} onClose={close} /> : <ByPhone key={key} phone={digits} name={target.name} onClose={close} />}
      </Suspense>
    )
  }
  return (
    <Modal title={target.name || 'Cliente'} onClose={close} drawer>
      <Empty title="Sin celular" hint="Este cliente no tiene un celular guardado, así que no se puede buscar su ficha." />
    </Modal>
  )
}
