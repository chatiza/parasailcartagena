-- ============================================================================================================
-- Venta cruzada y recompra (parte A): estadía en Cartagena, grupos de clientes y el directorio dentro de Campañas.
--
--  · Estadía del cliente (customers.stay_from / stay_until): cuándo llega y cuándo se va de Cartagena en su viaje más reciente.
--      - Llegada: la «Fecha» del potencial de Superchat (lo dijo el cliente) o, si no se sabe, el día de su primera actividad comprada.
--      - Salida: la escribe el asesor al vender o cotizar («Se va de Cartagena», opcional) o en la ficha del cliente.
--      - Un día fuera del viaje actual (más de 15 días antes de la llegada o después de la salida —o de 15 días tras la llegada si no se
--        sabe la salida—) es un VIAJE NUEVO: la estadía empieza de nuevo.
--  · Grupos que se arman solos (customers_panel.segments), los mismos en la lista, en los contadores y para armar una campaña:
--      en_isla · en_isla_sin_plan (en Cartagena y sin otra actividad comprada: venta cruzada) · llegan_sin_comprar (llegan en 7 días y no
--      han comprado) · cotizacion_vencida · recompra (su última compra fue hace 3 meses o más) · sin_compra (nunca han comprado).
--      «En Cartagena» = llegó y no ha salido; sin fecha de salida, si llegó hace 5 días o menos (la misma regla de Campañas).
--  · El directorio entra solo a Campañas (campaign_contacts): nombre, llegada, salida, etiquetas «Directorio» y «Ya compró» / «No ha
--    comprado» y las variables «Última experiencia» y «Hotel». Así una campaña se arma con los grupos de Campañas sin subir Excel.
--      - La autorización NO se inventa: un cliente nuevo entra «sin dato» (consent = unknown). Lo que ya tenía un contacto cargado en
--        Excel (autorización, ciudad, tipo, estado, notas, sus etiquetas y su nombre) se respeta.
--  · Nunca impide guardar una reserva, una cotización ni un potencial: cualquier fallo de esta parte se ignora.
--
-- SOLO AGREGA columnas, funciones y disparadores; reemplaza los disparadores del directorio (20270117000000) y la vista customers_panel
-- (mismas columnas y nuevas al final). Carga la estadía y los contactos de Campañas con lo que ya existe. Es idempotente.
-- ============================================================================================================

alter table public.customers add column if not exists stay_from date;
alter table public.customers add column if not exists stay_until date;
alter table public.customers add column if not exists stay_at timestamptz;
comment on column public.customers.stay_from is 'Llega a Cartagena (viaje más reciente): la Fecha del potencial o la primera actividad comprada.';
comment on column public.customers.stay_until is 'Se va de Cartagena (viaje más reciente): la escribe el asesor al vender, cotizar o en la ficha.';

-- ---------- Estadía ----------
-- Un día de este cliente: 'activity' (el día de una compra) o 'arrival' (la llegada que dijo el cliente). Decide si es el viaje actual o uno
-- nuevo. Solo la usan los disparadores y la carga inicial.
create or replace function public.customer_trip(p_phone text, p_day date, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); c public.customers;
begin
  if k is null or p_day is null or p_kind not in ('activity', 'arrival') then return; end if;
  select * into c from public.customers where phone_key = k for update;
  if not found then return; end if;
  if c.stay_from is null then
    -- Primera llegada conocida. Si el asesor ya había escrito la salida (y es después de este día), es de este mismo viaje.
    update public.customers set stay_from = p_day, stay_until = case when c.stay_until >= p_day then c.stay_until end, stay_at = now() where id = c.id;
  elsif p_day < c.stay_from - 15 or p_day > coalesce(c.stay_until, c.stay_from + 15) then
    -- Viaje nuevo.
    update public.customers set stay_from = p_day, stay_until = null, stay_at = now() where id = c.id;
  elsif p_kind = 'arrival' then
    -- La llegada que dijo el cliente manda dentro del mismo viaje.
    update public.customers set stay_from = p_day, stay_until = case when stay_until < p_day then null else stay_until end, stay_at = now() where id = c.id;
  elsif p_day < c.stay_from then
    -- Una actividad antes de la llegada conocida: llegó antes.
    update public.customers set stay_from = p_day, stay_at = now() where id = c.id;
  end if;
end $$;
revoke all on function public.customer_trip(text, date, text) from public, anon, authenticated;

