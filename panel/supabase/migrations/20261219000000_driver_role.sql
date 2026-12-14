-- ============================================================================================================
-- Rol «Conductor» (transporte de los clientes): panel para el celular con la RUTA de recogidas.
--
-- Qué ve y qué hace el conductor (solo de los productos que el administrador le autoriza, uno por uno):
--   · Las reservas de la empresa (web y ventas manuales) confirmadas: nombre, celular, personas, producto, fecha, salida y el
--     HOTEL DE RECOGIDA. SIN dinero (ni valor, ni abono, ni saldo), sin comisiones, sin descuentos.
--   · La disponibilidad (cupos) de sus productos, SOLO de lectura.
--   · Marca a cada reserva: pendiente / recogido / no salió (`booking_pickups`). No cambia la reserva, la asistencia ni el dinero.
--   · Asigna la hora de recogida de cada reserva (la que dice el mensaje de WhatsApp).
--   · Deja constancia de los 2 avisos por WhatsApp al cliente (los envía desde su propio WhatsApp): el de la NOCHE anterior
--     (confirma hora y lugar) y el de «VOY EN CAMINO» justo antes de recogerlo.
--   · Sus datos para el mensaje: celular, vehículo y placa (`driver_profiles`).
-- NO crea reservas, clientes ni pagos, no registra unidades vendidas y no entra a los paneles de asesores ni de administración.
--
-- Productos autorizados: los mismos de «Control de disponibilidad» (`staff_products`), ahora también para el rol `driver`.
-- SOLO AGREGA: no cambia reservas, pagos, precios, comisiones ni el inventario. Idempotente y en una transacción.
-- Requiere 20261208000000_availability_control.sql y 20261209000000_availability_pickup.sql.
-- ============================================================================================================
begin;

-- ============================================================================================================
-- 1. El rol
-- ============================================================================================================
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.staff'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%advisor%' loop
    execute format('alter table public.staff drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.staff add constraint staff_role_check check (role in ('admin', 'advisor', 'provider', 'reception', 'availability', 'driver'));

-- Productos autorizados de quien llama: usuarios de disponibilidad y conductores ACTIVOS (vacío para los demás).
create or replace function public.app_products() returns text[]
language sql stable security definer set search_path = public as
$$
  select coalesce(array_agg(sp.experience_id order by sp.experience_id), '{}')
    from public.staff_products sp join public.staff s on s.user_id = sp.user_id
   where sp.user_id = auth.uid() and s.active and s.role in ('availability', 'driver')
$$;

create or replace function public.admin_create_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid default null) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'reception', 'availability', 'driver') then raise exception 'invalid_role'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  insert into public.staff (user_id, role, full_name, provider_id) values (p_user, p_role, btrim(p_full_name), case when p_role = 'provider' then p_provider end);
end $$;

create or replace function public.admin_update_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
declare old_role text;
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'reception', 'availability', 'driver') then raise exception 'invalid_role'; end if;
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'cannot_demote_self'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  select role into old_role from public.staff where user_id = p_user;
  update public.staff set role = p_role, full_name = btrim(p_full_name), provider_id = case when p_role = 'provider' then p_provider end, active = p_active
   where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
  -- Al cambiar de rol pierde sus productos (al volver, el administrador los asigna de nuevo): un guía no hereda los de conductor.
  if p_role not in ('availability', 'driver') or old_role is distinct from p_role then delete from public.staff_products where user_id = p_user; end if;
end $$;

-- Productos autorizados de un usuario de disponibilidad o de un conductor (reemplaza la lista completa).
create or replace function public.admin_set_staff_products(p_user uuid, p_products text[]) returns void
language plpgsql security definer set search_path = public as
$$
declare e text;
begin
  perform public.require_role('admin');
  if not exists (select 1 from public.staff where user_id = p_user and role in ('availability', 'driver')) then raise exception 'not_found'; end if;
  foreach e in array coalesce(p_products, '{}') loop
    if e not in ('parasail') then raise exception 'invalid_experience'; end if;
  end loop;
  delete from public.staff_products where user_id = p_user and not (experience_id = any(coalesce(p_products, '{}')));
  insert into public.staff_products (user_id, experience_id, created_by)
  select p_user, x, auth.uid() from (select distinct unnest(coalesce(p_products, '{}')) as x) y
  on conflict do nothing;
end $$;

