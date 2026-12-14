import { CalendarClock, Clock, Layers, Zap } from 'lucide-react'
import { BATCH_EVERY_PRESETS, SPREAD_PRESETS, minutesText, paceEstimateMinutes, type Pace, type PaceMode } from '../../lib/campaigns'
import { num } from '../format'
import { TextInput, cx } from '../ui'
import { hourText, type CampaignSettings } from './types'

/** «2026-11-12T14:00:00Z» → «2026-11-12T09:00» (hora de Colombia, para el campo de fecha y hora). */
export const toColombiaInput = (iso: string): string => new Date(Date.parse(iso) - 5 * 3_600_000).toISOString().slice(0, 16)
/** «2026-11-12T09:00» (Colombia) → ISO. */
export const fromColombiaInput = (v: string): string | null => (v ? new Date(`${v}:00-05:00`).toISOString() : null)

const MODES: { id: PaceMode; label: string; help: string; icon: typeof Zap }[] = [
  { id: 'spread', label: 'Repartidos en un tiempo', help: 'Elige en cuánto tiempo salen todos: el sistema calcula cuántos por minuto.', icon: Clock },
  { id: 'batches', label: 'Por tandas', help: 'Un grupo de mensajes, una pausa, y otro grupo.', icon: Layers },
  { id: 'fast', label: 'Lo más rápido posible', help: 'Todos seguidos, al ritmo máximo de Ajustes.', icon: Zap },
]

