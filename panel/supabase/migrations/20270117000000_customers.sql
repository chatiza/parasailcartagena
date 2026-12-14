-- ============================================================================================================
-- Directorio de clientes automático (Reservas → Clientes; buscador al vender y cotizar; búsqueda rápida).
--
-- Hasta ahora cada reserva, cotización, potencial y «Sin pagar» guardaba su propia copia del cliente. Aquí nace «el cliente»: una ficha
-- por persona, identificada por su CELULAR (los últimos 10 dígitos, como ya compara todo el sistema: +57 300 111 2233 = 3001112233).
-- NADIE LA LLENA A MANO: se crea o se actualiza sola con cada reserva (web o venta manual), cotización, potencial de Superchat y cliente
-- «Sin pagar», y al aplicar esta migración se carga con todo lo que ya existe.
--
--  · customers: nombre, celular, correo y hotel más recientes, y cuándo se vio por primera y por última vez. Sin documento (es dato
--    personal que el asesor no vuelve a leer: sigue solo en la reserva).
--      - Nombre: el que el cliente o el equipo ESCRIBIERON (reserva, cotización, «Sin pagar») manda; el de Superchat (potencial) solo se usa
--        si no hay otro. Gana el más reciente. «Sin nombre», un número o un usuario de WhatsApp no cuentan como nombre.
--      - Celular, correo y hotel: los más recientes (un correo o un hotel vacío no borra el que había).
--  · customers_panel: la ficha con sus cifras (compras, valor comprado, última compra, cotizaciones y potenciales abiertos). Solo la ven
--    el administrador y los asesores (como las reservas).
--  · customer_detail(p_id): su historial (reservas, cotizaciones, potenciales y «Sin pagar»).
--  · Disparadores en bookings, quotes, prospects y booking_leads. NUNCA impiden guardar una reserva, una cotización ni un potencial:
--    cualquier fallo aquí se ignora (como el cierre de potenciales por celular).
--
-- SOLO AGREGA (tabla, vista, funciones, disparadores e índices). No cambia ninguna función existente. Es idempotente.
-- ============================================================================================================

-- ---------- Normalización ----------
-- Llave del celular: los últimos 10 dígitos (null si tiene menos de 7).
create or replace function public.phone_key(p text) returns text language sql immutable parallel safe as $$
  select case when length(d) >= 7 then right(d, 10) end from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;
-- Sin tildes ni mayúsculas, para buscar «perez» y encontrar «Pérez».
create or replace function public.plain_text(p text) returns text language sql immutable parallel safe as $$
  select lower(translate(coalesce(p, ''), 'ÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇáàäâãéèëêíìïîóòöôõúùüûñç', 'AAAAAEEEEIIIIOOOOOUUUUNCaaaaaeeeeiiiiooooouuuunc'))
