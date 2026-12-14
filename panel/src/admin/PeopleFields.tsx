import { Button, Field, TextInput } from './ui'

/** Tope de personas (adultos + niños) por reserva: el mismo que valida la base. */
export const MAX_PEOPLE = 200
/** Tope de infantes por reserva: el mismo que valida la base. */
export const MAX_INFANTS = 20

const digits = (s: string): number => Number(s.replace(/\D/g, '')) || 0

/** Un contador con − / número / +. Se puede escribir el número o tocar los botones (grandes para el pulgar). */
function Counter({ label, hint, value, min, max, onChange, disabled, plural }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean; plural: string }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="flex items-center gap-2">
          <Button aria-label={`Menos ${plural}`} className="size-11 text-lg" disabled={disabled || value <= min} onClick={() => onChange(clamp(value - 1))}>−</Button>
          <TextInput id={id} inputMode="numeric" className="text-center font-bold" value={String(value)} disabled={disabled} onChange={(e) => onChange(clamp(digits(e.target.value)))} />
          <Button aria-label={`Más ${plural}`} className="size-11 text-lg" disabled={disabled || value >= max} onClick={() => onChange(clamp(value + 1))}>+</Button>
        </div>
      )}
    </Field>
  )
}

/**
 * Quién va a una reserva, con las mismas edades que la web: adultos (+12 años), niños (5-11) e infantes (0-4).
 * Siempre hay al menos 1 adulto; adultos + niños suman hasta 200 y son los que pagan. Los infantes (hasta 20) van gratis y no ocupan
 * cupo: solo se registran, para que el equipo sepa cuántos llegan. `disabled` bloquea adultos y niños (cuando cambiarlos movería dinero,
 * p. ej. con la comisión ya liquidada); los infantes se pueden corregir siempre porque no afectan el dinero.
 */
export function PeopleFields({ adults, children, infants, onChange, disabled }: {
  adults: number; children: number; infants: number
  onChange: (next: { adults: number; children: number; infants: number }) => void
  disabled?: boolean
}) {
  const total = adults + children
  // Los tres contadores en una fila desde 640 px; en el celular, dos por fila y el total ocupa el lugar libre junto a «Infantes».
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Counter label="Adultos (+12 años)" plural="adultos" value={adults} min={1} max={MAX_PEOPLE - children} disabled={disabled} onChange={(n) => onChange({ adults: n || 1, children, infants })} />
      <Counter label="Niños (5-11 años)" plural="niños" value={children} min={0} max={MAX_PEOPLE - adults} disabled={disabled} onChange={(n) => onChange({ adults, children: n, infants })} />
      <Counter label="Infantes (0-4 años)" hint="Gratis y sin cupo." plural="infantes" value={infants} min={0} max={MAX_INFANTS} onChange={(n) => onChange({ adults, children, infants: n })} />
      <p className="self-center rounded-2xl bg-sea-50 px-3 py-2 text-xs font-semibold text-slate-700 ring-1 ring-sea/30 sm:col-span-3 sm:self-auto">
        Total que paga: <b className="text-ink">{total} persona{total === 1 ? '' : 's'}</b>
        {infants > 0 && <> · + <b className="text-ink">{infants} infante{infants === 1 ? '' : 's'}</b> (gratis)</>}
      </p>
    </div>
  )
}
