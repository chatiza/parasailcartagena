import { useState } from 'react'
import { Search, UserCheck } from 'lucide-react'
import type { Page } from '../api'
import { day } from '../format'
import { useDebounced, useQuery } from '../hooks'
import { expLabel } from '../labels'
import { Field, TextInput } from '../ui'
import { plainName, purchasesText, type CustomerRow } from './model'

/** «2 compras · última: Parasail, 3 dic · cotización abierta». */
export function customerFacts(c: CustomerRow): string {
  return [
    purchasesText(c.purchases),
    c.last_purchase_date ? `última: ${expLabel(c.last_experience_id ?? 'otro', c.last_plan_name)}, ${day(c.last_purchase_date, false)}` : null,
    c.open_quotes > 0 ? (c.open_quotes === 1 ? 'cotización abierta' : `${c.open_quotes} cotizaciones abiertas`) : null,
    c.open_prospects > 0 ? 'potencial abierto' : null,
  ].filter(Boolean).join(' · ')
}

const rowsOf = (data: Page<CustomerRow> | null): CustomerRow[] => (Array.isArray(data?.rows) ? data!.rows : [])

/**
 * «Buscar cliente» (Nueva venta y Cotizar): por nombre o celular en el directorio de clientes; al elegir uno se llenan sus datos. Si no
 * está, se escriben a mano y el cliente queda guardado solo al vender o cotizar.
 */
export function CustomerSearch({ onPick }: { onPick: (c: CustomerRow) => void }) {
  const [text, setText] = useState('')
  const term = useDebounced(text.trim(), 250)
  const ready = term.length >= 2 && text.trim().length >= 2
  const res = useQuery<Page<CustomerRow>>(ready ? 'customers' : null, { q: term, size: 6 })
  const rows = ready ? rowsOf(res.data) : []
  return (
    // min-w-0: dentro de la grilla del formulario, un nombre largo no ensancha la columna (en el celular se salía de la pantalla).
    <div className="min-w-0">
      <Field label="Buscar cliente (opcional)" hint="Nombre o celular de alguien que ya compró, cotizó o escribió: se llenan sus datos.">
        {(id) => (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-navy/50" aria-hidden />
            <TextInput id={id} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ej. Ana Pérez o 300 123" autoComplete="off" className="pl-10" />
          </div>
        )}
      </Field>
      {ready && (
        <div role="region" aria-label="Clientes encontrados" className="mt-2 rounded-2xl bg-sea-50 p-1.5 ring-1 ring-sea/30">
          {res.loading && !res.data && <p className="px-2.5 py-1.5 text-sm font-semibold text-deep">Buscando…</p>}
          {res.error && !res.data && <p className="px-2.5 py-1.5 text-sm font-semibold text-slate-600">No se pudo buscar clientes. Escribe sus datos abajo.</p>}
          {res.data && rows.length === 0 && <p className="px-2.5 py-1.5 text-sm font-semibold text-slate-600">Nadie con «{term}». Escribe sus datos abajo: queda guardado al vender o cotizar.</p>}
          {rows.length > 0 && (
            <ul className="space-y-1">
              {rows.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => { setText(''); onPick(c) }} aria-label={`Usar los datos de ${c.name || c.phone}`}
                    className="flex w-full items-center gap-2.5 rounded-xl bg-white px-3 py-2 text-left ring-1 ring-navy/10 transition hover:ring-navy/40">
                    <UserCheck className="size-4 shrink-0 text-deep" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-navy">{c.name || 'Sin nombre'}</b>
                      <span className="block truncate text-xs text-slate-600"><span className="font-bold">{c.phone}</span> · {customerFacts(c)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Debajo del celular: si ese número ya está en el directorio lo dice («cliente que vuelve: 2 compras…») y, si el nombre escrito es otro
 * (o está vacío), ofrece «Usar sus datos». Así nadie vuelve a escribir a un cliente que ya existe.
 */
export function PhoneMatch({ phone, name, onPick }: { phone: string; name: string; onPick: (c: CustomerRow) => void }) {
  const d = phone.replace(/\D/g, '')
  const key = useDebounced(d.length >= 10 ? d.slice(-10) : '', 300)
  const current = d.length >= 10 ? d.slice(-10) : ''
  const res = useQuery<Page<CustomerRow>>(key ? 'customers' : null, { phone: key, size: 1 })
  const c = key && key === current ? rowsOf(res.data).find((r) => r.phone_key === key) : undefined
  if (!c) return null
  const same = !c.name || plainName(c.name) === plainName(name)
  return (
    <div role="status" aria-label="Cliente registrado" className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-lagoon/20 px-3 py-2 text-sm text-navy ring-1 ring-inset ring-lagoon/50">
      <UserCheck className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        {same ? <><b>Cliente que vuelve</b> · {customerFacts(c)}</> : <>Este celular ya es de <b>{c.name}</b> · {customerFacts(c)}</>}
      </span>
      {!same && (
        <button type="button" onClick={() => onPick(c)} className="rounded-full bg-white px-3 py-1 text-xs font-extrabold text-deep ring-1 ring-deep/30 hover:bg-sea-50">
          Usar sus datos
        </button>
      )}
    </div>
  )
}
