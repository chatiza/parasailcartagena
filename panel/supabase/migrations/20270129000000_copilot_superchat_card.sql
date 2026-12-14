-- ============================================================================================================
-- Copiloto del asesor (Fase 1, solo consulta) y ficha del cliente en Superchat.
--
-- 1. COPILOTO: un chat en el panel donde el asesor pregunta en palabras normales («¿hay cupo en la parasail el sábado?», «¿cuánto
--    debe Daniela?», «¿qué me toca hoy?») y la IA consulta el panel con los MISMOS permisos de quien pregunta. No cambia nada.
--    Tiene su propio tope de preguntas por persona al día (aparte del de «Sugerir respuesta») y se enciende con el asistente de IA.
--      copilot_status()                     si se muestra y cuántas lleva hoy la persona.
--      copilot_claim()                      pedir una respuesta (encendido y tope del día); queda en ai_usage (kind = 'copilot').
--      copilot_finish(...)                  el servidor anota tokens, costo y qué herramientas usó (no la conversación).
--      save_copilot_settings(p_enabled, p_limit)   ajustes (administrador).
--
-- 2. FICHA EN SUPERCHAT: el panel escribe en dos campos del contacto de Superchat («Parasail Cartagena · Resumen» y «Parasail Cartagena · Ficha») un
--    resumen corto del cliente (compras, próximo viaje con su saldo, cotización abierta, potencial y código de referido) y el enlace a
--    su ficha en el panel. Así el asesor lo ve sin salir del chat. Apagada por defecto; el administrador la conecta y la enciende.
--      sc_card_text(p_key)                  el resumen de un cliente (por los últimos 10 dígitos del celular).
--      sc_cards_due(p_limit)                cuáles hay que escribir ahora (solo el servidor).
--      sc_card_done(...) / sc_card_pause()  el servidor anota cómo le fue / apaga la ficha si algo no cuadra.
--      sc_card_set_attrs(...), save_sc_card_settings(p_enabled), sc_card_summary(), sc_card_preview(p_phone)   administrador.
--
-- SOLO AGREGA (columnas, dos tablas y funciones) y cambia ai_used_today para que el tope de «Sugerir respuesta» no cuente las preguntas
-- al copiloto. Es idempotente.
-- ============================================================================================================

/* ---------------------------------------------- 1. Copiloto ---------------------------------------------- */

alter table public.ai_settings add column if not exists copilot_enabled boolean not null default true;
alter table public.ai_settings add column if not exists copilot_limit smallint not null default 40;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ai_settings_copilot_limit_check') then
    alter table public.ai_settings add constraint ai_settings_copilot_limit_check check (copilot_limit between 1 and 500);
  end if;
end $$;
comment on column public.ai_settings.copilot_enabled is 'Copiloto del asesor encendido (además del asistente de IA).';
comment on column public.ai_settings.copilot_limit is 'Preguntas al copiloto por persona al día.';

alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check check (kind in ('prospect', 'quote', 'copilot'));
-- Qué consultó el copiloto para responder (auditoría y estadísticas). No se guarda la conversación.
alter table public.ai_usage add column if not exists tools text[] check (tools is null or cardinality(tools) <= 20);

