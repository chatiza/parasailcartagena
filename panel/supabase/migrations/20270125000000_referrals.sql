-- ============================================================================================================
-- PASO 8 del CRM · REFERIDOS: cada cliente feliz recomienda a sus amigos con su propio código.
--
--  · El código: uno por cliente (por celular), con su nombre adelante para que se reconozca (ANA7KX). Sale solo cuando el cliente
--    califica la experiencia como buena en la encuesta de Postventa (la página /opina le muestra su código y el botón para compartirlo
--    por WhatsApp), o lo crea el asesor desde la ficha del cliente (Reservas → Clientes).
--  · El amigo escribe con el código. El asesor lo pone al cotizar o al registrar la venta: el sistema revisa que exista, que no sea el
--    mismo cliente y que el amigo sea NUEVO (sin compras antes), y le aplica el descuento del programa (el asesor lo ve y lo puede ajustar).
--  · El premio: quien recomendó gana un valor fijo por cada amigo, cuando ese amigo VIAJA (su experiencia ya pasó y no fue «no asistió»).
--    Si la venta del amigo se anula, el premio se cae solo. El administrador marca cada premio como pagado (Postventa → Referidos).
--
--  · referral_settings (una fila): encendido (APAGADO por defecto), % de descuento del amigo y premio por amigo.
--  · referral_codes: el código de cada cliente (celular, nombre, de dónde salió, activo).
--  · referrals: cada amigo que compró con un código (uno por amigo), sus reservas, el premio vigente cuando compró y su pago.
--    El estado se calcula siempre de sus reservas: «Aún no viaja», «Ganado», «Pagado» o «Anulado».
--  · quotes.referral_code: el código puesto en una cotización. Cuando se paga y nacen sus reservas, el referido se crea solo.
--  · review_by_code / review_submit (Postventa): con el programa encendido y una calificación buena, devuelven el código del cliente.
--
-- SOLO AGREGA (tres tablas, una columna, funciones y disparadores) y reemplaza review_by_code y review_submit con la misma firma.
-- Ningún disparador de aquí impide pagar una cotización. Es idempotente.
-- ============================================================================================================

-- ---------- Ajustes del programa ----------
create table if not exists public.referral_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  friend_percent numeric(4, 1) not null default 10 check (friend_percent between 0 and 50),   -- descuento del amigo en su primera compra
  reward_cop int not null default 20000 check (reward_cop between 0 and 2000000),             -- premio por cada amigo que viaja
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.referral_settings is 'Referidos (Postventa → Referidos): encendido, descuento del amigo y premio por amigo. Apagado por defecto.';
insert into public.referral_settings (singleton) values (true) on conflict do nothing;
alter table public.referral_settings enable row level security;
drop policy if exists referral_settings_admin on public.referral_settings;
create policy referral_settings_admin on public.referral_settings for select to authenticated using (public.is_admin());

-- ---------- Códigos ----------
create table if not exists public.referral_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z2-9]{4,12}$'),
  phone_key text not null unique check (phone_key ~ '^[0-9]{7,10}$'),
  phone text not null check (char_length(phone) <= 30),
  name text not null default '' check (char_length(name) <= 120),
  source text not null check (source in ('review', 'staff')),      -- encuesta de Postventa o lo creó el equipo
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now()
);
comment on table public.referral_codes is 'Referidos: el código personal de cada cliente (uno por celular) para recomendar a sus amigos.';
alter table public.referral_codes enable row level security;
drop policy if exists referral_codes_staff on public.referral_codes;
create policy referral_codes_staff on public.referral_codes for select to authenticated using (public.app_role() in ('admin', 'advisor'));

