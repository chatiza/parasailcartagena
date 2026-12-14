-- ============================================================================================================
-- Control de disponibilidad · 3 NIVELES de usuario y el administrador VE TODO.
--
-- Antes: cada usuario de disponibilidad veía las reservas de Parasail Cartagena de sus productos y solo SUS ventas; el administrador NO veía
-- el detalle de las ventas de los aliados (privacidad pensada para proveedores que compiten). La operación real es otra:
--   · VENDEDOR  ('seller')   → registra sus ventas y ve SOLO su información (sus ventas y los cupos). No ve reservas de Parasail Cartagena,
--                               ni ventas de otros, ni dinero.
--   · GUÍA      ('guide')    → registra ventas y ve TODAS las reservas de sus productos: las de Parasail Cartagena (web y manuales, con dinero
--                               para cobrar saldos) y las de TODOS los vendedores. Marca asistencia y registra pagos.
--   · ADMIN DEL OPERADOR ('operator') → lo mismo que el guía y además CAMBIA LA CAPACIDAD y BLOQUEA DÍAS de sus productos, como el
--                               administrador (p. ej. el contacto del proveedor, dueña de Marine Parasail, en parasail; Marine Parasail).
--   · El ADMINISTRADOR del sistema ve todas las ventas de los aliados con su detalle (vista availability_partner_sales).
-- Los usuarios que ya existían quedan como GUÍA (lo que veían hasta hoy); los nuevos se crean con el nivel que elija el administrador.
-- La privacidad entre vendedores se mantiene: un vendedor no ve los clientes de otro.
-- Requiere 20261208…, 20261215… y 20261222000000_availability_payments.sql. Idempotente y en una transacción.
-- ============================================================================================================
begin;

alter table public.staff add column if not exists availability_level text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'staff_availability_level_check') then
    alter table public.staff add constraint staff_availability_level_check check (availability_level is null or availability_level in ('seller', 'guide', 'operator'));
  end if;
end $$;
comment on column public.staff.availability_level is 'Nivel del usuario de disponibilidad: seller (vendedor), guide (guía) u operator (admin del operador). Vacío = guía.';

-- Nivel de quien llama (null si no es un usuario de disponibilidad activo). Sin nivel guardado = guía (lo de siempre).
create or replace function public.app_av_level() returns text
language sql stable security definer set search_path = public as
$$ select coalesce(s.availability_level, 'guide') from public.staff s where s.user_id = auth.uid() and s.active and s.role = 'availability' $$;

-- ¿Ve las reservas de Parasail Cartagena y las ventas de otros? (guía o admin del operador)
create or replace function public.av_sees_all() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.app_av_level() in ('guide', 'operator'), false) $$;

-- El administrador elige el nivel de cada usuario de disponibilidad.
create or replace function public.admin_set_staff_level(p_user uuid, p_level text) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_level not in ('seller', 'guide', 'operator') then raise exception 'invalid_data'; end if;
  update public.staff set availability_level = p_level where user_id = p_user and role = 'availability';
  if not found then raise exception 'not_found'; end if;
end $$;

-- Reservas de Parasail Cartagena: solo guía y admin del operador (el vendedor no las ve).
create or replace view public.availability_bookings as
select
  b.id, b.date, b.experience_id, b.slot_id, b.start_time,
  public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
  b.plan_name, b.holder_name, b.holder_phone,
  b.adults, b.children, b.infants, (b.adults + b.children) as pax,
  b.booking_status, b.attendance_status,
  (b.total_cop - b.discount_cop) as payable_cop,
  greatest(f.received_cop - f.refunded_cop, 0) as paid_cop,
  greatest(b.total_cop - b.discount_cop - greatest(f.received_cop - f.refunded_cop, 0), 0) as balance_cop,
  b.created_at,
  nullif(btrim(b.lodging), '') as lodging
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
where public.app_role() = 'availability'
  and public.av_sees_all()
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and b.experience_id = any(public.app_products());
revoke all on public.availability_bookings from public, anon, authenticated;
grant select on public.availability_bookings to authenticated;

-- Ventas de los aliados (lo que registran los usuarios de disponibilidad), con su detalle. La ven:
--   · el administrador: todas;
--   · guía y admin del operador: las de sus productos (de todos los vendedores, también las propias).
-- El vendedor no la usa (ve las suyas en my_inventory_movements). Solo ventas con cupos (las corregidas a 0 no salen).
create or replace view public.availability_partner_sales as
select
  m.id, m.created_at, m.experience_id, m.activity_date, m.turn, x.net as units,
  m.customer_name, c.lodging, c.contact, m.note,
  s.full_name as seller, coalesce(s.availability_level, 'guide') as seller_level,
  (m.created_by = auth.uid()) as mine