$$;
-- Nombre de verdad: sin espacios de más; vacío si es «Sin nombre», un número o algo sin letras.
create or replace function public.customer_name(p text) returns text language sql immutable parallel safe as $$
  select case when t !~ '[A-Za-zÀ-ÿ]' or public.plain_text(t) = 'sin nombre' then '' else left(t, 120) end
  from (select btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')) as t) x
$$;

-- ---------- Tabla ----------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  phone_key text not null unique check (phone_key ~ '^[0-9]{7,10}$'),
  phone text not null check (char_length(phone) <= 30),                 -- como se escribió la última vez
  name text not null default '' check (char_length(name) <= 120),
  name_strong boolean not null default false,                            -- lo escribió el cliente o el equipo (no viene de Superchat)
  name_at timestamptz,
  email text check (email is null or char_length(email) <= 120),
  hotel text check (hotel is null or char_length(hotel) <= 120),
  search text not null default '',                                       -- nombre sin tildes + llave del celular (búsqueda)
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.customers is 'Directorio de clientes: una ficha por celular, llenada sola desde reservas, cotizaciones, potenciales y «Sin pagar». Reservas → Clientes.';
create index if not exists customers_recent_idx on public.customers (last_seen_at desc);

create or replace function public.customers_before_write() returns trigger language plpgsql set search_path = public as $$
begin
  new.search := btrim(public.plain_text(new.name) || ' ' || new.phone_key);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists customers_before_write on public.customers;
create trigger customers_before_write before insert or update on public.customers for each row execute function public.customers_before_write();

alter table public.customers enable row level security;
revoke all on public.customers from anon, authenticated;
grant select on public.customers to authenticated;
drop policy if exists customers_staff_select on public.customers;
create policy customers_staff_select on public.customers for select to authenticated using (public.app_role() in ('admin', 'advisor'));

-- ---------- Crear o actualizar la ficha (solo la usan los disparadores y la carga inicial) ----------
create or replace function public.customer_touch(p_phone text, p_name text, p_email text, p_hotel text, p_at timestamptz, p_strong boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  k text := public.phone_key(p_phone);
  n text := public.customer_name(p_name);
  ph text := left(btrim(coalesce(p_phone, '')), 30);
  em text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  ho text := nullif(left(btrim(coalesce(p_hotel, '')), 120), '');
  at timestamptz := coalesce(p_at, now());
  strong boolean := coalesce(p_strong, false);
  c public.customers;
  take_name boolean;
begin
  if k is null then return; end if;
  if em is not null and (char_length(em) > 120 or em !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$') then em := null; end if;
  select * into c from public.customers where phone_key = k for update;
  if not found then
    insert into public.customers (phone_key, phone, name, name_strong, name_at, email, hotel, first_seen_at, last_seen_at)
    values (k, ph, n, n <> '' and strong, case when n <> '' then at end, em, ho, at, at)
    on conflict (phone_key) do nothing;
    if found then return; end if;
    -- Otra transacción la creó en el mismo instante: se actualiza la suya.
    select * into c from public.customers where phone_key = k for update;
  end if;
  -- El nombre escrito (fuerte) gana al de Superchat; entre dos del mismo tipo gana el más reciente.
  take_name := n <> '' and (
    c.name = ''
    or (strong and (not c.name_strong or c.name_at is null or at >= c.name_at))
    or (not strong and not c.name_strong and (c.name_at is null or at >= c.name_at)));
  update public.customers
     set phone = case when at >= c.last_seen_at then ph else phone end,
         name = case when take_name then n else name end,
         name_strong = case when take_name then strong else name_strong end,
         name_at = case when take_name then at else name_at end,
         email = case when em is not null and (c.email is null or at >= c.last_seen_at) then em else email end,
         hotel = case when ho is not null and (c.hotel is null or at >= c.last_seen_at) then ho else hotel end,
         first_seen_at = least(first_seen_at, at),
         last_seen_at = greatest(last_seen_at, at)
   where id = c.id;
end $$;
revoke all on function public.customer_touch(text, text, text, text, timestamptz, boolean) from public, anon, authenticated;

-- ---------- Se llena solo ----------
-- Una reserva (web o venta manual; también la que se queda sin pagar: es alguien que dejó sus datos).
create or replace function public.customers_from_booking() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' or new.holder_phone is distinct from old.holder_phone or new.holder_name is distinct from old.holder_name
       or new.holder_email is distinct from old.holder_email or new.lodging is distinct from old.lodging then
      perform public.customer_touch(new.holder_phone, new.holder_name, new.holder_email, new.lodging, case when tg_op = 'INSERT' then new.created_at else now() end, true);
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists bookings_customers on public.bookings;
create trigger bookings_customers after insert or update of holder_name, holder_phone, holder_email, lodging on public.bookings
  for each row execute function public.customers_from_booking();

create or replace function public.customers_from_quote() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' or new.phone is distinct from old.phone or new.first_name is distinct from old.first_name or new.last_name is distinct from old.last_name
       or new.email is distinct from old.email or new.hotel is distinct from old.hotel then
      perform public.customer_touch(new.phone, btrim(new.first_name || ' ' || coalesce(new.last_name, '')), new.email, new.hotel,
                                    case when tg_op = 'INSERT' then new.created_at else now() end, true);
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists quotes_customers on public.quotes;
create trigger quotes_customers after insert or update of first_name, last_name, phone, email, hotel on public.quotes
  for each row execute function public.customers_from_quote();

-- Potencial de Superchat: el nombre es el del perfil de WhatsApp (débil). Sin celular no entra (no hay con qué identificarlo). Cuando el
-- contacto no tiene nombre, Superchat guarda el celular o el usuario de WhatsApp: eso no es un nombre.
create or replace function public.prospect_real_name(p_name text, p_phone text, p_wa text) returns text language sql immutable parallel safe as $$
  select case when btrim(coalesce(p_name, '')) in (btrim(coalesce(p_phone, '')), btrim(coalesce(p_wa, ''))) then '' else p_name end
$$;
create or replace function public.customers_from_prospect() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' or new.holder_phone is distinct from old.holder_phone or new.holder_name is distinct from old.holder_name then
      perform public.customer_touch(new.holder_phone, public.prospect_real_name(new.holder_name, new.holder_phone, new.wa_username), null, null,
                                    case when tg_op = 'INSERT' then new.created_at else now() end, false);
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists prospects_customers on public.prospects;
create trigger prospects_customers after insert or update of holder_name, holder_phone on public.prospects
  for each row execute function public.customers_from_prospect();

create or replace function public.customers_from_lead() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' or new.holder_phone is distinct from old.holder_phone or new.holder_name is distinct from old.holder_name
       or new.holder_email is distinct from old.holder_email or new.lodging is distinct from old.lodging then
      perform public.customer_touch(new.holder_phone, new.holder_name, new.holder_email, new.lodging, case when tg_op = 'INSERT' then new.created_at else now() end, true);
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists booking_leads_customers on public.booking_leads;
create trigger booking_leads_customers after insert or update of holder_name, holder_phone, holder_email, lodging on public.booking_leads
  for each row execute function public.customers_from_lead();

revoke all on function public.customers_from_booking() from public, anon, authenticated;
revoke all on function public.customers_from_quote() from public, anon, authenticated;
revoke all on function public.customers_from_prospect() from public, anon, authenticated;
revoke all on function public.customers_from_lead() from public, anon, authenticated;

-- Índices por celular (para las cifras y el historial de cada cliente).
create index if not exists bookings_phone_key_idx on public.bookings (public.phone_key(holder_phone));
create index if not exists quotes_phone_key_idx on public.quotes (public.phone_key(phone));
create index if not exists prospects_phone_key_idx on public.prospects (public.phone_key(holder_phone));
create index if not exists booking_leads_phone_key_idx on public.booking_leads (public.phone_key(holder_phone));

-- ---------- Carga inicial (todo lo que ya existe). Se puede repetir: el resultado es el mismo. ----------
create or replace function public.customers_backfill() returns int language plpgsql security definer set search_path = public as $$
begin
  perform public.customer_touch(holder_phone, holder_name, holder_email, lodging, created_at, true) from public.bookings;
  perform public.customer_touch(phone, btrim(first_name || ' ' || coalesce(last_name, '')), email, hotel, created_at, true) from public.quotes;
  perform public.customer_touch(holder_phone, holder_name, holder_email, lodging, created_at, true) from public.booking_leads;
  perform public.customer_touch(holder_phone, public.prospect_real_name(holder_name, holder_phone, wa_username), null, null, created_at, false) from public.prospects;
  return (select count(*)::int from public.customers);
end $$;
revoke all on function public.customers_backfill() from public, anon, authenticated;
grant execute on function public.customers_backfill() to service_role;
select public.customers_backfill();

-- ---------- Ficha con sus cifras (administrador y asesores) ----------
-- Compra = reserva confirmada, reprogramada o realizada (lo mismo que «es venta» en Reservas).
create or replace view public.customers_panel as
select
  c.id, c.name, c.phone, c.phone_key, c.email, c.hotel, c.search, c.first_seen_at, c.last_seen_at,
  coalesce(s.purchases, 0) as purchases,
  s.spent_cop,
  s.last_purchase_date,
  (select b.plan_name from public.bookings b
    where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
    order by b.date desc, b.created_at desc limit 1) as last_plan_name,
  (select b.experience_id from public.bookings b
    where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
    order by b.date desc, b.created_at desc limit 1) as last_experience_id,
  (select count(*) from public.quotes q where public.phone_key(q.phone) = c.phone_key and q.status = 'open')::int as open_quotes,
  (select count(*) from public.prospects p where public.phone_key(p.holder_phone) = c.phone_key and p.status = 'open')::int as open_prospects
from public.customers c
left join lateral (
  select count(*)::int as purchases, sum(b.total_cop - b.discount_cop)::bigint as spent_cop, max(b.date) as last_purchase_date
  from public.bookings b
  where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
) s on true
where public.app_role() in ('admin', 'advisor');
comment on view public.customers_panel is 'Clientes con sus cifras (compras, valor, última compra, cotizaciones y potenciales abiertos). Solo administrador y asesores.';
revoke all on public.customers_panel from anon, authenticated;
grant select on public.customers_panel to authenticated;

-- ---------- Historial de un cliente ----------
create or replace function public.customer_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.customers_panel;
begin
  perform public.require_role('admin', 'advisor');
  select * into c from public.customers_panel where id = p_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object(
    'customer', to_jsonb(c) - 'search',
    'bookings', coalesce((select jsonb_agg(x order by x.date desc, x.created_at desc) from (
        select b.id, b.created_at, b.date, b.start_time, b.experience_id, b.plan_name, b.adults, b.children, b.infants, b.booking_status, b.status,
               b.sale_channel, (b.total_cop - b.discount_cop) as payable_cop,
               b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') as is_sale
        from public.bookings b where public.phone_key(b.holder_phone) = c.phone_key
        order by b.date desc, b.created_at desc limit 100) x), '[]'::jsonb),
    'quotes', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select q.id, q.number, q.status, q.total_cop, q.created_at, q.sent_at, q.first_viewed_at, q.views, q.valid_until, q.online_paid_cop
        from public.quotes q where public.phone_key(q.phone) = c.phone_key
        order by q.created_at desc limit 50) x), '[]'::jsonb),
    'prospects', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select p.id, p.status, p.plan, p.plan_date, p.pax, p.followup_date, p.created_at, p.closed_at
        from public.prospects p where public.phone_key(p.holder_phone) = c.phone_key
        order by p.created_at desc limit 50) x), '[]'::jsonb),
    'leads', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select l.id, l.status, l.summary, l.activity_date, l.total_cop, l.created_at
        from public.booking_leads l where public.phone_key(l.holder_phone) = c.phone_key
        order by l.created_at desc limit 50) x), '[]'::jsonb)
  );
end $$;
revoke all on function public.customer_detail(uuid) from public, anon;
grant execute on function public.customer_detail(uuid) to authenticated;
