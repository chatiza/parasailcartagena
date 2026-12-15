import { PhoneField } from '../../components/PhoneField'
import { COUNTRY_DIAL, DEFAULT_COUNTRY } from '../../config/countries'
import { formatPhone, isValidPhone, nationalDigits } from '../../lib/phone'
import { Field, TextInput, cx } from '../ui'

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
