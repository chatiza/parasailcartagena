-- ============================================================================================================
-- Control de disponibilidad · ¿SALIÓ O NO SE PRESENTÓ? en las ventas que registran los aliados
--
-- Las reservas de Parasail Cartagena ya tenían asistencia (asistió / no asistió). Las ventas que registra un aliado (p. ej. el contacto del proveedor, parasail) no:
-- si el cliente no llegaba, no había dónde anotarlo, y la casilla de la salida no distinguía «vendí y salieron» de «vendí y no llegaron».
--
--  · inventory_sale_attendance: una fila por venta marcada. Va APARTE de inventory_movements porque los movimientos son inmutables y
--    esta marca SÍ se puede corregir. Guarda de quién es la venta y de qué salida, para no tener que leer los movimientos al consultarla.
--  · availability_set_sale_attendance(id, estado): marca una venta como 'attended' (salió), 'no_show' (no se presentó) o la deja sin
--    marcar ('pending'). Puede: quien registró la venta; el guía o el admin del operador en sus productos; y el administrador.
--    Solo desde el día de la actividad, y solo ventas con cupos (las eliminadas no).
--  · availability_no_shows(desde, hasta): por salida, cuántos cupos NO se presentaron, sumando las reservas de Parasail Cartagena marcadas
--    «no asistió» y las ventas de aliados marcadas «no se presentó». Solo totales: es lo que muestra la casilla de una salida que ya pasó.
--
-- Una venta que no se presentó SIGUE contando como vendida (ocupó el cupo): no cambia el tablero ni la disponibilidad.
-- Quién la ve: quien registró la venta, el guía / admin del operador de ese producto y el administrador (misma regla que «Ventas de aliados»).
-- SOLO AGREGA. No cambia ni borra datos. Idempotente y en una transacción. Requiere el control de disponibilidad y sus niveles.
-- ============================================================================================================
begin;

create table if not exists public.inventory_sale_attendance (
  movement_id uuid primary key references public.inventory_movements(id) on delete cascade,
  created_by uuid not null,                                   -- quién registró la venta
  experience_id text not null,
  activity_date date not null,
  turn text not null,
  status text not null check (status in ('attended', 'no_show')),
  marked_by uuid not null,                                    -- quién la marcó
  updated_at timestamptz not null default now()
);
comment on table public.inventory_sale_attendance is 'Asistencia de una venta registrada por un aliado: salió (attended) o no se presentó (no_show). Sin fila = sin marcar.';
create index if not exists inventory_sale_attendance_slot_idx on public.inventory_sale_attendance (experience_id, activity_date, turn);

alter table public.inventory_sale_attendance enable row level security;
revoke all on public.inventory_sale_attendance from public, anon, authenticated;
grant select on public.inventory_sale_attendance to authenticated;
drop policy if exists inventory_sale_attendance_select on public.inventory_sale_attendance;
create policy inventory_sale_attendance_select on public.inventory_sale_attendance for select to authenticated
  using (public.is_admin()
         or (public.app_role() = 'availability'
             and (created_by = auth.uid() or (public.av_sees_all() and experience_id = any(public.app_products())))));

-- Marcar una venta de un aliado: salió, no se presentó, o quitar la marca.
create or replace function public.availability_set_sale_attendance(p_id uuid, p_status text) returns json
language plpgsql security definer set search_path = public as
$$
declare r text := public.require_role('admin', 'availability'); m public.inventory_movements; net int; today date := public.bogota_date(now());
begin
  if p_status is null or p_status not in ('pending', 'attended', 'no_show') then raise exception 'invalid_status'; end if;
  select * into m from public.inventory_movements where id = p_id and kind = 'sale';
  if not found then raise exception 'not_found'; end if;
  -- La puede marcar quien la registró, el guía / admin del operador de ese producto, o el administrador. A los demás: «no existe».
  if not (r = 'admin' or m.created_by = auth.uid() or (public.av_sees_all() and m.experience_id = any(public.app_products()))) then
    raise exception 'not_found';
  end if;
  select m.units + coalesce(sum(a.units), 0) into net from public.inventory_movements a where a.corrects_id = m.id;
  if net <= 0 then raise exception 'not_found'; end if;                       -- una venta eliminada no se marca
  if p_status <> 'pending' and m.activity_date > today then raise exception 'activity_not_started'; end if;
  if p_status = 'pending' then
    delete from public.inventory_sale_attendance where movement_id = p_id;
  else
    insert into public.inventory_sale_attendance (movement_id, created_by, experience_id, activity_date, turn, status, marked_by)
    values (p_id, m.created_by, m.experience_id, m.activity_date, m.turn, p_status, auth.uid())
    on conflict (movement_id) do update set status = excluded.status, marked_by = excluded.marked_by, updated_at = now();
  end if;
  return json_build_object('id', p_id, 'status', p_status);
end $$;
revoke all on function public.availability_set_sale_attendance(uuid, text) from public, anon;
grant execute on function public.availability_set_sale_attendance(uuid, text) to authenticated, service_role;

-- Por salida: cupos que NO se presentaron (reservas de Parasail Cartagena «no asistió» + ventas de aliados «no se presentó»). Solo totales.
create or replace function public.availability_no_shows(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.require_role('admin', 'advisor', 'availability'); allowed text[];
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'invalid_range'; end if;
  allowed := case when r = 'availability' then public.app_products() else array['parasail'] end;
  return coalesce((
    select json_agg(json_build_object('experience_id', x.experience_id, 'date', x.date, 'turn', x.turn, 'units', x.units) order by x.date, x.experience_id, x.turn)
      from (
        select u.experience_id, u.date, u.turn, sum(u.units)::int as units
          from (
            select b.experience_id, b.date, public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn, (b.adults + b.children) as units
              from public.bookings b
             where b.date between p_from and p_to and b.experience_id = any(allowed) and b.attendance_status = 'no_show'
               and public.inventory_holds(b.status, b.booking_status, b.created_at)
            union all
            select a.experience_id, a.activity_date, a.turn,
                   (select m.units + coalesce((select sum(c.units) from public.inventory_movements c where c.corrects_id = m.id), 0) from public.inventory_movements m where m.id = a.movement_id)
              from public.inventory_sale_attendance a
             where a.activity_date between p_from and p_to and a.experience_id = any(allowed) and a.status = 'no_show'
          ) u
         where u.turn is not null and u.units > 0
         group by 1, 2, 3
      ) x), '[]'::json);
end $$;
revoke all on function public.availability_no_shows(date, date) from public, anon;
grant execute on function public.availability_no_shows(date, date) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