-- ---------- Amigos que compraron con un código ----------
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.referral_codes (id) on delete restrict,
  phone_key text check (phone_key is null or phone_key ~ '^[0-9]{7,10}$'),   -- el amigo (vacío si solo se tiene su usuario de WhatsApp)
  name text not null default '' check (char_length(name) <= 120),
  quote_id uuid unique references public.quotes (id) on delete set null,
  booking_ids uuid[] not null default '{}',
  reward_cop int not null check (reward_cop >= 0),                          -- el premio vigente cuando el amigo compró
  created_by uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  paid_by uuid
);
comment on table public.referrals is 'Referidos: cada amigo que compró con un código (uno por amigo), sus reservas, el premio de quien lo recomendó y su pago.';
create unique index if not exists referrals_friend_key on public.referrals (phone_key) where phone_key is not null;
create index if not exists referrals_code_idx on public.referrals (code_id);
create index if not exists referrals_bookings_idx on public.referrals using gin (booking_ids);
alter table public.referrals enable row level security;
drop policy if exists referrals_admin on public.referrals;
create policy referrals_admin on public.referrals for select to authenticated using (public.is_admin());

-- Nadie escribe directo (todo pasa por las funciones de abajo); la web pública no lee nada.
revoke all on public.referral_settings, public.referral_codes, public.referrals from anon, authenticated;
grant select on public.referral_settings, public.referral_codes, public.referrals to authenticated;

alter table public.quotes add column if not exists referral_code text;
do $$ begin
  alter table public.quotes add constraint quotes_referral_code_fk foreign key (referral_code) references public.referral_codes (code) on update cascade on delete set null;
exception when duplicate_object then null; end $$;
comment on column public.quotes.referral_code is 'Código de referido puesto en la cotización: al pagarse, sus reservas quedan como compra del amigo referido.';

-- Auditoría: los ajustes, activar o desactivar un código y el pago de cada premio.
drop trigger if exists referral_settings_touch on public.referral_settings;
create trigger referral_settings_touch before update on public.referral_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_referral_settings on public.referral_settings;
create trigger audit_referral_settings after update on public.referral_settings for each row execute function public.audit_row();
drop trigger if exists audit_referral_codes on public.referral_codes;
create trigger audit_referral_codes after update on public.referral_codes for each row when (old.active is distinct from new.active) execute function public.audit_row();
drop trigger if exists audit_referrals on public.referrals;
create trigger audit_referrals after update on public.referrals for each row when (old.paid_at is distinct from new.paid_at) execute function public.audit_row();

-- ---------- Piezas internas ----------
-- Lo que escribe el cliente o el asesor («ana-7kx», «Ana 7KX») → ANA7KX.
create or replace function public.referral_norm(p text) returns text language sql immutable parallel safe as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- Código nuevo: el primer nombre (hasta 6 letras, sin tildes) + 3 caracteres al azar sin los que se confunden (0/O, 1/I).
create or replace function public.referral_new_code(p_name text) returns text language plpgsql volatile set search_path = public as $$
declare pre text; b bytea; s text; i int;
begin
  pre := left(regexp_replace(upper(translate(split_part(public.customer_name(p_name), ' ', 1), 'ÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇáàäâãéèëêíìïîóòöôõúùüûñç',
                                                    'AAAAAEEEEIIIIOOOOOUUUUNCaaaaaeeeeiiiiooooouuuunc')), '[^A-Z]', '', 'g'), 6);
  if char_length(pre) < 2 then pre := 'PARA'; end if;
  loop
    b := uuid_send(gen_random_uuid());
    s := pre;
    foreach i in array array[0, 1, 2] loop
      s := s || substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + (get_byte(b, i) % 32), 1);
    end loop;
    exit when not exists (select 1 from public.referral_codes where code = s);
  end loop;
  return s;
end $$;
revoke all on function public.referral_new_code(text) from public, anon, authenticated;

-- El código de un cliente: el que ya tiene o uno nuevo (uno por celular).
create or replace function public.referral_code_for(p_phone text, p_name text, p_source text, p_actor uuid) returns public.referral_codes
language plpgsql security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); c public.referral_codes; nm text;
begin
  if k is null then raise exception 'invalid_phone'; end if;
  select * into c from public.referral_codes where phone_key = k;
  if found then return c; end if;
  nm := coalesce(nullif(public.customer_name(p_name), ''), (select nullif(name, '') from public.customers where phone_key = k), '');
  insert into public.referral_codes (code, phone_key, phone, name, source, created_by)
  values (public.referral_new_code(nm), k, left(btrim(p_phone), 30), left(nm, 120), p_source, p_actor)
  on conflict (phone_key) do nothing;
  select * into c from public.referral_codes where phone_key = k;
  return c;
