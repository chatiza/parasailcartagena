-- ============================================================================================================
-- Control de disponibilidad (inventario centralizado) · rol «Control de disponibilidad» · avisos de WhatsApp por producto
--
-- Qué agrega:
--   1. Rol `availability` («Control de disponibilidad»): guías, proveedores y responsables de cada experiencia. NO venden en el sistema:
--      consultan las reservas de la empresa (solo de los productos que el administrador les autoriza, dinero solo de lectura), marcan la
--      asistencia y reportan las unidades que venden POR FUERA. Productos autorizados: `staff_products`.
--   2. Inventario único compartido por la web, el panel del administrador, el de asesores y el de disponibilidad:
--        · inventory_turns      → capacidad base por producto y horario (turno «HH:MM»). Capacidad vacía = SIN CONTROL (como hasta hoy).
--        · inventory_overrides  → capacidad de un día concreto (cerrar un día con 0, o cambiar el cupo esa fecha).
--        · inventory_movements  → unidades vendidas por fuera por cada usuario de disponibilidad. Solo se agregan filas: un error se
--                                  corrige con un AJUSTE que apunta al movimiento original (nada se edita ni se borra).
--      Disponibles = capacidad − reservas de la empresa (confirmadas + pagos en curso) − unidades de proveedores.
--   3. Disparador anti-sobreventa en `bookings` (cubre TODOS los canales: web, venta manual, reprogramar, cambiar personas o producto):
--      bloquea el cupo (producto, fecha, horario) con un candado transaccional y rechaza con `sold_out` lo que no cabe. Un PAGO que llega
--      (aviso de Bold, conciliación, verificar un pago) NUNCA se rechaza: si deja sobrecupo, queda una advertencia en Errores de integración.
--      Una reserva web con el link de pago abierto RETIENE su cupo 45 minutos (link de 30 min + margen del vencimiento automático).
--   4. Privacidad entre proveedores: cada usuario de disponibilidad ve SOLO sus movimientos. El administrador NO puede leer la tabla de
--      movimientos (no tiene política RLS) ni su detalle en la auditoría (la tabla no se audita: ella misma es el registro inmutable).
--      Solo recibe el TOTAL comprometido por proveedores y la fecha de la última actualización de cada usuario.
--   5. Avisos de WhatsApp por persona y producto: `whatsapp_recipient_products` (matriz número × producto). Sin fila = encendido, así los
--      números que ya reciben avisos siguen recibiendo todo hasta que el administrador apague algo.
--
-- SOLO AGREGA: no cambia reservas, pagos, precios, comisiones ni el flujo de cobro. Mientras no se configure ninguna capacidad, nada se
-- bloquea (la web y la venta manual funcionan exactamente igual). Idempotente y en una transacción: si algo falla, no se aplica nada.
-- ============================================================================================================
begin;

-- ============================================================================================================
-- 1. Rol «Control de disponibilidad»
-- ============================================================================================================
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.staff'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%advisor%' loop
    execute format('alter table public.staff drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.staff add constraint staff_role_check check (role in ('admin', 'advisor', 'provider', 'reception', 'availability'));

-- Productos que cada usuario de disponibilidad puede ver y reportar (uno por fila; sin fila = no autorizado).
create table if not exists public.staff_products (
  user_id uuid not null references public.staff (user_id) on delete cascade,
  experience_id text not null check (experience_id in ('parasail')),
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (user_id, experience_id)
);
comment on table public.staff_products is 'Productos autorizados de cada usuario «Control de disponibilidad». Los asigna el administrador.';

-- Productos autorizados de quien llama (vacío si no es un usuario de disponibilidad ACTIVO).
create or replace function public.app_products() returns text[]
language sql stable security definer set search_path = public as
$$
  select coalesce(array_agg(sp.experience_id order by sp.experience_id), '{}')
    from public.staff_products sp join public.staff s on s.user_id = sp.user_id
   where sp.user_id = auth.uid() and s.active and s.role = 'availability'
$$;

create or replace function public.admin_create_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid default null) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'reception', 'availability') then raise exception 'invalid_role'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  insert into public.staff (user_id, role, full_name, provider_id) values (p_user, p_role, btrim(p_full_name), case when p_role = 'provider' then p_provider end);
end $$;

create or replace function public.admin_update_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'reception', 'availability') then raise exception 'invalid_role'; end if;
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'cannot_demote_self'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  update public.staff set role = p_role, full_name = btrim(p_full_name), provider_id = case when p_role = 'provider' then p_provider end, active = p_active
   where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
  -- Si deja de ser usuario de disponibilidad, pierde sus productos (al volver a serlo, el administrador los asigna de nuevo).
  if p_role <> 'availability' then delete from public.staff_products where user_id = p_user; end if;
end $$;

