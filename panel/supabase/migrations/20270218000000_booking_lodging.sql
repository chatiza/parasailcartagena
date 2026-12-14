-- ============================================================================================================
-- CAMBIAR EL HOTEL (LUGAR DE RECOGIDA) DE UNA RESERVA, DIRECTO.
--
-- Hasta hoy el hotel solo se cambiaba con una novedad «Corrección de datos» que el administrador tenía que aprobar, y una venta de
-- dos productos son dos reservas: había que hacerlo dos veces. Ahora:
--
--  · booking_lodging_siblings(reserva): las OTRAS reservas próximas y activas del mismo cliente (misma compra o mismo celular), para
--    que la pantalla diga «también se cambia en: …» antes de guardar.
--  · set_booking_lodging(reserva, hotel, también_las_otras): cambia el hotel YA (sin aprobación) en esa reserva y, si se pide, en esas
--    otras. Devuelve los ids que cambiaron (para actualizar la hoja de respaldo de cada una).
--
-- Quién: el administrador, el asesor (en sus ventas) y la operación — los mismos que ven la reserva (visible_booking). El asesor
-- solo arrastra las otras reservas que también son suyas. El hotel no mueve dinero: no lo bloquea el cierre del mes.
-- La auditoría registra el cambio (el valor no, porque el hotel es dato personal) con el motivo «Cambio de hotel / recogida».
--
-- SOLO AGREGA dos funciones. No cambia tablas ni datos. Es idempotente.
-- ============================================================================================================

-- Las otras reservas del cliente que se cambian junto con esta: misma compra (group_id) o mismo celular, activas y de hoy en adelante.
create or replace function public.lodging_sibling_ids(b public.bookings, r text) returns setof uuid
language sql stable security definer set search_path = public as
$$
  select o.id
  from public.bookings o
  where o.id <> b.id
    and ((b.group_id is not null and o.group_id = b.group_id)
         or (public.phone_key(b.holder_phone) is not null and public.phone_key(o.holder_phone) = public.phone_key(b.holder_phone)))
    and o.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested')
    and o.date >= public.bogota_date(now())
    and (r <> 'advisor' or public.advisor_can_see(o.advisor_id))
$$;
revoke all on function public.lodging_sibling_ids(public.bookings, text) from public, anon, authenticated;

-- ---------- Para la pantalla: qué otras reservas se cambiarían ----------
create or replace function public.booking_lodging_siblings(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.require_role('admin', 'advisor', 'provider'); b public.bookings;
begin
  b := public.visible_booking(p_booking);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', o.id, 'experience_id', o.experience_id, 'plan_name', o.plan_name, 'hotel_name', o.hotel_name,
                                        'date', o.date, 'lodging', o.lodging) order by o.date, o.start_time)
    from public.bookings o
    where o.id in (select public.lodging_sibling_ids(b, r))
  ), '[]'::jsonb);
end $$;
revoke all on function public.booking_lodging_siblings(uuid) from public, anon;
grant execute on function public.booking_lodging_siblings(uuid) to authenticated;

-- ---------- Cambiar el hotel ----------
create or replace function public.set_booking_lodging(p_booking uuid, p_lodging text, p_others boolean default true) returns uuid[]
language plpgsql security definer set search_path = public as
$$
declare
  r text := public.require_role('admin', 'advisor', 'provider');
  b public.bookings;
  v text := btrim(regexp_replace(coalesce(p_lodging, ''), '\s+', ' ', 'g'));
  ids uuid[];
begin
  b := public.visible_booking(p_booking);
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if length(v) < 2 or length(v) > 160 then raise exception 'invalid_lodging'; end if;

  perform public.set_reason('Cambio de hotel / recogida');
  with changed as (
    update public.bookings set lodging = v
    where (id = b.id or (coalesce(p_others, false) and id in (select public.lodging_sibling_ids(b, r))))
      and lodging is distinct from v
    returning id
  )
  select coalesce(array_agg(id), '{}') into ids from changed;
  return ids;
end $$;
revoke all on function public.set_booking_lodging(uuid, text, boolean) from public, anon;
grant execute on function public.set_booking_lodging(uuid, text, boolean) to authenticated;