from public.inventory_movements m
cross join lateral (select (m.units + coalesce((select sum(a.units) from public.inventory_movements a where a.corrects_id = m.id), 0))::int as net) x
left join public.inventory_sale_contacts c on c.movement_id = m.id
left join public.staff s on s.user_id = m.created_by
where m.kind = 'sale' and x.net > 0
  and (public.is_admin() or (public.app_role() = 'availability' and public.av_sees_all() and m.experience_id = any(public.app_products())));
revoke all on public.availability_partner_sales from public, anon, authenticated;
grant select on public.availability_partner_sales to authenticated;

-- Asistencia: solo guía y admin del operador.
create or replace function public.availability_set_attendance(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; today date := public.bogota_date(now());
begin
  perform public.require_role('availability');
  if not public.av_sees_all() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('pending', 'attended', 'no_show') then raise exception 'invalid_status'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found or not (b.experience_id = any(public.app_products())) then raise exception 'not_found'; end if;
  if b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then raise exception 'not_found'; end if;
  if p_status <> 'pending' and b.date > today then raise exception 'activity_not_started'; end if;
  perform public.set_reason('Asistencia registrada por control de disponibilidad');
  update public.bookings set
    attendance_status = p_status,
    booking_status = case
      when p_status in ('attended', 'no_show') and booking_status in ('confirmed', 'rescheduled') then 'completed'
      when p_status = 'pending' and booking_status = 'completed' then 'confirmed'
      else booking_status end
   where id = p_id;
end $$;

-- Pagos del saldo: solo guía y admin del operador (igual que 20261222000000, con el nivel).
create or replace function public.availability_report_payment(p_booking uuid, p_amount int, p_method text, p_received_by text default 'provider',
                                                              p_reference text default null, p_note text default null, p_occurred timestamptz default now())
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; id uuid; payable int; pending int; recv text := lower(coalesce(p_received_by, 'provider'));
begin
  perform public.require_role('availability');
  if not public.av_sees_all() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into b from public.bookings bk where bk.id = p_booking for update;
  if not found or not (b.experience_id = any(public.app_products()))
     or b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then
    raise exception 'not_found';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  if recv = 'provider' and b.provider_id is null then raise exception 'provider_required'; end if;
  if lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  payable := b.total_cop - b.discount_cop;
  select coalesce(sum(amount_cop), 0) into pending from public.payments where booking_id = p_booking and status = 'pending_verification';
  if public.net_paid(p_booking) + pending + p_amount > payable then raise exception 'amount_exceeds_balance'; end if;
  if p_occurred > now() + interval '5 minutes' then raise exception 'future_date'; end if;
  insert into public.payments (booking_id, kind, status, amount_cop, method, reference, note, occurred_at, reported_by, source, received_by)
  values (p_booking, 'manual', 'pending_verification', p_amount, lower(p_method), nullif(btrim(coalesce(p_reference, '')), ''),
          nullif(btrim(coalesce(p_note, '')), ''), coalesce(p_occurred, now()), auth.uid(), 'staff', recv)
  returning payments.id into id;
  return id;
end $$;

create or replace function public.availability_pending_payments(p_ids uuid[]) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('availability');
  if not public.av_sees_all() then return '[]'::json; end if;
  return coalesce((
    select json_agg(json_build_object('booking_id', p.booking_id, 'amount', p.amount_cop, 'method', p.method, 'received_by', p.received_by,
                                      'mine', p.reported_by = auth.uid(), 'created_at', p.created_at) order by p.created_at)
      from public.payments p join public.bookings b on b.id = p.booking_id
     where p.booking_id = any(coalesce(p_ids, '{}'::uuid[])) and p.status = 'pending_verification'
       and b.experience_id = any(public.app_products())), '[]'::json);
end $$;

-- Perfil: incluye el nivel (el panel muestra u oculta según lo que puede hacer).
create or replace function public.availability_profile() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('availability');
  return (
    select json_build_object('full_name', s.full_name, 'email', u.email, 'created_at', s.created_at,
             'level', coalesce(s.availability_level, 'guide'),
             'products', coalesce((select json_agg(json_build_object('experience_id', p.e,
                  'turns', coalesce((select json_agg(t.turn order by t.turn) from public.inventory_turns t where t.experience_id = p.e and t.active), '[]'::json))
                  order by p.e) from unnest(public.app_products()) as p(e)), '[]'::json),
             'last_update', (select max(m.created_at) from public.inventory_movements m where m.created_by = s.user_id))
      from public.staff s left join auth.users u on u.id = s.user_id
     where s.user_id = auth.uid());
end $$;

-- Lista de usuarios de disponibilidad para el administrador: con su nivel.
create or replace function public.admin_availability_users() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(json_build_object(
            'user_id', s.user_id, 'email', u.email, 'full_name', s.full_name, 'active', s.active, 'created_at', s.created_at,
            'level', coalesce(s.availability_level, 'guide'),
            'products', coalesce((select json_agg(sp.experience_id order by sp.experience_id) from public.staff_products sp where sp.user_id = s.user_id), '[]'::json),
            'last_update', (select max(m.created_at) from public.inventory_movements m where m.created_by = s.user_id))
          order by s.full_name), '[]'::json)
     from public.staff s left join auth.users u on u.id = s.user_id
    where s.role = 'availability');
