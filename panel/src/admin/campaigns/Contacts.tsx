import { useRef, useState } from 'react'
import { Ban, CircleHelp, FileSpreadsheet, ShieldCheck, Trash2, Upload, UserX, Users } from 'lucide-react'
import { autoMap, buildContacts, CONTACT_FIELDS, FIELD_INFO, parseTags, type ColumnTarget, type ImportContact, type ImportIssues } from '../../lib/campaigns'
import { readSpreadsheet, type Sheet } from '../../lib/spreadsheet'
import { api } from '../api'
import { useAction, useDebounced, usePage, useQuery } from '../hooks'
import { day, num, stamp, todayIso } from '../format'
import { Badge, Button, ErrorState, Field, Kpi, Loading, Modal, Notice, Pagination, SearchInput, Select, TextInput, cx } from '../ui'
import { Panel, THEAD, TROW } from '../pages/ads/kit'
import { prettyPhone } from '../pages/AlertRecipients'
import type { ContactsResponse } from './types'

const CONSENT_INFO = {
  yes: { label: 'Autorizó', tone: 'success' as const },
  no: { label: 'No autorizó', tone: 'danger' as const },
  unknown: { label: 'Sin dato', tone: 'neutral' as const },
}

/** Tamaño de cada lote que viaja al servidor (el panel acepta cuerpos de hasta 64 KB). */
const CHUNK = 150

interface Loaded {
  file: string
  sheet: Sheet
  mapping: ColumnTarget[]
}