end $$;
revoke all on function public.referral_code_for(text, text, text, uuid) from public, anon, authenticated;

-- Estado del premio, siempre calculado de las reservas del amigo:
--   paid (pagado) · earned (ya viajó: una reserva vendida con fecha pasada que no fue «no asistió») · pending (vendido, aún no viaja) ·
--   void (anulado: ninguna reserva vendida sigue en pie).
create or replace function public.referral_status(p_bookings uuid[], p_paid timestamptz) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p_paid is not null then 'paid'
    when exists (select 1 from public.bookings b where b.id = any(p_bookings) and b.attendance_status <> 'no_show'
                   and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date < public.bogota_date(now())) then 'earned'
    when exists (select 1 from public.bookings b where b.id = any(p_bookings) and b.attendance_status <> 'no_show'
                   and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')) then 'pending'
    else 'void' end
$$;
revoke all on function public.referral_status(uuid[], timestamptz) from public, anon, authenticated;

-- Un código sirve para este amigo: el programa está encendido, el código existe y está activo, no es el mismo cliente y el amigo es
-- nuevo (ninguna compra antes, sin contar p_except: las reservas de esta misma venta). Sin celular (solo usuario de WhatsApp) no se
-- puede revisar si es nuevo: se acepta.
create or replace function public.referral_validate(p_code text, p_phone_key text, p_except uuid[] default '{}') returns public.referral_codes
language plpgsql stable security definer set search_path = public as $$
declare c public.referral_codes; k text := public.referral_norm(p_code);
begin
  if not coalesce((select enabled from public.referral_settings where singleton), false) then raise exception 'referrals_off'; end if;
  if k !~ '^[A-Z2-9]{4,12}$' then raise exception 'referral_not_found'; end if;
  select * into c from public.referral_codes where code = k and active;
  if not found then raise exception 'referral_not_found'; end if;
  if p_phone_key is not null then
    if p_phone_key = c.phone_key then raise exception 'self_referral'; end if;
    if exists (select 1 from public.bookings b where public.phone_key(b.holder_phone) = p_phone_key and b.id <> all(coalesce(p_except, '{}'))
                 and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')) then raise exception 'not_new_customer'; end if;
    if exists (select 1 from public.referrals r where r.phone_key = p_phone_key and not (r.booking_ids && coalesce(p_except, '{}'))
                 and public.referral_status(r.booking_ids, r.paid_at) <> 'void') then raise exception 'not_new_customer'; end if;
  end if;
  return c;
end $$;
revoke all on function public.referral_validate(text, text, uuid[]) from public, anon, authenticated;

-- Registra (o completa) la compra del amigo. Un amigo cuenta una sola vez: si ya tiene un referido en pie, no se crea otro. Si el que
-- tenía quedó anulado (y no se pagó), se reutiliza con esta compra nueva.
create or replace function public.referral_attach(p_code uuid, p_phone_key text, p_name text, p_quote uuid, p_booking uuid, p_actor uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.referrals; nid uuid; prize int := coalesce((select reward_cop from public.referral_settings where singleton), 0);
begin
  if p_quote is not null then
    select * into r from public.referrals where quote_id = p_quote for update;
    if found then
      if not p_booking = any(r.booking_ids) then update public.referrals set booking_ids = array_append(booking_ids, p_booking) where id = r.id; end if;
      return r.id;
    end if;
  end if;
  if p_phone_key is not null then
    select * into r from public.referrals where phone_key = p_phone_key for update;
    if found then
      if r.paid_at is not null or public.referral_status(r.booking_ids, null) <> 'void' then return null; end if;
      update public.referrals set code_id = p_code, name = left(coalesce(p_name, ''), 120), quote_id = p_quote, booking_ids = array[p_booking],
             reward_cop = prize, created_by = p_actor, created_at = now()
       where id = r.id;
      return r.id;
    end if;
  end if;
  insert into public.referrals (code_id, phone_key, name, quote_id, booking_ids, reward_cop, created_by)
  values (p_code, p_phone_key, left(coalesce(p_name, ''), 120), p_quote, array[p_booking], prize, p_actor)
  returning id into nid;
  return nid;
end $$;
revoke all on function public.referral_attach(uuid, text, text, uuid, uuid, uuid) from public, anon, authenticated;

-- Lo que el asesor ve del código: de quién es y el descuento.
create or replace function public.referral_brief(c public.referral_codes) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', c.code, 'name', c.name, 'phone', c.phone, 'active', c.active,
                            'percent', (select friend_percent from public.referral_settings where singleton),
                            'reward_cop', (select reward_cop from public.referral_settings where singleton))
$$;
revoke all on function public.referral_brief(public.referral_codes) from public, anon, authenticated;

-- ---------- Panel: revisar un código antes de usarlo (al cotizar o vender) ----------
create or replace function public.referral_check(p_code text, p_phone text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  return public.referral_brief(public.referral_validate(p_code, public.phone_key(p_phone)));
end $$;
revoke all on function public.referral_check(text, text) from public, anon;
grant execute on function public.referral_check(text, text) to authenticated;

-- ---------- Panel: el código de un cliente (su ficha en Reservas → Clientes) ----------
create or replace function public.customer_referral(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); s public.referral_settings; c public.referral_codes; mine jsonb; byr jsonb;
begin
  perform public.require_role('admin', 'advisor');
  if k is null then raise exception 'invalid_phone'; end if;
  select * into s from public.referral_settings where singleton;
  select * into c from public.referral_codes where phone_key = k;
  if found then
    select jsonb_build_object('friends', count(*) filter (where x.st <> 'void'),
                              'traveled', count(*) filter (where x.st in ('earned', 'paid')),
                              'earned_cop', coalesce(sum(x.reward_cop) filter (where x.st in ('earned', 'paid')), 0),
                              'paid_cop', coalesce(sum(x.reward_cop) filter (where x.st = 'paid'), 0))
      into mine
      from (select r.reward_cop, public.referral_status(r.booking_ids, r.paid_at) as st from public.referrals r where r.code_id = c.id) x;
  end if;
  select jsonb_build_object('code', rc.code, 'name', rc.name) into byr
    from public.referrals r join public.referral_codes rc on rc.id = r.code_id
   where r.phone_key = k and public.referral_status(r.booking_ids, r.paid_at) <> 'void';
  return jsonb_build_object('enabled', s.enabled, 'percent', s.friend_percent, 'reward_cop', s.reward_cop,
    'code', case when c.id is null then null else public.referral_brief(c) || coalesce(mine, '{}'::jsonb) end,
    'referred_by', byr);
end $$;
revoke all on function public.customer_referral(text) from public, anon;
grant execute on function public.customer_referral(text) to authenticated;

create or replace function public.create_referral_code(p_phone text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if not coalesce((select enabled from public.referral_settings where singleton), false) then raise exception 'referrals_off'; end if;
  if public.phone_key(p_phone) is null then raise exception 'invalid_phone'; end if;
  if p_name is not null and char_length(p_name) > 120 then raise exception 'invalid_name'; end if;
  return public.referral_brief(public.referral_code_for(p_phone, p_name, 'staff', auth.uid()));
end $$;
revoke all on function public.create_referral_code(text, text) from public, anon;
grant execute on function public.create_referral_code(text, text) to authenticated;

-- ---------- Panel: el código en una cotización (vacío lo quita) ----------
create or replace function public.set_quote_referral(p_quote uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.quotes; c public.referral_codes;
begin
  perform public.require_role('admin', 'advisor');
  select * into q from public.quotes where id = p_quote for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'open' then raise exception 'quote_closed'; end if;
  if q.online_paid_cop is not null then raise exception 'quote_paid_online'; end if;
  if public.referral_norm(p_code) = '' then
    update public.quotes set referral_code = null where id = q.id;
    return null;
  end if;
  c := public.referral_validate(p_code, public.phone_key(q.phone));
  update public.quotes set referral_code = c.code where id = q.id;
  return public.referral_brief(c);
end $$;
revoke all on function public.set_quote_referral(uuid, text) from public, anon;
grant execute on function public.set_quote_referral(uuid, text) to authenticated;

-- ---------- Panel: el código en una venta registrada (Registrar venta) ----------
create or replace function public.apply_booking_referral(p_booking uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.bookings; c public.referral_codes; same uuid[]; k text;
begin
  perform public.require_role('admin', 'advisor');
  b := public.visible_booking(p_booking);
  if b.id is null then raise exception 'not_found'; end if;
  if b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then raise exception 'referral_sale_required'; end if;
  if exists (select 1 from public.referrals where p_booking = any(booking_ids)) then raise exception 'already_referred'; end if;
  -- Las reservas de esta misma venta (las actividades de un mismo grupo) no cuentan como «compra anterior».
  select coalesce(array_agg(x.id), array[p_booking]) into same from public.bookings x
   where x.id = p_booking or (b.group_id is not null and x.group_id = b.group_id);
  k := public.phone_key(b.holder_phone);
  c := public.referral_validate(p_code, k, same);
  if public.referral_attach(c.id, k, b.holder_name, null, b.id, auth.uid()) is null then raise exception 'not_new_customer'; end if;
  return public.referral_brief(c);
end $$;
revoke all on function public.apply_booking_referral(uuid, text) from public, anon;
grant execute on function public.apply_booking_referral(uuid, text) to authenticated;

-- ---------- Cotización pagada → sus reservas quedan como compra del amigo referido (nunca impide pagarla) ----------
create or replace function public.quote_items_referral() returns trigger language plpgsql security definer set search_path = public as $$
declare q public.quotes; c public.referral_codes; k text;
begin
  begin
    select * into q from public.quotes where id = new.quote_id;
    if q.referral_code is null then return null; end if;
    select * into c from public.referral_codes where code = q.referral_code;
    if not found then return null; end if;
    k := public.phone_key(q.phone);
    if k is not null and k = c.phone_key then return null; end if;
    perform public.referral_attach(c.id, k, btrim(q.first_name || ' ' || q.last_name), q.id, new.booking_id, auth.uid());
  exception when others then
    raise warning 'referidos: no se pudo registrar el referido de la cotización %: %', new.quote_id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists quote_items_referral on public.quote_items;
create trigger quote_items_referral after update of booking_id on public.quote_items for each row
  when (old.booking_id is null and new.booking_id is not null) execute function public.quote_items_referral();

-- ---------- Tablero (Postventa → Referidos, solo el administrador) ----------
create or replace function public.referrals_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.referral_settings; res jsonb;
begin
  perform public.require_role('admin');
  select * into s from public.referral_settings where singleton;
  with r as (
    select r.*, public.referral_status(r.booking_ids, r.paid_at) as st,
           (select coalesce(sum(b.total_cop - b.discount_cop), 0) from public.bookings b where b.id = any(r.booking_ids)
              and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))::bigint as sold_cop,
           (select coalesce(sum(b.discount_cop), 0) from public.bookings b where b.id = any(r.booking_ids)
              and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))::bigint as discount_cop,
           (select string_agg(distinct public.booking_plan_label(b.plan_name, b.experience_id), ' + ') from public.bookings b where b.id = any(r.booking_ids)) as plans,
           (select min(b.date) from public.bookings b where b.id = any(r.booking_ids)) as first_date
      from public.referrals r
  ),
  per_code as (
    select r.code_id, count(*) filter (where r.st <> 'void') as friends, coalesce(sum(r.sold_cop) filter (where r.st <> 'void'), 0) as sold_cop,
           coalesce(sum(r.reward_cop) filter (where r.st = 'earned'), 0) as to_pay_cop, coalesce(sum(r.reward_cop) filter (where r.st = 'paid'), 0) as paid_cop
      from r group by r.code_id
  )
  select jsonb_build_object(
    'settings', jsonb_build_object('enabled', s.enabled, 'friend_percent', s.friend_percent, 'reward_cop', s.reward_cop),
    'totals', jsonb_build_object(
      'codes', (select count(*) from public.referral_codes),
      'codes_review', (select count(*) from public.referral_codes where source = 'review'),
      'friends', (select count(*) from r where st <> 'void'),
      'sold_cop', (select coalesce(sum(sold_cop) filter (where st <> 'void'), 0) from r),
      'pending', (select count(*) from r where st = 'pending'),
      'to_pay', (select count(*) from r where st = 'earned'),
      'to_pay_cop', (select coalesce(sum(reward_cop), 0) from r where st = 'earned'),
      'paid_cop', (select coalesce(sum(reward_cop), 0) from r where st = 'paid'),
      'open_quotes', (select count(*) from public.quotes where status = 'open' and referral_code is not null)),
    'codes', coalesce((select jsonb_agg(x order by (x->>'friends')::int desc, x->>'created_at' desc) from (
        select jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'phone', c.phone, 'source', c.source, 'active', c.active,
                 'created_at', c.created_at, 'friends', coalesce(p.friends, 0), 'sold_cop', coalesce(p.sold_cop, 0),
                 'to_pay_cop', coalesce(p.to_pay_cop, 0), 'paid_cop', coalesce(p.paid_cop, 0)) as x
          from public.referral_codes c left join per_code p on p.code_id = c.id
         order by coalesce(p.friends, 0) desc, c.created_at desc limit 200) t), '[]'::jsonb),
    'referrals', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', c.code, 'referrer', c.name, 'referrer_phone', c.phone,
                 'friend', r.name, 'created_at', r.created_at, 'plans', r.plans, 'first_date', r.first_date, 'sold_cop', r.sold_cop,
                 'discount_cop', r.discount_cop, 'reward_cop', r.reward_cop, 'status', r.st, 'paid_at', r.paid_at)
               order by case r.st when 'earned' then 0 when 'pending' then 1 when 'paid' then 2 else 3 end, r.created_at desc)
          from (select * from r order by created_at desc limit 300) r join public.referral_codes c on c.id = r.code_id), '[]'::jsonb))
  into res;
  return res;