end $$;

-- ============================================================================================================
-- Capacidad: el ADMIN DEL OPERADOR la cambia y bloquea días de SUS productos, igual que el administrador (que sigue con todo).
-- ============================================================================================================
create or replace function public.inventory_can_manage(p_experience text) returns void
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.app_role();
begin
  if r = 'admin' then return; end if;
  if r = 'availability' and public.app_av_level() = 'operator' and p_experience = any(public.app_products()) then return; end if;
  raise exception 'forbidden' using errcode = '42501';
end $$;

create or replace function public.admin_inventory_config() returns json
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.app_role(); allowed text[];
begin
  if r = 'admin' then allowed := array['parasail'];
  elsif r = 'availability' and public.app_av_level() = 'operator' then allowed := public.app_products();
  else raise exception 'forbidden' using errcode = '42501';
  end if;
  return json_build_object(
    'turns', coalesce((select json_agg(json_build_object('experience_id', experience_id, 'turn', turn, 'capacity', capacity, 'active', active, 'updated_at', updated_at)
                        order by experience_id, turn) from public.inventory_turns where experience_id = any(allowed)), '[]'::json),
    'overrides', coalesce((select json_agg(json_build_object('experience_id', experience_id, 'date', date, 'turn', turn, 'capacity', capacity, 'reason', reason)
                        order by date, experience_id, turn) from public.inventory_overrides where date >= public.bogota_date(now()) and experience_id = any(allowed)), '[]'::json));
end $$;

create or replace function public.admin_save_inventory_turn(p_experience text, p_turn text, p_capacity int, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  perform public.inventory_can_manage(p_experience);
  if p_turn is null or p_turn !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  if p_capacity is not null and p_capacity not between 0 and 10000 then raise exception 'invalid_capacity'; end if;
  insert into public.inventory_turns (experience_id, turn, capacity, active, updated_by)
  values (p_experience, p_turn, p_capacity, coalesce(p_active, true), auth.uid())
  on conflict (experience_id, turn) do update set capacity = excluded.capacity, active = excluded.active, updated_by = excluded.updated_by;
end $$;

create or replace function public.admin_set_inventory_override(p_experience text, p_from date, p_to date, p_turn text, p_capacity int, p_reason text default null) returns int
language plpgsql security definer set search_path = public as
$$
declare n int;
begin
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  perform public.inventory_can_manage(p_experience);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'invalid_range'; end if;
  if p_capacity is not null and p_capacity not between 0 and 10000 then raise exception 'invalid_capacity'; end if;
  if p_turn is not null and not exists (select 1 from public.inventory_turns where experience_id = p_experience and turn = p_turn and active) then raise exception 'turn_not_available'; end if;
  if p_reason is not null and char_length(btrim(p_reason)) > 200 then raise exception 'note_too_long'; end if;
  if p_capacity is null then
    delete from public.inventory_overrides o
     where o.experience_id = p_experience and o.date between p_from and p_to and (p_turn is null or o.turn = p_turn);
    get diagnostics n = row_count;
    return n;
  end if;
  insert into public.inventory_overrides (experience_id, date, turn, capacity, reason, updated_by)
  select p_experience, d::date, t.turn, p_capacity, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid()
    from generate_series(p_from, p_to, interval '1 day') d
    cross join public.inventory_turns t
   where t.experience_id = p_experience and t.active and (p_turn is null or t.turn = p_turn)
  on conflict (experience_id, date, turn) do update set capacity = excluded.capacity, reason = excluded.reason, updated_by = excluded.updated_by;
  get diagnostics n = row_count;
  return n;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('app_av_level', 'av_sees_all', 'admin_set_staff_level', 'availability_set_attendance', 'availability_report_payment',
             'availability_pending_payments', 'availability_profile', 'admin_availability_users', 'admin_inventory_config', 'admin_save_inventory_turn',
             'admin_set_inventory_override')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'inventory_can_manage'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
