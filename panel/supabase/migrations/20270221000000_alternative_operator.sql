-- ============================================================================================================
-- OPERADOR ALTERNATIVO (venta por fuera de la capacidad habitual) · Fase 1: la base.
--
-- Ejemplo: el dueño (operador habitual del parasail; su contacto es el contacto del proveedor) no tiene cupos para mañana. El asesor consigue otro operador
-- independiente y registra la venta con él. La reserva queda con su propia asignación, SIN tocar el producto ni su proveedor:
--
--  · bookings.fulfillment: 'regular' (capacidad habitual, por defecto) | 'alternative' (operador alternativo).
--  · bookings.operator_id: el operador final que presta el servicio (un registro de Proveedores). En una reserva habitual se llena con
--    el operador habitual de la experiencia, si está configurado (experience_providers.operator_id; parasail → el dueño).
--  · booking_assignments: historial de cada asignación (no se edita ni se borra). Congela producto, proveedor y operador habituales,
--    proveedor y operador reales con su contacto, motivo, asesor, valor de la venta, lo que se le paga al operador y la utilidad.
--  · set_booking_fulfillment(reserva, datos): el asesor (en sus ventas) o el administrador pasan una reserva a operador alternativo
--    o la devuelven a la capacidad habitual. El valor a pagar al operador alternativo queda fijo en la reserva (como «valor a pagar»
--    manual) y entra en su liquidación como cualquier proveedor.
--  · create_alternative_sale(venta, datos): registra una venta manual YA con operador alternativo. Hace falta para que la reserva no
--    choque con el cupo agotado del habitual y para que el aviso de venta nunca le llegue a quien no corresponde.
--
-- Qué cambia con una reserva alternativa:
--  · NO ocupa cupos del operador habitual ni la bloquea el «sin cupos» (sold_out). Si vuelve a la capacidad habitual, sí se revisa el cupo.
--  · NO aparece en el panel de disponibilidad (el contacto del proveedor, guías) ni en sus conteos.
--  · No admite pagos recibidos por el dueño (received_by = 'owner').
--  · Avisos de WhatsApp: whatsapp_recipients.provider_id liga un número a un proveedor u operador (contacto → proveedor). Un número ligado NO
--    recibe los avisos de una reserva alternativa salvo que sea de su proveedor u operador. Los números sin ligar (administración,
--    finanzas) siguen recibiendo todo. Las reservas habituales no cambian en nada.
--
-- SOLO AGREGA: toda reserva existente queda 'regular' y se comporta igual que hoy. Idempotente y en una transacción.
-- Requiere 20261208000000_availability_control.sql, 20261224000000_availability_levels.sql y 20270212000000_parasail_owner_payments.sql.
-- ============================================================================================================
begin;

-- ---------- 1. Columnas ----------
alter table public.bookings add column if not exists fulfillment text not null default 'regular';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_fulfillment_check') then
    alter table public.bookings add constraint bookings_fulfillment_check check (fulfillment in ('regular', 'alternative'));
  end if;
end $$;
alter table public.bookings add column if not exists operator_id uuid references public.providers (id);
create index if not exists bookings_alternative_idx on public.bookings (date) where fulfillment = 'alternative';
comment on column public.bookings.fulfillment is 'regular = capacidad habitual; alternative = operador alternativo (venta por fuera de capacidad). Solo cambia con set_booking_fulfillment / create_alternative_sale.';
comment on column public.bookings.operator_id is 'Operador final que presta el servicio (puede ser distinto del proveedor que se liquida).';

alter table public.experience_providers add column if not exists operator_id uuid references public.providers (id);
comment on column public.experience_providers.operator_id is 'Operador habitual de la experiencia (parasail: el dueño). Vacío = el mismo proveedor.';

alter table public.whatsapp_recipients add column if not exists provider_id uuid references public.providers (id) on delete set null;
comment on column public.whatsapp_recipients.provider_id is 'Número de un proveedor u operador (contacto → proveedor): no recibe avisos de reservas con operador alternativo que no sean suyas. Vacío = recibe todo (administración, finanzas).';

