import { CANCEL_CATEGORY_SHORT, EXPERIENCES, expLabel } from './labels'
import { day, money, num } from './format'
import { Card, Kpi, Notice, cx } from './ui'
import { THEAD, TROW } from './pages/ads/kit'

/**
 * «¿Cuánto vendimos y cuánto se realizó?» (activity_report, migración 20270220000000). Lo usan el cierre del mes y Reportes.
 *  · Vendido: por la fecha de la venta, con el valor original (un traslado no lo cuenta dos veces).
 *  · Realizado / no realizado / por realizar: por la fecha de la actividad.
 *  · Traslados: por la fecha del traslado. No son recaudo ni venta.
 */
export interface ActivityTotals {
  sold_n: number; sold_cop: number; sold_pax: number; activities_n: number
  realized_n: number; realized_cop: number; realized_pax: number; upcoming_n: number; upcoming_cop: number; no_show_n: number; no_show_cop: number
  not_realized_n: number; not_realized_cop: number; not_realized_pax: number; not_realized_paid_cop: number; not_realized_transferred_cop: number
  not_realized_refunded_cop: number; not_realized_retained_cop: number
  transfers_n: number; transferred_cop: number; transferred_add_value_cop: number; transferred_pay_balance_cop: number; transfer_receivers_n: number; transfers_voided_n: number
}
export interface Activity {
  from: string; to: string; totals: ActivityTotals
  by_category: { category: string; n: number; pax: number; value_cop: number; transferred_cop: number; refunded_cop: number; retained_cop: number }[]
  by_operator: { operator: string; n: number; value_cop: number; weather_n: number; operator_n: number; client_n: number; logistics_n: number; other_n: number }[]
  cancellations: { booking_id: string; holder_name: string; experience: string; plan_name: string | null; activity_date: string; sale_date: string; pax: number; value_cop: number; category: string; reason: string | null; operator: string; advisor_name: string | null; paid_cop: number; transferred_cop: number; refunded_cop: number; retained_cop: number }[]
  transfers: { id: string; day: string; amount_cop: number; mode: 'add_value' | 'pay_balance'; reason: string; voided: boolean; void_reason: string | null; by: string | null; from_holder: string; from_experience: string; from_plan: string | null; from_date: string; from_value_cop: number; from_category: string | null; to_experience: string; to_plan: string | null; to_date: string; to_value_before_cop: number; to_value_after_cop: number; to_applied_cop: number }[]
}

const cat = (c: string | null) => CANCEL_CATEGORY_SHORT[c ?? 'uncategorized'] ?? c ?? '—'

