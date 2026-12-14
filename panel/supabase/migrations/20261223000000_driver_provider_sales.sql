-- ============================================================================================================
-- Conductor · ve también las VENTAS DE LOS PROVEEDORES (las que registran en el panel de disponibilidad) para recogerlas.
--
-- Ejemplo: el contacto del proveedor (parasail) registra 2 cupos para mañana con el nombre, el hotel y el WhatsApp del cliente: el conductor de parasail los ve
-- en su ruta como «Venta de el contacto del proveedor», con los mismos botones (Confirmar recogida, Voy en camino, Recogido / No salió, hora de recogida).
--   · Solo ventas con cupos (las corregidas a 0 no salen) de los productos que ve el conductor (driver_products()).
--   · Ve: nombre del cliente, cupos, fecha, salida, hotel y contacto (número de WhatsApp o @usuario) y quién la vendió. Nada más.
--   · La recogida de estas ventas se guarda aparte (`movement_pickups`): el registro del proveedor no cambia (sigue inmutable).
-- La vista driver_bookings suma 3 columnas al final: source ('empresa' | 'proveedor'), seller (nombre de quien vendió) y contact.
-- Requiere 20261222000100_driver_all_bookings.sql y 20261217000000_availability_sale_contact.sql. Idempotente y en una transacción.
-- ============================================================================================================
begin;

