import { useEffect, useId, useState } from 'react'
import { MapPin, Plus, Search } from 'lucide-react'
import { PhoneField } from '../../components/PhoneField'
import { COUNTRY_DIAL, DEFAULT_COUNTRY } from '../../config/countries'
import { formatPhone, isValidPhone, nationalDigits } from '../../lib/phone'
import { api } from '../api'
import { Field, TextInput, cx } from '../ui'

/** Hoteles para elegir: el catálogo de alojamientos de Cartagena + los de las reservas + los que el proveedor ya anotó. Si falla, lista vacía: se escribe. */
export function useHotelNames(): string[] {
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    let off = false
    api.rpc<string[]>('availability_hotel_names', {}).then((r) => { if (!off) setNames(Array.isArray(r.result) ? r.result : []) }).catch(() => undefined)
    return () => { off = true }
  }, [])
  return names
}

/** Quita tildes y mayúsculas: «decameron» encuentra «Decamerón». */
const fold = (x: string) => x.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

/**
 * Hotel del cliente: un buscador. No despliega toda la lista: al escribir salen solo los hoteles que coinciden (máximo 6);
 * si no está, «Crear» lo deja escrito y lo AGREGA al catálogo de alojamientos (así le sale a todo el equipo la próxima vez).
 */
export function HotelChoice({ value, onChange, hotels, label = 'Hotel del cliente (opcional)' }: { value: string; onChange: (v: string) => void; hotels: string[]; label?: string }) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const q = fold(value)
  const exact = hotels.some((h) => fold(h) === q)
  const matches = q ? hotels.filter((h) => fold(h).includes(q)).slice(0, 6) : []
  const options = [...matches.map((h) => ({ h, create: false })), ...(q && !exact ? [{ h: value.trim(), create: true }] : [])]
  const show = open && q !== '' && !(exact && matches.length === 1)
  const pick = (h: string, create = false) => {
    onChange(h)
    setOpen(false)
    // Un hotel nuevo queda en el catálogo para todos (si ya existía con otro nombre parecido, la base no lo duplica). Si falla, igual queda escrito.
    if (create && h.trim().length >= 2) void api.rpc('add_lodging', { p_name: h.trim() }).catch(() => undefined)
  }
  return (
    <Field label={label}>
      {(id) => (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <TextInput
            id={id}
            role="combobox"
            aria-expanded={show}
            aria-controls={show ? listId : undefined}
            aria-autocomplete="list"
            value={value}
            maxLength={160}
            autoComplete="off"
            placeholder="Busca o escribe el hotel"
            className="pl-9"
            onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0) }}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (!show) return
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
              else if (e.key === 'Enter' && options[active]) { e.preventDefault(); pick(options[active]!.h, options[active]!.create) }
              else if (e.key === 'Escape') setOpen(false)
            }}
          />
          {show && options.length > 0 && (
            <ul id={listId} role="listbox" aria-label="Hoteles" className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-2xl bg-white p-1 shadow-xl ring-1 ring-slate-200">
              {options.map((o, i) => (
                <li
                  key={(o.create ? 'new:' : '') + o.h}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => { e.preventDefault(); pick(o.h, o.create) }}
                  onMouseEnter={() => setActive(i)}
                  className={cx('flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm', i === active ? 'bg-sea-50 text-navy' : 'text-ink')}
                >
                  {o.create ? <><Plus className="size-4 shrink-0 text-coral-strong" aria-hidden /> Crear «{o.h}»</> : <><MapPin className="size-4 shrink-0 text-slate-400" aria-hidden /> {o.h}</>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Field>
  )
}

/** WhatsApp del cliente: un número (con el país; +57 por defecto) o un usuario de WhatsApp. */
export interface WaValue { mode: 'number' | 'user'; country: string; number: string; user: string }
export const emptyWa = (): WaValue => ({ mode: 'number', country: DEFAULT_COUNTRY, number: '', user: '' })

/** Lo que se guarda: «+57 3001234567» o «@usuario». null si está vacío. */
export function waToContact(w: WaValue): string | null {
  if (w.mode === 'user') {
    const u = w.user.trim().replace(/^@+/, '')
    return u ? `@${u}` : null
  }
  return nationalDigits(w.number, w.country) ? formatPhone({ phoneCountry: w.country, phone: w.number }) : null
}

/** ¿Se puede guardar? Vacío sí (es opcional); un número debe ser válido para su país; un usuario, de 3 letras o más. */
export function waValid(w: WaValue): boolean {
  if (w.mode === 'user') { const u = w.user.trim().replace(/^@+/, ''); return u === '' || u.length >= 3 }
  return nationalDigits(w.number, w.country) === '' || isValidPhone({ phoneCountry: w.country, phone: w.number })
}

/** Países que comparten indicativo: primero Colombia y, en el +1, Estados Unidos. */
const rank = (iso: string) => (iso === DEFAULT_COUNTRY ? 0 : iso === 'US' ? 1 : 2)

/** Al editar: «+57 3001234567» → Colombia + número; «@ana» → usuario. */
export function contactToWa(contact: string | null | undefined): WaValue {
  const c = (contact ?? '').trim()
  if (!c) return emptyWa()
  if (!/^[+\d\s().-]+$/.test(c)) return { ...emptyWa(), mode: 'user', user: c.replace(/^@+/, '') }
  const digits = c.replace(/\D/g, '')
  if (c.startsWith('+')) {
    // El indicativo más largo que coincida (Colombia primero si empata).
    const iso = Object.entries(COUNTRY_DIAL).filter(([, d]) => digits.startsWith(d)).sort((a, b) => b[1].length - a[1].length || rank(a[0]) - rank(b[0]))[0]?.[0]
    if (iso) return { ...emptyWa(), country: iso, number: digits.slice(COUNTRY_DIAL[iso]!.length) }
  }
  return { ...emptyWa(), number: digits }
}

export function WhatsAppField({ value, onChange, label = 'WhatsApp del cliente (opcional)' }: { value: WaValue; onChange: (v: WaValue) => void; label?: string }) {
  const bad = !waValid(value)
  return (
    <Field label={label}>
      {(id) => (
        <div className="space-y-2">
          <div role="group" aria-label="Tipo de contacto" className="inline-flex rounded-full bg-white p-1 ring-1 ring-deep/20">
            {(['number', 'user'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={value.mode === m} onClick={() => onChange({ ...value, mode: m })}
                className={cx('min-h-8 rounded-full px-3 text-xs font-extrabold transition', value.mode === m ? 'bg-deep text-white' : 'text-deep')}>
                {m === 'number' ? 'Número' : 'Usuario'}
              </button>
            ))}
          </div>
          {value.mode === 'number' ? (
            <PhoneField id={id} country={value.country} number={value.number} onCountry={(c) => onChange({ ...value, country: c })} onNumber={(n) => onChange({ ...value, number: n })} invalid={bad} placeholder="Número de WhatsApp" />
          ) : (
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-400" aria-hidden>@</span>
              <TextInput id={id} value={value.user} onChange={(e) => onChange({ ...value, user: e.target.value.replace(/^@+/, '') })} maxLength={60} autoComplete="off" autoCapitalize="none" placeholder="usuario de WhatsApp" className="pl-7" />
            </div>
          )}
          {bad && <p className="text-xs font-bold text-rose-700">{value.mode === 'number' ? (value.country === 'CO' ? 'El celular en Colombia tiene 10 dígitos y empieza por 3.' : 'Revisa el número.') : 'El usuario debe tener al menos 3 letras.'}</p>}
        </div>
      )}
    </Field>
  )
}
