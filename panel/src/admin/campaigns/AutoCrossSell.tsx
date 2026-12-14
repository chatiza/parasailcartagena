import { useState } from 'react'
import { CalendarClock, Eye, Gift, Power, Repeat, RotateCcw, Save, ShieldCheck, Zap } from 'lucide-react'
import { guessSource, renderTemplate, type VarMapping, type VarSource } from '../../lib/campaigns'
import { api } from '../api'
import { useConfirmSend } from '../ConfirmSend'
import { useAction, useQuery } from '../hooks'
import { day, num, stamp } from '../format'
import { Badge, Button, ErrorState, Field, Loading, Notice, Segmented, Select, TextInput, cx } from '../ui'
import { Panel } from '../pages/ads/kit'
import { Bubble, sourceOptions } from './Builder'
import { TemplatePicker } from './TemplatePicker'
import { EXCLUSION_LABEL, type ContactsResponse, type TemplateView } from './types'

/**
 * Campañas → Automática. Dos campañas que se arman solas cada día, desde la hora elegida, por la cola de siempre de Campañas. Vienen
 * APAGADAS y la vista previa muestra a quién le llegaría hoy, sin enviar nada:
 *  · Venta cruzada: a quien tuvo su actividad hace N días, sigue en Cartagena, no se va hoy y no tiene otra actividad comprada (una vez por viaje).
 *  · Recompra (Paso 9): a quien viajó hace un año, N días antes del aniversario de su viaje, si no volvió ni tiene algo comprado (uno al año).
 *    La plantilla puede usar la experiencia y el mes de ese viaje y su código de referido.
 */

export type AutoKind = 'cross_sell' | 'rebuy'
const ENDPOINT: Record<AutoKind, string> = { cross_sell: 'auto-cross-sell', rebuy: 'auto-rebuy' }
/** A quién le llega, en pocas palabras (vista previa y último día). */
const WHO: Record<AutoKind, string> = { cross_sell: 'en Cartagena sin plan', rebuy: 'que viajaron hace un año' }
const SQL_FILE: Record<AutoKind, string> = { cross_sell: 'docs/dashboard/aplicar-venta-cruzada-automatica.sql', rebuy: 'docs/dashboard/aplicar-recompra-automatica.sql' }
/** Recompra: las columnas con los datos del viaje que se pueden poner en la plantilla. */
const REBUY_EXTRAS = ['Experiencia del viaje', 'Mes del viaje', 'Código de referido']
const LEAD_DAYS = [15, 30, 45, 60, 75, 90]

interface AutoSettings {
  enabled: boolean
  template_id: string | null
  template_name: string
  mapping: VarMapping[]
  send_hour: number
  days_after?: number
  lead_days?: number
  consent: 'yes' | 'yes_unknown'
  last_run_on: string | null
  last_result: { day?: string; candidates?: number; eligible?: number; excluded?: Record<string, number>; campaign_id?: string; error?: string; at?: string } | null
  updated_at?: string
}
interface AutoRes { settings: AutoSettings | null; sending_enabled: boolean; sent_total: number; referrals_enabled?: boolean }
interface PreviewRes { candidates: number; eligible: number; excluded: Record<string, number>; samples: { name: string; phone: string; text: string }[] }

/** Las columnas que llena el directorio de clientes (no un Excel): con su nombre. */
const DIRECTORY_LABEL: Record<string, string> = {
  'extra:Última experiencia': 'Su última experiencia comprada (Parasail…)',
  'extra:Hotel': 'Su hotel o alojamiento',
  'extra:Experiencia del viaje': 'Lo que hizo en ese viaje (Parasail…)',
  'extra:Mes del viaje': 'El mes de ese viaje (diciembre)',
  'extra:Código de referido': 'Su código de referido (ANA7KX)',
}

const hourLabel = (h: number): string => `${h === 12 ? 12 : h % 12}:00 ${h < 12 ? 'a. m.' : 'p. m.'}`
const DAYS_AFTER: Record<number, string> = { 1: 'Al día siguiente de su actividad', 2: '2 días después de su actividad', 3: '3 días después de su actividad' }
const ERROR_TEXT: Record<string, string> = {
  template_not_found: 'la plantilla ya no existe en Superchat',
  template_blocked: 'la plantilla ya no sirve para campañas',
  variables_incomplete: 'faltan variables de la plantilla',
  superchat_not_configured: 'Superchat no está configurado',
  superchat_unavailable: 'Superchat no respondió',
  storage_error: 'la base no respondió',
}

