import { useState } from 'react'
import { AlertTriangle, BookOpenText, Bot, CircleDollarSign, Contact, ListChecks, MessageCircle, MessagesSquare, Search, Send, Sparkles, Users } from 'lucide-react'
import { api } from '../api'
import { num } from '../format'
import { useAction, useQuery } from '../hooks'
import { Panel } from './ads/kit'
import { Button, DataTable, Empty, ErrorState, Field, Kpi, Loading, Notice, PageTitle, TextArea, TextInput, type Col } from '../ui'
import { CopilotSettings, CopilotUsage, CrabyActionsLog, SuperchatCardSettings } from '../craby/CrabySettings'
import { TelegramSettings } from '../craby/TelegramSettings'
import { WhatsappSettings } from '../craby/WhatsappSettings'

/**
 * Ajustes → Asistente IA (solo el administrador): encender el asistente de ventas con IA (Paso 10), el tope de sugerencias por persona al
 * día, la guía de ventas que sigue (tono, qué incluye cada experiencia, políticas, qué ofrecer) y cuánto se ha gastado en el mes.
 * La llave de Anthropic NO se escribe aquí: va en Vercel (ANTHROPIC_API_KEY).
 */

interface UsageRow { user_id: string; name: string; requests: number; cost_usd: number | string; today: number; copilot?: number }
export interface AiUsageData {
  configured: boolean
  model: string
  settings: { enabled: boolean; daily_limit: number; guide: string; updated_at: string; copilot_enabled?: boolean; copilot_limit?: number }
  month: string
  totals: { requests: number; errors: number; cost_usd: number | string; today: number; copilot?: number; copilot_cost_usd?: number | string }
  by_user: UsageRow[]
  copilot_tools?: Record<string, number>
}

