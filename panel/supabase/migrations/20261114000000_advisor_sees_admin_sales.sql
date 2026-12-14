-- ============================================================================================================
-- Lo que sube el administrador lo ve el asesor.
-- Problema: una venta manual hecha por el administrador queda con el administrador como "asesor" (advisor_id = su usuario) y la
-- regla del asesor solo mostraba las reservas asignadas a él o sin asesor: ningún asesor veía las ventas del administrador.
-- Regla nueva (una sola, en advisor_can_see): el asesor ve las reservas SIN asesor, las SUYAS y las que quedaron a nombre de un
-- ADMINISTRADOR. Sigue sin ver las de otro asesor. No cambia nada de lo que el asesor puede hacer ni de lo que no puede ver
-- (descuentos, comisiones, auditoría y usuarios siguen ocultos). El administrador y el proveedor no cambian.
-- Idempotente: se puede ejecutar más de una vez. No toca datos: las reservas que ya existían se ven de inmediato.
-- ============================================================================================================

create or replace function public.advisor_can_see(p_advisor uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select p_advisor is null
       or p_advisor = auth.uid()
       or exists (select 1 from public.staff s where s.user_id = p_advisor and s.role = 'admin') $$;
revoke all on function public.advisor_can_see(uuid) from public, anon;
grant execute on function public.advisor_can_see(uuid) to authenticated, service_role;

-- Lista y resumen del asesor (ops_bookings; ops_payments y ops_summary se apoyan en ella).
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
  case when public.app_role() in ('admin', 'advisor') then st.full_name end as advisor_name,
  b.sale_channel, b.plan_name,
  case when public.app_role() in ('admin', 'advisor') then b.hotel_name end as hotel_name,
  b.check_out, b.start_time
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() = 'admin'
       or (public.app_role() = 'advisor' and public.advisor_can_see(b.advisor_id))
       or (public.app_role() = 'provider' and b.provider_id = public.app_provider_id()));

-- Abrir una reserva y actuar sobre ella (asistencia, cambios, abonos): la misma regla.
create or replace function public.visible_booking(p_id uuid) returns public.bookings
language plpgsql stable security definer set search_path = public as
$$
declare b public.bookings; r text := public.require_role('admin', 'advisor', 'provider');
begin
  select * into b from public.bookings where id = p_id;
  if not found then raise exception 'not_found'; end if;
  if r = 'advisor' and not public.advisor_can_see(b.advisor_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if r = 'provider' and b.provider_id is distinct from public.app_provider_id() then raise exception 'forbidden' using errcode = '42501'; end if;
  if r <> 'admin' and b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then raise exception 'forbidden' using errcode = '42501'; end if;
  return b;
end $$;