/** Qué pasó la última vez que se armó. */
function LastRun({ s, kind, onOpen }: { s: AutoSettings; kind: AutoKind; onOpen: (id: string) => void }) {
  const r = s.last_result
  if (!r?.day) return <p className="text-sm text-slate-600">Todavía no se ha armado ninguna.</p>
  return (
    <p className="text-sm text-slate-700">
      <b className="text-navy">Último día: {day(r.day)}</b>
      {' · '}
      {r.error ? (
        <span className="font-semibold text-crab-strong">no se armó: {ERROR_TEXT[r.error] ?? r.error}</span>
      ) : r.eligible ? (
        <>
          le escribió a <b>{num(r.eligible)}</b> de {num(r.candidates ?? 0)} {WHO[kind]}{' '}
          {r.campaign_id && <button type="button" className="font-extrabold text-deep underline" onClick={() => onOpen(r.campaign_id!)}>Ver la campaña</button>}
        </>
      ) : r.candidates ? (
        <>{num(r.candidates)} {WHO[kind]}, pero ninguno pasó las reglas (ver vista previa).</>
      ) : (
        <>nadie cumplía ese día.</>
      )}
      {r.at && <span className="text-xs text-slate-500"> · {stamp(r.at)}</span>}
    </p>
  )
}

function Form({ kind, data, templates, blocked, extras, onSaved }: { kind: AutoKind; data: AutoRes; templates: TemplateView[]; blocked: TemplateView[]; extras: string[]; onSaved: () => void }) {
  const s = data.settings!
  const rebuy = kind === 'rebuy'
  const [leadDays, setLeadDays] = useState(s.lead_days ?? 45)
  const [enabled, setEnabled] = useState(s.enabled)
  const [templateId, setTemplateId] = useState(s.template_id ?? '')
  const [mapping, setMapping] = useState<VarMapping[]>(Array.isArray(s.mapping) ? s.mapping : [])
  const [sendHour, setSendHour] = useState(s.send_hour)
  const [daysAfter, setDaysAfter] = useState(s.days_after ?? 1)
  const [consent, setConsent] = useState(s.consent)
  const [preview, setPreview] = useState<PreviewRes | null>(null)
  const [ran, setRan] = useState<string | null>(null)
  const template = [...templates, ...blocked].find((t) => t.id === templateId) ?? null

  const pickTemplate = (t: TemplateView) => {
    setTemplateId(t.id)
    setPreview(null)
    setMapping(Array.from({ length: t.positions.total }, (_, i) => {
      const position = i + 1
      const display = t.variables.find((v) => v.position === position)?.display_name
      const source: VarSource = guessSource(display, extras, t.body, position) ?? (position === 1 ? 'first_name' : rebuy ? 'extra:Experiencia del viaje' : 'extra:Última experiencia')
      return { position, source, ...(source === 'text' ? { text: '' } : {}), ...(source.startsWith('extra:') ? { fallback: 'experiencia' } : {}) }
    }))
  }
  const setVar = (position: number, patch: Partial<VarMapping>) => {
    setMapping((cur) => cur.map((m) => (m.position === position ? { ...m, ...patch } : m)))
    setPreview(null)
  }
  const varsReady = !!template && mapping.length === template.positions.total && mapping.every((m) => m.source !== 'text' || (m.text ?? '').trim())
  const timing = rebuy ? { lead_days: leadDays } : { days_after: daysAfter }
  const body = { enabled, template_id: templateId, mapping, send_hour: sendHour, ...timing, consent }
  const dirty = JSON.stringify({ e: enabled, t: templateId, m: mapping, h: sendHour, d: rebuy ? leadDays : daysAfter, c: consent })
    !== JSON.stringify({ e: s.enabled, t: s.template_id ?? '', m: s.mapping, h: s.send_hour, d: rebuy ? (s.lead_days ?? 45) : (s.days_after ?? 1), c: s.consent })
  const usesCode = mapping.some((m) => m.source === 'extra:Código de referido')

  const save = useAction(async () => {
    await api.post(ENDPOINT[kind], body)
    onSaved()
  })
  const runPreview = useAction(async () => setPreview(await api.post<PreviewRes>(`${ENDPOINT[kind]}/preview`, body)))
  const ask = useConfirmSend()
  const runNow = useAction(async () => {
    const r = await api.post<{ eligible?: number; candidates?: number; error?: string; skipped?: string }>(`${ENDPOINT[kind]}/run`, {})
    setRan(r.skipped === 'off' ? 'Está apagada: enciéndela y guarda primero.' : r.error ? `No se armó: ${ERROR_TEXT[r.error] ?? r.error}.` : r.eligible ? `Listo: le escribirá a ${num(r.eligible)} clientes (sale por la cola de Campañas).` : 'Nadie más cumple hoy: no se creó campaña.')
    onSaved()
  })
  const goCampaign = (id: string) => void (window.location.hash = `#/admin/campanas/${id}`)

  return (
    <div className="space-y-4">
      {ask.dialog}
      <Panel title={<span className="flex items-center gap-2">{rebuy ? <RotateCcw className="size-5" aria-hidden /> : <Repeat className="size-5" aria-hidden />} Cómo funciona</span>}>
        <div className="space-y-2.5 text-sm text-slate-700">
          {rebuy ? (
            <p>
              Cada día, desde las <b>{hourLabel(sendHour)}</b> (hora de Colombia), se le escribe a quien <b>viajó hace un año</b>, <b>{leadDays} días antes</b> del aniversario
              de su viaje (a tiempo para planear la misma temporada), si <b>no volvió</b> ni tiene algo comprado. A cada cliente le llega <b>una vez al año</b>.
            </p>
          ) : (
            <p>
              Cada día, desde las <b>{hourLabel(sendHour)}</b> (hora de Colombia), se le escribe a quien tuvo su actividad <b>{daysAfter === 1 ? 'ayer' : `hace ${daysAfter} días`}</b>,
              sigue en Cartagena, <b>no se va hoy</b> y <b>no tiene otra actividad comprada</b>. A cada cliente le llega <b>una sola vez por viaje</b>.
            </p>
          )}
          <p className="text-xs text-slate-600">
            Sale como una campaña del día («{rebuy ? 'Recompra' : 'Venta cruzada'} automática · …») por la cola de siempre: horario, días, topes, ritmo, «no contactar» y descanso entre campañas
            de Ajustes. Sus resultados y las ventas después del envío se ven en el historial.
          </p>
          {rebuy && (
            <p className="flex items-start gap-1.5 text-xs text-slate-600">
              <Gift className="mt-0.5 size-3.5 shrink-0 text-emerald-700" aria-hidden />
              <span>En la plantilla puedes poner lo que hizo en ese viaje, el mes y <b>su código de referido</b> (si no tiene, se le crea al armar la campaña): si no vuelve, que nos recomiende.</span>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={s.enabled ? 'success' : 'neutral'}>{s.enabled ? 'Encendida' : 'Apagada'}</Badge>
            {data.sent_total > 0 && <span className="text-xs font-semibold text-slate-600">Le ha escrito a {num(data.sent_total)} clientes.</span>}
          </div>
          <LastRun s={s} kind={kind} onOpen={goCampaign} />
          {!data.sending_enabled && <Notice tone="warning">El envío de Campañas está <b>apagado</b> (Ajustes): la lista del día se arma, pero no sale hasta que lo enciendas.</Notice>}
        </div>
      </Panel>

      <Panel title="Plantilla">
        <TemplatePicker usable={templates} blocked={blocked} selected={template} onPick={pickTemplate} idForm={null} />
        {!template && s.template_name && <p className="mt-2 text-xs text-slate-600">Guardada: «{s.template_name}» (ya no aparece en Superchat).</p>}
      </Panel>

      {template && template.positions.total > 0 && (
        <Panel title="Variables">
          <div className="space-y-3">
            <Bubble>{renderTemplate(template.body, mapping.map((m) => `«${m.position}»`))}</Bubble>
            {rebuy && usesCode && data.referrals_enabled === false && (
              <Notice tone="warning">Referidos está <b>apagado</b>: no se crean códigos nuevos. Quien no tenga uno recibe el texto de «Si falta el dato» (o queda fuera). Enciéndelo en Resumen → Referidos.</Notice>
            )}
            <ul className="space-y-2">
              {mapping.map((m) => (
                <li key={m.position} className="grid items-start gap-2 rounded-2xl bg-cream/50 p-2.5 ring-2 ring-navy/10 sm:grid-cols-[auto_1fr_1fr]">
                  <span className="grid size-9 place-items-center rounded-full bg-navy font-brand text-sm text-cream sm:mt-6" aria-hidden>{m.position}</span>
                  <Field label={`{{${m.position}}}`}>
                    {(id) => (
                      <Select id={id} value={m.source} onChange={(e) => setVar(m.position, { source: e.target.value as VarSource, text: e.target.value === 'text' ? (m.text ?? '') : undefined })}>
                        {sourceOptions(extras).map((o) => <option key={o.value} value={o.value}>{DIRECTORY_LABEL[o.value] ?? o.label}</option>)}
                      </Select>
                    )}
                  </Field>
                  {m.source === 'text' ? (
                    <Field label="Texto">{(id) => <TextInput id={id} value={m.text ?? ''} maxLength={200} onChange={(e) => setVar(m.position, { text: e.target.value })} placeholder="El mismo para todos" />}</Field>
                  ) : (
                    <Field label="Si falta el dato" hint="Vacío = ese cliente queda fuera">{(id) => <TextInput id={id} value={m.fallback ?? ''} maxLength={200} onChange={(e) => setVar(m.position, { fallback: e.target.value })} placeholder="Ej.: experiencia" />}</Field>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}

      <Panel title={<span className="flex items-center gap-2"><CalendarClock className="size-5" aria-hidden /> Cuándo y a quién</span>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Desde qué hora se arma la del día" hint="Hora de Colombia. Sale dentro del horario de envío de Ajustes.">
            {(id) => (
              <Select id={id} value={sendHour} onChange={(e) => { setSendHour(Number(e.target.value)); setPreview(null) }}>
                {Array.from({ length: 15 }, (_, i) => i + 6).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </Select>
            )}
          </Field>
          {rebuy ? (
            <Field label="Cuándo escribirle" hint="Antes de que se cumpla un año de su viaje.">
              {(id) => (
                <Select id={id} value={leadDays} onChange={(e) => { setLeadDays(Number(e.target.value)); setPreview(null) }}>
                  {LEAD_DAYS.map((d) => <option key={d} value={d}>{d} días antes del aniversario{d === 45 ? ' (recomendado)' : ''}</option>)}
                </Select>
              )}
            </Field>
          ) : (
            <Field label="Cuándo escribirle">
              {(id) => (
                <Select id={id} value={daysAfter} onChange={(e) => { setDaysAfter(Number(e.target.value)); setPreview(null) }}>
                  {[1, 2, 3].map((d) => <option key={d} value={d}>{DAYS_AFTER[d]}</option>)}
                </Select>
              )}
            </Field>
          )}
        </div>
        <fieldset className="mt-3 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
          <legend className="float-left mb-1.5 flex w-full items-center gap-1.5 text-xs font-extrabold text-navy"><ShieldCheck className="size-3.5" aria-hidden /> Autorización de mensajes comerciales</legend>
          <div className="clear-left grid gap-2 sm:grid-cols-2">
            {([
              ['yes', 'Solo quien autorizó', 'Recomendado: cuida la línea y cumple la ley.'],
              ['yes_unknown', 'También quien no tiene el dato', 'Los clientes del directorio no traen autorización registrada: elígelo solo si consta que aceptan mensajes.'],
            ] as const).map(([v, label, help]) => (
              <label key={v} className={cx('flex items-start gap-2 rounded-2xl border-2 bg-white p-2.5 text-sm', consent === v ? (v === 'yes' ? 'border-navy/40' : 'border-amber-400') : 'border-slate-200')}>
                <input type="radio" name={`auto-consent-${kind}`} className="mt-0.5 size-4" checked={consent === v} onChange={() => { setConsent(v); setPreview(null) }} />
                <span><b className="text-ink">{label}</b><span className="block text-xs font-medium text-slate-600">{help}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      </Panel>

      <Panel title={<span className="flex items-center gap-2"><Eye className="size-5" aria-hidden /> Vista previa de hoy</span>}>
        <div className="space-y-3">
          <Button busy={runPreview.busy} disabled={!varsReady} onClick={() => void runPreview.run()}><Eye className="size-4" aria-hidden /> {preview ? 'Volver a calcular' : 'Ver a quién le llegaría hoy'}</Button>
          {!varsReady && <p className="text-xs text-slate-600">Elige la plantilla y completa sus variables.</p>}
          {runPreview.error && <Notice tone="danger">{runPreview.error}</Notice>}
          {preview && (
            <div className="space-y-2" role="status" aria-label="Vista previa de hoy">
              <p className="text-sm"><b className="font-brand text-2xl text-navy">{num(preview.eligible)}</b> de {num(preview.candidates)} clientes {WHO[kind]} lo recibirían hoy (sin enviar nada todavía).</p>
              {Object.entries(preview.excluded).filter(([, n]) => n > 0).length > 0 && (
                <ul className="space-y-0.5 text-xs text-slate-700">
                  {Object.entries(preview.excluded).filter(([, n]) => n > 0).map(([k, n]) => <li key={k}>Fuera: <b>{EXCLUSION_LABEL[k]?.label ?? k}</b> · {num(n)}</li>)}
                </ul>
              )}
              {preview.samples.map((x) => (
                <div key={x.phone}>
                  <p className="mb-1 text-xs font-bold text-navy">{x.name || 'Sin nombre'} · {x.phone}</p>
                  <Bubble>{x.text}</Bubble>
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>

      <div className="sticky bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-10 space-y-2 rounded-2xl bg-white p-3 shadow-lg ring-2 ring-navy/10 lg:bottom-2">
        <label className="flex items-center gap-2 text-sm font-bold text-ink">
          <input type="checkbox" className="size-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <Power className="size-4" aria-hidden /> Encendida: armar y enviar cada día
        </label>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        {runNow.error && <Notice tone="danger">{runNow.error}</Notice>}
        {ran && <Notice tone="success">{ran}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" busy={save.busy} disabled={!dirty || (enabled && !varsReady)} onClick={() => void save.run()}><Save className="size-4" aria-hidden /> Guardar</Button>
          {s.enabled && !dirty && (
            <Button busy={runNow.busy} onClick={() => ask.ask({ to: 'los clientes que cumplen hoy', what: 'Se arma la campaña de hoy y sale por la cola de Campañas.' }, () => void runNow.run())}><Zap className="size-4" aria-hidden /> Armar la de hoy ahora</Button>
          )}
        </div>
        {enabled && !varsReady && <p className="text-xs font-semibold text-amber-700">Para encenderla, elige la plantilla y completa sus variables.</p>}
      </div>
    </div>
  )
}

/** Una de las dos campañas automáticas: sus ajustes, plantilla, variables y vista previa. */
function AutoCampaign({ kind }: { kind: AutoKind }) {
  const res = useQuery<AutoRes>(ENDPOINT[kind])
  const templatesQ = useQuery<{ templates: TemplateView[]; error?: string }>('campaign-templates')
  const facetsQ = useQuery<ContactsResponse>('campaign-contacts', { page: 1 })
  if (res.loading || templatesQ.loading) return <Loading rows={5} />
  if (res.error && !res.data) return <ErrorState message={res.error.message} onRetry={res.reload} />
  if (!res.data?.settings) return <Notice tone="warning">Falta aplicar en Supabase <b>{SQL_FILE[kind]}</b>.</Notice>
  const all = templatesQ.data?.templates ?? []
  const extras = [...new Set([...(kind === 'rebuy' ? REBUY_EXTRAS : []), ...(facetsQ.data?.facets?.extra ?? []), 'Última experiencia', 'Hotel'])]
  return (
    <>
      {templatesQ.data?.error && <div className="mb-3"><Notice tone="warning">No se pudieron leer las plantillas de Superchat ({templatesQ.data.error}).</Notice></div>}
      <Form key={`${kind}-${res.data.settings.updated_at ?? 'x'}`} kind={kind} data={res.data} templates={all.filter((t) => !t.blocker)} blocked={all.filter((t) => t.blocker)} extras={extras} onSaved={res.reload} />
    </>
  )
}

/** Campañas → Automática: «Venta cruzada» (los que están en Cartagena) y «Recompra» (los que viajaron hace un año). */
export default function AutoCrossSell() {
  const [kind, setKind] = useState<AutoKind>('cross_sell')
  return (
    <div className="space-y-4">
      <Segmented label="Campaña automática" value={kind} onChange={setKind}
        options={[{ id: 'cross_sell', label: 'Venta cruzada', icon: Repeat }, { id: 'rebuy', label: 'Recompra', icon: RotateCcw }]} />
      <AutoCampaign key={kind} kind={kind} />
    </div>
  )
}