-- ---------- 2. Historial de asignaciones ----------
create table if not exists public.booking_assignments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  mode text not null check (mode in ('regular', 'alternative')),
  experience_id text not null,
  product_id uuid,
  plan_name text,
  activity_date date not null,
  regular_provider_id uuid,
  regular_provider_name text,
  regular_operator_id uuid,
  regular_operator_name text,
  provider_id uuid,
  provider_name text,
  operator_id uuid,
  operator_name text,
  contact_name text,
  contact_phone text,
  reason text not null check (length(btrim(reason)) >= 5),
  sale_value_cop int not null default 0,   -- lo que paga el cliente (total − descuento)
  cost_cop int,                            -- lo que se le paga al operador (null = según sus reglas)
  margin_cop int,                          -- utilidad de Parasail Cartagena (venta − costo), si hay costo
  advisor_id uuid,
  advisor_name text,
  assigned_by uuid references auth.users (id) on delete set null,
  assigned_at timestamptz not null default now(),
  operator_notified_at timestamptz         -- cuándo se le envió la confirmación al operador (fase 3)
);
create index if not exists booking_assignments_booking_idx on public.booking_assignments (booking_id, assigned_at desc);
create index if not exists booking_assignments_date_idx on public.booking_assignments (activity_date);
comment on table public.booking_assignments is 'Historial de la asignación del servicio de cada reserva (habitual / operador alternativo). Solo se escribe con set_booking_fulfillment y create_alternative_sale.';

alter table public.booking_assignments enable row level security;
revoke all on public.booking_assignments from anon, authenticated;
grant select on public.booking_assignments to authenticated;
-- El administrador ve todo; el asesor, las de sus ventas (cada asesor trabaja su cartera). La reserva se lee aquí con permisos de la
-- función: el asesor no lee la tabla bookings directamente.
create or replace function public.assignment_visible(p_booking uuid) returns boolean
language sql stable security definer set search_path = public as
$$
  select public.app_role() = 'admin'
      or (public.app_role() = 'advisor' and exists (select 1 from public.bookings b where b.id = p_booking and (b.advisor_id = auth.uid() or b.advisor_id is null)))
$$;
revoke all on function public.assignment_visible(uuid) from public, anon;
grant execute on function public.assignment_visible(uuid) to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'booking_assignments' and policyname = 'booking_assignments_staff_select') then
    create policy booking_assignments_staff_select on public.booking_assignments for select to authenticated using (public.assignment_visible(booking_id));
  end if;
end $$;
drop trigger if exists audit_booking_assignments on public.booking_assignments;
create trigger audit_booking_assignments after insert or update or delete on public.booking_assignments for each row execute function public.audit_row();

-- ---------- 3. Proveedor y operador habituales ----------
-- El proveedor que la reserva tendría con la configuración general (el mismo orden que bookings_default_provider).
create or replace function public.regular_provider_for(p_product uuid, p_experience text) returns uuid
language plpgsql stable security definer set search_path = public as
$$
declare v uuid;
begin
  begin
    select n.provider_id into v from public.product_provider_net n join public.providers p on p.id = n.provider_id and p.active
     where n.product_id = coalesce(p_product, public.web_product_for(p_experience));
  exception when others then v := null;
  end;
  if v is null then
    select ep.provider_id into v from public.experience_providers ep join public.providers p on p.id = ep.provider_id and p.active
     where ep.experience_id = p_experience;
  end if;
  return v;
end $$;
revoke all on function public.regular_provider_for(uuid, text) from public, anon, authenticated;

create or replace function public.regular_operator_for(p_experience text) returns uuid
language sql stable security definer set search_path = public as
$$ select ep.operator_id from public.experience_providers ep join public.providers p on p.id = ep.operator_id and p.active where ep.experience_id = p_experience $$;
revoke all on function public.regular_operator_for(text) from public, anon, authenticated;