export function ActivityCard({ a, title = 'Vendido, realizado y no realizado' }: { a: Activity; title?: string }) {
  const t = a.totals
  return (
    <Card title={title}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 [&>div>*]:h-full">
          <Kpi label="Vendido" value={money(t.sold_cop)} hint={`${num(t.sold_n)} actividades · ${num(t.sold_pax)} pers. (por fecha de venta, incluye las que luego no se hicieron)`} />
          <Kpi label="Realizado" color="white" value={money(t.realized_cop)} hint={`${num(t.realized_n)} actividades · ${num(t.realized_pax)} pers.${t.upcoming_n ? ` · por realizar ${num(t.upcoming_n)} (${money(t.upcoming_cop)})` : ''}${t.no_show_n ? ` · no asistieron ${num(t.no_show_n)}` : ''}`} />
          <Kpi label="No realizadas" color={t.not_realized_n > 0 ? 'sun' : 'white'} value={money(t.not_realized_cop)} hint={`${num(t.not_realized_n)} actividades · ${num(t.not_realized_pax)} pers.`} />
          <Kpi label="Trasladado entre actividades" color="white" value={money(t.transferred_cop)} hint={`${num(t.transfers_n)} traslados a ${num(t.transfer_receivers_n)} actividades${t.transfers_voided_n ? ` · ${num(t.transfers_voided_n)} anulados` : ''} · no es recaudo nuevo`} />
        </div>

        {t.not_realized_n > 0 && (
          <>
            <p className="text-sm text-slate-700">
              Del dinero de las no realizadas ({money(t.not_realized_paid_cop)} pagados): <b>{money(t.not_realized_transferred_cop)}</b> se trasladó a otras actividades,
              {' '}<b>{money(t.not_realized_refunded_cop)}</b> se reembolsó y <b>{money(t.not_realized_retained_cop)}</b> sigue pagado sin usar.
            </p>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-3 py-2">Motivo</th><th className="px-2 text-right">Actividades</th><th className="px-2 text-right">Valor</th><th className="px-3 text-right">Trasladado</th></tr></thead>
                <tbody>{a.by_category.map((c) => <tr key={c.category} className={TROW}><td className="px-3 py-2 font-bold text-navy">{cat(c.category)}</td><td className="px-2 text-right tabular-nums">{c.n}</td><td className="px-2 text-right tabular-nums">{money(c.value_cop)}</td><td className="px-3 text-right tabular-nums">{money(c.transferred_cop)}</td></tr>)}</tbody></table></div>
              <div className="overflow-x-auto rounded-2xl ring-2 ring-navy/10"><table className="w-full text-sm"><thead><tr className={cx(THEAD, 'text-left')}><th className="px-3 py-2">Operador</th><th className="px-2 text-right">No realizadas</th><th className="px-2 text-right">Clima</th><th className="px-2 text-right">Operador</th><th className="px-2 text-right">Cliente</th><th className="px-3 text-right">Otras</th></tr></thead>
                <tbody>{a.by_operator.map((o) => <tr key={o.operator} className={TROW}><td className="px-3 py-2 font-bold text-navy">{o.operator}</td><td className="px-2 text-right tabular-nums">{o.n}</td><td className="px-2 text-right tabular-nums">{o.weather_n}</td><td className="px-2 text-right tabular-nums">{o.operator_n}</td><td className="px-2 text-right tabular-nums">{o.client_n}</td><td className="px-3 text-right tabular-nums">{o.logistics_n + o.other_n}</td></tr>)}</tbody></table></div>
            </div>
            <details className="rounded-2xl ring-2 ring-navy/10">
              <summary className="cursor-pointer px-3 py-2 text-sm font-bold text-navy">Lista de no realizadas ({a.cancellations.length})</summary>
              <ul className="divide-y divide-navy/5">
                {a.cancellations.map((x) => (
                  <li key={x.booking_id} className="px-3 py-2 text-sm">
                    <p className="flex flex-wrap items-baseline justify-between gap-2"><b className="text-navy">{x.holder_name}</b><span className="tabular-nums font-bold">{money(x.value_cop)}</span></p>
                    <p className="text-xs text-slate-600">{x.plan_name ?? EXPERIENCES[x.experience] ?? x.experience} · actividad {day(x.activity_date, false)} · vendida {day(x.sale_date, false)} · {x.pax} pers. · <b>{cat(x.category)}</b> · {x.operator} · {x.advisor_name ?? 'Web'}{x.transferred_cop > 0 ? ` · trasladado ${money(x.transferred_cop)}` : ''}{x.refunded_cop > 0 ? ` · reembolsado ${money(x.refunded_cop)}` : ''}{x.retained_cop > 0 ? ` · pagado sin usar ${money(x.retained_cop)}` : ''}</p>
                    {x.reason && <p className="text-xs italic text-slate-500">{x.reason}</p>}
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}

        {a.transfers.length > 0 ? (
          <details className="rounded-2xl ring-2 ring-navy/10" open={a.transfers.length <= 5}>
            <summary className="cursor-pointer px-3 py-2 text-sm font-bold text-navy">Traslados de saldo ({a.transfers.length})</summary>
            <ul className="divide-y divide-navy/5">
              {a.transfers.map((x) => (
                <li key={x.id} className={cx('px-3 py-2 text-sm', x.voided && 'text-slate-400')}>
                  <p className="flex flex-wrap items-baseline justify-between gap-2"><b className={x.voided ? 'line-through' : 'text-navy'}>{x.from_holder}: {expLabel(x.from_experience, x.from_plan)} → {expLabel(x.to_experience, x.to_plan)}</b><span className="tabular-nums font-bold">{money(x.amount_cop)}</span></p>
                  <p className="text-xs text-slate-600">
                    Venta original {money(x.from_value_cop)} · {cat(x.from_category)} · trasladado {money(x.amount_cop)} a {expLabel(x.to_experience, x.to_plan)} ({day(x.to_date, false)}) ·
                    {' '}valor original {money(x.to_value_before_cop)} · total aplicado {money(x.to_applied_cop)}{x.mode === 'add_value' ? ` (valor final ${money(x.to_value_after_cop)})` : ' (abonó al saldo)'}
                  </p>
                  <p className="text-xs italic text-slate-500">{day(x.day, false)}{x.by ? ` · ${x.by}` : ''} · {x.reason}{x.voided ? ` · ANULADO: ${x.void_reason ?? ''}` : ''}</p>
                </li>
              ))}
            </ul>
          </details>
        ) : t.not_realized_n > 0 ? <Notice>No hubo traslados de saldo en el periodo.</Notice> : null}
      </div>
    </Card>
  )
}