end $$;
revoke all on function public.referrals_board() from public, anon;
grant execute on function public.referrals_board() to authenticated;

create or replace function public.save_referral_settings(p_enabled boolean, p_percent numeric, p_reward int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_enabled is null then raise exception 'invalid_data'; end if;
  if p_percent is null or p_percent < 0 or p_percent > 50 then raise exception 'invalid_percent'; end if;
  if p_reward is null or p_reward < 0 or p_reward > 2000000 then raise exception 'invalid_amount'; end if;
  update public.referral_settings set enabled = p_enabled, friend_percent = round(p_percent, 1), reward_cop = p_reward, updated_by = auth.uid()
   where singleton;
end $$;
revoke all on function public.save_referral_settings(boolean, numeric, int) from public, anon;
grant execute on function public.save_referral_settings(boolean, numeric, int) to authenticated;

create or replace function public.mark_referral_paid(p_id uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r public.referrals;
begin
  perform public.require_role('admin');
  select * into r from public.referrals where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if coalesce(p_paid, false) then
    if r.paid_at is not null then return; end if;
    if public.referral_status(r.booking_ids, null) <> 'earned' then raise exception 'referral_not_earned'; end if;
    update public.referrals set paid_at = now(), paid_by = auth.uid() where id = r.id;
  else
    update public.referrals set paid_at = null, paid_by = null where id = r.id;
  end if;
end $$;
revoke all on function public.mark_referral_paid(uuid, boolean) from public, anon;
grant execute on function public.mark_referral_paid(uuid, boolean) to authenticated;

create or replace function public.set_referral_code_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  update public.referral_codes set active = coalesce(p_active, false) where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.set_referral_code_active(uuid, boolean) from public, anon;
grant execute on function public.set_referral_code_active(uuid, boolean) to authenticated;

-- ---------- Postventa: la encuesta devuelve el código cuando la calificación es buena ----------
-- El código del cliente para la página /opina (programa encendido y calificación buena), o null.
create or replace function public.review_referral(r public.reviews) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.referral_settings; low int := coalesce((select alert_below from public.review_settings where singleton), 4); c public.referral_codes;
begin
  select * into s from public.referral_settings where singleton;
  if not coalesce(s.enabled, false) or r.rating is null or r.rating < low then return null; end if;
  c := public.referral_code_for(r.phone, r.name, 'review', null);
  if not c.active then return null; end if;
  return jsonb_build_object('code', c.code, 'percent', s.friend_percent, 'reward_cop', s.reward_cop);
exception when others then
  raise warning 'referidos: no se pudo dar el código de la encuesta %: %', r.code, sqlerrm;
  return null;
end $$;
revoke all on function public.review_referral(public.reviews) from public, anon, authenticated;

create or replace function public.review_by_code(p_code text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reviews; s public.review_settings; k text := upper(coalesce(p_code, ''));
begin
  if k !~ '^[2-9A-HJ-NP-Z]{8}$' then return null; end if;
  select * into r from public.reviews where code = k;
  if not found then return null; end if;
  if p_track and r.opened_at is null then update public.reviews set opened_at = now() where id = r.id; end if;
  select * into s from public.review_settings where singleton;
  return jsonb_build_object(
    'code', r.code, 'first_name', split_part(btrim(r.name), ' ', 1), 'plans', r.plans, 'visit_date', r.visit_date,
    'rating', r.rating, 'comment', r.comment, 'answered', r.answered_at is not null,
    -- Se puede corregir durante 3 días.
    'can_change', r.answered_at is null or r.answered_at > now() - interval '3 days',
    'google_url', nullif(coalesce(s.google_url, ''), ''), 'alert_below', coalesce(s.alert_below, 4),
    'referral', case when r.answered_at is not null then public.review_referral(r) end);
end $$;
revoke all on function public.review_by_code(text, boolean) from public, anon, authenticated;
grant execute on function public.review_by_code(text, boolean) to service_role;

create or replace function public.review_submit(p_code text, p_rating int, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reviews; s public.review_settings; k text := upper(coalesce(p_code, ''));
        c text := nullif(btrim(coalesce(p_comment, '')), ''); low boolean; alert boolean; who text;
begin
  if k !~ '^[2-9A-HJ-NP-Z]{8}$' then raise exception 'not_found'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if c is not null and char_length(c) > 1000 then raise exception 'invalid_comment'; end if;
  select * into r from public.reviews where code = k for update;
  if not found then raise exception 'not_found'; end if;
  if r.answered_at is not null and r.answered_at <= now() - interval '3 days' then raise exception 'review_closed'; end if;
  select * into s from public.review_settings where singleton;
  low := p_rating < coalesce(s.alert_below, 4);
  alert := low and r.alerted_at is null;
  update public.reviews
     set rating = p_rating, comment = c, answered_at = coalesce(answered_at, now()), opened_at = coalesce(opened_at, now()),
         alerted_at = case when alert then now() else alerted_at end,
         followup = case when low then (case when followup = 'done' then 'done' else 'pending' end) else 'none' end
   where id = r.id
   returning * into r;
  select whatsapp into who from public.staff where user_id = r.advisor_id and active;
  return jsonb_build_object('rating', p_rating, 'low', low, 'alert', alert, 'google_url', nullif(coalesce(s.google_url, ''), ''),
    'name', r.name, 'phone', r.phone, 'plans', r.plans, 'visit_date', r.visit_date, 'comment', c, 'advisor_whatsapp', who,
    'referral', public.review_referral(r));
end $$;
revoke all on function public.review_submit(text, int, text) from public, anon, authenticated;
grant execute on function public.review_submit(text, int, text) to service_role;
