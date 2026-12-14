-- ============================================================================================================
-- PASO 10 del CRM · ASISTENTE DE VENTAS CON IA (Claude).
--
-- En la ficha del potencial y de la cotización, «Sugerir respuesta»: el servidor lee la conversación de WhatsApp (Superchat), los datos del
-- cliente y el catálogo, y Claude redacta el siguiente mensaje para que el asesor lo revise y lo envíe. También resume al cliente y sugiere
-- el siguiente paso y qué ofrecerle. Nada sale solo: el asesor copia, ajusta y envía.
--
--  · ai_settings (una fila): encendido (APAGADO por defecto), tope de sugerencias por persona al día y la «guía de ventas» del negocio
--    (tono, qué incluye cada experiencia, políticas, qué ofrecer), que la IA sigue en cada sugerencia.
--  · ai_usage: cada sugerencia pedida (quién, de qué, tokens y costo aproximado en dólares, si salió bien), para controlar el gasto.
--  · ai_claim(p_kind, p_ref): el panel pide permiso para una sugerencia (encendido y tope del día de esa persona) y la deja anotada.
--  · ai_finish(...): el servidor anota cómo salió (solo el servidor).
--  · ai_status(): encendido y cuántas lleva hoy la persona (para mostrar o no el botón).
--  · save_ai_settings / ai_usage_summary: ajustes y gasto del mes (solo el administrador).
--
-- La clave de la API de Anthropic NO va en la base: es la variable ANTHROPIC_API_KEY de Vercel.
-- SOLO AGREGA (dos tablas y funciones). Es idempotente.
-- ============================================================================================================

create table if not exists public.ai_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  daily_limit smallint not null default 40 check (daily_limit between 1 and 500),   -- sugerencias por persona al día
  guide text not null default '' check (char_length(guide) <= 6000),               -- guía de ventas del negocio
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.ai_settings is 'Asistente de ventas con IA: encendido, tope diario por persona y la guía de ventas que sigue. Apagado por defecto.';
insert into public.ai_settings (singleton) values (true) on conflict do nothing;

create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  kind text not null check (kind in ('prospect', 'quote')),
  ref_id uuid,
  model text not null default '' check (char_length(model) <= 60),
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  cache_read_tokens int not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens int not null default 0 check (cache_write_tokens >= 0),
  cost_usd numeric(10, 5) not null default 0 check (cost_usd >= 0),
  status text not null default 'pending' check (status in ('pending', 'ok', 'error')),
  error text check (error is null or char_length(error) <= 60),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
comment on table public.ai_usage is 'Asistente de ventas con IA: cada sugerencia (quién, de qué, tokens y costo aproximado en dólares).';
create index if not exists ai_usage_user_day_idx on public.ai_usage (user_id, created_at desc);
create index if not exists ai_usage_created_idx on public.ai_usage (created_at desc);

alter table public.ai_settings enable row level security;
alter table public.ai_usage enable row level security;
revoke all on public.ai_settings, public.ai_usage from anon, authenticated;
grant select on public.ai_settings, public.ai_usage to authenticated;
drop policy if exists ai_settings_admin on public.ai_settings;
create policy ai_settings_admin on public.ai_settings for select to authenticated using (public.is_admin());
drop policy if exists ai_usage_read on public.ai_usage;
create policy ai_usage_read on public.ai_usage for select to authenticated using (public.is_admin() or user_id = auth.uid());

drop trigger if exists ai_settings_touch on public.ai_settings;
create trigger ai_settings_touch before update on public.ai_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_ai_settings on public.ai_settings;
create trigger audit_ai_settings after update on public.ai_settings for each row execute function public.audit_row();

