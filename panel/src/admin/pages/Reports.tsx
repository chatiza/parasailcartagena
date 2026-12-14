import { useState } from 'react'
import { Download } from 'lucide-react'
import { api } from '../api'
import { useAdmin } from '../context'
import { useQuery } from '../hooks'
import { EXPERIENCES } from '../labels'
import { day, money, num } from '../format'
import { useProviders } from '../Actions'
import { Card, Empty, ErrorState, FilterBar, LINK_BTN, Loading, PageTitle, Segmented, Select, cx } from '../ui'
import { THEAD, TROW } from './ads/kit'
import { ActivityCard, type Activity } from '../ActivityReport'

const ACTIVITY = new Set(['vendido_realizado', 'cancelaciones_motivo', 'traslados_saldo'])

const REPORTS: [string, string][] = [
  ['reservas_dia', 'Reservas por día'],
  ['reservas_semana', 'Reservas por semana'],
  ['reservas_mes', 'Reservas por mes'],
  ['ventas_experiencia', 'Ventas por experiencia'],
  ['ventas_proveedor', 'Ventas por proveedor'],
  ['reservas_estado', 'Reservas por estado'],
  ['asistencia', 'Asistencia e inasistencia'],
  ['saldos_pendientes', 'Saldos pendientes'],
  ['pagos_recibidos', 'Pagos recibidos'],
  ['comisiones_por_liquidar', 'Comisiones por liquidar'],
  ['cancelaciones_reprogramaciones', 'Cancelaciones y reprogramaciones'],
  // Vendido vs. realizado (día a día), no realizadas por motivo y traslados de saldo entre actividades.
  ['vendido_realizado', 'Vendido vs. realizado (por día)'],
  ['cancelaciones_motivo', 'No realizadas por motivo'],
  ['traslados_saldo', 'Traslados de saldo'],
  ['cierres', 'Cierres mensuales'],
]

const cell = (k: string, v: unknown): string => {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'number') return k.includes('(COP)') ? money(v) : num(v)
  // Una fecha suelta («2026-11-03») se lee mejor como «mar, 3 nov 2026».
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return day(v)
  return String(v)
}

export default function Reports() {
  const { period } = useAdmin()
  const providers = useProviders()
  const [report, setReport] = useState(REPORTS[0]![0])
  const [experience, setExperience] = useState('')
  const [provider, setProvider] = useState('')
  const params = { report, from: period.from, to: period.to, basis: period.basis, experience: experience || undefined, provider: provider || undefined }
  const res = useQuery<{ rows: Record<string, unknown>[] }>('report', params)
  // En los reportes de actividad, el resumen del periodo va arriba de la tabla (mismas cifras que el cierre del mes).
  const summary = useQuery<{ ok: true; result: Activity }>(ACTIVITY.has(report) ? 'activity-report' : null, { from: period.from, to: period.to })
  const cols = res.data?.rows[0] ? Object.keys(res.data.rows[0]) : []
  // Las columnas de cifras van a la derecha, como en el resto del panel.
  const numeric = new Set(cols.filter((c) => res.data!.rows.some((r) => typeof r[c] === 'number')))
  return (
    <>
      <PageTitle title="Reportes" sub="Del periodo elegido arriba; la exportación usa estos mismos filtros" actions={<a href={api.exportUrl(params)} className={LINK_BTN}><Download className="size-4" aria-hidden /> Exportar</a>} />
      {/* Todos los reportes a la vista (antes escondidos en una lista): un toque y se ve. En el celular, doce opciones serían diez
          renglones de botones: allí se elige en una lista. */}
      <FilterBar label="Reporte y filtros">
        <Select aria-label="Reporte" className="sm:hidden" value={report} onChange={(e) => setReport(e.target.value)}>{REPORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select>
        <Segmented label="Reporte" className="hidden sm:flex" value={report} onChange={setReport} options={REPORTS.map(([id, label]) => ({ id, label }))} />
        <div className="grid w-full gap-2 sm:grid-cols-2">
          <Select aria-label="Experiencia" value={experience} onChange={(e) => setExperience(e.target.value)}><option value="">Todas las experiencias</option>{Object.entries(EXPERIENCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Select aria-label="Proveedor" value={provider} onChange={(e) => setProvider(e.target.value)}><option value="">Todos los proveedores</option>{providers.data?.rows.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        </div>
      </FilterBar>
      {ACTIVITY.has(report) && summary.data && <div className="mb-4"><ActivityCard a={summary.data.result} title="Resumen del periodo" /></div>}
      <Card pad={false} title={REPORTS.find(([k]) => k === report)?.[1]}>
        {res.loading && <Loading rows={5} />}
        {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
        {res.data && res.data.rows.length === 0 && <Empty title="Sin datos en este periodo" />}
        {res.data && res.data.rows.length > 0 && (
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className={cx('sticky top-0 text-left', THEAD, 'bg-cream')}><tr>{cols.map((c) => <th key={c} scope="col" className={cx('whitespace-nowrap px-3 py-2', numeric.has(c) && 'text-right')}>{c}</th>)}</tr></thead>
              <tbody>{res.data.rows.slice(0, 500).map((r, i) => <tr key={i} className={TROW}>{cols.map((c) => <td key={c} className={cx('whitespace-nowrap px-3 py-2 tabular-nums', numeric.has(c) && 'text-right')}>{cell(c, r[c])}</td>)}</tr>)}</tbody>
            </table>
            {res.data.rows.length > 500 && <p className="p-3 text-xs font-medium text-slate-600">Se muestran 500 de {num(res.data.rows.length)} filas. Exporta para verlas todas.</p>}
          </div>
        )}
      </Card>
    </>
  )
}
