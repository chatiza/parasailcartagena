import { useMemo, useState, type ReactNode } from 'react'
import { CalendarRange, Check, Eye, Send, ShieldCheck, TriangleAlert } from 'lucide-react'
import {
  DATE_SEGMENTS, DATE_SEGMENT_INFO, DEFAULT_PACE, EMPTY_FILTERS, VAR_SOURCE_LABEL, VAR_SOURCES, guessSource, paceLabel, renderTemplate, sanitizePace,
  type CampaignFilters, type Pace, type VarMapping, type VarSource,
} from '../../lib/campaigns'
import { api, ApiFail } from '../api'
import { useAction, useQuery } from '../hooks'
import { num } from '../format'
import { useAdmin } from '../context'
import { Button, ErrorState, Field, Kpi, Loading, Modal, Notice, Select, TextInput, cx } from '../ui'
import { Panel } from '../pages/ads/kit'
import { PacePicker } from './PacePicker'
import { TemplatePicker } from './TemplatePicker'
import { takeCampaignPrefill } from './prefill'
import { EXCLUSION_LABEL, type CampaignSettings, type ContactsResponse, type Overview, type TemplateView, type Usage } from './types'

const FALLBACK_SETTINGS: CampaignSettings = { enabled: false, daily_cap: 300, monthly_cap: 10000, per_minute: 30, from_hour: 9, to_hour: 19, weekdays: [1, 2, 3, 4, 5, 6], min_days_between: 7 }

interface Preview {
  matched: number
  eligible: number
  excluded: Record<string, number>
  samples: { id: string; name: string; phone: string; values: string[]; text: string }[]
  usage: Usage
  settings: { daily_cap: number; monthly_cap: number; enabled: boolean }
  template: { id: string; name: string; category: string }
  estimate: { monthLeft: number; days: number; overMonth: boolean }
}

/** Una etapa numerada del constructor (el número va en una ficha de la marca; con ✓ cuando está lista). */
function Step({ n, title, children, done }: { n: number; title: string; children: ReactNode; done?: boolean }) {
  return (
    <Panel
      title={<span className="flex items-center gap-2"><span aria-hidden className={cx('grid size-7 place-items-center rounded-full font-brand text-sm', done ? 'bg-palm text-navy' : 'bg-navy text-cream')}>{done ? <Check className="size-4" /> : n}</span>{title}</span>}
    >
      {children}
    </Panel>
  )
}

