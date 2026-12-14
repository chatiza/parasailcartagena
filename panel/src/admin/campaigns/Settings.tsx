import { useState } from 'react'
import { CheckCircle2, Gauge, Link2, Power, ShieldAlert, XCircle } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../hooks'
import { num, stamp } from '../format'
import { Button, Field, Notice, Select, TextInput, cx } from '../ui'
import { Panel } from '../pages/ads/kit'
import { Switch } from '../pages/AlertRecipients'
import { InboxPanel } from './InboxPanel'
import { WEEKDAY_SHORT, hourText, type CampaignSettings, type Overview } from './types'

/** Cierra una frase con punto sin repetirlo cuando ya termina en «a. m.» / «p. m.». */
const dot = (t: string): string => (t.endsWith('.') ? t : `${t}.`)

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden />}
      <span className={ok ? 'text-slate-700' : 'font-bold text-rose-800'}>{children}</span>
    </li>
  )
}

/** Comunicación → Campañas → Ajustes: interruptor general, topes, ritmo, horario, días, descanso y la conexión de avisos con Superchat. */
export default function CampaignSettingsPage({ overview, onSaved }: { overview: Overview; onSaved: () => void }) {
  const initial = overview.settings
  const [f, setF] = useState<CampaignSettings | null>(initial)
  const [saved, setSaved] = useState(false)
  const toggle = useAction(async (enabled: boolean) => {
    await api.post('campaign-settings', { enabled })
    setF((cur) => (cur ? { ...cur, enabled } : cur))
    onSaved()
  })
  const save = useAction(async () => {
    if (!f) return
    const { daily_cap, monthly_cap, per_minute, from_hour, to_hour, weekdays, min_days_between } = f
    await api.post('campaign-settings', { daily_cap, monthly_cap, per_minute, from_hour, to_hour, weekdays, min_days_between })
    setSaved(true)
    onSaved()
  })
  const connect = useAction(async () => {
    const r = await api.post<{ ok: boolean; signed: boolean }>('campaign-settings/connect')
    onSaved()
    return r
  })

  if (!f) return <Notice tone="warning">Falta aplicar la actualización de la base de datos de Campañas (ver docs/dashboard/aplicar-campanas-de-whatsapp.sql).</Notice>
  const set = (p: Partial<CampaignSettings>) => {
    setSaved(false)
    setF({ ...f, ...p })
  }
  const hoursOk = f.from_hour < f.to_hour
  const numbersOk = f.daily_cap >= 1 && f.monthly_cap >= 1 && f.per_minute >= 1 && f.per_minute <= 120
  const perDay = Math.min(f.daily_cap, (f.to_hour - f.from_hour) * 60 * f.per_minute)
  const r = overview.ready

  return (
    <div className="space-y-4">
      <section className={cx('flex flex-wrap items-center justify-between gap-3 rounded-[1.75rem] p-4 shadow-card ring-2 sm:p-5', f.enabled ? 'bg-palm/30 ring-palm' : 'bg-cream ring-navy/10')}>
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-brand text-xl text-navy"><Power className="size-5 text-crab-strong" aria-hidden /> Envío de campañas {f.enabled ? 'encendido' : 'apagado'}</p>
          <p className="mt-0.5 max-w-xl text-sm text-slate-700">
            {f.enabled
              ? 'Las campañas en curso salen solas, en el horario y con los topes de abajo. Apágalo para frenar todo al instante (las campañas esperan en su cola).'
              : 'No sale ningún mensaje de campaña. Las que lances quedan en cola hasta que lo enciendas.'}
          </p>
        </div>
        <Switch checked={f.enabled} busy={toggle.busy} onChange={(v) => void toggle.run(v)} label="Envío de campañas" />
      </section>
      {toggle.error && <Notice tone="danger">{toggle.error}</Notice>}

      <Panel title="Topes, ritmo y horario" icon={Gauge}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (hoursOk && numbersOk && f.weekdays.length) void save.run() }}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Tope al mes" hint="La cuota de mensajes de marketing">{(id) => <TextInput id={id} type="number" min={1} max={1000000} value={f.monthly_cap} onChange={(e) => set({ monthly_cap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />}</Field>
            <Field label="Tope al día" hint="Repartir evita bloqueos de Meta">{(id) => <TextInput id={id} type="number" min={1} max={100000} value={f.daily_cap} onChange={(e) => set({ daily_cap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />}</Field>
            <Field label="Mensajes por minuto" hint="Uno a uno, nunca en ráfaga">{(id) => <TextInput id={id} type="number" min={1} max={120} value={f.per_minute} onChange={(e) => set({ per_minute: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />}</Field>
            <Field label="Días entre campañas" hint="A un mismo contacto (0 = sin límite)">{(id) => <TextInput id={id} type="number" min={0} max={90} value={f.min_days_between} onChange={(e) => set({ min_days_between: Math.min(90, Math.max(0, Number(e.target.value) || 0)) })} />}</Field>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Desde">{(id) => (
              <Select id={id} value={f.from_hour} onChange={(e) => set({ from_hour: Number(e.target.value) })} className="!w-40">
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </Select>
            )}</Field>
            <Field label="Hasta">{(id) => (
              <Select id={id} value={f.to_hour} onChange={(e) => set({ to_hour: Number(e.target.value) })} className="!w-40">
                {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </Select>
            )}</Field>
            <fieldset>
              <legend className="mb-1 text-xs font-extrabold text-navy">Días</legend>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Días de envío">
                {WEEKDAY_SHORT.map((d, i) => {
                  const n = i + 1
                  const on = f.weekdays.includes(n)
                  return (
                    <button key={d} type="button" aria-pressed={on} onClick={() => set({ weekdays: on ? f.weekdays.filter((x) => x !== n) : [...f.weekdays, n].sort() })}
                      className={cx('min-h-11 min-w-11 rounded-full px-3 text-xs font-extrabold ring-1 ring-inset transition', on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}>
                      {d}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          </div>
          {!hoursOk && <p className="text-xs font-bold text-rose-700">La hora final debe ser después de la inicial.</p>}
          {!f.weekdays.length && <p className="text-xs font-bold text-rose-700">Elige al menos un día.</p>}
          {!numbersOk && <p className="text-xs font-bold text-rose-700">Los topes deben ser al menos 1, y el ritmo de 1 a 120 mensajes por minuto.</p>}
          <p className="text-xs font-bold text-navy/65">
            Hora de Colombia. Con estos valores salen hasta <b>{num(perDay)}</b> mensajes al día, de {hourText(f.from_hour)} a {dot(hourText(f.to_hour))} Para 10.000 al mes se recomiendan unos 300 a 450 al día, empezando con 100–200 la primera semana.
          </p>
          {save.error && <Notice tone="danger">{save.error}</Notice>}
          {saved && <Notice tone="success">Guardado.</Notice>}
          <div className="flex justify-end"><Button type="submit" variant="primary" busy={save.busy} disabled={!hoursOk || !numbersOk || !f.weekdays.length}>Guardar</Button></div>
        </form>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        {initial && <InboxPanel settings={initial} ready={r.superchat} onChanged={onSaved} />}

        <Panel title="Conexión con Superchat" icon={Link2}>
          <ul className="space-y-1.5">
            <Check ok={r.superchat}>Llave y canal de WhatsApp de Superchat (SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel).</Check>
            <Check ok={r.cron}>Tareas programadas (CRON_SECRET): sin ellas no sale nada ni se actualizan los estados.</Check>
            <Check ok={r.site}>Dominio del sitio (SITE_URL), para que Superchat sepa a dónde avisar.</Check>
            <Check ok={r.hook.connected}>
              Avisos de Superchat: motivo de cada fallo y bajas («BAJA», «no me escriban»).{r.hook.since ? ` Conectados el ${dot(stamp(r.hook.since))}` : ''}
            </Check>
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button busy={connect.busy} disabled={!r.superchat || !r.site} onClick={() => void connect.run()}>
              <Link2 className="size-4" aria-hidden /> {r.hook.connected ? 'Reconectar avisos' : 'Conectar avisos'}
            </Button>
            {connect.error && <Notice tone="danger">{connect.error}</Notice>}
          </div>
          <p className="mt-3 flex items-start gap-1.5 text-xs font-bold text-navy/60">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            La clave de los avisos y el secreto con que Superchat los firma solo los guarda el servidor. Los estados (entregado, leído, respondió) se consultan a Superchat cada 10 minutos aunque los avisos no estén conectados.
          </p>
        </Panel>
      </div>
    </div>
  )
}
