-- El Resumen del asesor puede actuar sobre cada reserva sin salir de la pantalla: ops_summary ahora también entrega el celular del
-- cliente (para el botón de WhatsApp; la vista ya lo oculta al proveedor) y el estado de asistencia en todas las listas (antes faltaba
-- en «por cobrar»). Solo se agregan datos: los conteos, los importes y los permisos son los mismos.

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
          select id, holder_name, holder_phone, experience_id, slot_id, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date = t order by slot_id limit 30) x),
      'upcoming', (select coalesce(json_agg(x order by x.date, x.slot_id), '[]') from (
          select id, holder_name, holder_phone, experience_id, slot_id, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date > t and date <= t + 7 order by date, slot_id limit 40) x),
      'to_collect', case when money then (select coalesce(json_agg(x order by x.date), '[]') from (
          select id, holder_name, holder_phone, experience_id, slot_id, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where balance_due_cop > 0 order by date limit 25) x) end)
    from public.ops_bookings);
end $$;

revoke all on function public.ops_summary() from public, anon;
grant execute on function public.ops_summary() to authenticated, service_role;