const chip = (on: boolean) =>
  cx('min-h-9 rounded-full px-3 text-xs font-extrabold ring-1 ring-inset transition', on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')

/**
 * «¿Cómo salen los mensajes?»: para que no salgan todos de una. Siempre van uno a uno (nunca en ráfaga) y dentro del horario, los días y
 * los topes de Ajustes; aquí se elige además el reparto de ESTA campaña y desde cuándo.
 */
export function PacePicker({ value, onChange, total, settings }: { value: Pace; onChange: (p: Pace) => void; total: number; settings: CampaignSettings }) {
  const set = (p: Partial<Pace>) => onChange({ ...value, ...p })
  const est = paceEstimateMinutes(total, value, settings.per_minute)
  const tooFast = value.mode === 'spread' && !!value.minutes && Math.ceil(total / value.minutes) > settings.per_minute
  const days = Math.ceil(total / Math.max(1, settings.daily_cap))
  const windowMin = (settings.to_hour - settings.from_hour) * 60
  const invalid =
    (value.mode === 'spread' && (!value.minutes || value.minutes < 5)) || (value.mode === 'batches' && (!value.batchSize || !value.batchEvery))

  return (
    <div className="space-y-3">
      <div className="grid gap-2 md:grid-cols-3" role="radiogroup" aria-label="Cómo salen los mensajes">
        {MODES.map((m) => {
          const on = value.mode === m.id
          return (
            <label key={m.id} className={cx('flex cursor-pointer items-start gap-2.5 rounded-2xl border-2 p-3 text-sm transition', on ? 'border-navy bg-sea-50 shadow-sm' : 'border-slate-200 bg-white hover:border-navy/40')}>
              <input
                type="radio"
                name="pace-mode"
                className="mt-0.5 size-4"
                checked={on}
                onChange={() => onChange({ ...value, mode: m.id, minutes: m.id === 'spread' ? (value.minutes ?? 120) : null, batchSize: m.id === 'batches' ? (value.batchSize ?? 50) : null, batchEvery: m.id === 'batches' ? (value.batchEvery ?? 15) : null })}
              />
              <span>
                <b className="flex items-center gap-1.5 text-ink"><m.icon className="size-4 text-crab-strong" aria-hidden /> {m.label}</b>
                <span className="mt-0.5 block text-xs font-medium text-slate-600">{m.help}</span>
              </span>
            </label>
          )
        })}
      </div>

      {value.mode === 'spread' && (
        <fieldset className="rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
          <legend className="float-left mb-1.5 w-full text-xs font-extrabold text-navy">Repartirlos en</legend>
          <div className="clear-left flex flex-wrap items-center gap-1.5">
            {SPREAD_PRESETS.map((m) => (
              <button key={m} type="button" aria-pressed={value.minutes === m} onClick={() => set({ minutes: m })} className={chip(value.minutes === m)}>{minutesText(m)}</button>
            ))}
            <label className="flex items-center gap-1.5 text-xs font-bold text-navy">
              Otro:
              <TextInput aria-label="Minutos para repartirlos" type="number" min={5} max={43200} value={value.minutes ?? ''} onChange={(e) => set({ minutes: Math.max(0, Math.floor(Number(e.target.value) || 0)) || null })} className="!min-h-9 !w-24" />
              minutos
            </label>
          </div>
          {!!value.minutes && value.minutes >= 5 && total > 0 && (
            <p className="mt-2 text-xs font-bold text-navy/70">Unos <b>{num(Math.ceil(total / value.minutes))}</b> mensajes por minuto, uno a uno.</p>
          )}
        </fieldset>
      )}

      {value.mode === 'batches' && (
        <fieldset className="rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
          <legend className="float-left mb-1.5 w-full text-xs font-extrabold text-navy">Tandas</legend>
          <div className="clear-left flex flex-wrap items-center gap-2 text-sm font-bold text-navy">
            <TextInput aria-label="Mensajes por tanda" type="number" min={1} max={5000} value={value.batchSize ?? ''} onChange={(e) => set({ batchSize: Math.max(0, Math.floor(Number(e.target.value) || 0)) || null })} className="!min-h-9 !w-24" />
            mensajes cada
            {BATCH_EVERY_PRESETS.map((m) => (
              <button key={m} type="button" aria-pressed={value.batchEvery === m} onClick={() => set({ batchEvery: m })} className={chip(value.batchEvery === m)}>{minutesText(m)}</button>
            ))}
            <TextInput aria-label="Minutos entre tandas" type="number" min={1} max={1440} value={value.batchEvery ?? ''} onChange={(e) => set({ batchEvery: Math.max(0, Math.floor(Number(e.target.value) || 0)) || null })} className="!min-h-9 !w-20" />
            min
          </div>
        </fieldset>
      )}

      <fieldset className="flex flex-wrap items-center gap-2 text-sm">
        <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-navy"><CalendarClock className="size-3.5" aria-hidden /> Empezar</legend>
        <button type="button" aria-pressed={!value.startAt} onClick={() => set({ startAt: null })} className={chip(!value.startAt)}>Ahora</button>
        <button type="button" aria-pressed={!!value.startAt} onClick={() => set({ startAt: value.startAt ?? new Date(Date.now() + 3_600_000).toISOString() })} className={chip(!!value.startAt)}>Programar</button>
        {value.startAt && (
          <TextInput aria-label="Fecha y hora de inicio (Colombia)" type="datetime-local" value={toColombiaInput(value.startAt)} onChange={(e) => set({ startAt: fromColombiaInput(e.target.value) ?? value.startAt })} className="!min-h-9 !w-56" />
        )}
      </fieldset>

      {total > 0 && !invalid && (
        <div className="rounded-2xl bg-lagoon/30 p-3 text-sm text-navy ring-2 ring-lagoon">
          <p>
            <b>{num(total)}</b> mensajes · {days > 1 ? <>al menos <b>{days} días</b> por el tope diario</> : <>unos <b>{minutesText(Math.max(1, est))}</b> de envío</>}
            {value.startAt ? <>, desde el <b>{new Date(value.startAt).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })}</b></> : ''}.
          </p>
          <ul className="mt-1 space-y-0.5 text-xs font-bold text-navy/70">
            <li>Siempre salen uno a uno, nunca todos en el mismo instante.</li>
            {tooFast && <li className="text-amber-800">Repartirlos tan rápido supera el máximo de {settings.per_minute} por minuto (Ajustes): tardará al menos {minutesText(Math.ceil(total / settings.per_minute))}.</li>}
            {est > windowMin && <li>Solo se envía de {hourText(settings.from_hour)} a {hourText(settings.to_hour)}: lo que no alcance sigue el siguiente día de envío.</li>}
            {days > 1 && <li>Con el tope de {num(settings.daily_cap)} al día (Ajustes) salen hasta {num(settings.daily_cap)} por día, con este ritmo.</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
