import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Me } from './api'
import { addDays, monthEnd, monthStart, todayIso } from './format'

export interface Period {
  preset: 'today' | 'week' | 'month' | 'lastMonth' | 'year' | 'custom'
  from: string
  to: string
  /** 'created' = ventas por fecha de creación · 'activity' = operación por fecha de la actividad */
  basis: 'created' | 'activity'
}

export function presetRange(preset: Period['preset']): { from: string; to: string } {
  const t = todayIso()
  switch (preset) {
    case 'today':
      return { from: t, to: t }
    case 'week':
      return { from: addDays(t, -6), to: t }
    case 'lastMonth': {
      const prevEnd = addDays(monthStart(t), -1)
      return { from: monthStart(prevEnd), to: prevEnd }
    }
    case 'year':
      return { from: `${t.slice(0, 4)}-01-01`, to: t }
    default:
      return { from: monthStart(t), to: monthEnd(t) < t ? monthEnd(t) : t }
  }
}

export const PRESET_LABEL: Record<Period['preset'], string> = { today: 'Hoy', week: 'Últimos 7 días', month: 'Este mes', lastMonth: 'Mes pasado', year: 'Este año', custom: 'Personalizado' }

interface Ctx {
  me: Me
  period: Period
  setPeriod: (p: Period) => void
  route: { page: string; id?: string }
  go: (page: string, id?: string) => void
  signOut: () => void
}
const AdminCtx = createContext<Ctx | null>(null)
export const useAdmin = (): Ctx => {
  const c = useContext(AdminCtx)
  if (!c) throw new Error('useAdmin fuera de AdminProvider')
  return c
}
/** Igual que useAdmin, pero sin romper fuera del panel (un componente suelto): null. */
export const useMaybeAdmin = (): Ctx | null => useContext(AdminCtx)

const parse = (hash: string): { page: string; id?: string } => {
  const [, , page, id] = hash.split('/') // #/admin/<page>/<id>
  return { page: page || '', id: id || undefined }
}

export function AdminProvider({ me, signOut, children }: { me: Me; signOut: () => void; children: ReactNode }) {
  const [period, setPeriod] = useState<Period>({ preset: 'month', ...presetRange('month'), basis: 'created' })
  const [route, setRoute] = useState(() => parse(window.location.hash))
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const value = useMemo<Ctx>(
    () => ({ me, period, setPeriod, route, go: (page, id) => (window.location.hash = `#/admin/${page}${id ? `/${id}` : ''}`), signOut }),
    [me, period, route, signOut],
  )
  return <AdminCtx.Provider value={value}>{children}</AdminCtx.Provider>
}