-- El tope de «Sugerir respuesta» cuenta solo sugerencias (no las preguntas al copiloto, que tienen el suyo).
create or replace function public.ai_used_today(p_user uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.ai_usage
   where user_id = p_user and kind in ('prospect', 'quote') and status <> 'error' and public.bogota_date(created_at) = public.bogota_date(now())
$$;
revoke all on function public.ai_used_today(uuid) from public, anon, authenticated;

create or replace function public.copilot_used_today(p_user uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.ai_usage
   where user_id = p_user and kind = 'copilot' and status <> 'error' and public.bogota_date(created_at) = public.bogota_date(now())
$$;
revoke all on function public.copilot_used_today(uuid) from public, anon, authenticated;

create or replace function public.copilot_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ai_settings;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  return jsonb_build_object('enabled', coalesce(s.enabled and s.copilot_enabled, false), 'daily_limit', coalesce(s.copilot_limit, 0),
                            'used_today', public.copilot_used_today(auth.uid()));
end $$;
revoke all on function public.copilot_status() from public, anon;
grant execute on function public.copilot_status() to authenticated;

create or replace function public.copilot_claim() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.ai_settings; me uuid := auth.uid(); used int; nid bigint;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  if not coalesce(s.enabled and s.copilot_enabled, false) then raise exception 'copilot_off'; end if;
  -- Una persona no se salta el tope preguntando varias cosas a la vez.
  perform pg_advisory_xact_lock(hashtext('copilot_claim:' || me::text));
  used := public.copilot_used_today(me);
  if used >= s.copilot_limit then raise exception 'copilot_limit'; end if;
  insert into public.ai_usage (user_id, kind) values (me, 'copilot') returning id into nid;
  return jsonb_build_object('id', nid, 'guide', s.guide, 'used_today', used + 1, 'daily_limit', s.copilot_limit);
end $$;
revoke all on function public.copilot_claim() from public, anon;
grant execute on function public.copilot_claim() to authenticated;

create or replace function public.save_copilot_settings(p_enabled boolean, p_limit int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_enabled is null then raise exception 'invalid_data'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'invalid_limit'; end if;
  update public.ai_settings set copilot_enabled = p_enabled, copilot_limit = p_limit, updated_by = auth.uid() where singleton;
end $$;
revoke all on function public.save_copilot_settings(boolean, int) from public, anon;
grant execute on function public.save_copilot_settings(boolean, int) to authenticated;

-- Cómo salió la respuesta (solo el servidor): tokens, costo y las herramientas que usó.
create or replace function public.copilot_finish(p_id bigint, p_model text, p_input int, p_output int, p_cache_read int, p_cache_write int,
                                                 p_cost numeric, p_ok boolean, p_error text default null, p_tools text[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.ai_finish(p_id, p_model, p_input, p_output, p_cache_read, p_cache_write, p_cost, p_ok, p_error);
  update public.ai_usage set tools = (select array_agg(left(t, 40)) from unnest(p_tools[1:20]) t where t ~ '^[a-z_]{1,40}$')
   where id = p_id and kind = 'copilot' and tools is null;
end $$;
revoke all on function public.copilot_finish(bigint, text, int, int, int, int, numeric, boolean, text, text[]) from public, anon, authenticated;
grant execute on function public.copilot_finish(bigint, text, int, int, int, int, numeric, boolean, text, text[]) to service_role;

-- El gasto del mes ahora separa las preguntas al copiloto (y trae sus ajustes).
create or replace function public.ai_usage_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ai_settings; m date := date_trunc('month', public.bogota_date(now()))::date;
begin
  perform public.require_role('admin');
  select * into s from public.ai_settings where singleton;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', s.enabled, 'daily_limit', s.daily_limit, 'guide', s.guide, 'updated_at', s.updated_at,
                                   'copilot_enabled', s.copilot_enabled, 'copilot_limit', s.copilot_limit),
    'month', m,
    'totals', (select jsonb_build_object('requests', count(*) filter (where status = 'ok'), 'errors', count(*) filter (where status = 'error'),
                                         'cost_usd', coalesce(sum(cost_usd), 0), 'today', count(*) filter (where status = 'ok' and public.bogota_date(created_at) = public.bogota_date(now())),
                                         'copilot', count(*) filter (where status = 'ok' and kind = 'copilot'),
                                         'copilot_cost_usd', coalesce(sum(cost_usd) filter (where kind = 'copilot'), 0))
                 from public.ai_usage where public.bogota_date(created_at) >= m),
    'by_user', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name', coalesce(st.full_name, 'Sin nombre'), 'requests', x.n, 'cost_usd', x.cost,
                                                             'today', x.today, 'copilot', x.copilot)
                                          order by x.n desc)
                           from (select user_id, count(*) filter (where status = 'ok') as n, coalesce(sum(cost_usd), 0) as cost,
                                        count(*) filter (where status = 'ok' and public.bogota_date(created_at) = public.bogota_date(now())) as today,
                                        count(*) filter (where status = 'ok' and kind = 'copilot') as copilot
                                   from public.ai_usage where public.bogota_date(created_at) >= m group by user_id) x
                           left join public.staff st on st.user_id = x.user_id), '[]'::jsonb),
    -- Qué consulta más el equipo con el copiloto este mes.
    'copilot_tools', coalesce((select jsonb_object_agg(x.t, x.n) from (
        select t, count(*) as n from public.ai_usage u cross join unnest(u.tools) t
         where u.kind = 'copilot' and u.status = 'ok' and public.bogota_date(u.created_at) >= m group by t) x), '{}'::jsonb));
end $$;
revoke all on function public.ai_usage_summary() from public, anon;
grant execute on function public.ai_usage_summary() to authenticated;

/* ---------------------------------------- 2. Ficha en Superchat ---------------------------------------- */