-- Sugerencias de hoy (Colombia) de una persona (sin contar las que fallaron).
create or replace function public.ai_used_today(p_user uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.ai_usage
   where user_id = p_user and status <> 'error' and public.bogota_date(created_at) = public.bogota_date(now())
$$;
revoke all on function public.ai_used_today(uuid) from public, anon, authenticated;

-- ---------- Panel: ¿se muestra el botón? ----------
create or replace function public.ai_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ai_settings;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  return jsonb_build_object('enabled', coalesce(s.enabled, false), 'daily_limit', coalesce(s.daily_limit, 0), 'used_today', public.ai_used_today(auth.uid()));
end $$;
revoke all on function public.ai_status() from public, anon;
grant execute on function public.ai_status() to authenticated;

-- ---------- Panel → servidor: pedir una sugerencia (encendido y tope del día), y dejarla anotada ----------
create or replace function public.ai_claim(p_kind text, p_ref uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.ai_settings; me uuid := auth.uid(); used int; nid bigint;
begin
  perform public.require_role('admin', 'advisor');
  if p_kind not in ('prospect', 'quote') or p_ref is null then raise exception 'invalid_data'; end if;
  select * into s from public.ai_settings where singleton;
  if not coalesce(s.enabled, false) then raise exception 'ai_off'; end if;
  -- Una persona no se salta el tope pidiendo varias a la vez.
  perform pg_advisory_xact_lock(hashtext('ai_claim:' || me::text));
  used := public.ai_used_today(me);
  if used >= s.daily_limit then raise exception 'ai_limit'; end if;
  insert into public.ai_usage (user_id, kind, ref_id) values (me, p_kind, p_ref) returning id into nid;
  return jsonb_build_object('id', nid, 'guide', s.guide, 'used_today', used + 1, 'daily_limit', s.daily_limit);
end $$;
revoke all on function public.ai_claim(text, uuid) from public, anon;
grant execute on function public.ai_claim(text, uuid) to authenticated;

-- ---------- Servidor: cómo salió (tokens y costo) ----------
create or replace function public.ai_finish(p_id bigint, p_model text, p_input int, p_output int, p_cache_read int, p_cache_write int,
                                            p_cost numeric, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.ai_usage
     set model = left(coalesce(p_model, ''), 60), input_tokens = greatest(coalesce(p_input, 0), 0), output_tokens = greatest(coalesce(p_output, 0), 0),
         cache_read_tokens = greatest(coalesce(p_cache_read, 0), 0), cache_write_tokens = greatest(coalesce(p_cache_write, 0), 0),
         cost_usd = greatest(coalesce(p_cost, 0), 0), status = case when p_ok then 'ok' else 'error' end,
         error = case when p_ok then null else left(coalesce(p_error, 'error'), 60) end, finished_at = now()
   where id = p_id and status = 'pending';
end $$;
revoke all on function public.ai_finish(bigint, text, int, int, int, int, numeric, boolean, text) from public, anon, authenticated;
grant execute on function public.ai_finish(bigint, text, int, int, int, int, numeric, boolean, text) to service_role;

-- ---------- Administrador: ajustes y gasto ----------
create or replace function public.save_ai_settings(p_enabled boolean, p_daily_limit int, p_guide text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_enabled is null then raise exception 'invalid_data'; end if;
  if p_daily_limit is null or p_daily_limit < 1 or p_daily_limit > 500 then raise exception 'invalid_limit'; end if;
  if p_guide is not null and char_length(p_guide) > 6000 then raise exception 'guide_too_long'; end if;
  update public.ai_settings set enabled = p_enabled, daily_limit = p_daily_limit, guide = btrim(coalesce(p_guide, '')), updated_by = auth.uid()
   where singleton;
end $$;
revoke all on function public.save_ai_settings(boolean, int, text) from public, anon;
grant execute on function public.save_ai_settings(boolean, int, text) to authenticated;

create or replace function public.ai_usage_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.ai_settings; m date := date_trunc('month', public.bogota_date(now()))::date;
begin
  perform public.require_role('admin');
  select * into s from public.ai_settings where singleton;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', s.enabled, 'daily_limit', s.daily_limit, 'guide', s.guide, 'updated_at', s.updated_at),
    'month', m,
    'totals', (select jsonb_build_object('requests', count(*) filter (where status = 'ok'), 'errors', count(*) filter (where status = 'error'),
                                         'cost_usd', coalesce(sum(cost_usd), 0), 'today', count(*) filter (where status = 'ok' and public.bogota_date(created_at) = public.bogota_date(now())))
                 from public.ai_usage where public.bogota_date(created_at) >= m),
    'by_user', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name', coalesce(st.full_name, 'Sin nombre'), 'requests', x.n, 'cost_usd', x.cost, 'today', x.today)
                                          order by x.n desc)
                           from (select user_id, count(*) filter (where status = 'ok') as n, coalesce(sum(cost_usd), 0) as cost,
                                        count(*) filter (where status = 'ok' and public.bogota_date(created_at) = public.bogota_date(now())) as today
                                   from public.ai_usage where public.bogota_date(created_at) >= m group by user_id) x
                           left join public.staff st on st.user_id = x.user_id), '[]'::jsonb));
end $$;
revoke all on function public.ai_usage_summary() from public, anon;
grant execute on function public.ai_usage_summary() to authenticated;