/** Paso 1 de la carga: elegir el archivo, ver cómo se leyeron las columnas, corregirlas, revisar el resultado y cargar. */
function Uploader({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [tags, setTags] = useState('')
  const [consent, setConsent] = useState<'unknown' | 'yes'>('unknown')
  const [source, setSource] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number } | null>(null)

  const open = async (file: File | undefined) => {
    if (!file) return
    setReadError(null)
    setResult(null)
    try {
      const sheet = await readSpreadsheet(file)
      if (!sheet.headers.length || !sheet.rows.length) throw new Error('El archivo no tiene filas con datos (la primera fila deben ser los encabezados).')
      setLoaded({ file: file.name, sheet, mapping: autoMap(sheet.headers) })
    } catch (e) {
      setLoaded(null)
      setReadError(e instanceof Error ? e.message : 'No se pudo leer el archivo.')
    }
  }

  const built: { contacts: ImportContact[]; issues: ImportIssues } | null = loaded ? buildContacts(loaded.sheet.headers, loaded.sheet.rows, loaded.mapping, todayIso()) : null
  const hasPhone = !!loaded?.mapping.includes('phone')

  const upload = useAction(async () => {
    if (!loaded || !built) return
    const list = built.contacts
    const skipped = built.issues.invalidPhone + built.issues.duplicates
    const mapping = Object.fromEntries(loaded.sheet.headers.map((h, i) => [h || `Columna ${i + 1}`, loaded.mapping[i]]))
    let importId: string | null = null
    let created = 0
    let updated = 0
    setProgress({ done: 0, total: list.length })
    for (let i = 0; i < list.length; i += CHUNK) {
      const rows = list.slice(i, i + CHUNK)
      const r: { import_id: string; created: number; updated: number } = await api.post('campaign-contacts/import', {
        ...(importId ? { import_id: importId } : { file_name: loaded.file, mapping, rows_total: loaded.sheet.rows.length, skipped, summary: { ...built.issues, invalidSamples: undefined }, tags: parseTags(tags), consent, consent_source: consent === 'yes' ? source : '' }),
        rows,
      })
      importId = r.import_id
      created += r.created
      updated += r.updated
      setProgress({ done: Math.min(i + CHUNK, list.length), total: list.length })
    }
    setResult({ created, updated, skipped })
    setLoaded(null)
    setProgress(null)
    onDone()
  })

  return (
    <Panel title="Cargar contactos" icon={Upload}>
      <div className="space-y-3">
        {/* Zona para soltar el archivo: compacta (ícono, qué se espera y el botón en una fila desde tableta). */}
        <div
          className="flex flex-col items-center gap-3 rounded-3xl border-[3px] border-dashed border-navy/25 bg-cream/50 px-4 py-5 text-center sm:flex-row sm:text-left"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void open(e.dataTransfer.files[0])
          }}
        >
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white ring-2 ring-navy/10"><FileSpreadsheet className="size-6 text-crab-strong" /></span>
          <div className="min-w-0 flex-1">
            <p className="font-brand text-lg leading-tight text-navy">Excel (.xlsx) o CSV</p>
            <p className="mt-0.5 text-xs font-bold text-navy/65">La primera fila son los encabezados: nombre, WhatsApp, ciudad de origen, llegada a Cartagena, salida, tipo de cliente, estado, observaciones… Las columnas se reconocen solas. También puedes soltar el archivo aquí.</p>
          </div>
          <input ref={input} type="file" accept=".xlsx,.csv,.txt" className="sr-only" aria-label="Archivo de contactos" onChange={(e) => void open(e.target.files?.[0] ?? undefined)} />
          <Button variant="primary" onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden /> Elegir archivo</Button>
        </div>
        {readError && <Notice tone="danger">{readError}</Notice>}
        {result && <Notice tone="success">Listo: {num(result.created)} contactos nuevos y {num(result.updated)} actualizados{result.skipped ? ` (${num(result.skipped)} filas no entraron)` : ''}.</Notice>}

        {loaded && built && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-navy">
              <b>{loaded.file}</b> · {num(loaded.sheet.rows.length)} filas. Revisa a qué campo va cada columna:
            </p>
            <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10">
              <table className="w-full text-sm">
                <thead>
                  <tr className={cx(THEAD, 'text-left')}>
                    <th scope="col" className="px-3 py-2">Columna del archivo</th>
                    <th scope="col" className="px-3 py-2">Ejemplo</th>
                    <th scope="col" className="px-3 py-2">Va a</th>
                  </tr>
                </thead>
                <tbody>
                  {loaded.sheet.headers.map((h, i) => (
                    <tr key={i} className={TROW}>
                      <td className="px-3 py-2 font-extrabold text-navy">{h || `Columna ${i + 1}`}</td>
                      <td className="max-w-48 truncate px-3 py-2 text-xs text-slate-600">{loaded.sheet.rows.find((r) => r[i])?.[i] ?? '—'}</td>
                      <td className="px-3 py-2">
                        <Select
                          aria-label={`Campo de la columna ${h || i + 1}`}
                          value={loaded.mapping[i]}
                          onChange={(e) => {
                            const target = e.target.value as ColumnTarget
                            // Un campo va a una sola columna: si ya estaba en otra, esa pasa a «extra».
                            const mapping = loaded.mapping.map((m, j) => (j === i ? target : m === target && target !== 'extra' && target !== 'ignore' ? 'extra' : m))
                            setLoaded({ ...loaded, mapping })
                          }}
                        >
                          {CONTACT_FIELDS.map((f) => <option key={f} value={f}>{FIELD_INFO[f].label}</option>)}
                          <option value="extra">Guardar como columna extra (sirve de variable)</option>
                          <option value="ignore">No cargar</option>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!hasPhone && <Notice tone="danger">Falta la columna del número de WhatsApp: elige cuál es.</Notice>}

            {hasPhone && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ['Listos para cargar', built.contacts.length, 'bg-palm'],
                  ['Número inválido', built.issues.invalidPhone, 'bg-white ring-2 ring-navy/10'],
                  ['Repetidos', built.issues.duplicates, 'bg-white ring-2 ring-navy/10'],
                  ['Sin nombre', built.issues.noName, 'bg-white ring-2 ring-navy/10'],
                  ['Fechas ilegibles', built.issues.badDates, 'bg-white ring-2 ring-navy/10'],
                  ['Dijeron «No»', built.issues.consentNo, 'bg-white ring-2 ring-navy/10'],
                ].map(([label, n, cls]) => (
                  <div key={label as string} className={cx('rounded-2xl p-2.5 text-navy', cls as string)}>
                    <p className="text-[11px] font-extrabold uppercase tracking-wide text-navy/65">{label}</p>
                    <p className="font-brand text-xl tabular-nums">{num(n as number)}</p>
                  </div>
                ))}
              </div>
            )}
            {built.issues.invalidSamples.length > 0 && (
              <p className="text-xs font-bold text-amber-700">Números que no sirven: {built.issues.invalidSamples.map((s) => `fila ${s.row} (${s.value})`).join(' · ')}</p>
            )}
            {built.issues.usNumbers > 0 && <p className="text-xs font-bold text-amber-700">{num(built.issues.usNumbers)} números de EE. UU. (+1): se guardan, pero Meta no les entrega marketing.</p>}

            <div className="grid gap-3 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10 sm:grid-cols-2">
              <Field label="Etiquetas para toda la carga (opcional)" hint="Separadas por coma: feria-2026, interesados">
                {(id) => <TextInput id={id} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="feria-2026" />}
              </Field>
              <fieldset>
                <legend className="mb-1 text-xs font-extrabold text-navy">Autorización de mensajes comerciales</legend>
                <label className="flex items-center gap-2 text-sm font-bold text-ink"><input type="radio" name="consent-import" className="size-4" checked={consent === 'unknown'} onChange={() => setConsent('unknown')} /> Según la columna del archivo (o sin dato)</label>
                <label className="mt-1 flex items-center gap-2 text-sm font-bold text-ink"><input type="radio" name="consent-import" className="size-4" checked={consent === 'yes'} onChange={() => setConsent('yes')} /> Todos autorizaron</label>
                {consent === 'yes' && (
                  <TextInput aria-label="Dónde autorizaron" className="mt-2" value={source} onChange={(e) => setSource(e.target.value)} maxLength={120} placeholder="¿Dónde? Ej.: formulario de la feria, casilla en la reserva" />
                )}
              </fieldset>
            </div>
            {progress && (
              <div className="h-3 overflow-hidden rounded-full bg-navy/10" role="progressbar" aria-label="Cargando contactos" aria-valuenow={progress.done} aria-valuemin={0} aria-valuemax={progress.total}>
                <div className="h-full rounded-full bg-palm transition-all" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} />
              </div>
            )}
            {upload.error && <Notice tone="danger">{upload.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={() => setLoaded(null)}>Descartar</Button>
              <Button variant="primary" busy={upload.busy} disabled={!hasPhone || !built.contacts.length || (consent === 'yes' && source.trim().length < 3)} onClick={() => void upload.run()}>
                <Upload className="size-4" aria-hidden /> Cargar {num(built.contacts.length)} contactos
              </Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  )
}

function OptoutModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const save = useAction(async () => {
    await api.post('campaign-optouts', { phone, note })
    onDone()
    onClose()
  })
  return (
    <Modal title="Agregar a «no contactar»" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <Field label="WhatsApp">{(id) => <TextInput id={id} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="300 123 4567" />}</Field>
        <Field label="Nota (opcional)">{(id) => <TextInput id={id} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Pidió la baja por llamada" />}</Field>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={save.busy}>Agregar</Button></div>
      </form>
    </Modal>
  )
}

/** Comunicación → Campañas → Contactos: carga, la base con búsqueda, las cargas y la lista de «no contactar». */
export default function CampaignContacts() {
  const [q, setQ] = useState('')
  const [consent, setConsent] = useState('')
  const [imp, setImp] = useState('')
  const search = useDebounced(q)
  const [page, setPage] = usePage(`${search}|${consent}|${imp}`)
  const list = useQuery<ContactsResponse>('campaign-contacts', { q: search, consent, import: imp, page })
  const optouts = useQuery<{ rows: { phone: string; source: string; note: string; created_at: string }[] }>('campaign-optouts')
  const [addOptout, setAddOptout] = useState(false)
  const [removeImport, setRemoveImport] = useState<{ id: string; file_name: string; n: number } | null>(null)
  const reloadAll = () => {
    list.reload()
    optouts.reload()
  }
  const del = useAction(async (path: string) => {
    await api.post(path)
    setRemoveImport(null)
    reloadAll()
  })
  const f = list.data?.facets

  return (
    <div className="space-y-4">
      <Uploader onDone={reloadAll} />

      {f && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Kpi color="navy" icon={Users} label="En la base" value={num(f.total)} />
          <Kpi color="palm" icon={ShieldCheck} label="Autorizaron" value={num(f.consent.yes ?? 0)} />
          <Kpi color="sun" icon={CircleHelp} label="Sin dato" value={num(f.consent.unknown ?? 0)} />
          <Kpi color="rose" icon={Ban} label="No contactar" value={num(f.optouts)} />
        </div>
      )}

      <Panel title="La base" icon={Users} pad={false}>
        <div className="grid gap-2 border-b-2 border-navy/5 p-3 sm:grid-cols-[2fr_1fr_1fr]">
          <SearchInput label="Buscar por nombre, número o ciudad" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre, número o ciudad…" className="min-w-0" />
          <Select aria-label="Autorización" value={consent} onChange={(e) => setConsent(e.target.value)}>
            <option value="">Toda autorización</option>
            <option value="yes">Autorizaron</option>
            <option value="unknown">Sin dato</option>
            <option value="no">No autorizaron</option>
          </Select>
          <Select aria-label="Carga" value={imp} onChange={(e) => setImp(e.target.value)}>
            <option value="">Todas las cargas</option>
            {f?.imports.map((i) => <option key={i.id} value={i.id}>{i.file_name} ({num(i.n)})</option>)}
          </Select>
        </div>
        {list.loading && !list.data ? <Loading rows={4} /> : list.error && !list.data ? <ErrorState message={list.error.message} onRetry={list.reload} /> : list.data && list.data.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm font-bold text-navy/60">{f?.total ? 'Nadie con esos filtros.' : 'Todavía no hay contactos: carga tu primer archivo arriba.'}</p>
        ) : list.data ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className={cx(THEAD, 'text-left')}>
                    <th scope="col" className="px-3 py-2">Contacto</th>
                    <th scope="col" className="px-3 py-2">Origen</th>
                    <th scope="col" className="hidden px-3 py-2 md:table-cell">Llegada · salida</th>
                    <th scope="col" className="hidden px-3 py-2 lg:table-cell">Tipo · estado</th>
                    <th scope="col" className="px-3 py-2">Autorización</th>
                    <th scope="col" className="px-3 py-2"><span className="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.rows.map((c) => (
                    <tr key={c.id} className={TROW}>
                      <td className="px-3 py-2">
                        <p className="font-extrabold text-navy">{c.name || 'Sin nombre'}</p>
                        <p className="whitespace-nowrap text-xs font-medium tabular-nums text-slate-600">{prettyPhone(c.phone)}</p>
                        {c.tags.length > 0 && <p className="mt-0.5 flex flex-wrap gap-1">{c.tags.map((t) => <Badge key={t}>{t}</Badge>)}</p>}
                      </td>
                      <td className="px-3 py-2 text-xs">{c.city || '—'}</td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-xs md:table-cell">{c.arrival_date ? day(c.arrival_date, false) : '—'} · {c.departure_date ? day(c.departure_date, false) : '—'}</td>
                      <td className="hidden px-3 py-2 text-xs lg:table-cell">{[c.client_type, c.contact_status].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="px-3 py-2">
                        {c.opted_out ? <Badge tone="danger">No contactar</Badge> : <Badge tone={CONSENT_INFO[c.consent].tone}>{CONSENT_INFO[c.consent].label}</Badge>}
                        {c.last_campaign_at && <p className="mt-0.5 text-xs font-medium text-slate-600">Última campaña {stamp(c.last_campaign_at)}</p>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button type="button" disabled={del.busy} onClick={() => { if (window.confirm(`¿Eliminar a ${c.name || prettyPhone(c.phone)} de la base de campañas?`)) void del.run(`campaign-contacts/${c.id}/delete`) }} aria-label={`Eliminar a ${c.name || c.phone}`} className="grid size-9 place-items-center rounded-full text-rose-700 transition hover:bg-rose-50 disabled:opacity-50">
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} size={list.data.size} total={list.data.total} onPage={setPage} />
          </>
        ) : null}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Cargas" icon={FileSpreadsheet}>
          {f?.imports.length ? (
            <ul className="divide-y-2 divide-navy/5">
              {f.imports.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <b className="block truncate text-navy">{i.file_name}</b>
                    <span className="text-xs font-medium text-slate-600">{stamp(i.created_at)} · {num(i.n)} contactos</span>
                  </span>
                  <button type="button" onClick={() => setRemoveImport(i)} aria-label={`Eliminar los contactos de ${i.file_name}`} className="grid size-9 place-items-center rounded-full text-rose-700 transition hover:bg-rose-50">
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm font-bold text-navy/60">Sin cargas todavía.</p>}
        </Panel>
        <Panel title="No contactar" icon={Ban} action={<Button small onClick={() => setAddOptout(true)}><UserX className="size-4" aria-hidden /> Agregar</Button>}>
          <p className="mb-2 text-xs font-bold text-navy/65">Quien responde «BAJA», «STOP» o «no me escriban», quien venía con «No» en un archivo y quien agregues aquí. Nunca recibe campañas.</p>
          {optouts.data?.rows.length ? (
            <ul className="max-h-72 divide-y-2 divide-navy/5 overflow-y-auto">
              {optouts.data.rows.map((o) => (
                <li key={o.phone} className="py-1.5 text-sm">
                  <b className="tabular-nums text-navy">{prettyPhone(o.phone)}</b>{' '}
                  <Badge tone={o.source === 'reply' ? 'warning' : 'neutral'}>{o.source === 'reply' ? 'Respondió' : o.source === 'import' ? 'Archivo' : 'Panel'}</Badge>
                  {o.note && <span className="block text-xs font-medium text-slate-600">{o.note}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm font-bold text-navy/60">Nadie por ahora.</p>}
        </Panel>
      </div>

      {addOptout && <OptoutModal onClose={() => setAddOptout(false)} onDone={reloadAll} />}
      {removeImport && (
        <Modal title="Eliminar una carga" onClose={() => setRemoveImport(null)}>
          <div className="space-y-3 text-sm text-slate-700">
            <p>Se eliminan los <b>{num(removeImport.n)}</b> contactos que entraron (o se actualizaron por última vez) con <b>{removeImport.file_name}</b>. La lista de «no contactar» no cambia y las campañas ya enviadas conservan su historial.</p>
            {del.error && <Notice tone="danger">{del.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={() => setRemoveImport(null)}>Cancelar</Button><Button variant="danger" busy={del.busy} onClick={() => void del.run(`campaign-imports/${removeImport.id}/delete`)}><Trash2 className="size-4" aria-hidden /> Eliminar</Button></div>
          </div>
        </Modal>
      )}
    </div>
  )
}