export const usd = (v: number | string): string => `US$ ${Number(v).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Un ejemplo para empezar la guía (se ve como ayuda dentro del campo vacío). */
export const GUIDE_EXAMPLE = `Ejemplo:
- Tono: cercano, tuteamos, máximo 2 emojis. Nos despedimos con «¡Nos vemos en el cielo de Cartagena! 🪂».
- Parasail: vuelo sobre la bahía de Cartagena con Marine Parasail. Duración, horarios y punto de encuentro: [completar].
- Para reservar se paga un abono del 20 % por el enlace de pago; el saldo se paga el día de la actividad.
- Si preguntan por grupos de 6 o más, ofrecer precio especial y pasar con el administrador.
- Recordar que la actividad depende del clima y del estado del mar.`

function SettingsForm({ d, onSaved }: { d: AiUsageData; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(d.settings.enabled)
  const [limit, setLimit] = useState(String(d.settings.daily_limit))
  const [guide, setGuide] = useState(d.settings.guide)
  const n = Number(limit)
  const limitOk = Number.isInteger(n) && n >= 1 && n <= 500
  const save = useAction(async () => {
    await api.rpc('save_ai_settings', { p_enabled: enabled, p_daily_limit: n, p_guide: guide })
    onSaved()
  })
  const dirty = enabled !== d.settings.enabled || n !== d.settings.daily_limit || guide !== d.settings.guide
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      <label className="flex items-start gap-2.5 text-sm font-bold text-navy">
        <input type="checkbox" className="mt-0.5 size-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Asistente encendido<span className="block text-xs font-medium text-slate-600">Muestra «Sugerir respuesta con IA» en los potenciales y en las cotizaciones abiertas, para el administrador y los asesores.</span></span>
      </label>
      <Field label="Sugerencias por persona al día" hint="Tope para controlar el gasto. Las que fallan no cuentan.">
        {(id) => <TextInput id={id} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} maxLength={3} aria-invalid={!limitOk} className="max-w-32" />}
      </Field>
      <Field label="Guía de ventas" hint={`La IA la sigue en cada sugerencia: tono, qué incluye cada experiencia, cómo se reserva, políticas y qué ofrecer. ${num(guide.length)} de 6.000 caracteres.`}>
        {(id) => <TextArea id={id} value={guide} onChange={(e) => setGuide(e.target.value)} rows={10} maxLength={6000} placeholder={GUIDE_EXAMPLE} />}
      </Field>
      {!limitOk && <p role="alert" className="text-xs font-semibold text-red-700">El tope va de 1 a 500.</p>}
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" busy={save.busy} disabled={!dirty || !limitOk}>Guardar</Button>
      </div>
    </form>
  )
}

export default function AiSettings() {
  const res = useQuery<AiUsageData>('ai-usage')
  const d = res.data
  const cols: Col<UsageRow & { id: string }>[] = [
    { key: 'name', header: 'Persona', mobile: 'title', render: (r) => <b className="font-extrabold text-navy">{r.name}</b> },
    { key: 'requests', header: 'Este mes', align: 'right', render: (r) => <span className="tabular-nums">{num(r.requests)}</span> },
    { key: 'copilot', header: 'A Copiloto', align: 'right', render: (r) => <span className="tabular-nums">{num(r.copilot ?? 0)}</span> },
    { key: 'today', header: 'Hoy', align: 'right', render: (r) => <span className="tabular-nums">{num(r.today)}</span> },
    { key: 'cost', header: 'Costo aprox.', align: 'right', mobile: 'subtitle', render: (r) => <span className="tabular-nums">{usd(r.cost_usd)}</span> },
  ]
  return (
    <>
      <PageTitle title="Asistente de ventas con IA" sub="«Sugerir respuesta» redacta el siguiente mensaje de WhatsApp de cada cliente; Copiloto, el copiloto, responde las preguntas del equipo consultando el panel. La guía de ventas es para los dos." />
      {res.loading && !d && <Loading rows={5} />}
      {res.error && !d && <ErrorState message={res.error.message} onRetry={res.reload} />}
      {d && (
        <div className="space-y-4">
          {!d.configured && (
            <Notice tone="warning">
              <AlertTriangle className="mr-1 inline size-4" aria-hidden />
              <b>Falta la llave de Anthropic.</b> Créala en <b>platform.claude.com → API Keys</b> (con créditos y un límite de gasto en Billing) y agrégala en
              {' '}<b>Vercel → Settings → Environment Variables</b> como <code className="rounded bg-white/70 px-1">ANTHROPIC_API_KEY</code>. No la pegues aquí ni en el chat.
            </Notice>
          )}
          {d.configured && !d.settings.enabled && <Notice tone="warning">El asistente está <b>apagado</b>: enciéndelo abajo.</Notice>}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Kpi label="Respuestas este mes" value={num(d.totals.requests)} hint={d.totals.errors ? `${num(d.totals.errors)} fallaron` : 'Ninguna falló'} icon={Sparkles} />
            <Kpi label="Hoy" value={num(d.totals.today)} hint={`Tope: ${num(d.settings.daily_limit)} por persona`} icon={Users} />
            <Kpi label="Costo aprox. del mes" value={usd(d.totals.cost_usd)} hint={d.totals.requests ? `${usd(Number(d.totals.cost_usd) / d.totals.requests)} por respuesta` : 'Se cobra en Anthropic'} icon={CircleDollarSign} />
            <Kpi label="Modelo" value="Claude Opus 5.5" hint={d.configured ? 'Llave configurada' : 'Falta la llave'} icon={Bot} tone={d.configured ? 'success' : 'warning'} />
          </div>
          <Panel title="Ajustes y guía de ventas" icon={BookOpenText}>
            <SettingsForm key={d.settings.updated_at} d={d} onSaved={res.reload} />
          </Panel>
          <Panel title="Copiloto · copiloto del equipo" icon={MessagesSquare}>
            <div className="grid gap-4 lg:grid-cols-2">
              <CopilotSettings key={d.settings.updated_at} enabled={d.settings.copilot_enabled ?? true} limit={d.settings.copilot_limit ?? 40} aiOn={d.settings.enabled} onSaved={res.reload} />
              <div className="space-y-2">
                <p className="text-sm font-bold text-navy">
                  {num(d.totals.copilot ?? 0)} preguntas este mes · {usd(d.totals.copilot_cost_usd ?? 0)}
                  {d.totals.copilot ? ` (${usd(Number(d.totals.copilot_cost_usd ?? 0) / (d.totals.copilot ?? 1))} por pregunta)` : ''}
                </p>
                <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500"><Search className="size-3.5" aria-hidden /> Lo que más consulta el equipo</p>
                <CopilotUsage tools={d.copilot_tools ?? {}} />
              </div>
            </div>
          </Panel>
          <Panel title="Acciones de Copiloto" icon={ListChecks}>
            <CrabyActionsLog />
          </Panel>
          <Panel title="Copiloto en WhatsApp" icon={MessageCircle}>
            <WhatsappSettings />
          </Panel>
          <Panel title="Copiloto en Telegram" icon={Send}>
            <TelegramSettings />
          </Panel>
          <Panel title="Ficha del cliente en Superchat" icon={Contact}>
            <SuperchatCardSettings />
          </Panel>
          <Panel title="Uso por persona (este mes)" icon={Users} pad={false}>
            {d.by_user.length ? <DataTable cols={cols} rows={d.by_user.map((r) => ({ ...r, id: r.user_id }))} /> : <div className="p-4"><Empty title="Todavía nadie ha pedido sugerencias este mes" /></div>}
          </Panel>
          <p className="text-xs text-slate-600">
            El costo es aproximado (precios de Claude Opus 5.5: US$4 por millón de tokens de entrada y US$20 de salida); lo exacto está en platform.claude.com → Usage.
            Lo que la IA lee (la conversación y los datos del cliente o lo que consulta Copiloto) se envía a Anthropic solo para responder; las conversaciones con Copiloto en el panel no se guardan (en Telegram y WhatsApp, las últimas 30 líneas por persona durante 3 días, para que las recuerde).
          </p>
        </div>
      )}
    </>
  )
}