-- Desde el panel (asesor o administrador): «Se va de Cartagena» al vender o cotizar, o llegada y salida en la ficha del cliente.
create or replace function public.set_customer_stay(p_phone text, p_from date default null, p_until date default null) returns void
language plpgsql security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); c public.customers; today date := public.bogota_date(now()); f date; u date;
begin
  perform public.require_role('admin', 'advisor');
  if k is null then raise exception 'invalid_phone'; end if;
  if p_from is null and p_until is null then raise exception 'invalid_data'; end if;
  if (p_from is not null and (p_from < today - 400 or p_from > today + 730)) or (p_until is not null and (p_until < today - 400 or p_until > today + 730)) then
    raise exception 'invalid_date';
  end if;
  select * into c from public.customers where phone_key = k for update;
  if not found then raise exception 'not_found'; end if;
  f := coalesce(p_from, c.stay_from);
  u := coalesce(p_until, c.stay_until);
  -- Solo la salida y la llegada guardada es de un viaje viejo: la salida es de un viaje nuevo (aún sin llegada conocida: se toma hoy si ya
  -- empezó, o queda la salida sola hasta que llegue una actividad o la llegada).
  if p_from is null and c.stay_from is not null and p_until > coalesce(c.stay_until, c.stay_from + 15) + 15 then f := null; end if;
  if f is not null and u is not null and u < f then raise exception 'stay_before_arrival'; end if;
  update public.customers set stay_from = f, stay_until = u, stay_at = now() where id = c.id;
end $$;
revoke all on function public.set_customer_stay(text, date, date) from public, anon;
grant execute on function public.set_customer_stay(text, date, date) to authenticated;

-- ---------- Directorio → Campañas ----------
-- Celular en E.164 (+57… para un celular colombiano escrito sin indicativo). null si no se puede saber el país.
create or replace function public.e164_phone(p text) returns text language plpgsql immutable parallel safe as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); r text;
begin
  if btrim(coalesce(p, '')) like '+%' then r := '+' || d;
  elsif d ~ '^3[0-9]{9}$' then r := '+57' || d;
  elsif d ~ '^573[0-9]{9}$' then r := '+' || d;
  end if;
  return case when r ~ '^\+[1-9][0-9]{7,14}$' then r end;
end $$;

-- Nombre de la experiencia de una reserva (las de la web no traen plan_name: el del producto del catálogo de esa experiencia).
create or replace function public.booking_plan_label(p_plan text, p_experience text) returns text language sql stable set search_path = public as $$
  select coalesce(nullif(btrim(p_plan), ''), (select sp.name from public.sale_products sp where sp.experience_id = p_experience order by sp.sort nulls last, sp.name limit 1), p_experience)
$$;

