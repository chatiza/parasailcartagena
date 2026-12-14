-- ============================================================================================================
-- Conductor · ve TODAS las reservas de la empresa.
--
-- Antes el conductor veía solo las reservas de los productos que el administrador le marcaba (y sin productos no veía nada). Ahora:
--   · SIN productos marcados (lo normal) → ve TODAS las reservas activas (parasail, parasail, parasail y otros planes).
--   · CON productos marcados → solo esos (por si un conductor se dedica a un solo producto).
-- Sigue sin ver dinero, y lo demás no cambia (estados, avisos, hora de recogida). `driver_products()` = productos efectivos.
-- Requiere 20261219000000_driver_role.sql. Idempotente y en una transacción.
-- ============================================================================================================
begin;

-- Productos que ve el conductor: los marcados o, si no tiene ninguno, todos.
create or replace function public.driver_products() returns text[]
language sql stable security definer set search_path = public as
$$ select case when cardinality(public.app_products()) = 0 then array['parasail'] else public.app_products() end $$;

-- ¿El conductor ve esta reserva? Sin productos marcados, todas (también las de otros planes).
create or replace function public.driver_sees(p_experience text) returns boolean
language sql stable security definer set search_path = public as
$$ select cardinality(public.app_products()) = 0 or p_experience = any(public.app_products()) $$;

create or replace view public.driver_bookings as
select
  b.id, b.date, b.experience_id, b.slot_id, b.start_time,
  public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
  b.plan_name, b.holder_name, b.holder_phone,
  b.adults, b.children, b.infants, (b.adults + b.children) as pax,
  nullif(btrim(b.lodging), '') as lodging,
  b.booking_status,
  coalesce(p.status, 'pending') as pickup_status,
  p.pickup_time, p.status_at as pickup_status_at, p.messaged_at, p.onway_at
from public.bookings b
left join public.booking_pickups p on p.booking_id = b.id
where public.app_role() = 'driver'
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and public.driver_sees(b.experience_id);

create or replace function public.driver_booking_guard(p_id uuid) returns public.bookings
language plpgsql stable security definer set search_path = public as
$$
declare b public.bookings;
begin
  perform public.require_role('driver');
  select * into b from public.bookings where id = p_id;
  if not found or not public.driver_sees(b.experience_id)
     or b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then
    raise exception 'not_found';
  end if;
  return b;
end $$;

create or replace function public.driver_profile() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('driver');
  return (
    select json_build_object('full_name', s.full_name, 'email', u.email, 'created_at', s.created_at,
             'phone', d.phone, 'vehicle', d.vehicle, 'plate', d.plate,
             'all_products', cardinality(public.app_products()) = 0,
             'products', coalesce((select json_agg(json_build_object('experience_id', p.e,
                  'turns', coalesce((select json_agg(t.turn order by t.turn) from public.inventory_turns t where t.experience_id = p.e and t.active), '[]'::json))
                  order by p.e) from unnest(public.driver_products()) as p(e)), '[]'::json))
      from public.staff s left join auth.users u on u.id = s.user_id left join public.driver_profiles d on d.user_id = s.user_id
     where s.user_id = auth.uid());
end $$;

create or replace function public.driver_board(p_from date, p_to date, p_experience text default null) returns json
language plpgsql stable security definer set search_path = public as
$$
declare allowed text[];
begin
  perform public.require_role('driver');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'invalid_range'; end if;
  allowed := public.driver_products();
  if p_experience is not null then allowed := array(select unnest(allowed) intersect select p_experience); end if;
  return (
    with days as (select d::date as date from generate_series(p_from, p_to, interval '1 day') d),
    grid as (
      select t.experience_id, d.date, t.turn, public.inventory_capacity(t.experience_id, d.date, t.turn) as capacity
        from public.inventory_turns t cross join days d
       where t.active and t.experience_id = any(allowed)),
    bk as (
      select b.experience_id, b.date, public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
             sum(b.adults + b.children) filter (where b.booking_status <> 'pending_confirmation') as company,
             sum(b.adults + b.children) filter (where b.booking_status = 'pending_confirmation') as held,
             count(*) filter (where b.booking_status <> 'pending_confirmation') as company_n
        from public.bookings b
       where b.date between p_from and p_to and b.experience_id = any(allowed)
         and public.inventory_holds(b.status, b.booking_status, b.created_at)
       group by 1, 2, 3),
    mv as (
      select m.experience_id, m.activity_date as date, m.turn, sum(m.units) as total
        from public.inventory_movements m
       where m.activity_date between p_from and p_to and m.experience_id = any(allowed)
       group by 1, 2, 3),
    rows as (
      select g.experience_id, g.date, g.turn, g.capacity,
             coalesce(bk.company, 0)::int as company, coalesce(bk.company_n, 0)::int as company_n, coalesce(bk.held, 0)::int as held,
             coalesce(mv.total, 0)::int as providers
        from grid g
        left join bk on bk.experience_id = g.experience_id and bk.date = g.date and bk.turn = g.turn
        left join mv on mv.experience_id = g.experience_id and mv.date = g.date and mv.turn = g.turn)
    select json_build_object(
      'from', p_from, 'to', p_to, 'role', 'driver', 'products', to_json(allowed), 'unassigned', '[]'::json,
      'slots', coalesce((select json_agg(json_build_object(
              'experience_id', x.experience_id, 'date', x.date, 'turn', x.turn, 'capacity', x.capacity,
              'overridden', false, 'override_reason', null,
              'company', x.company, 'company_n', x.company_n, 'held', x.held, 'providers', x.providers,
              'available', case when x.capacity is null then null else greatest(x.capacity - x.company - x.held - x.providers, 0) end,
              'over', case when x.capacity is null then 0 else greatest(x.company + x.held + x.providers - x.capacity, 0) end)
          order by x.date, x.experience_id, x.turn) from rows x), '[]'::json))
  );
end $$;

revoke all on public.driver_bookings from public, anon, authenticated;
grant select on public.driver_bookings to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('driver_profile', 'driver_board', 'driver_products', 'driver_sees')
  loop
    -- driver_sees y driver_products: la vista driver_bookings las llama con el usuario que consulta (solo dicen qué ve él mismo).
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'driver_booking_guard'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