-- ============================================================================================================
-- 2. Inventario: horarios con capacidad, capacidad por día y movimientos de proveedores
-- ============================================================================================================
create table if not exists public.inventory_turns (
  experience_id text not null check (experience_id in ('parasail')),
  turn text not null check (turn ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  capacity int check (capacity is null or capacity between 0 and 10000),   -- null = sin control de cupo
  active boolean not null default true,                                    -- false = horario retirado (no se ofrece ni se controla)
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (experience_id, turn)
);
comment on table public.inventory_turns is 'Capacidad base por producto y horario (turno HH:MM). Capacidad null = sin control de cupo. Se aplica a todas las fechas salvo que inventory_overrides diga otra cosa.';

-- Las salidas de Parasail aún no están confirmadas: no se siembran horarios ni cupos (no se inventan). El administrador los crea en
-- Disponibilidad → Configurar.

create table if not exists public.inventory_overrides (
  experience_id text not null,
  date date not null,
  turn text not null,
  capacity int not null check (capacity between 0 and 10000),
  reason text check (reason is null or char_length(reason) <= 200),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (experience_id, date, turn),
  foreign key (experience_id, turn) references public.inventory_turns (experience_id, turn)
);
comment on table public.inventory_overrides is 'Capacidad de un día concreto (p. ej. 0 = día cerrado, o menos caballos ese día). Manda sobre la capacidad base.';

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null,                       -- usuario de disponibilidad que reportó (sin llave foránea: el registro sobrevive a la cuenta)
  experience_id text not null check (experience_id in ('parasail')),
  activity_date date not null,
  turn text not null check (turn ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  units int not null check (units <> 0 and units between -10000 and 10000),
  kind text not null check (kind in ('sale', 'adjustment')),
  corrects_id uuid references public.inventory_movements (id),
  note text check (note is null or char_length(note) <= 300),
  constraint inventory_movement_shape check (
    (kind = 'sale' and units > 0 and corrects_id is null)
    or (kind = 'adjustment' and corrects_id is not null and note is not null and char_length(btrim(note)) >= 3)
  )
);
-- Nombre del cliente que anota el proveedor (lo agregó 20261215000000; va también aquí para que este archivo deje todo igual).
alter table public.inventory_movements add column if not exists customer_name text;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.inventory_movements'::regclass and conname = 'inventory_movements_customer_name_check') then
    alter table public.inventory_movements add constraint inventory_movements_customer_name_check
      check (customer_name is null or char_length(btrim(customer_name)) between 2 and 120);
  end if;
end $$;
comment on table public.inventory_movements is 'Unidades vendidas POR FUERA por los usuarios de disponibilidad (no son ventas de la empresa). Solo se agregan filas; un error se corrige con un ajuste (kind=adjustment, corrects_id). Cada usuario ve solo las suyas; el administrador solo ve totales.';
create index if not exists inventory_movements_slot_idx on public.inventory_movements (experience_id, activity_date, turn);
create index if not exists inventory_movements_user_idx on public.inventory_movements (created_by, created_at desc);
create index if not exists inventory_movements_corrects_idx on public.inventory_movements (corrects_id) where corrects_id is not null;

-- El registro de movimientos no se reescribe ni se borra (ni con la llave de servicio).
create or replace function public.inventory_movements_immutable() returns trigger language plpgsql as
$$ begin raise exception 'inventory_movement_immutable' using hint = 'Los movimientos no se editan ni se borran: registra un ajuste.'; end $$;
drop trigger if exists inventory_movements_no_change on public.inventory_movements;
create trigger inventory_movements_no_change before update or delete on public.inventory_movements for each row execute function public.inventory_movements_immutable();
drop trigger if exists inventory_movements_no_truncate on public.inventory_movements;
create trigger inventory_movements_no_truncate before truncate on public.inventory_movements for each statement execute function public.inventory_movements_immutable();

drop trigger if exists inventory_turns_touch on public.inventory_turns;
create trigger inventory_turns_touch before update on public.inventory_turns for each row execute function public.touch_updated_at_generic();
drop trigger if exists inventory_overrides_touch on public.inventory_overrides;
create trigger inventory_overrides_touch before update on public.inventory_overrides for each row execute function public.touch_updated_at_generic();

-- Auditoría de la CONFIGURACIÓN (la hace el administrador). Los movimientos NO se auditan: el detalle de lo que vende cada proveedor
-- no debe llegar a la auditoría que lee el administrador; la tabla de movimientos ya es inmutable y guarda quién y cuándo.
drop trigger if exists audit_inventory_turns on public.inventory_turns;
create trigger audit_inventory_turns after insert or update or delete on public.inventory_turns for each row execute function public.audit_row();
drop trigger if exists audit_inventory_overrides on public.inventory_overrides;
create trigger audit_inventory_overrides after insert or update or delete on public.inventory_overrides for each row execute function public.audit_row();
drop trigger if exists audit_staff_products on public.staff_products;
create trigger audit_staff_products after insert or update or delete on public.staff_products for each row execute function public.audit_row();

-- ---------- Reglas del inventario (una sola definición para todos los canales) ----------

-- Horario de una reserva: la salida de la web → su hora (PENDIENTE: horarios web de Parasail); la venta manual → su hora escrita.
create or replace function public.inventory_slot_time(p_experience text, p_slot text, p_start_time text) returns text
language sql immutable as
$$
  select case
    when p_slot = 'manual' then p_start_time
  end
$$;

-- Turno de inventario: la hora si es un horario activo del producto; si el producto tiene UN solo horario activo, ese (p. ej. una sola
-- salida al día aunque la venta manual diga otra hora); si no, la hora tal cual (o null si no se escribió).
create or replace function public.inventory_turn(p_experience text, p_slot text, p_start_time text) returns text
language plpgsql stable security definer set search_path = public as
$$
declare t text := public.inventory_slot_time(p_experience, p_slot, p_start_time); only text; n int;
begin
  if p_experience not in ('parasail') then return t; end if;
  if t is not null and exists (select 1 from public.inventory_turns where experience_id = p_experience and turn = t and active) then return t; end if;
  select count(*), min(turn) into n, only from public.inventory_turns where experience_id = p_experience and active;
  if n = 1 then return only; end if;
  return t;
end $$;

-- Capacidad efectiva de un horario en una fecha: la del día si existe; si no, la base. null = sin control (o horario retirado).
create or replace function public.inventory_capacity(p_experience text, p_date date, p_turn text) returns int
language sql stable security definer set search_path = public as
$$
  select case when t.active then coalesce(o.capacity, t.capacity) end
    from public.inventory_turns t
    left join public.inventory_overrides o on o.experience_id = t.experience_id and o.turn = t.turn and o.date = p_date
   where t.experience_id = p_experience and t.turn = p_turn
$$;

-- ¿El producto tiene algún horario con cupo controlado ese día?
create or replace function public.inventory_controlled(p_experience text, p_date date) returns boolean
language sql stable security definer set search_path = public as
$$
  select exists (select 1 from public.inventory_turns t where t.experience_id = p_experience and t.active
                  and public.inventory_capacity(p_experience, p_date, t.turn) is not null)
$$;

-- ¿Esta reserva ocupa cupo? Confirmadas, con cambio pedido o finalizadas: sí. Con el pago en línea en curso (link abierto o primer intento
-- rechazado que se puede reintentar): sí, durante 45 minutos desde que se creó; después el cupo se libera aunque el aviso de vencido tarde.
create or replace function public.inventory_holds(p_status text, p_booking_status text, p_created timestamptz) returns boolean
language sql stable as
$$
  select p_booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
      or (p_booking_status = 'pending_confirmation' and p_status in ('pending_payment', 'payment_failed') and p_created > now() - interval '45 minutes')
$$;

-- Candado del cupo (producto, fecha, horario) hasta el final de la transacción: dos ventas del mismo cupo se ponen en fila.
create or replace function public.inventory_lock(p_experience text, p_date date, p_turn text) returns void
language sql volatile as
$$ select pg_advisory_xact_lock(hashtextextended('parasail-inventory|' || p_experience || '|' || p_date::text || '|' || coalesce(p_turn, '-'), 0)) $$;

-- Ocupación de un cupo, leída DESPUÉS del candado (función volátil: ve lo que otras transacciones ya confirmaron).
create or replace function public.inventory_usage(p_experience text, p_date date, p_turn text, p_exclude uuid default null,
                                                  out company int, out held int, out providers int)
language plpgsql volatile security definer set search_path = public as
$$
begin
  select coalesce(sum(b.adults + b.children) filter (where b.booking_status <> 'pending_confirmation'), 0)::int,
         coalesce(sum(b.adults + b.children) filter (where b.booking_status = 'pending_confirmation'), 0)::int
    into company, held
    from public.bookings b
   where b.experience_id = p_experience and b.date = p_date and b.id is distinct from p_exclude
     and public.inventory_holds(b.status, b.booking_status, b.created_at)
     and public.inventory_turn(b.experience_id, b.slot_id, b.start_time) = p_turn;
  select coalesce(sum(m.units), 0)::int into providers
    from public.inventory_movements m
   where m.experience_id = p_experience and m.activity_date = p_date and m.turn = p_turn;
end $$;

-- ---------- Disparador anti-sobreventa (todos los canales escriben en bookings) ----------
create or replace function public.bookings_inventory_guard() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  pax int := new.adults + new.children;
  new_turn text; old_turn text; old_holds boolean := false; cap int; u record; enforce boolean;
begin
  if new.experience_id not in ('parasail') then return new; end if;
  if not public.inventory_holds(new.status, new.booking_status, new.created_at) then return new; end if;
  new_turn := public.inventory_turn(new.experience_id, new.slot_id, new.start_time);

  if tg_op = 'UPDATE' then
    old_holds := old.experience_id in ('parasail') and public.inventory_holds(old.status, old.booking_status, old.created_at);
    old_turn := public.inventory_turn(old.experience_id, old.slot_id, old.start_time);
    -- Mismo cupo y las mismas personas o menos: no hay nada que comprobar.
    if old_holds and new.experience_id = old.experience_id and new.date = old.date and new_turn is not distinct from old_turn
       and pax <= old.adults + old.children then
      return new;
    end if;
  end if;
  -- Alta o cambio de cupo/personas de una reserva que ya ocupaba cupo: control estricto. Una reserva que EMPIEZA a ocupar cupo por un cambio
  -- de estado (llegó el pago o se verificó) no se rechaza nunca: el dinero ya entró.
  enforce := tg_op = 'INSERT' or old_holds;

  if new_turn is null or not exists (select 1 from public.inventory_turns where experience_id = new.experience_id and turn = new_turn and active) then
    if enforce and public.inventory_controlled(new.experience_id, new.date) then
      if new_turn is null then raise exception 'turn_required' using hint = 'Este producto tiene cupos por horario: indica la hora de la actividad.'; end if;
      raise exception 'turn_not_available' using hint = 'Esa hora no es un horario con cupo de este producto. Elige uno de sus horarios.';
    end if;
    return new;
  end if;

  cap := public.inventory_capacity(new.experience_id, new.date, new_turn);
  if cap is null then return new; end if;
  perform public.inventory_lock(new.experience_id, new.date, new_turn);
  select * into u from public.inventory_usage(new.experience_id, new.date, new_turn, new.id);
  if u.company + u.held + u.providers + pax > cap then
    if enforce then
      raise exception 'sold_out' using hint = format('Quedan %s cupos para %s el %s a las %s.', greatest(cap - u.company - u.held - u.providers, 0), new.experience_id, new.date, new_turn);
    end if;
    insert into public.integration_log (source, level, message, booking_id, detail)
    values ('inventory', 'warning', format('Sobrecupo: un pago confirmó %s cupo(s) de %s el %s a las %s sin cupo libre (capacidad %s, ya ocupados %s). Revisa la disponibilidad.',
                                           pax, new.experience_id, new.date, new_turn, cap, u.company + u.held + u.providers),
            new.id, jsonb_build_object('experience_id', new.experience_id, 'date', new.date, 'turn', new_turn, 'capacity', cap,
                                       'company', u.company, 'held', u.held, 'providers', u.providers, 'pax', pax));
  end if;
  return new;
end $$;
-- Nombre con «zz»: los disparadores BEFORE corren en orden alfabético y este debe ir después de bookings_state_sync_t (que pasa la reserva
-- a confirmada cuando llega el pago).
drop trigger if exists bookings_zz_inventory_guard_t on public.bookings;
create trigger bookings_zz_inventory_guard_t
  before insert or update of status, booking_status, experience_id, date, slot_id, start_time, adults, children on public.bookings
  for each row execute function public.bookings_inventory_guard();

-- ============================================================================================================
-- 3. Tablero de disponibilidad (administrador, asesores y usuarios de disponibilidad) y disponibilidad pública (web)
-- ============================================================================================================

-- Una fila por producto × fecha × horario activo. Según quién llama:
--   · administrador y asesores: todos los productos; `providers` es el TOTAL de los proveedores (nunca quién vendió qué).
--   · usuario de disponibilidad: solo sus productos; `mine` (lo suyo) y `others` (el resto de canales externos, en total).
create or replace function public.availability_board(p_from date, p_to date, p_experience text default null) returns json
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.require_role('admin', 'advisor', 'availability'); allowed text[]; me uuid := auth.uid();
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'invalid_range'; end if;
  allowed := case when r = 'availability' then public.app_products() else array['parasail'] end;
  if p_experience is not null then allowed := array(select unnest(allowed) intersect select p_experience); end if;
  return (
    with days as (select d::date as date from generate_series(p_from, p_to, interval '1 day') d),
    grid as (
      select t.experience_id, d.date, t.turn, public.inventory_capacity(t.experience_id, d.date, t.turn) as capacity,
             (select o.reason from public.inventory_overrides o where o.experience_id = t.experience_id and o.date = d.date and o.turn = t.turn) as override_reason,
             exists (select 1 from public.inventory_overrides o where o.experience_id = t.experience_id and o.date = d.date and o.turn = t.turn) as overridden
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
      select m.experience_id, m.activity_date as date, m.turn, sum(m.units) as total, sum(m.units) filter (where m.created_by = me) as mine
        from public.inventory_movements m
       where m.activity_date between p_from and p_to and m.experience_id = any(allowed)
       group by 1, 2, 3),
    rows as (
      select g.experience_id, g.date, g.turn, g.capacity, g.overridden, g.override_reason,
             coalesce(bk.company, 0)::int as company, coalesce(bk.company_n, 0)::int as company_n, coalesce(bk.held, 0)::int as held,
             coalesce(mv.total, 0)::int as providers, coalesce(mv.mine, 0)::int as mine
        from grid g
        left join bk on bk.experience_id = g.experience_id and bk.date = g.date and bk.turn = g.turn
        left join mv on mv.experience_id = g.experience_id and mv.date = g.date and mv.turn = g.turn)
    select json_build_object(
      'from', p_from, 'to', p_to, 'role', r, 'products', to_json(allowed),
      'slots', coalesce((select json_agg(
          case when r = 'availability' then json_build_object(
              'experience_id', x.experience_id, 'date', x.date, 'turn', x.turn, 'capacity', x.capacity,
              'company', x.company + x.held, 'mine', x.mine, 'others', x.providers - x.mine,
              'available', case when x.capacity is null then null else greatest(x.capacity - x.company - x.held - x.providers, 0) end)
          else json_build_object(
              'experience_id', x.experience_id, 'date', x.date, 'turn', x.turn, 'capacity', x.capacity,
              'overridden', x.overridden, 'override_reason', x.override_reason,
              'company', x.company, 'company_n', x.company_n, 'held', x.held, 'providers', x.providers,
              'available', case when x.capacity is null then null else greatest(x.capacity - x.company - x.held - x.providers, 0) end,
              'over', case when x.capacity is null then 0 else greatest(x.company + x.held + x.providers - x.capacity, 0) end)
          end order by x.date, x.experience_id, x.turn) from rows x), '[]'::json),
      -- Reservas que ocupan cupo pero no tienen un horario del inventario (p. ej. venta manual de parasail sin hora): solo se cuentan para avisar.
      'unassigned', case when r = 'availability' then '[]'::json else coalesce((
          select json_agg(json_build_object('experience_id', b2.experience_id, 'date', b2.date, 'pax', b2.pax, 'bookings', b2.n) order by b2.date)
            from (select b.experience_id, b.date, sum(b.adults + b.children)::int as pax, count(*)::int as n
                    from public.bookings b
                   where b.date between p_from and p_to and b.experience_id = any(allowed)
                     and public.inventory_holds(b.status, b.booking_status, b.created_at)
                     and not exists (select 1 from public.inventory_turns t where t.experience_id = b.experience_id and t.active
                                      and t.turn = public.inventory_turn(b.experience_id, b.slot_id, b.start_time))
                   group by 1, 2) b2), '[]'::json) end
    )
  );
end $$;

-- Disponibilidad para la web: SOLO números (cupos libres por fecha y horario) de los horarios con cupo controlado. La usa el servidor
-- (llave de servicio) en /api/availability; ningún usuario la llama directamente.
create or replace function public.public_availability(p_experience text, p_from date, p_to date) returns json
language sql stable security definer set search_path = public as
$$
  with days as (select d::date as date from generate_series(p_from, least(p_to, p_from + 200), interval '1 day') d),
  grid as (
    select d.date, t.turn, public.inventory_capacity(p_experience, d.date, t.turn) as capacity
      from public.inventory_turns t cross join days d
     where t.experience_id = p_experience and t.active),
  bk as (
    select b.date, public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn, sum(b.adults + b.children) as pax
      from public.bookings b
     where b.experience_id = p_experience and b.date between p_from and least(p_to, p_from + 200)
       and public.inventory_holds(b.status, b.booking_status, b.created_at)
     group by 1, 2),
  mv as (
    select m.activity_date as date, m.turn, sum(m.units) as units
      from public.inventory_movements m
     where m.experience_id = p_experience and m.activity_date between p_from and least(p_to, p_from + 200)
     group by 1, 2)
  select coalesce(json_object_agg(x.date, x.turns), '{}'::json) from (
    select g.date, json_object_agg(g.turn, greatest(g.capacity - coalesce(bk.pax, 0) - coalesce(mv.units, 0), 0)) as turns
      from grid g
      left join bk on bk.date = g.date and bk.turn = g.turn
      left join mv on mv.date = g.date and mv.turn = g.turn
     where g.capacity is not null
     group by g.date) x
$$;

-- ============================================================================================================
-- 4. Usuario de disponibilidad: perfil, reservas de la empresa, asistencia y unidades vendidas por fuera
-- ============================================================================================================

-- Perfil propio: nombre, correo, productos autorizados y sus horarios activos.
create or replace function public.availability_profile() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('availability');
  return (
    select json_build_object('full_name', s.full_name, 'email', u.email, 'created_at', s.created_at,
             'products', coalesce((select json_agg(json_build_object('experience_id', p.e,
                  'turns', coalesce((select json_agg(t.turn order by t.turn) from public.inventory_turns t where t.experience_id = p.e and t.active), '[]'::json))
                  order by p.e) from unnest(public.app_products()) as p(e)), '[]'::json),
             'last_update', (select max(m.created_at) from public.inventory_movements m where m.created_by = s.user_id))
      from public.staff s left join auth.users u on u.id = s.user_id
     where s.user_id = auth.uid());
end $$;

-- Reservas de la EMPRESA (web y ventas manuales) de los productos autorizados. Datos del cliente y dinero SOLO de lectura.
-- Propietario = postgres (como ops_bookings): el filtro por rol y producto vive aquí, así el usuario no necesita permiso sobre bookings.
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
  -- Hotel de recogida: lo agregó 20261209000000_availability_pickup.sql. Va también aquí para que volver a aplicar este archivo
  -- después de esa migración no falle (una vista no se puede reemplazar con menos columnas).
  nullif(btrim(b.lodging), '') as lodging
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
where public.app_role() = 'availability'
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and b.experience_id = any(public.app_products());

-- Asistencia (pendiente / asistió / no asistió) de una reserva de sus productos. No toca precios, pagos, abonos ni saldos.
create or replace function public.availability_set_attendance(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; today date := public.bogota_date(now());
begin
  perform public.require_role('availability');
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

-- La firma cambia (un parámetro nuevo al final): se quita la anterior para que la API no encuentre dos funciones con el mismo nombre.
drop function if exists public.record_inventory_units(text, date, text, int, text);

-- Registrar unidades vendidas por fuera (con el nombre del cliente, opcional). Descuenta del inventario general de inmediato.
create or replace function public.record_inventory_units(p_experience text, p_date date, p_turn text, p_units int, p_note text default null, p_customer text default null) returns json
language plpgsql security definer set search_path = public as
$$
declare today date := public.bogota_date(now()); t text; n int; cap int; u record; id uuid; left_after int; note text := nullif(btrim(coalesce(p_note, '')), '');
        customer text := nullif(regexp_replace(btrim(coalesce(p_customer, '')), '\s+', ' ', 'g'), '');
begin
  perform public.require_role('availability');
  if p_experience is null or not (p_experience = any(public.app_products())) then raise exception 'product_not_authorized'; end if;
  if p_date is null or p_date < today or p_date > today + 365 then raise exception 'invalid_date'; end if;
  if p_units is null or p_units < 1 or p_units > 1000 then raise exception 'invalid_units'; end if;
  if note is not null and char_length(note) > 300 then raise exception 'note_too_long'; end if;
  if customer is not null and char_length(customer) not between 2 and 120 then raise exception 'invalid_customer_name'; end if;
  t := nullif(btrim(coalesce(p_turn, '')), '');
  if t is null then
    select count(*), min(turn) into n, t from public.inventory_turns where experience_id = p_experience and active;
    if n <> 1 then raise exception 'turn_required'; end if;
  elsif not exists (select 1 from public.inventory_turns where experience_id = p_experience and turn = t and active) then
    raise exception 'turn_not_available';
  end if;
  perform public.inventory_lock(p_experience, p_date, t);
  cap := public.inventory_capacity(p_experience, p_date, t);
  if cap is not null then
    select * into u from public.inventory_usage(p_experience, p_date, t);
    if u.company + u.held + u.providers + p_units > cap then
      raise exception 'sold_out' using hint = format('Quedan %s cupos.', greatest(cap - u.company - u.held - u.providers, 0));
    end if;
    left_after := cap - u.company - u.held - u.providers - p_units;
  end if;
  insert into public.inventory_movements (created_by, experience_id, activity_date, turn, units, kind, note, customer_name)
  values (auth.uid(), p_experience, p_date, t, p_units, 'sale', note, customer) returning inventory_movements.id into id;
  return json_build_object('id', id, 'turn', t, 'available', left_after);
end $$;

-- Corregir un reporte propio: se indica la cantidad CORRECTA y se registra la diferencia como ajuste (el reporte original no cambia).
create or replace function public.correct_inventory_movement(p_id uuid, p_new_units int, p_reason text) returns json
language plpgsql security definer set search_path = public as
$$
declare m public.inventory_movements; net int; delta int; cap int; u record; id uuid; reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform public.require_role('availability');
  select * into m from public.inventory_movements where inventory_movements.id = p_id and created_by = auth.uid() and kind = 'sale';
  if not found then raise exception 'not_found'; end if;
  if not (m.experience_id = any(public.app_products())) then raise exception 'product_not_authorized'; end if;
  if reason is null or char_length(reason) < 3 then raise exception 'reason_required'; end if;
  if char_length(reason) > 300 then raise exception 'note_too_long'; end if;
  if p_new_units is null or p_new_units < 0 or p_new_units > 1000 then raise exception 'invalid_units'; end if;
  perform public.inventory_lock(m.experience_id, m.activity_date, m.turn);
  select m.units + coalesce(sum(a.units), 0) into net from public.inventory_movements a where a.corrects_id = m.id;
  delta := p_new_units - net;
  if delta = 0 then raise exception 'no_change'; end if;
  cap := public.inventory_capacity(m.experience_id, m.activity_date, m.turn);
  if delta > 0 and cap is not null then
    select * into u from public.inventory_usage(m.experience_id, m.activity_date, m.turn);
    if u.company + u.held + u.providers + delta > cap then
      raise exception 'sold_out' using hint = format('Quedan %s cupos.', greatest(cap - u.company - u.held - u.providers, 0));
    end if;
  end if;
  insert into public.inventory_movements (created_by, experience_id, activity_date, turn, units, kind, corrects_id, note)
  values (auth.uid(), m.experience_id, m.activity_date, m.turn, delta, 'adjustment', m.id, reason) returning inventory_movements.id into id;
  return json_build_object('id', id, 'units', p_new_units, 'delta', delta);
end $$;

-- Historial propio (RLS de la tabla: cada quien ve solo lo suyo). En cada reporte, cuántas unidades quedan después de sus ajustes.
create or replace view public.my_inventory_movements with (security_invoker = true) as
select m.id, m.created_at, m.experience_id, m.activity_date, m.turn, m.units, m.kind, m.corrects_id, m.note,
       case when m.kind = 'sale' then m.units + coalesce((select sum(a.units) from public.inventory_movements a where a.corrects_id = m.id), 0) end::int as net_units,
       m.customer_name
  from public.inventory_movements m;

-- ============================================================================================================
-- 5. Administración: capacidad, usuarios de disponibilidad y sus productos
-- ============================================================================================================
create or replace function public.admin_inventory_config() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return json_build_object(
    'turns', coalesce((select json_agg(json_build_object('experience_id', experience_id, 'turn', turn, 'capacity', capacity, 'active', active, 'updated_at', updated_at)
                        order by experience_id, turn) from public.inventory_turns), '[]'::json),
    'overrides', coalesce((select json_agg(json_build_object('experience_id', experience_id, 'date', date, 'turn', turn, 'capacity', capacity, 'reason', reason)
                        order by date, experience_id, turn) from public.inventory_overrides where date >= public.bogota_date(now())), '[]'::json));
end $$;

-- Capacidad base de un horario (crea el horario si no existe). Capacidad null = sin control; active = false = horario retirado.
create or replace function public.admin_save_inventory_turn(p_experience text, p_turn text, p_capacity int, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  if p_turn is null or p_turn !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  if p_capacity is not null and p_capacity not between 0 and 10000 then raise exception 'invalid_capacity'; end if;
  insert into public.inventory_turns (experience_id, turn, capacity, active, updated_by)
  values (p_experience, p_turn, p_capacity, coalesce(p_active, true), auth.uid())
  on conflict (experience_id, turn) do update set capacity = excluded.capacity, active = excluded.active, updated_by = excluded.updated_by;
end $$;

-- Capacidad de días concretos (un rango; un horario o todos los activos). p_capacity null = quitar la excepción y volver a la base.
create or replace function public.admin_set_inventory_override(p_experience text, p_from date, p_to date, p_turn text, p_capacity int, p_reason text default null) returns int
language plpgsql security definer set search_path = public as
$$
declare n int;
begin
  perform public.require_role('admin');
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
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

-- Usuarios de disponibilidad: productos autorizados y cuándo actualizaron por última vez (solo la fecha: nunca qué ni cuánto vendieron).
create or replace function public.admin_availability_users() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(json_build_object(
            'user_id', s.user_id, 'email', u.email, 'full_name', s.full_name, 'active', s.active, 'created_at', s.created_at,
            'products', coalesce((select json_agg(sp.experience_id order by sp.experience_id) from public.staff_products sp where sp.user_id = s.user_id), '[]'::json),
            'last_update', (select max(m.created_at) from public.inventory_movements m where m.created_by = s.user_id))
          order by s.full_name), '[]'::json)
     from public.staff s left join auth.users u on u.id = s.user_id
    where s.role = 'availability');
end $$;

-- Productos autorizados de un usuario de disponibilidad (reemplaza la lista completa).
create or replace function public.admin_set_staff_products(p_user uuid, p_products text[]) returns void
language plpgsql security definer set search_path = public as
$$
declare e text;
begin
  perform public.require_role('admin');
  if not exists (select 1 from public.staff where user_id = p_user and role = 'availability') then raise exception 'not_found'; end if;
  foreach e in array coalesce(p_products, '{}') loop
    if e not in ('parasail') then raise exception 'invalid_experience'; end if;
  end loop;
  delete from public.staff_products where user_id = p_user and not (experience_id = any(coalesce(p_products, '{}')));
  insert into public.staff_products (user_id, experience_id, created_by)
  select p_user, x, auth.uid() from (select distinct unnest(coalesce(p_products, '{}')) as x) y
  on conflict do nothing;
end $$;

-- ============================================================================================================
-- 6. Avisos de WhatsApp por persona y producto (matriz)
-- ============================================================================================================
create table if not exists public.whatsapp_recipient_products (
  id uuid not null default gen_random_uuid() unique,
  recipient_id uuid not null references public.whatsapp_recipients (id) on delete cascade,
  experience_id text not null check (experience_id in ('parasail')),
  enabled boolean not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (recipient_id, experience_id)
);
comment on table public.whatsapp_recipient_products is 'Matriz número × producto de los avisos de venta por WhatsApp. Sin fila = encendido (compatibilidad: los números existentes siguen recibiendo todo).';
drop trigger if exists whatsapp_recipient_products_touch on public.whatsapp_recipient_products;
create trigger whatsapp_recipient_products_touch before update on public.whatsapp_recipient_products for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_whatsapp_recipient_products on public.whatsapp_recipient_products;
create trigger audit_whatsapp_recipient_products after insert or update or delete on public.whatsapp_recipient_products for each row execute function public.audit_row();

create or replace function public.admin_set_recipient_product(p_recipient uuid, p_experience text, p_enabled boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  if p_enabled is null then raise exception 'invalid_data'; end if;
  if not exists (select 1 from public.whatsapp_recipients where id = p_recipient) then raise exception 'not_found'; end if;
  insert into public.whatsapp_recipient_products (recipient_id, experience_id, enabled, updated_by)
  values (p_recipient, p_experience, p_enabled, auth.uid())
  on conflict (recipient_id, experience_id) do update set enabled = excluded.enabled, updated_by = excluded.updated_by
  where public.whatsapp_recipient_products.enabled is distinct from excluded.enabled;
end $$;

-- ============================================================================================================
-- 7. Seguridad: RLS y permisos
-- ============================================================================================================
alter table public.staff_products enable row level security;
alter table public.inventory_turns enable row level security;
alter table public.inventory_overrides enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.whatsapp_recipient_products enable row level security;

revoke all on public.staff_products, public.inventory_turns, public.inventory_overrides, public.inventory_movements,
  public.whatsapp_recipient_products from anon, authenticated;
-- Ni la llave de servicio borra o vacía el registro de movimientos (el código nunca lo hace).
revoke update, delete, truncate on public.inventory_movements from service_role;

grant select on public.staff_products, public.inventory_turns, public.inventory_overrides, public.inventory_movements, public.whatsapp_recipient_products to authenticated;
drop policy if exists staff_products_select on public.staff_products;
create policy staff_products_select on public.staff_products for select to authenticated using (public.is_admin() or user_id = auth.uid());
drop policy if exists inventory_turns_admin_select on public.inventory_turns;
create policy inventory_turns_admin_select on public.inventory_turns for select to authenticated using (public.is_admin());
drop policy if exists inventory_overrides_admin_select on public.inventory_overrides;
create policy inventory_overrides_admin_select on public.inventory_overrides for select to authenticated using (public.is_admin());
-- SOLO el propio usuario de disponibilidad (activo) ve sus movimientos. El administrador NO tiene política aquí: a propósito.
drop policy if exists inventory_movements_own_select on public.inventory_movements;
create policy inventory_movements_own_select on public.inventory_movements for select to authenticated
  using (created_by = auth.uid() and public.app_role() = 'availability');
drop policy if exists whatsapp_recipient_products_admin_select on public.whatsapp_recipient_products;
create policy whatsapp_recipient_products_admin_select on public.whatsapp_recipient_products for select to authenticated using (public.is_admin());

revoke all on public.availability_bookings, public.my_inventory_movements from public, anon, authenticated;
grant select on public.availability_bookings, public.my_inventory_movements to authenticated;

-- Funciones que pueden llamar los usuarios con sesión (cada una valida el rol dentro).
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('app_products', 'admin_create_staff', 'admin_update_staff', 'availability_board', 'availability_profile',
             'availability_set_attendance', 'record_inventory_units', 'correct_inventory_movement', 'admin_inventory_config', 'admin_save_inventory_turn',
             'admin_set_inventory_override', 'admin_availability_users', 'admin_set_staff_products', 'admin_set_recipient_product',
             'inventory_turn', 'inventory_slot_time')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  -- Internas: solo el sistema (los disparadores y funciones de arriba corren como propietario). public_availability: solo el servidor.
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('inventory_capacity', 'inventory_controlled', 'inventory_holds', 'inventory_lock', 'inventory_usage',
             'bookings_inventory_guard', 'inventory_movements_immutable', 'public_availability')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Que la API (PostgREST) vea de inmediato las funciones y vistas nuevas.
notify pgrst, 'reload schema';

commit;
