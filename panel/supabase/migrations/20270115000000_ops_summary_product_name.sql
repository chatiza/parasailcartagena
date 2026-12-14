-- ============================================================================================================
-- Resumen del asesor / proveedor: el nombre del producto de las ventas manuales
--
-- Las ventas por WhatsApp / llamada de un producto propio (p. ej. «Tour Cabo de la Vela») se guardan con experience_id = 'otro' y el nombre
-- real en plan_name. La función ops_summary (portada y agenda del Resumen) no entregaba plan_name, así que el panel solo podía escribir
-- el id interno «otro». Esta migración agrega `plan_name` y `hotel_name` a las tres listas del resumen (hoy, próximos 7 días y por cobrar):
-- los mismos datos que ya entrega la lista de «Operación» (ops_bookings), con los mismos permisos (el hotel solo lo ven administrador y
-- asesor; el proveedor lo recibe vacío). Los conteos, los importes y los permisos son los mismos de siempre.
--
-- SOLO reemplaza una función y agrega dos campos a su respuesta: no toca datos. Es idempotente y va en una transacción.
-- No hay orden obligatorio: el panel funciona con o sin ella (sin ella muestra «Otros planes (venta manual)» en vez del nombre).
-- ============================================================================================================
begin;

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
      'today', (select coalesce(json_agg(x order by x.slot_id, x.start_time), '[]') from (
          select id, holder_name, holder_phone, experience_id, plan_name, hotel_name, slot_id, start_time, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date = t order by slot_id, start_time limit 30) x),
      'upcoming', (select coalesce(json_agg(x order by x.date, x.slot_id, x.start_time), '[]') from (
          select id, holder_name, holder_phone, experience_id, plan_name, hotel_name, slot_id, start_time, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date > t and date <= t + 7 order by date, slot_id, start_time limit 40) x),
      'to_collect', case when money then (select coalesce(json_agg(x order by x.date), '[]') from (
          select id, holder_name, holder_phone, experience_id, plan_name, hotel_name, slot_id, start_time, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where balance_due_cop > 0 order by date limit 25) x) end)
    from public.ops_bookings);
end $$;

revoke all on function public.ops_summary() from public, anon;
grant execute on function public.ops_summary() to authenticated, service_role;

commit;
