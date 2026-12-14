-- ============================================================================================================
-- Panel del asesor: más información, SOLO LECTURA.
-- El asesor ve (de las reservas que le corresponden) el estado de pago, los abonos, un resumen del día y lo que falta por cobrar.
-- Sigue sin ver descuentos, comisiones, auditoría ni usuarios, y sin poder editar ni borrar nada.
-- Solo agrega columnas al final de vistas existentes, una vista y una función. El proveedor sigue sin ver ningún importe.
-- ============================================================================================================

create or replace view public.booking_finance_def as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

create or replace view public.ops_bookings as
select
  b.id, b.date, b.slot_id, b.experience_id, b.adults, b.children, (b.adults + b.children) as pax,
  b.booking_status, b.attendance_status,
  b.holder_name,
  case when public.app_role() in ('admin', 'advisor') then b.holder_phone end as holder_phone,
  case when public.app_role() in ('admin', 'advisor') then b.lodging end as lodging,
  case when public.app_role() in ('admin', 'advisor') then pr.name end as provider_name,
  case when public.app_role() in ('admin', 'advisor') and (f.received_cop - f.refunded_cop) > 0
       then greatest(b.total_cop - b.discount_cop - (f.received_cop - f.refunded_cop), 0) end as balance_due_cop,
  b.notes, b.original_date, b.reschedule_count,
  (select count(*) from public.booking_changes c where c.booking_id = b.id and c.approval_status = 'pending')::int as pending_changes,
  case when public.app_role() in ('admin', 'advisor') then b.total_cop - b.discount_cop end as payable_cop,
  case when public.app_role() in ('admin', 'advisor') then greatest(f.received_cop - f.refunded_cop, 0) end as paid_cop,
  -- nuevas
  case when public.app_role() in ('admin', 'advisor') then
    case
      when f.refunded_cop > 0 and f.received_cop - f.refunded_cop <= 0 then 'refunded'
      when f.refunded_cop > 0 then 'partial_refund'
      when f.unverified_n > 0 and f.received_cop - f.refunded_cop < b.total_cop - b.discount_cop then 'in_verification'
      when f.received_cop - f.refunded_cop > 0 and f.received_cop - f.refunded_cop >= b.total_cop - b.discount_cop then 'paid'
      when f.received_cop - f.refunded_cop > 0 then 'partial'
      else 'pending' end
  end as payment_status,
  b.created_at,
  case when public.app_role() in ('admin', 'advisor') then st.full_name end as advisor_name
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() = 'admin'
       or (public.app_role() = 'advisor' and (b.advisor_id = auth.uid() or b.advisor_id is null))
       or (public.app_role() = 'provider' and b.provider_id = public.app_provider_id()));

-- Abonos de las reservas visibles (sin referencias internas, ni quién los reportó o verificó, ni ids de Bold).
create or replace view public.ops_payments as
select p.id, p.booking_id, p.kind, p.status, p.amount_cop, p.method, p.occurred_at
from public.payments p
join public.ops_bookings ob on ob.id = p.booking_id
where public.app_role() in ('admin', 'advisor') and p.status in ('approved', 'pending_verification');
revoke all on public.ops_payments from public, anon, authenticated;
grant select on public.ops_payments to authenticated;

-- Resumen de "lo que se hace": hoy, próximos 7 días, por cobrar y pendientes. Para el proveedor, sin importes.
create or replace function public.ops_summary() returns json
language plpgsql stable security definer set search_path = public as
$$
declare t date := public.bogota_date(now()); r text := public.require_role('admin', 'advisor', 'provider'); money boolean;
begin
  money := r in ('admin', 'advisor');
  return (
    select json_build_object(
      'today_n', count(*) filter (where date = t),
      'today_pax', coalesce(sum(pax) filter (where date = t), 0),
      'next7_n', count(*) filter (where date > t and date <= t + 7),
      'next7_pax', coalesce(sum(pax) filter (where date > t and date <= t + 7), 0),
      'attendance_pending_past', count(*) filter (where date < t and attendance_status = 'pending'),
      'with_pending_changes', count(*) filter (where pending_changes > 0),
      'to_collect_n', case when money then count(*) filter (where balance_due_cop > 0) end,
      'to_collect_cop', case when money then coalesce(sum(balance_due_cop), 0) end,
      'today_to_collect_cop', case when money then coalesce(sum(balance_due_cop) filter (where date = t), 0) end,
      'today', (select coalesce(json_agg(x order by x.slot_id), '[]') from (
          select id, holder_name, experience_id, slot_id, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date = t order by slot_id limit 30) x),
      'upcoming', (select coalesce(json_agg(x order by x.date, x.slot_id), '[]') from (
          select id, holder_name, experience_id, slot_id, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date > t and date <= t + 7 order by date, slot_id limit 40) x),
      'to_collect', case when money then (select coalesce(json_agg(x order by x.date), '[]') from (
          select id, holder_name, experience_id, slot_id, date, pax, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where balance_due_cop > 0 order by date limit 25) x) end)
    from public.ops_bookings);
end $$;
revoke all on function public.ops_summary() from public, anon;
grant execute on function public.ops_summary() to authenticated, service_role;