-- ============================================================================================================
-- 2. Datos del conductor para el mensaje al cliente (celular, vehículo y placa). Los edita él mismo o el administrador.
-- ============================================================================================================
create table if not exists public.driver_profiles (
  user_id uuid primary key references public.staff (user_id) on delete cascade,
  phone text check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  vehicle text check (vehicle is null or char_length(vehicle) <= 60),
  plate text check (plate is null or plate ~ '^[A-Z0-9-]{3,10}$'),
  updated_at timestamptz not null default now()
);
comment on table public.driver_profiles is 'Datos del conductor que van en el mensaje de WhatsApp al cliente: celular, vehículo y placa.';

-- ============================================================================================================
-- 3. Recogida de cada reserva: pendiente / recogido / no salió, hora asignada y cuándo se le escribió al cliente.
--    Tabla aparte (no columnas en bookings): no dispara la auditoría ni los disparadores de la reserva, y no cambia su estado.
-- ============================================================================================================
create table if not exists public.booking_pickups (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'picked_up', 'no_show')),
  pickup_time text check (pickup_time is null or pickup_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  status_at timestamptz,
  status_by uuid,
  messaged_at timestamptz,   -- aviso de la noche anterior
  messaged_by uuid,
  onway_at timestamptz,      -- aviso «voy en camino»
  onway_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.booking_pickups add column if not exists onway_at timestamptz;
alter table public.booking_pickups add column if not exists onway_by uuid;
comment on table public.booking_pickups is 'Ruta del conductor: estado de la recogida de cada reserva, hora de recogida asignada y último mensaje de WhatsApp. No toca la reserva.';

-- Reservas de la EMPRESA de los productos del conductor, para su ruta. SIN dinero. Propietario = postgres (como availability_bookings):
-- el filtro por rol y producto vive aquí, así el conductor no necesita permiso sobre bookings.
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
  and b.experience_id = any(public.app_products());

-- Reserva de la ruta del conductor (o error): producto autorizado y reserva activa.
create or replace function public.driver_booking_guard(p_id uuid) returns public.bookings
language plpgsql stable security definer set search_path = public as
$$
declare b public.bookings;
begin
  perform public.require_role('driver');
  select * into b from public.bookings where id = p_id;
  if not found or not (b.experience_id = any(public.app_products()))
     or b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then
    raise exception 'not_found';
  end if;
  return b;
end $$;

-- Recogido / no salió / volver a pendiente. Solo desde el día anterior a la actividad (la recogida de la mañana empieza de madrugada)
-- y hasta 2 días después (para corregir). No cambia la reserva ni su asistencia.
create or replace function public.driver_set_pickup(p_id uuid, p_status text) returns json
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; today date := public.bogota_date(now()); at timestamptz := now();
begin
  b := public.driver_booking_guard(p_id);
  if p_status not in ('pending', 'picked_up', 'no_show') then raise exception 'invalid_status'; end if;
  if p_status <> 'pending' and b.date > today + 1 then raise exception 'activity_not_started'; end if;
  if b.date < today - 2 then raise exception 'too_late'; end if;
  insert into public.booking_pickups as x (booking_id, status, status_at, status_by)
  values (p_id, p_status, case when p_status = 'pending' then null else at end, auth.uid())
  on conflict (booking_id) do update set status = excluded.status, status_at = excluded.status_at, status_by = excluded.status_by, updated_at = now();
  return json_build_object('id', p_id, 'status', p_status, 'status_at', case when p_status = 'pending' then null else at end);
end $$;

-- Hora de recogida de una reserva («HH:MM»; null = la sugerida por la salida).
create or replace function public.driver_set_pickup_time(p_id uuid, p_time text) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; t text := nullif(btrim(coalesce(p_time, '')), '');
begin
  b := public.driver_booking_guard(p_id);
  if t is not null and t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  if b.date < public.bogota_date(now()) then raise exception 'too_late'; end if;
  insert into public.booking_pickups as x (booking_id, pickup_time) values (p_id, t)
  on conflict (booking_id) do update set pickup_time = excluded.pickup_time, updated_at = now();
end $$;

-- Constancia de que el conductor abrió el WhatsApp del cliente con uno de los 2 avisos: 'night' (la noche anterior) u 'onway' (voy en camino).
drop function if exists public.driver_mark_messaged(uuid);
create or replace function public.driver_mark_messaged(p_id uuid, p_kind text default 'night') returns json
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; at timestamptz := now();
begin
  b := public.driver_booking_guard(p_id);
  if p_kind not in ('night', 'onway') then raise exception 'invalid_data'; end if;
  if p_kind = 'night' then
    insert into public.booking_pickups as x (booking_id, messaged_at, messaged_by) values (p_id, at, auth.uid())
    on conflict (booking_id) do update set messaged_at = excluded.messaged_at, messaged_by = excluded.messaged_by, updated_at = now();
  else
    insert into public.booking_pickups as x (booking_id, onway_at, onway_by) values (p_id, at, auth.uid())
    on conflict (booking_id) do update set onway_at = excluded.onway_at, onway_by = excluded.onway_by, updated_at = now();
  end if;
  return json_build_object('id', p_id, 'kind', p_kind, 'at', at);
end $$;

-- ============================================================================================================
-- 4. Perfil y cupos del conductor (solo lectura)
-- ============================================================================================================
create or replace function public.driver_profile() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('driver');
  return (
    select json_build_object('full_name', s.full_name, 'email', u.email, 'created_at', s.created_at,
             'phone', d.phone, 'vehicle', d.vehicle, 'plate', d.plate,
             'products', coalesce((select json_agg(json_build_object('experience_id', p.e,
                  'turns', coalesce((select json_agg(t.turn order by t.turn) from public.inventory_turns t where t.experience_id = p.e and t.active), '[]'::json))
                  order by p.e) from unnest(public.app_products()) as p(e)), '[]'::json))
      from public.staff s left join auth.users u on u.id = s.user_id left join public.driver_profiles d on d.user_id = s.user_id
     where s.user_id = auth.uid());
end $$;

create or replace function public.driver_save_profile(p_phone text, p_vehicle text, p_plate text) returns void
language plpgsql security definer set search_path = public as
$$
declare phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
        vehicle text := nullif(regexp_replace(btrim(coalesce(p_vehicle, '')), '\s+', ' ', 'g'), '');
        plate text := nullif(upper(regexp_replace(coalesce(p_plate, ''), '\s', '', 'g')), '');
begin
  perform public.require_role('driver');
  if phone is not null and phone !~ '^\+?[0-9]{7,15}$' then raise exception 'invalid_phone'; end if;
  if vehicle is not null and char_length(vehicle) > 60 then raise exception 'invalid_data'; end if;
  if plate is not null and plate !~ '^[A-Z0-9-]{3,10}$' then raise exception 'invalid_plate'; end if;
  insert into public.driver_profiles (user_id, phone, vehicle, plate) values (auth.uid(), phone, vehicle, plate)
  on conflict (user_id) do update set phone = excluded.phone, vehicle = excluded.vehicle, plate = excluded.plate, updated_at = now();
end $$;

-- Cupos de sus productos con la misma forma que ve el administrador (solo números: nunca quién vendió qué).
create or replace function public.driver_board(p_from date, p_to date, p_experience text default null) returns json
language plpgsql stable security definer set search_path = public as
$$
declare allowed text[];
begin
  perform public.require_role('driver');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'invalid_range'; end if;
  allowed := public.app_products();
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

-- ============================================================================================================
-- 5. Administrador: conductores con sus productos, sus datos y su última actividad
-- ============================================================================================================
create or replace function public.admin_driver_users() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(json_build_object(
            'user_id', s.user_id, 'email', u.email, 'full_name', s.full_name, 'active', s.active, 'created_at', s.created_at,
            'products', coalesce((select json_agg(sp.experience_id order by sp.experience_id) from public.staff_products sp where sp.user_id = s.user_id), '[]'::json),
            'phone', d.phone, 'vehicle', d.vehicle, 'plate', d.plate,
            'last_update', (select max(greatest(p.status_at, p.messaged_at, p.onway_at)) from public.booking_pickups p where s.user_id in (p.status_by, p.messaged_by, p.onway_by)))
          order by s.full_name), '[]'::json)
     from public.staff s left join auth.users u on u.id = s.user_id left join public.driver_profiles d on d.user_id = s.user_id
    where s.role = 'driver');
end $$;

-- ============================================================================================================
-- 6. Seguridad: nada se lee directo de las tablas nuevas (solo por la vista y las funciones, que validan rol y producto)
-- ============================================================================================================
alter table public.driver_profiles enable row level security;
alter table public.booking_pickups enable row level security;
revoke all on public.driver_profiles, public.booking_pickups from public, anon, authenticated;
-- El administrador puede consultar la ruta (estado de recogida) de cualquier reserva.
grant select on public.booking_pickups to authenticated;
drop policy if exists booking_pickups_admin_select on public.booking_pickups;
create policy booking_pickups_admin_select on public.booking_pickups for select to authenticated using (public.is_admin());

revoke all on public.driver_bookings from public, anon, authenticated;
grant select on public.driver_bookings to authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('app_products', 'admin_create_staff', 'admin_update_staff', 'admin_set_staff_products',
             'driver_set_pickup', 'driver_set_pickup_time', 'driver_mark_messaged', 'driver_profile', 'driver_save_profile', 'driver_board',
             'admin_driver_users')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  -- Interna: solo la usan las funciones de arriba (corren como propietario).
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'driver_booking_guard'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