create or replace function public.customer_to_campaign(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.customers; ph text; buys int; last_plan text; tg text[]; ex jsonb;
  managed text[] := array['Directorio', 'Ya compró', 'No ha comprado'];
begin
  select * into c from public.customers where id = p_id;
  if not found then return; end if;
  ph := public.e164_phone(c.phone);
  if ph is null then return; end if;
  select count(*) into buys from public.bookings b
   where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed');
  select public.booking_plan_label(b.plan_name, b.experience_id) into last_plan from public.bookings b
   where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
   order by b.date desc, b.created_at desc limit 1;
  tg := array['Directorio', case when buys > 0 then 'Ya compró' else 'No ha comprado' end];
  ex := jsonb_strip_nulls(jsonb_build_object('Última experiencia', left(last_plan, 120), 'Hotel', c.hotel));
  insert into public.campaign_contacts as cc (phone, name, arrival_date, departure_date, tags, extra)
  values (ph, c.name, c.stay_from, c.stay_until, tg, ex)
  on conflict (phone) do update set
    name = case when cc.name = '' then excluded.name else cc.name end,
    -- La estadía del directorio es el viaje más reciente: cuando la hay, manda (su salida puede estar vacía).
    arrival_date = coalesce(excluded.arrival_date, cc.arrival_date),
    departure_date = case when excluded.arrival_date is not null or excluded.departure_date is not null then excluded.departure_date else cc.departure_date end,
    tags = (select coalesce(array_agg(distinct t), '{}') from unnest(array(select x from unnest(cc.tags) x where x <> all (managed)) || excluded.tags) t)[1:20],
    extra = case when pg_column_size(cc.extra || excluded.extra) <= 4000 then cc.extra || excluded.extra else cc.extra end;
end $$;
revoke all on function public.customer_to_campaign(uuid) from public, anon, authenticated;

create or replace function public.customers_after_write() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.customer_to_campaign(new.id);
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.customers_after_write() from public, anon, authenticated;
drop trigger if exists customers_to_campaign on public.customers;
create trigger customers_to_campaign after insert or update on public.customers for each row execute function public.customers_after_write();

-- ---------- Los disparadores del directorio ahora también llevan la estadía ----------
-- Reserva: además de la ficha, su día cuenta para el viaje cuando es una compra (al crearse, al confirmarse o si cambia de día).
create or replace function public.customers_from_booking() returns trigger language plpgsql security definer set search_path = public as $$
declare sale boolean := new.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed');
begin
  -- Cada paso en su propio bloque: si uno falla, los demás (y la reserva) siguen.
  begin
    if tg_op = 'INSERT' or new.holder_phone is distinct from old.holder_phone or new.holder_name is distinct from old.holder_name
       or new.holder_email is distinct from old.holder_email or new.lodging is distinct from old.lodging then
      perform public.customer_touch(new.holder_phone, new.holder_name, new.holder_email, new.lodging, case when tg_op = 'INSERT' then new.created_at else now() end, true);
    end if;
  exception when others then
    null;
  end;
  begin
    if sale and (tg_op = 'INSERT' or old.booking_status is distinct from new.booking_status or old.date is distinct from new.date or old.holder_phone is distinct from new.holder_phone) then
      perform public.customer_trip(new.holder_phone, new.date, 'activity');
    end if;
  exception when others then
    null;
  end;
  begin
    -- Una compra anulada cambia «Ya compró»: se vuelve a llevar el contacto a Campañas.
    if tg_op = 'UPDATE' and old.booking_status is distinct from new.booking_status then
      perform public.customer_to_campaign(c.id) from public.customers c where c.phone_key = public.phone_key(new.holder_phone);
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists bookings_customers on public.bookings;
create trigger bookings_customers after insert or update of holder_name, holder_phone, holder_email, lodging, booking_status, date on public.bookings
  for each row execute function public.customers_from_booking();

-- Potencial: la «Fecha» de Superchat es la llegada a Cartagena.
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
  begin
    if new.plan_date is not null and (tg_op = 'INSERT' or new.plan_date is distinct from old.plan_date or new.holder_phone is distinct from old.holder_phone) then
      perform public.customer_trip(new.holder_phone, new.plan_date, 'arrival');
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists prospects_customers on public.prospects;
create trigger prospects_customers after insert or update of holder_name, holder_phone, plan_date on public.prospects
  for each row execute function public.customers_from_prospect();

-- ---------- Ficha con sus cifras y sus grupos ----------
-- Mismas columnas de antes (en el mismo orden) y nuevas al final.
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
  coalesce(q.open_quotes, 0)::int as open_quotes,
  (select count(*) from public.prospects p where public.phone_key(p.holder_phone) = c.phone_key and p.status = 'open')::int as open_prospects,
  c.stay_from,
  c.stay_until,
  coalesce(s.upcoming, 0) as upcoming_purchases,
  coalesce(q.expired_quotes, 0)::int as expired_quotes,
  array_remove(array[
    case when t.in_island then 'en_isla' end,
    case when t.in_island and coalesce(s.upcoming, 0) = 0 then 'en_isla_sin_plan' end,
    case when c.stay_from > t.today and c.stay_from <= t.today + 7 and coalesce(s.upcoming, 0) = 0 then 'llegan_sin_comprar' end,
    case when coalesce(q.expired_quotes, 0) > 0 then 'cotizacion_vencida' end,
    case when s.last_purchase_date <= t.today - 90 and coalesce(s.upcoming, 0) = 0 then 'recompra' end,
    case when coalesce(s.purchases, 0) = 0 then 'sin_compra' end
  ], null) as segments
from public.customers c
cross join lateral (
  select public.bogota_date(now()) as today,
         (c.stay_from <= public.bogota_date(now())
          and (c.stay_until >= public.bogota_date(now()) or (c.stay_until is null and c.stay_from >= public.bogota_date(now()) - 5))) as in_island
) t
left join lateral (
  select count(*)::int as purchases, sum(b.total_cop - b.discount_cop)::bigint as spent_cop, max(b.date) as last_purchase_date,
         (count(*) filter (where b.date >= t.today))::int as upcoming
  from public.bookings b
  where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
) s on true
left join lateral (
  select count(*) filter (where qq.valid_until >= t.today) as open_quotes, count(*) filter (where qq.valid_until < t.today) as expired_quotes
  from public.quotes qq where public.phone_key(qq.phone) = c.phone_key and qq.status = 'open' and qq.online_paid_cop is null
) q on true
where public.app_role() in ('admin', 'advisor');
revoke all on public.customers_panel from anon, authenticated;
grant select on public.customers_panel to authenticated;

-- Cuántos clientes hay en cada grupo (los mismos de la lista).
create or replace function public.customer_segment_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  return coalesce((select jsonb_object_agg(seg, n) from (select seg, count(*) n from public.customers_panel, unnest(segments) seg group by seg) x), '{}'::jsonb);
end $$;
revoke all on function public.customer_segment_counts() from public, anon;
grant execute on function public.customer_segment_counts() to authenticated;

-- ---------- Carga inicial ----------
-- La estadía, con los días en orden (cada uno decide si es el mismo viaje o uno nuevo), y después cada cliente a Campañas. Solo calcula la
-- estadía de quien nunca la tuvo: volver a aplicar este SQL no pisa lo que los asesores ya escribieron.
create or replace function public.customers_trips_backfill() returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; todo text[];
begin
  select coalesce(array_agg(phone_key), '{}') into todo from public.customers where stay_at is null and stay_from is null and stay_until is null;
  for r in
    select phone, day, kind from (
      select b.holder_phone as phone, b.date as day, 'activity' as kind, 1 as ord from public.bookings b
       where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
      union all
      select p.holder_phone, p.plan_date, 'arrival', 0 from public.prospects p where p.plan_date is not null
    ) x where public.phone_key(phone) = any (todo) order by day, ord
  loop
    perform public.customer_trip(r.phone, r.day, r.kind);
  end loop;
  for r in select id from public.customers loop
    perform public.customer_to_campaign(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.customers_trips_backfill() from public, anon, authenticated;
grant execute on function public.customers_trips_backfill() to service_role;
select public.customers_trips_backfill();