/** Fichas para elegir varios valores (ciudades, tipos, etiquetas…). */
function Chips({ label, options, value, onChange }: { label: string; options: { key: string; label: string; n: number }[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!options.length) return null
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-extrabold text-navy">{label} <span className="font-bold text-navy/60">{value.length ? `· ${value.length} elegidas` : '· todas'}</span></legend>
      <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
        {options.map((o) => {
          const on = value.includes(o.key)
          return (
            <button
              key={o.key}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(o.key)}
              className={cx('inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold ring-1 ring-inset transition', on ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}
            >
              {on && <Check className="size-3.5" aria-hidden />}
              {o.label} <span className={on ? 'text-white/75' : 'text-navy/45'}>{num(o.n)}</span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Burbuja de WhatsApp para la vista previa. */
export function Bubble({ children }: { children: ReactNode }) {
  return <p className="max-w-md whitespace-pre-line rounded-2xl rounded-tl-sm bg-[#dcf8c6] px-3.5 py-2.5 text-sm text-slate-800 shadow-sm">{children}</p>
}

export const sourceOptions = (extras: string[]): { value: VarSource; label: string }[] => [
  ...VAR_SOURCES.map((v) => ({ value: v as VarSource, label: VAR_SOURCE_LABEL[v] })),
  ...extras.map((e) => ({ value: `extra:${e}` as VarSource, label: `Columna «${e}» del archivo` })),
]

/** El constructor: base y filtros → plantilla → variables → vista previa → prueba → envío. */
export default function CampaignBuilder({ overview, onLaunched }: { overview: Overview; onLaunched: () => void }) {
  const { go } = useAdmin()
  const facetsQ = useQuery<ContactsResponse>('campaign-contacts', { page: 1 })
  const templatesQ = useQuery<{ templates: TemplateView[]; error?: string }>('campaign-templates')
  // Desde un grupo de Reservas → Clientes: llega con sus filtros y su nombre.
  const [pre] = useState(takeCampaignPrefill)
  const [filters, setFilters] = useState<CampaignFilters>(() => ({ ...EMPTY_FILTERS, ...(pre?.filters ?? {}) }))
  const [templateId, setTemplateId] = useState('')
  const [mapping, setMapping] = useState<VarMapping[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [testPhone, setTestPhone] = useState('')
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string; reason: string | null } | null>(null)
  const [name, setName] = useState(pre?.name ?? '')
  // Por defecto, repartidos en 2 horas: nunca todos de una.
  const [pace, setPace] = useState<Pace>(DEFAULT_PACE)
  const paceOk = sanitizePace(pace) !== null
  const [confirm, setConfirm] = useState(false)
  const [ack, setAck] = useState(false)

  const facets = facetsQ.data?.facets
  const [byId, setById] = useState<TemplateView[]>([])
  const [idInput, setIdInput] = useState('')
  const templates = useMemo(() => {
    const listed = templatesQ.data?.templates ?? []
    return [...listed, ...byId.filter((t) => !listed.some((l) => l.id === t.id))]
  }, [templatesQ.data, byId])
  const template = templates.find((t) => t.id === templateId) ?? null
  const extras = facets?.extra ?? []
  const set = (f: Partial<CampaignFilters>) => {
    setFilters((cur) => ({ ...cur, ...f }))
    setPreview(null)
  }

  const pickTemplate = (t: TemplateView) => {
    setTemplateId(t.id)
    setPreview(null)
    setTestResult(null)
    setMapping(
      Array.from({ length: t.positions.total }, (_, i) => {
        const position = i + 1
        const display = t.variables.find((v) => v.position === position)?.display_name
        const source = guessSource(display, extras, t.body, position) ?? (position === 1 ? 'first_name' : 'text')
        return { position, source, ...(source === 'text' ? { text: '' } : {}) }
      }),
    )
  }
  const setVar = (position: number, patch: Partial<VarMapping>) => {
    setMapping((cur) => cur.map((m) => (m.position === position ? { ...m, ...patch } : m)))
    setPreview(null)
  }

  const varsReady = !!template && mapping.length === template.positions.total && mapping.every((m) => m.source !== 'text' || (m.text ?? '').trim())
  const body = { filters, template_id: templateId, mapping }

  const runPreview = useAction(async () => setPreview(await api.post<Preview>('campaigns/preview', body)))
  /** Una plantilla por su ID de Superchat (tn_…), por si no aparece en la lista o se acaba de recrear. */
  const findById = useAction(async () => {
    const r = await api.get<{ templates: TemplateView[] }>('campaign-templates', { id: idInput.trim() })
    const t = r.templates[0]
    if (!t) return
    setById((cur) => [...cur.filter((x) => x.id !== t.id), t])
    if (t.blocker) throw new Error(`«${t.name}» no sirve para campañas: ${t.blocker}.`)
    pickTemplate(t)
  })
  const runTest = useAction(async () => {
    const r = await api.post<{ ok: boolean; text: string; reason: string | null }>('campaigns/test', { ...body, phone: testPhone, contact_id: preview?.samples[0]?.id })
    setTestResult(r)
  })
  const launch = useAction(async () => {
    try {
      const r = await api.post<{ id: string; enabled: boolean }>('campaigns', { ...body, name, expected: preview?.eligible, pace })
      onLaunched()
      go('campanas', r.id)
    } catch (e) {
      if (e instanceof ApiFail && e.code === 'campaign_changed') {
        setConfirm(false)
        setPreview(null)
        throw new Error('La lista cambió desde la vista previa (se cargaron contactos o alguien pidió la baja). Calcula la vista previa otra vez.', { cause: e })
      }
      throw e
    }
  })

  if (facetsQ.loading || templatesQ.loading) return <Loading rows={6} />
  if (facetsQ.error) return <ErrorState message={facetsQ.error.message} onRetry={facetsQ.reload} />
  if (facets && facets.total === 0) {
    return (
      <Notice tone="info">
        Todavía no hay contactos. Primero <a className="font-extrabold underline" href="#/admin/campanas/contactos">carga tu Excel o CSV</a> en Contactos.
      </Notice>
    )
  }
  const seg = DATE_SEGMENT_INFO[filters.dates]
  const usable = templates.filter((t) => !t.blocker)
  const blocked = templates.filter((t) => t.blocker)

  return (
    <div className="space-y-4">
      {!overview.settings?.enabled && (
        <Notice tone="warning">El envío está <b>apagado</b> (Ajustes). Puedes armar y lanzar la campaña: quedará en cola y saldrá cuando lo enciendas.</Notice>
      )}
      {pre && (
        <Notice>
          Grupo del directorio de clientes: <b>{pre.group}</b>. Los filtros ya están puestos; revísalos en el paso 1. Los clientes del directorio entran{' '}
          <b>sin autorización registrada</b>: solo saldrán si en <b>Autorización</b> eliges «También quien no tiene el dato», y eso solo si consta que aceptan
          recibir mensajes (por ejemplo, te escribieron por WhatsApp y no pidieron dejar de recibirlos).
        </Notice>
      )}

      <Step n={1} title="Base y segmento" done={filters.dates !== 'all' || filters.imports.length > 0}>
        <div className="space-y-4">
          {facets && facets.imports.length > 0 && (
            <Chips
              label="Cargas (archivos)"
              options={facets.imports.map((i) => ({ key: i.id, label: i.file_name, n: i.n }))}
              value={filters.imports}
              onChange={(imports) => set({ imports })}
            />
          )}
          <fieldset>
            <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-navy"><CalendarRange className="size-3.5" aria-hidden /> Fecha del viaje</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {DATE_SEGMENTS.map((d) => (
                <label key={d} className={cx('flex cursor-pointer items-start gap-2 rounded-2xl border-2 p-2.5 text-sm transition', filters.dates === d ? 'border-navy/40 bg-sea-50' : 'border-slate-200 bg-white')}>
                  <input type="radio" name="dates" className="mt-0.5 size-4" checked={filters.dates === d} onChange={() => set({ dates: d, days: DATE_SEGMENT_INFO[d].defaultDays })} />
                  <b className="text-ink">{DATE_SEGMENT_INFO[d].label}</b>
                </label>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-3">
              {seg.defaultDays > 0 && (
                <Field label="Días">{(id) => <TextInput id={id} type="number" min={0} max={365} value={filters.days} onChange={(e) => set({ days: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })} className="!w-28" />}</Field>
              )}
              {filters.dates === 'range' && (
                <>
                  <Field label="Llegan desde">{(id) => <TextInput id={id} type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || null })} />}</Field>
                  <Field label="Hasta">{(id) => <TextInput id={id} type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || null })} />}</Field>
                </>
              )}
              <p className="pb-2 text-xs font-bold text-navy/65">{seg.help(filters.days)}</p>
            </div>
          </fieldset>
        </div>
      </Step>

      <Step n={2} title="Filtros" done={!!(filters.cities.length || filters.types.length || filters.statuses.length || filters.tags.length)}>
        <div className="space-y-4">
          <Chips label="Ciudad de origen" options={(facets?.cities ?? []).map((c) => ({ key: c.key, label: c.label, n: c.n }))} value={filters.cities} onChange={(cities) => set({ cities })} />
          <Chips label="Tipo de cliente" options={(facets?.types ?? []).map((c) => ({ key: c.label, label: c.label, n: c.n }))} value={filters.types} onChange={(types) => set({ types })} />
          <Chips label="Estado del contacto" options={(facets?.statuses ?? []).map((c) => ({ key: c.label, label: c.label, n: c.n }))} value={filters.statuses} onChange={(statuses) => set({ statuses })} />
          <Chips label="Etiquetas (cualquiera de)" options={(facets?.tags ?? []).map((c) => ({ key: c.label, label: c.label, n: c.n }))} value={filters.tags} onChange={(tags) => set({ tags })} />
          <fieldset className="rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10">
            <legend className="float-left mb-1.5 flex w-full items-center gap-1.5 text-xs font-extrabold text-navy"><ShieldCheck className="size-3.5" aria-hidden /> Autorización de mensajes comerciales</legend>
            <div className="clear-left grid gap-2 sm:grid-cols-2">
              <label className={cx('flex items-start gap-2 rounded-2xl border-2 bg-white p-2.5 text-sm', filters.consent === 'yes' ? 'border-navy/40' : 'border-slate-200')}>
                <input type="radio" name="consent" className="mt-0.5 size-4" checked={filters.consent === 'yes'} onChange={() => set({ consent: 'yes' })} />
                <span><b className="text-ink">Solo quien autorizó</b><span className="block text-xs font-medium text-slate-600">Recomendado: cuida la calidad de la línea y cumple la ley.</span></span>
              </label>
              <label className={cx('flex items-start gap-2 rounded-2xl border-2 bg-white p-2.5 text-sm', filters.consent === 'yes_unknown' ? 'border-amber-400' : 'border-slate-200')}>
                <input type="radio" name="consent" className="mt-0.5 size-4" checked={filters.consent === 'yes_unknown'} onChange={() => set({ consent: 'yes_unknown' })} />
                <span><b className="text-ink">También quien no tiene el dato</b><span className="block text-xs font-medium text-slate-600">Solo si consta su autorización por otro medio. Quien dijo «No» nunca entra.</span></span>
              </label>
            </div>
            <label className="mt-2 flex items-center gap-2 text-sm font-bold text-ink">
              <input type="checkbox" className="size-4" checked={filters.excludeBuyers} onChange={(e) => set({ excludeBuyers: e.target.checked })} />
              No escribirle a quien ya tiene una actividad comprada
            </label>
          </fieldset>
        </div>
      </Step>

      <Step n={3} title="Plantilla de WhatsApp" done={!!template}>
        {templatesQ.data?.error ? (
          <Notice tone="danger">No se pudieron leer las plantillas de Superchat ({templatesQ.data.error}).</Notice>
        ) : !templates.length ? (
          <Notice tone="warning">No hay plantillas de WhatsApp en Superchat.</Notice>
        ) : (
          <TemplatePicker
            usable={usable}
            blocked={blocked}
            selected={template}
            onPick={pickTemplate}
            idForm={
              <>
                <form className="rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10" onSubmit={(e) => { e.preventDefault(); if (idInput.trim()) void findById.run() }}>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="¿No aparece? Usa su ID de Superchat">
                      {(id) => <TextInput id={id} value={idInput} onChange={(e) => setIdInput(e.target.value)} className="font-mono text-xs sm:!w-72" autoComplete="off" placeholder="tn_…" />}
                    </Field>
                    <Button type="submit" busy={findById.busy} disabled={!/^[A-Za-z0-9_-]{3,80}$/.test(idInput.trim())}>Usar este ID</Button>
                  </div>
                  <p className="mt-1 text-xs font-medium text-slate-600">Superchat → Plantillas → la plantilla → su ID (tn_…)</p>
                </form>
                {findById.error && <div className="mt-2"><Notice tone="danger">{findById.error}</Notice></div>}
              </>
            }
          />
        )}
      </Step>

      {template && (
        <Step n={4} title="Variables" done={varsReady}>
          {template.positions.total === 0 ? (
            <p className="text-sm font-bold text-navy/65">Esta plantilla no tiene variables: todos reciben el mismo texto.</p>
          ) : (
            <div className="space-y-3">
              <Bubble>{renderTemplate(template.body, mapping.map((m) => `«${m.position}»`))}</Bubble>
              <ul className="space-y-2">
                {mapping.map((m) => {
                  const isButton = m.position > template.positions.body
                  const display = template.variables.find((v) => v.position === m.position)?.display_name
                  return (
                    <li key={m.position} className="grid items-start gap-2 rounded-2xl bg-cream/50 p-2.5 ring-2 ring-navy/10 sm:grid-cols-[auto_1fr_1fr]">
                      <span className="grid size-9 place-items-center rounded-full bg-navy font-brand text-sm text-cream sm:mt-6" aria-hidden>{m.position}</span>
                      <Field label={`{{${m.position}}}${display ? ` · ${display}` : ''}${isButton ? ' · botón de enlace' : ''}`}>
                        {(id) => (
                          <Select id={id} value={m.source} onChange={(e) => setVar(m.position, { source: e.target.value as VarSource, text: e.target.value === 'text' ? (m.text ?? '') : undefined })}>
                            {sourceOptions(extras).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </Select>
                        )}
                      </Field>
                      {m.source === 'text' ? (
                        <Field label="Texto">{(id) => <TextInput id={id} value={m.text ?? ''} maxLength={200} onChange={(e) => setVar(m.position, { text: e.target.value })} placeholder="El mismo para todos" />}</Field>
                      ) : (
                        <Field label="Si falta el dato" hint="Vacío = ese contacto queda fuera">{(id) => <TextInput id={id} value={m.fallback ?? ''} maxLength={200} onChange={(e) => setVar(m.position, { fallback: e.target.value })} placeholder="Ej.: viajero" />}</Field>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </Step>
      )}

      {template && (
        <Step n={5} title="Vista previa y conteo" done={!!preview}>
          <div className="space-y-3">
            <Button variant="primary" busy={runPreview.busy} disabled={!varsReady} onClick={() => void runPreview.run()}>
              <Eye className="size-4" aria-hidden /> {preview ? 'Volver a calcular' : 'Calcular vista previa'}
            </Button>
            {runPreview.error && <Notice tone="danger">{runPreview.error}</Notice>}
            {preview && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Kpi color="palm" label="Recibirán el mensaje" value={num(preview.eligible)} hint={`de ${num(preview.matched)} que cumplen los filtros`} />
                  <Kpi color="sun" label="Consumo de la cuota" value={num(preview.eligible)} hint={`Quedan ${num(preview.estimate.monthLeft)} de ${num(preview.settings.monthly_cap)} este mes`} />
                  <Kpi color="sea" label="Tiempo estimado" value={`${preview.estimate.days} ${preview.estimate.days === 1 ? 'día' : 'días'}`} hint={`Con el tope de ${num(preview.settings.daily_cap)} al día`} />
                </div>
                {preview.estimate.overMonth && <Notice tone="warning">Supera lo que queda de la cuota del mes: lo que no quepa saldrá el mes siguiente.</Notice>}
                {Object.entries(preview.excluded).some(([, n]) => n > 0) && (
                  <div className="rounded-2xl bg-cream/60 p-3 ring-2 ring-navy/10">
                    <p className="mb-1.5 text-xs font-extrabold text-navy">Quedan fuera</p>
                    <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
                      {Object.entries(preview.excluded).filter(([, n]) => n > 0).map(([k, n]) => (
                        <li key={k} className="flex items-start justify-between gap-2"><span title={EXCLUSION_LABEL[k]?.help} className="text-slate-700">{EXCLUSION_LABEL[k]?.label ?? k}</span><b className="tabular-nums text-navy">{num(n)}</b></li>
                      ))}
                    </ul>
                  </div>
                )}
                {preview.samples.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-extrabold text-navy">Así les llega (primeros {preview.samples.length})</p>
                    <ul className="grid gap-2 lg:grid-cols-2">
                      {preview.samples.map((s) => (
                        <li key={s.id}>
                          <p className="mb-1 text-xs font-extrabold text-navy/65">Para {s.name || 'Sin nombre'} · {s.phone}</p>
                          <Bubble>{s.text}</Bubble>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </Step>
      )}

      {preview && preview.eligible > 0 && (
        <Step n={6} title="Prueba a un número" done={!!testResult?.ok}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Tu WhatsApp">{(id) => <TextInput id={id} inputMode="tel" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="300 123 4567" className="sm:!w-56" />}</Field>
            <Button busy={runTest.busy} disabled={testPhone.replace(/\D/g, '').length < 10} onClick={() => void runTest.run()}><Send className="size-4" aria-hidden /> Enviar prueba</Button>
          </div>
          <p className="mt-1 text-xs font-medium text-slate-600">Llega con los datos del primer contacto de la vista previa.</p>
          {runTest.error && <div className="mt-2"><Notice tone="danger">{runTest.error}</Notice></div>}
          {testResult && <div className="mt-2"><Notice tone={testResult.ok ? 'success' : 'danger'}>{testResult.ok ? 'Superchat aceptó la prueba: revisa tu WhatsApp.' : `Superchat no la envió (${testResult.reason}).`}</Notice></div>}
        </Step>
      )}

      {preview && preview.eligible > 0 && (
        <Step n={7} title="¿Cómo salen los mensajes?" done={paceOk}>
          <PacePicker value={pace} onChange={setPace} total={preview.eligible} settings={overview.settings ?? FALLBACK_SETTINGS} />
        </Step>
      )}

      {preview && preview.eligible > 0 && (
        <Step n={8} title="Confirmar y enviar">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Nombre de la campaña">{(id) => <TextInput id={id} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Ej.: Llegadas de diciembre · Bogotá" className="sm:!w-80" />}</Field>
            <Button variant="primary" disabled={name.trim().length < 2 || !paceOk} onClick={() => { setAck(false); setConfirm(true) }}>
              <Send className="size-4" aria-hidden /> Enviar campaña a {num(preview.eligible)}
            </Button>
          </div>
          {!testResult?.ok && <p className="mt-2 flex items-center gap-1.5 text-xs font-bold text-amber-700"><TriangleAlert className="size-3.5" aria-hidden /> Recomendado: envíate la prueba antes.</p>}
        </Step>
      )}

      {confirm && preview && (
        <Modal title="Confirmar el envío" onClose={() => setConfirm(false)}>
          <div className="space-y-3 text-sm text-slate-700">
            <p>
              Vas a enviar <b>«{template?.name}»</b> a <b>{num(preview.eligible)}</b> contactos: <b>{paceLabel(pace).toLowerCase()}</b>
              {pace.startAt ? <>, desde el <b>{new Date(pace.startAt).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })}</b></> : ', desde ya'}, uno a uno y dentro del
              horario y los topes de Ajustes. Puedes pausarla, cambiar el ritmo o cancelarla; lo que ya salió no se puede retirar.
            </p>
            <label className="flex items-start gap-2 rounded-2xl bg-cream/60 p-3 font-bold text-ink ring-2 ring-navy/10">
              <input type="checkbox" className="mt-0.5 size-4" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              Confirmo que estos contactos autorizaron recibir mensajes de Parasail Cartagena y que la categoría de la plantilla corresponde al mensaje.
            </label>
            {launch.error && <Notice tone="danger">{launch.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={() => setConfirm(false)}>Volver</Button>
              <Button variant="primary" busy={launch.busy} disabled={!ack} onClick={() => void launch.run()}><Send className="size-4" aria-hidden /> Sí, enviar</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