create table if not exists public.sc_card_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  summary_attr text check (summary_attr is null or summary_attr ~ '^[A-Za-z0-9_-]{3,80}$'),   -- id del campo «Parasail Cartagena · Resumen»
  link_attr text check (link_attr is null or link_attr ~ '^[A-Za-z0-9_-]{3,80}$'),            -- id del campo «Parasail Cartagena · Ficha»
  paused_reason text check (paused_reason is null or char_length(paused_reason) <= 200),     -- si el servidor la apagó solo, por qué
  paused_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.sc_card_settings is 'Ficha del cliente en Superchat: encendida, los campos del contacto donde se escribe y si se pausó sola. Apagada por defecto.';
insert into public.sc_card_settings (singleton) values (true) on conflict do nothing;

create table if not exists public.sc_cards (
  phone_key text primary key check (phone_key ~ '^[0-9]{7,10}$'),
  contact_id text check (contact_id is null or contact_id ~ '^ct_[A-Za-z0-9]{1,64}$'),
  card_hash text check (card_hash is null or card_hash ~ '^[0-9a-f]{32}$'),
  synced_at timestamptz,
  tried_at timestamptz not null default now(),
  status text not null check (status in ('ok', 'no_contact', 'error')),
  error text check (error is null or char_length(error) <= 80)
);
comment on table public.sc_cards is 'Ficha en Superchat: qué se escribió en cada contacto (huella del resumen) y cuándo. Solo el servidor.';
create index if not exists sc_cards_tried_idx on public.sc_cards (tried_at);

alter table public.sc_card_settings enable row level security;
alter table public.sc_cards enable row level security;
revoke all on public.sc_card_settings, public.sc_cards from anon, authenticated;
grant select on public.sc_card_settings to authenticated;
drop policy if exists sc_card_settings_admin on public.sc_card_settings;
create policy sc_card_settings_admin on public.sc_card_settings for select to authenticated using (public.is_admin());

drop trigger if exists sc_card_settings_touch on public.sc_card_settings;
create trigger sc_card_settings_touch before update on public.sc_card_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_sc_card_settings on public.sc_card_settings;
create trigger audit_sc_card_settings after update on public.sc_card_settings for each row execute function public.audit_row();

-- «dom 20 dic» y «$1.250.000», como en el panel.
create or replace function public.sc_card_day(d date) returns text language sql immutable as $$
  select (array['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'])[extract(dow from d)::int + 1] || ' ' || extract(day from d)::int || ' '
         || (array['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'])[extract(month from d)::int]
$$;
create or replace function public.sc_card_money(n numeric) returns text language sql immutable as $$
  select '$' || replace(to_char(round(coalesce(n, 0)), 'FM999,999,999,990'), ',', '.')
$$;

/**
 * El resumen de un cliente para Superchat (null si no está en el directorio de clientes): compras, próximo viaje con su saldo,
 * cuándo está en Cartagena, potencial abierto con su dueño, la cotización abierta y el código de referido. Solo datos que no cambian
 * con la hora (así el texto solo cambia cuando cambia algo de verdad y no se reescribe en Superchat a cada rato).
 */