create table if not exists public.movement_pickups (
  movement_id uuid primary key references public.inventory_movements (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'picked_up', 'no_show')),
  pickup_time text check (pickup_time is null or pickup_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  status_at timestamptz,
  status_by uuid,
  messaged_at timestamptz,
  messaged_by uuid,
  onway_at timestamptz,
  onway_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.movement_pickups is 'Ruta del conductor para las ventas de proveedores: estado de la recogida, hora asignada y avisos. No toca la venta.';
alter table public.movement_pickups enable row level security;
revoke all on public.movement_pickups from public, anon, authenticated;

-- Reservas de la empresa + ventas de proveedores, para la ruta del conductor. Sin dinero.
create or replace view public.driver_bookings as
select
  b.id, b.date, b.experience_id, b.slot_id, b.start_time,
  public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
  b.plan_name, b.holder_name, b.holder_phone,
  b.adults, b.children, b.infants, (b.adults + b.children) as pax,
  nullif(btrim(b.lodging), '') as lodging,
  b.booking_status,
  coalesce(p.status, 'pending') as pickup_status,
  p.pickup_time, p.status_at as pickup_status_at, p.messaged_at, p.onway_at,
  'empresa'::text as source, null::text as seller, null::text as contact
from public.bookings b
left join public.booking_pickups p on p.booking_id = b.id
where public.app_role() = 'driver'
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and public.driver_sees(b.experience_id)
union all
select
  m.id, m.activity_date, m.experience_id, ''::text, null::text, m.turn,
  null::text, coalesce(nullif(btrim(m.customer_name), ''), 'Cliente de ' || coalesce(s.full_name, 'proveedor')),
  case when c.contact ~ '^[+0-9 ().-]+$' then c.contact else '' end,
  x.net, 0, 0, x.net,
  nullif(btrim(c.lodging), ''),
  'confirmed'::text,
  coalesce(mp.status, 'pending'), mp.pickup_time, mp.status_at, mp.messaged_at, mp.onway_at,
  'proveedor'::text, s.full_name, c.contact
from public.inventory_movements m
cross join lateral (select (m.units + coalesce((select sum(a.units) from public.inventory_movements a where a.corrects_id = m.id), 0))::int as net) x
left join public.inventory_sale_contacts c on c.movement_id = m.id
left join public.staff s on s.user_id = m.created_by
left join public.movement_pickups mp on mp.movement_id = m.id
where public.app_role() = 'driver'
  and m.kind = 'sale' and x.net > 0
  and m.experience_id = any(public.driver_products());

-- ¿Qué es este id para el conductor? Una reserva de la empresa o una venta de proveedor que él ve (o error).
create or replace function public.driver_target(p_id uuid, out kind text, out activity_date date)
language plpgsql stable security definer set search_path = public as
$$
declare b public.bookings;
begin
  perform public.require_role('driver');
  select * into b from public.bookings where id = p_id;
  if found then
    if not public.driver_sees(b.experience_id) or b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then
      raise exception 'not_found';
    end if;
    kind := 'booking'; activity_date := b.date;
    return;
  end if;
  select 'movement', m.activity_date into kind, activity_date
    from public.inventory_movements m
   where m.id = p_id and m.kind = 'sale' and m.experience_id = any(public.driver_products())
     and m.units + coalesce((select sum(a.units) from public.inventory_movements a where a.corrects_id = m.id), 0) > 0;
  if not found then raise exception 'not_found'; end if;
end $$;

create or replace function public.driver_set_pickup(p_id uuid, p_status text) returns json
language plpgsql security definer set search_path = public as
$$
declare t record; today date := public.bogota_date(now()); at timestamptz := now(); st timestamptz;
begin
  t := public.driver_target(p_id);
  if p_status not in ('pending', 'picked_up', 'no_show') then raise exception 'invalid_status'; end if;
  if p_status <> 'pending' and t.activity_date > today + 1 then raise exception 'activity_not_started'; end if;
  if t.activity_date < today - 2 then raise exception 'too_late'; end if;
  st := case when p_status = 'pending' then null else at end;
  if t.kind = 'booking' then
    insert into public.booking_pickups (booking_id, status, status_at, status_by) values (p_id, p_status, st, auth.uid())
    on conflict (booking_id) do update set status = excluded.status, status_at = excluded.status_at, status_by = excluded.status_by, updated_at = now();
  else
    insert into public.movement_pickups (movement_id, status, status_at, status_by) values (p_id, p_status, st, auth.uid())
    on conflict (movement_id) do update set status = excluded.status, status_at = excluded.status_at, status_by = excluded.status_by, updated_at = now();
  end if;
  return json_build_object('id', p_id, 'status', p_status, 'status_at', st);
end $$;

create or replace function public.driver_set_pickup_time(p_id uuid, p_time text) returns void
language plpgsql security definer set search_path = public as
$$
declare t record; tm text := nullif(btrim(coalesce(p_time, '')), '');
begin
  t := public.driver_target(p_id);
  if tm is not null and tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  if t.activity_date < public.bogota_date(now()) then raise exception 'too_late'; end if;
  if t.kind = 'booking' then
    insert into public.booking_pickups (booking_id, pickup_time) values (p_id, tm)
    on conflict (booking_id) do update set pickup_time = excluded.pickup_time, updated_at = now();
  else
    insert into public.movement_pickups (movement_id, pickup_time) values (p_id, tm)
    on conflict (movement_id) do update set pickup_time = excluded.pickup_time, updated_at = now();
  end if;
end $$;

create or replace function public.driver_mark_messaged(p_id uuid, p_kind text default 'night') returns json
language plpgsql security definer set search_path = public as
$$
declare t record; at timestamptz := now();
begin
  t := public.driver_target(p_id);
  if p_kind not in ('night', 'onway') then raise exception 'invalid_data'; end if;
  if t.kind = 'booking' then
    if p_kind = 'night' then
      insert into public.booking_pickups (booking_id, messaged_at, messaged_by) values (p_id, at, auth.uid())
      on conflict (booking_id) do update set messaged_at = excluded.messaged_at, messaged_by = excluded.messaged_by, updated_at = now();
    else
      insert into public.booking_pickups (booking_id, onway_at, onway_by) values (p_id, at, auth.uid())
      on conflict (booking_id) do update set onway_at = excluded.onway_at, onway_by = excluded.onway_by, updated_at = now();
    end if;
  else
    if p_kind = 'night' then
      insert into public.movement_pickups (movement_id, messaged_at, messaged_by) values (p_id, at, auth.uid())
      on conflict (movement_id) do update set messaged_at = excluded.messaged_at, messaged_by = excluded.messaged_by, updated_at = now();
    else
      insert into public.movement_pickups (movement_id, onway_at, onway_by) values (p_id, at, auth.uid())
      on conflict (movement_id) do update set onway_at = excluded.onway_at, onway_by = excluded.onway_by, updated_at = now();
    end if;
  end if;
  return json_build_object('id', p_id, 'kind', p_kind, 'at', at);
end $$;

revoke all on public.driver_bookings from public, anon, authenticated;
grant select on public.driver_bookings to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('driver_set_pickup', 'driver_set_pickup_time', 'driver_mark_messaged')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'driver_target'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
