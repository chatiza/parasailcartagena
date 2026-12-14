-- El asesor debe ver el VALOR de la reserva y lo ABONADO (además del saldo) para saber cuánto cobrar.
-- Solo agrega dos columnas al final de la vista operativa; el proveedor sigue sin ver ningún importe.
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
  case when public.app_role() in ('admin', 'advisor') then greatest(f.received_cop - f.refunded_cop, 0) end as paid_cop
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() = 'admin'
       or (public.app_role() = 'advisor' and (b.advisor_id = auth.uid() or b.advisor_id is null))
       or (public.app_role() = 'provider' and b.provider_id = public.app_provider_id()));