create or replace function public.sc_card_text(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c public.customers; today date := public.bogota_date(now());
  buys int; spent numeric; nb record; pr record; q record; code text; parts text[] := '{}';
begin
  select * into c from public.customers where phone_key = p_key;
  if not found then return null; end if;

  select count(*)::int, coalesce(sum(b.total_cop - b.discount_cop), 0) into buys, spent
    from public.bookings b
   where public.phone_key(b.holder_phone) = p_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed');
  parts := parts || case when buys > 0 then format('Cliente: %s %s (%s)', buys, case when buys = 1 then 'compra' else 'compras' end, public.sc_card_money(spent))
                         else 'Sin compras todavía' end;

  select b.date, b.start_time, coalesce(nullif(btrim(b.plan_name), ''), b.experience_id) as plan, b.adults + b.children as pax,
         greatest(b.total_cop - b.discount_cop - greatest(f.received_cop - f.refunded_cop, 0), 0) as balance
    into nb
    from public.bookings b join public.booking_finance_def f on f.booking_id = b.id
   where public.phone_key(b.holder_phone) = p_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested') and b.date >= today
   order by b.date, b.start_time nulls last, b.created_at
   limit 1;
  if nb.date is not null then
    parts := parts || format('Próximo: %s %s%s, %s %s, %s', left(nb.plan, 60), public.sc_card_day(nb.date),
                             case when nb.start_time is not null then ' ' || left(nb.start_time::text, 5) else '' end,
                             nb.pax, case when nb.pax = 1 then 'persona' else 'personas' end,
                             case when nb.balance > 0 then 'saldo ' || public.sc_card_money(nb.balance) else 'pagado' end);
  end if;

  if c.stay_from is not null and coalesce(c.stay_until, c.stay_from) >= today then
    parts := parts || case when c.stay_until is not null then format('En Cartagena: %s al %s', public.sc_card_day(c.stay_from), public.sc_card_day(c.stay_until))
                           else format('Llega: %s', public.sc_card_day(c.stay_from)) end;
  end if;

  select p.plan, p.plan_date, s.full_name as owner into pr
    from public.prospects p left join public.staff s on s.user_id = p.owner_id
   where public.phone_key(p.holder_phone) = p_key and p.status = 'open'
   order by p.created_at desc limit 1;
  if found then
    parts := parts || ('Potencial abierto' || coalesce(': ' || left(nullif(btrim(pr.plan), ''), 60), '')
                       || coalesce(', llega ' || public.sc_card_day(pr.plan_date), '') || coalesce(' (' || pr.owner || ')', ''));
  end if;

  select qq.number, qq.total_cop, qq.views, qq.online_paid_cop into q
    from public.quotes qq
   where public.phone_key(qq.phone) = p_key and qq.status = 'open' and qq.valid_until >= today
   order by qq.created_at desc limit 1;
  if found then
    parts := parts || format('Cotización #%s: %s, %s', q.number, public.sc_card_money(q.total_cop),
                             case when q.online_paid_cop is not null then 'pagó en línea'
                                  when coalesce(q.views, 0) = 0 then 'sin abrir'
                                  when q.views = 1 then 'la abrió 1 vez' else format('la abrió %s veces', q.views) end);
  end if;

  select r.code into code from public.referral_codes r where r.phone_key = p_key and r.active;
  if code is not null then parts := parts || ('Código de referido: ' || code); end if;

  return jsonb_build_object('text', left(array_to_string(parts, ' · '), 480), 'customer_id', c.id, 'name', c.name, 'phone', c.phone);
end $$;
revoke all on function public.sc_card_text(text) from public, anon, authenticated;

/**
 * Cuáles escribir ahora (solo el servidor): los clientes con movimiento (vistos en los últimos 60 días, con viaje por venir, en Cartagena
 * o con un potencial abierto) cuyo resumen cambió desde la última vez. Un error se reintenta a los 30 minutos; un contacto que no está
 * en Superchat, cuando cambie su resumen o al día siguiente.
 */
create or replace function public.sc_cards_due(p_limit int default 10)
returns table (phone_key text, phone text, name text, customer_id uuid, contact_id text, card text, card_hash text)
language plpgsql stable security definer set search_path = public as $$
declare today date := public.bogota_date(now());
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with cand as (
    select c.phone_key as k from public.customers c
     where c.last_seen_at >= now() - interval '60 days' or coalesce(c.stay_until, c.stay_from) >= today
    union
    select public.phone_key(b.holder_phone) from public.bookings b
     where b.date >= today and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested')
    union
    select public.phone_key(p.holder_phone) from public.prospects p where p.status = 'open'
  ),
  x as (select cand.k, public.sc_card_text(cand.k) as j from cand where cand.k is not null)
  select x.k, x.j ->> 'phone', x.j ->> 'name', (x.j ->> 'customer_id')::uuid,
         coalesce(s.contact_id, (select p.superchat_contact_id from public.prospects p
                                  where public.phone_key(p.holder_phone) = x.k order by p.created_at desc limit 1)),
         x.j ->> 'text', md5(x.j ->> 'text')
    from x left join public.sc_cards s on s.phone_key = x.k
   where x.j is not null
     and (s.phone_key is null
          or (s.status = 'ok' and s.card_hash is distinct from md5(x.j ->> 'text'))
          or (s.status = 'error' and s.tried_at < now() - interval '30 minutes')
          or (s.status = 'no_contact' and (s.card_hash is distinct from md5(x.j ->> 'text') or s.tried_at < now() - interval '1 day')))
   order by s.tried_at nulls first, x.k
   limit greatest(1, least(50, coalesce(p_limit, 10)));
end $$;
revoke all on function public.sc_cards_due(int) from public, anon, authenticated;
grant execute on function public.sc_cards_due(int) to service_role;

create or replace function public.sc_card_done(p_key text, p_contact text, p_hash text, p_status text, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('ok', 'no_contact', 'error') then raise exception 'invalid_data'; end if;
  insert into public.sc_cards (phone_key, contact_id, card_hash, synced_at, tried_at, status, error)
  values (p_key, p_contact, p_hash, case when p_status = 'ok' then now() end, now(), p_status, left(p_error, 80))
  on conflict (phone_key) do update
    set contact_id = coalesce(excluded.contact_id, public.sc_cards.contact_id),
        card_hash = excluded.card_hash,
        synced_at = coalesce(excluded.synced_at, public.sc_cards.synced_at),
        tried_at = now(), status = excluded.status, error = excluded.error;
end $$;
revoke all on function public.sc_card_done(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.sc_card_done(text, text, text, text, text) to service_role;

-- Freno de seguridad: si al escribir un contacto Superchat devolvió menos datos de los que tenía, el servidor apaga la ficha.
create or replace function public.sc_card_pause(p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.sc_card_settings set enabled = false, paused_reason = left(coalesce(p_reason, 'pausada'), 200), paused_at = now() where singleton;
end $$;
revoke all on function public.sc_card_pause(text) from public, anon, authenticated;
grant execute on function public.sc_card_pause(text) to service_role;

-- Los dos campos del contacto en Superchat (los crea o encuentra el servidor al «Conectar»).
create or replace function public.sc_card_set_attrs(p_summary text, p_link text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_summary is null or p_summary !~ '^[A-Za-z0-9_-]{3,80}$' or (p_link is not null and p_link !~ '^[A-Za-z0-9_-]{3,80}$') then
    raise exception 'invalid_attr';
  end if;
  update public.sc_card_settings set summary_attr = p_summary, link_attr = p_link, updated_by = auth.uid() where singleton;
end $$;
revoke all on function public.sc_card_set_attrs(text, text) from public, anon;
grant execute on function public.sc_card_set_attrs(text, text) to authenticated;

create or replace function public.save_sc_card_settings(p_enabled boolean) returns void
language plpgsql security definer set search_path = public as $$
declare s public.sc_card_settings;
begin
  perform public.require_role('admin');
  if p_enabled is null then raise exception 'invalid_data'; end if;
  select * into s from public.sc_card_settings where singleton;
  if p_enabled and s.summary_attr is null then raise exception 'sc_card_not_connected'; end if;
  update public.sc_card_settings
     set enabled = p_enabled, updated_by = auth.uid(),
         paused_reason = case when p_enabled then null else paused_reason end, paused_at = case when p_enabled then null else paused_at end
   where singleton;
end $$;
revoke all on function public.save_sc_card_settings(boolean) from public, anon;
grant execute on function public.save_sc_card_settings(boolean) to authenticated;

create or replace function public.sc_card_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.sc_card_settings;
begin
  perform public.require_role('admin');
  select * into s from public.sc_card_settings where singleton;
  return jsonb_build_object(
    'enabled', s.enabled, 'connected', s.summary_attr is not null, 'summary_attr', s.summary_attr, 'link_attr', s.link_attr,
    'paused_reason', s.paused_reason, 'paused_at', s.paused_at, 'updated_at', s.updated_at,
    'counts', (select jsonb_build_object('ok', count(*) filter (where status = 'ok'), 'no_contact', count(*) filter (where status = 'no_contact'),
                                         'error', count(*) filter (where status = 'error'), 'last_synced_at', max(synced_at))
                 from public.sc_cards));
end $$;
revoke all on function public.sc_card_summary() from public, anon;
grant execute on function public.sc_card_summary() to authenticated;

-- Cómo quedaría la ficha de un cliente (para «Probar» en los ajustes).
create or replace function public.sc_card_preview(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); j jsonb; c public.sc_cards;
begin
  perform public.require_role('admin');
  if k is null then raise exception 'invalid_phone'; end if;
  j := public.sc_card_text(k);
  if j is null then raise exception 'not_found'; end if;
  select * into c from public.sc_cards where phone_key = k;
  return j || jsonb_build_object('phone_key', k, 'hash', md5(j ->> 'text'),
    'contact_id', coalesce(c.contact_id, (select p.superchat_contact_id from public.prospects p where public.phone_key(p.holder_phone) = k order by p.created_at desc limit 1)),
    'status', c.status, 'synced_at', c.synced_at, 'error', c.error);
end $$;
revoke all on function public.sc_card_preview(text) from public, anon;
grant execute on function public.sc_card_preview(text) to authenticated;
