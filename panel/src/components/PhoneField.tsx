import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { countryOptions } from '../config/countries'
import { useOptionalI18n } from '../i18n'
import { es } from '../i18n/es'
import { dialCodeOf } from '../lib/phone'

interface Props {
  id: string
  country: string
  number: string
  onCountry: (iso: string) => void
  onNumber: (v: string) => void
  invalid?: boolean
  describedBy?: string
  /** Texto del campo del número (por defecto, el de la web: «Tu número»). */
  placeholder?: string
}

/** Quita tildes y mayúsculas para buscar "mexico" y encontrar "México". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/**
 * Indicativo + número. El país es un desplegable con buscador (patrón ARIA "combobox" con lista); por defecto
 * Colombia. Teclado en la búsqueda: ↑ ↓ Enter Esc. El número se escribe aparte, sin indicativo.
 */
export function PhoneField({ id, country, number, onCountry, onNumber, invalid, describedBy, placeholder }: Props) {
  // En la web va dentro del proveedor de idioma; en el panel interno no hay: español.
  const i18n = useOptionalI18n()
  const lang = i18n?.lang ?? 'es'
  const s3 = (i18n?.t ?? es).booking.step3
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const activeRef = useRef<HTMLLIElement | null>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const all = useMemo(() => countryOptions(lang), [lang])
  const current = all.find((c) => c.iso === country)
  const results = useMemo(() => {
    const q = fold(query.trim().replace(/^\+/, ''))
    if (!q) return all
    return all.filter((c) => fold(c.name).includes(q) || c.dial.startsWith(q) || c.iso.toLowerCase() === q)
  }, [all, query])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
    }
  }, [open])

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const openList = () => {
    setQuery('')
    setActive(Math.max(0, all.findIndex((c) => c.iso === country)))
    setOpen(true)
  }
  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }
  const choose = (i: number) => {
    const c = results[i]
    if (c) onCountry(c.iso)
    close()
  }

  const onSearchKey = (e: KeyboardEvent) => {
    const last = results.length - 1
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setActive((a) => Math.min(last, a + 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setActive((a) => Math.max(0, a - 1))
        break
      case 'Enter':
        e.preventDefault()
        choose(active)
        break
      case 'Escape':
        e.preventDefault()
        e.stopPropagation()
        close()
        break
      case 'Tab':
        setOpen(false)
        break
    }
  }

  return (
    <div ref={rootRef} className="relative flex gap-2">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${s3.country}: ${current?.name ?? country} +${dialCodeOf(country)}`}
        onClick={() => (open ? close(false) : openList())}
        className={`field flex !w-auto shrink-0 items-center gap-1.5 !px-3 font-semibold ${open ? '!border-deep' : ''}`}
      >
        <span className="text-xs font-extrabold text-slate-600">{country}</span>
        <span>+{dialCodeOf(country)}</span>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-deep transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        maxLength={20}
        placeholder={placeholder ?? s3.phonePlaceholder}
        value={number}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => onNumber(e.target.value)}
        className={`field min-w-0 flex-1 ${invalid ? 'field-error' : ''}`}
      />

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1.5 w-[min(21rem,100%)] rounded-2xl bg-white p-2 shadow-xl ring-1 ring-slate-200">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
            <input
              data-autofocus
              ref={(el) => el?.focus({ preventScroll: true })}
              type="search"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={results[active] ? `${listId}-${results[active].iso}` : undefined}
              aria-label={s3.countrySearch}
              placeholder={s3.countrySearch}
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
              }}
              onKeyDown={onSearchKey}
              className="field !min-h-11 !rounded-xl !pl-9"
            />
          </div>
          <ul id={listId} role="listbox" aria-label={s3.country} className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain">
            {results.length === 0 && <li className="px-3 py-3 text-sm text-slate-600">{s3.countryNone}</li>}
            {results.map((c, i) => (
              <li
                key={c.iso}
                id={`${listId}-${c.iso}`}
                ref={i === active ? activeRef : undefined}
                role="option"
                aria-selected={c.iso === country}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(i)}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 ${
                  active === i ? 'bg-sea-50' : ''
                } ${c.iso === country ? 'font-bold text-deep' : 'text-ink'}`}
              >
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 text-sm font-semibold text-slate-600">+{c.dial}</span>
                {c.iso === country && <Check aria-hidden="true" className="size-4 shrink-0 text-deep" />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