-- Operador habitual de una experiencia (Proveedores → operador del parasail = el dueño). p_operator null = quitarlo. Solo el administrador.
create or replace function public.set_experience_operator(p_experience text, p_operator uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_operator is not null and not exists (select 1 from public.providers where id = p_operator and active) then raise exception 'provider_required'; end if;
  update public.experience_providers set operator_id = p_operator, updated_at = now() where experience_id = p_experience;
  if not found then raise exception 'provider_required' using hint = 'Primero asigna el proveedor de esa experiencia.'; end if;
end $$;
revoke all on function public.set_experience_operator(text, uuid) from public, anon;
grant execute on function public.set_experience_operator(text, uuid) to authenticated;

-- Ligar un número de «Avisos WhatsApp» a un proveedor u operador (null = sin ligar: recibe todo). Solo el administrador.
create or replace function public.admin_set_recipient_provider(p_recipient uuid, p_provider uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_provider is not null and not exists (select 1 from public.providers where id = p_provider) then raise exception 'provider_required'; end if;
  update public.whatsapp_recipients set provider_id = p_provider, updated_at = now() where id = p_recipient;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.admin_set_recipient_provider(uuid, uuid) from public, anon;
grant execute on function public.admin_set_recipient_provider(uuid, uuid) to authenticated;

-- ---------- 4. Al crear una reserva: la asignación de esa transacción y el operador habitual ----------
-- create_alternative_sale deja en la transacción (parasail.assignment) el proveedor y el operador alternativos; este disparador los pone en
-- la reserva ANTES del proveedor por defecto y del control de cupos («aa» corre antes que «default_provider» y que «zz_inventory_guard»).
create or replace function public.bookings_fulfillment_init() returns trigger
language plpgsql security definer set search_path = public as
$$
declare a jsonb;
begin
  begin
    a := nullif(current_setting('parasail.assignment', true), '')::jsonb;
  exception when others then a := null;
  end;
  if a is not null then
    new.fulfillment := 'alternative';
    new.provider_id := (a->>'provider_id')::uuid;
    new.operator_id := (a->>'operator_id')::uuid;
  else
    new.fulfillment := 'regular';
    if new.operator_id is null then new.operator_id := public.regular_operator_for(new.experience_id); end if;
  end if;
  return new;
end $$;
revoke all on function public.bookings_fulfillment_init() from public, anon, authenticated;
drop trigger if exists bookings_aa_fulfillment_t on public.bookings;
create trigger bookings_aa_fulfillment_t before insert on public.bookings for each row execute function public.bookings_fulfillment_init();

-- La asignación solo cambia por las dos funciones de abajo (que dejan parasail.fulfillment_ok en la transacción).
create or replace function public.bookings_fulfillment_guard() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if new.fulfillment is distinct from old.fulfillment and coalesce(current_setting('parasail.fulfillment_ok', true), '') <> 'on' then
    raise exception 'use_set_booking_fulfillment';
  end if;
  return new;
end $$;
revoke all on function public.bookings_fulfillment_guard() from public, anon, authenticated;
drop trigger if exists bookings_aa_fulfillment_guard_t on public.bookings;
create trigger bookings_aa_fulfillment_guard_t before update of fulfillment on public.bookings for each row execute function public.bookings_fulfillment_guard();

-- ---------- 5. Cupos: una reserva alternativa no ocupa ni la frena el cupo del habitual ----------
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise notice 'Parche de %: la función no existe en esta base (se omite)', p_name; return; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $$;

-- El control contra la sobreventa: la alternativa no se revisa; si vuelve a la capacidad habitual, se revisa estrictamente.
select pg_temp.patch_fn('bookings_inventory_guard',
  $q$if new.experience_id not in ('parasail') then return new; end if;$q$,
  $q$if new.experience_id not in ('parasail') or new.fulfillment = 'alternative' then return new; end if;$q$);
select pg_temp.patch_fn('bookings_inventory_guard',
  $q$old_holds := old.experience_id in ('parasail') and public.inventory_holds(old.status, old.booking_status, old.created_at);$q$,
  $q$old_holds := old.experience_id in ('parasail') and public.inventory_holds(old.status, old.booking_status, old.created_at) and old.fulfillment = 'regular';$q$);
select pg_temp.patch_fn('bookings_inventory_guard',
  $q$enforce := tg_op = 'INSERT' or old_holds;$q$,
  $q$enforce := tg_op = 'INSERT' or old_holds or (tg_op = 'UPDATE' and old.fulfillment = 'alternative');$q$);
drop trigger if exists bookings_zz_inventory_guard_t on public.bookings;
create trigger bookings_zz_inventory_guard_t
  before insert or update of status, booking_status, experience_id, date, slot_id, start_time, adults, children, fulfillment on public.bookings
  for each row execute function public.bookings_inventory_guard();

-- Conteos de cupos (ocupación, tablero de disponibilidad, disponibilidad de la web y no-shows): solo reservas habituales.
-- La ruta del conductor (driver_board) NO cambia: el conductor sigue viendo la reserva para recogerla.
select pg_temp.patch_fn(f.name, $q$public.inventory_holds(b.status, b.booking_status, b.created_at)$q$,
  $q$public.inventory_holds(b.status, b.booking_status, b.created_at) and b.fulfillment = 'regular'$q$, f.times)
  from (values ('inventory_usage', 1), ('availability_board', 2), ('public_availability', 1), ('availability_no_shows', 1)) f(name, times);

-- El panel de disponibilidad (el contacto del proveedor, guías) no ve las reservas que no opera su equipo. Misma vista que 20261224000000 + la condición.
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
  and b.experience_id = any(public.app_products())
  and b.fulfillment = 'regular';
revoke all on public.availability_bookings from public, anon, authenticated;
grant select on public.availability_bookings to authenticated;

-- ---------- 6. Pagos: el dueño no cobra una reserva que no opera ----------
create or replace function public.payments_owner_guard() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if new.received_by = 'owner' and (tg_op = 'INSERT' or old.received_by is distinct from 'owner' or old.booking_id is distinct from new.booking_id) then
    if not exists (select 1 from public.bookings b where b.id = new.booking_id and false /* Parasail: no hay un dueño aparte que reciba pagos */) then
      raise exception 'owner_only_parasail';
    end if;
    if exists (select 1 from public.bookings b where b.id = new.booking_id and b.fulfillment = 'alternative') then
      raise exception 'owner_not_in_alternative' using hint = 'La reserva la opera un operador alternativo: el dueño no la cobra.';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.payments_owner_guard() from public, anon, authenticated;

-- ---------- 7. Asignar (o devolver) el operador de una reserva ----------
-- p_data (jsonb):
--   mode          'alternative' | 'regular'
--   reason        motivo (mínimo 5 letras), p. ej. «Operador habitual sin disponibilidad de cupos»
--   provider_id   proveedor a quien se le paga (existente)            ┐ uno de los dos
--   new_provider  {name, contact_name, phone} para crearlo al vuelo   ┘ (solo en 'alternative')
--   operator_id   operador final (opcional: por defecto el mismo proveedor)
--   cost_cop      lo que se le paga al operador (obligatorio en 'alternative')
--   contact_name, contact_phone   contacto del operador para esta reserva (opcional; por defecto los del proveedor)
-- Devuelve {booking_id, mode, previous_mode, provider_id, operator_id}.
create or replace function public.fulfillment_apply(p_booking uuid, p_data jsonb, p_new boolean) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  r text := public.require_role('admin', 'advisor');
  b public.bookings; mode text := lower(coalesce(p_data->>'mode', '')); why text := btrim(coalesce(p_data->>'reason', ''));
  prov public.providers; op public.providers; np jsonb := p_data->'new_provider';
  reg_prov uuid; reg_op uuid; cost int; sale int; adv_name text; prev text; cname text; cphone text;
begin
  if mode not in ('regular', 'alternative') then raise exception 'invalid_mode'; end if;
  if length(why) < 5 then raise exception 'reason_required'; end if;
  select * into b from public.bookings where id = p_booking for update;
  if not found then raise exception 'not_found'; end if;
  if r = 'advisor' and b.advisor_id is not null and b.advisor_id <> auth.uid() then raise exception 'forbidden' using errcode = '42501'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if not p_new and public.period_locked(public.bogota_date(b.created_at)) then
    raise exception 'period_closed' using hint = 'El mes de la venta está cerrado. El administrador debe autorizar una corrección extraordinaria.';
  end if;
  if b.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
  prev := case when p_new then 'regular' else b.fulfillment end;
  if not p_new and prev = mode and mode = 'regular' then raise exception 'already_regular'; end if;

  reg_prov := public.regular_provider_for(b.product_id, b.experience_id);
  reg_op := coalesce(public.regular_operator_for(b.experience_id), reg_prov);
  sale := greatest(b.total_cop - coalesce(b.discount_cop, 0), 0);

  perform set_config('parasail.fulfillment_ok', 'on', true);
  if mode = 'alternative' then
    -- Proveedor (a quien se le paga): uno existente o uno nuevo creado aquí mismo (si ya existe con ese nombre, se usa ese).
    if p_data ? 'provider_id' and nullif(p_data->>'provider_id', '') is not null then
      select * into prov from public.providers where id = (p_data->>'provider_id')::uuid and active;
    elsif jsonb_typeof(np) = 'object' and length(btrim(coalesce(np->>'name', ''))) >= 2 then
      select * into prov from public.providers where lower(btrim(name)) = lower(btrim(np->>'name'));
      if not found then
        insert into public.providers (name, contact_name, phone, notes)
        values (btrim(np->>'name'), nullif(btrim(coalesce(np->>'contact_name', '')), ''), nullif(btrim(coalesce(np->>'phone', '')), ''),
                'Operador alternativo (creado desde una reserva)')
        returning * into prov;
      elsif not prov.active then
        raise exception 'provider_inactive';
      end if;
    end if;
    if prov.id is null then raise exception 'provider_required'; end if;
    if nullif(p_data->>'operator_id', '') is not null then
      select * into op from public.providers where id = (p_data->>'operator_id')::uuid and active;
      if not found then raise exception 'operator_required'; end if;
    else
      op := prov;
    end if;
    if (prov.id = reg_prov or reg_prov is null) and op.id = reg_op then raise exception 'same_as_regular' using hint = 'Ese es el operador habitual: elige otro.'; end if;
    if coalesce(p_data->>'cost_cop', '') !~ '^[0-9]{1,9}$' then raise exception 'cost_required'; end if;
    cost := (p_data->>'cost_cop')::int;
    if exists (select 1 from public.payments where booking_id = b.id and received_by = 'owner' and status in ('approved', 'pending_verification')) then
      raise exception 'owner_payment_exists' using hint = 'La reserva tiene un pago recibido por el dueño: corrige quién recibió ese pago primero.';
    end if;
    cname := coalesce(nullif(btrim(coalesce(p_data->>'contact_name', '')), ''), op.contact_name);
    cphone := coalesce(nullif(btrim(coalesce(p_data->>'contact_phone', '')), ''), op.phone);
    perform public.set_reason('Operador alternativo (' || op.name || '): ' || why);
    update public.bookings set fulfillment = 'alternative', provider_id = prov.id, operator_id = op.id,
        commission_cop = cost, commission_status = 'pending',
        commission_rule = jsonb_build_object('kind', 'manual_override', 'commission_cop', cost, 'reason', 'Operador alternativo: ' || why,
                                             'by', auth.uid(), 'frozen_at', now())
     where id = b.id;
  else
    select * into prov from public.providers where id = reg_prov;
    select * into op from public.providers where id = reg_op;
    perform public.set_reason('Vuelve a la capacidad habitual: ' || why);
    -- Proveedor y operador habituales; el valor a pagar se recalcula con sus reglas (commission_status 'none'). Aquí se revisa el cupo.
    update public.bookings set fulfillment = 'regular', provider_id = reg_prov, operator_id = public.regular_operator_for(b.experience_id),
        commission_cop = null, commission_status = 'none', commission_rule = null
     where id = b.id;
  end if;
  perform set_config('parasail.fulfillment_ok', '', true);

  select full_name into adv_name from public.staff where user_id = b.advisor_id;
  insert into public.booking_assignments (booking_id, mode, experience_id, product_id, plan_name, activity_date,
      regular_provider_id, regular_provider_name, regular_operator_id, regular_operator_name,
      provider_id, provider_name, operator_id, operator_name, contact_name, contact_phone, reason,
      sale_value_cop, cost_cop, margin_cop, advisor_id, advisor_name, assigned_by)
  values (b.id, mode, b.experience_id, b.product_id, b.plan_name, b.date,
      reg_prov, (select name from public.providers where id = reg_prov), reg_op, (select name from public.providers where id = reg_op),
      prov.id, prov.name, op.id, op.name, cname, cphone, why,
      sale, cost, case when cost is not null then sale - cost end, b.advisor_id, adv_name, auth.uid());

  return jsonb_build_object('booking_id', b.id, 'mode', mode, 'previous_mode', prev, 'provider_id', prov.id, 'operator_id', op.id);
end $$;
revoke all on function public.fulfillment_apply(uuid, jsonb, boolean) from public, anon, authenticated;

create or replace function public.set_booking_fulfillment(p_booking uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as
$$ begin return public.fulfillment_apply(p_booking, p_data, false); end $$;
revoke all on function public.set_booking_fulfillment(uuid, jsonb) from public, anon;
grant execute on function public.set_booking_fulfillment(uuid, jsonb) to authenticated;

-- ---------- 8. Venta manual nueva, ya con operador alternativo ----------
-- p_sale: los mismos argumentos de create_manual_sale (p_channel, p_first_name, …). p_data: igual que set_booking_fulfillment (mode se
-- fuerza a 'alternative'). El proveedor y el operador se resuelven ANTES de crear la reserva: así nace alternativa (no choca con el cupo
-- agotado del habitual) y el aviso de venta ya sale con los destinatarios correctos.
create or replace function public.create_alternative_sale(p_sale jsonb, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare id uuid; prov uuid; op uuid; np jsonb := p_data->'new_provider'; d jsonb;
begin
  perform public.require_role('admin', 'advisor');
  if length(btrim(coalesce(p_data->>'reason', ''))) < 5 then raise exception 'reason_required'; end if;
  if coalesce(p_data->>'cost_cop', '') !~ '^[0-9]{1,9}$' then raise exception 'cost_required'; end if;
  if nullif(p_data->>'provider_id', '') is not null then
    select p.id into prov from public.providers p where p.id = (p_data->>'provider_id')::uuid and p.active;
  elsif jsonb_typeof(np) = 'object' and length(btrim(coalesce(np->>'name', ''))) >= 2 then
    select p.id into prov from public.providers p where lower(btrim(p.name)) = lower(btrim(np->>'name')) and p.active;
    if prov is null then
      if exists (select 1 from public.providers p where lower(btrim(p.name)) = lower(btrim(np->>'name'))) then raise exception 'provider_inactive'; end if;
      insert into public.providers (name, contact_name, phone, notes)
      values (btrim(np->>'name'), nullif(btrim(coalesce(np->>'contact_name', '')), ''), nullif(btrim(coalesce(np->>'phone', '')), ''),
              'Operador alternativo (creado desde una reserva)')
      returning providers.id into prov;
    end if;
  end if;
  if prov is null then raise exception 'provider_required'; end if;
  if nullif(p_data->>'operator_id', '') is not null then
    select p.id into op from public.providers p where p.id = (p_data->>'operator_id')::uuid and p.active;
    if op is null then raise exception 'operator_required'; end if;
  else
    op := prov;
  end if;

  perform set_config('parasail.assignment', jsonb_build_object('provider_id', prov, 'operator_id', op)::text, true);
  id := public.create_manual_sale(
    p_channel => p_sale->>'p_channel', p_first_name => p_sale->>'p_first_name', p_last_name => p_sale->>'p_last_name',
    p_phone => p_sale->>'p_phone', p_product => nullif(p_sale->>'p_product', '')::uuid, p_plan => p_sale->>'p_plan',
    p_date => nullif(p_sale->>'p_date', '')::date, p_start_time => p_sale->>'p_start_time', p_sale_date => nullif(p_sale->>'p_sale_date', '')::date,
    p_hotel => p_sale->>'p_hotel', p_pax => (p_sale->>'p_pax')::int, p_total => (p_sale->>'p_total')::int,
    p_discount => coalesce((p_sale->>'p_discount')::int, 0), p_deposit => coalesce((p_sale->>'p_deposit')::int, 0),
    p_method => p_sale->>'p_method', p_notes => p_sale->>'p_notes', p_received_by => p_sale->>'p_received_by',
    p_adults => (p_sale->>'p_adults')::int, p_children => (p_sale->>'p_children')::int, p_document => p_sale->>'p_document',
    p_infants => (p_sale->>'p_infants')::int);
  perform set_config('parasail.assignment', '', true);

  -- Valor a pagar e historial (el proveedor y el operador ya quedaron en la reserva).
  d := (p_data - 'new_provider' - 'mode') || jsonb_build_object('mode', 'alternative', 'provider_id', prov, 'operator_id', op);
  perform public.fulfillment_apply(id, d, true);
  return id;
end $$;
revoke all on function public.create_alternative_sale(jsonb, jsonb) from public, anon;
grant execute on function public.create_alternative_sale(jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
