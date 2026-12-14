import { useState } from 'react'
import { ArrowRight, CheckCircle2, Clock, FileText, ListChecks, Plus, XCircle } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { useAction, usePage, useQuery } from '../hooks'
import { APPROVAL, CHANGE_KINDS, EXPERIENCES } from '../labels'
import { day, stamp } from '../format'
import { BookingPicker, ChangeModal, ReasonModal } from '../Actions'
import { changeTimeText } from '../rescheduleMessage'
import { Button, Card, Empty, ErrorState, FilterBar, Loading, Modal, Notice, PageTitle, Pagination, RefreshButton, Segmented, StatusBadge, cx } from '../ui'

interface Row {
  id: string; booking_id: string; kind: string; reason: string; reported_at: string; original_date: string | null; new_date: string | null; original_slot_id?: string | null; new_slot_id?: string | null; original_start_time?: string | null; new_start_time?: string | null; new_experience_id: string | null
  evidence?: string | null; approval_status: string; decided_at: string | null; admin_comment: string | null; holder_name: string; experience_id: string; booking_date: string; reported_by_name?: string | null
}

export default function Changes() {
  const { me } = useAdmin()
  const isAdmin = me.role === 'admin'
  type St = '' | 'pending' | 'approved' | 'rejected' | 'not_required'
  const [status, setStatus] = useState<St>(isAdmin ? 'pending' : '')
  const pendingQ = useQuery<Page<Row>>('changes', { status: 'pending', size: 1 }, { refreshMs: 30_000 })
  const [page, setPage] = usePage(status)
  const res = useQuery<Page<Row>>('changes', { status: status || undefined, page, size: 20 }, { refreshMs: 30_000 })
  const decide = useAction(async (id: string, approve: boolean, comment?: string) => {
    await api.rpc('decide_change', { p_id: id, p_approve: approve, ...(comment ? { p_comment: comment } : {}) })
    res.reload()
    pendingQ.reload()
  })
  const [reject, setReject] = useState<string | null>(null)
  const [picker, setPicker] = useState(false)
  const [target, setTarget] = useState<{ id: string; holder_name: string; experience_id: string; slot_id?: string } | null>(null)
  const rows = res.data?.rows ?? []

  return (
    <>
      <PageTitle
        title="Novedades"
        sub={isAdmin ? 'Cambios, cancelaciones e incidencias. Las comerciales piden tu aprobación.' : 'El estado de tus solicitudes.'}
        actions={<><RefreshButton onClick={res.reload} busy={res.refreshing} /><Button small variant="primary" onClick={() => setPicker(true)}><Plus className="size-4" aria-hidden /> Nueva novedad</Button></>}
      />
      <FilterBar>
        <Segmented
          label="Estado de la novedad"
          value={status}
          onChange={setStatus}
          options={[
            { id: 'pending', label: 'Pendientes', icon: Clock, count: pendingQ.data?.total },
            { id: 'approved', label: 'Aprobadas', icon: CheckCircle2 },
            { id: 'rejected', label: 'Rechazadas', icon: XCircle },
            { id: 'not_required', label: 'Registradas', icon: FileText },
            { id: '', label: 'Todas', icon: ListChecks },
          ]}
        />
      </FilterBar>
      {decide.error && <div className="mb-3"><Notice tone="danger">{decide.error}</Notice></div>}
      {(res.loading || (res.error && !res.data) || (res.data && rows.length === 0)) && (
        <Card pad={false}>
          {res.loading && <Loading rows={4} />}
          {res.error && !res.data && <ErrorState message={res.error.message} onRetry={res.reload} />}
          {res.data && rows.length === 0 && <Empty title={status === 'pending' ? 'No hay novedades por aprobar' : 'No hay novedades'} />}
        </Card>
      )}
      {/* Cada novedad es una tarjeta; en pantallas anchas van de a dos para usar todo el ancho. */}
      {rows.length > 0 && (
        <ul className={cx('grid items-start gap-3', rows.length > 1 && 'xl:grid-cols-2')}>
          {rows.map((r) => (
            <li key={r.id} className={cx('space-y-2 rounded-[1.5rem] border-l-[6px] bg-white p-4 shadow-card ring-2 ring-navy/10', r.approval_status === 'pending' ? 'border-l-sand' : r.approval_status === 'approved' ? 'border-l-palm' : r.approval_status === 'rejected' ? 'border-l-crab' : 'border-l-lagoon')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-brand text-lg leading-tight text-navy">{CHANGE_KINDS[r.kind] ?? r.kind}</p>
                  <p className="text-sm font-semibold text-slate-600"><b className="text-navy">{r.holder_name}</b> · {EXPERIENCES[r.experience_id]} · {day(r.booking_date)}</p>
                </div>
                <span className="shrink-0"><StatusBadge dict={APPROVAL} value={r.approval_status} /></span>
              </div>
              <p className="rounded-2xl bg-cream/60 px-3 py-2 text-sm text-slate-800">{r.reason}</p>
              {(r.new_date || r.new_experience_id || changeTimeText(r, r.experience_id)) && (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-700">
                  {r.new_date && <span className="inline-flex items-center gap-1.5">Fecha: {day(r.original_date)} <ArrowRight className="size-3.5 text-navy/50" aria-label="pasa a" /> <b className="rounded-full bg-lagoon/30 px-2 text-navy">{day(r.new_date)}</b></span>}
                  {changeTimeText(r, r.experience_id) && <span className="whitespace-nowrap">{r.new_date ? '· ' : ''}Horario: <b>{changeTimeText(r, r.experience_id)}</b></span>}
                  {r.new_experience_id && <> Experiencia → <b>{EXPERIENCES[r.new_experience_id]}</b></>}
                </p>
              )}
              {r.evidence && <p className="text-xs text-slate-600">Evidencia: {r.evidence}</p>}
              <p className="text-xs text-slate-600">Reportada {stamp(r.reported_at)}{r.reported_by_name ? ` por ${r.reported_by_name}` : ''}{r.decided_at ? ` · resuelta ${stamp(r.decided_at)}` : ''}{r.admin_comment ? ` · «${r.admin_comment}»` : ''}</p>
              {isAdmin && r.approval_status === 'pending' && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button small variant="primary" busy={decide.busy} onClick={() => void decide.run(r.id, true)}><CheckCircle2 className="size-4" aria-hidden /> Aprobar</Button>
                  <Button small onClick={() => setReject(r.id)}><XCircle className="size-4" aria-hidden /> Rechazar</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {res.data && res.data.total > res.data.size && <Card pad={false} className="mt-3"><Pagination page={res.data.page} size={res.data.size} total={res.data.total} onPage={setPage} /></Card>}
      {reject && <ReasonModal title="Rechazar novedad" label="Comentario" confirm="Rechazar" danger onClose={() => setReject(null)} onSubmit={(c) => decide.run(reject, false, c)} />}
      {picker && !target && <Modal title="¿De qué reserva?" onClose={() => setPicker(false)}><BookingPicker ops onPick={(b) => setTarget(b)} /></Modal>}
      {target && <ChangeModal bookingId={target.id} name={target.holder_name} currentExperience={target.experience_id} slotId={target.slot_id} role={me.role} onClose={() => { setTarget(null); setPicker(false) }} onDone={res.reload} />}
    </>
  )
}
