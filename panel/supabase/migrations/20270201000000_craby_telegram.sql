-- ============================================================================================================
-- Copiloto en Telegram: el mismo Copiloto (mismo cerebro, herramientas, permisos y acciones con confirmación) desde un bot de Telegram.
--
--  · Vinculación segura: la persona pide en el panel un CÓDIGO de un solo uso (vence en 10 minutos) y se lo manda al bot. El bot la
--    identifica por su id de usuario de Telegram (nunca por su @nombre). Una cuenta de Telegram por persona del equipo y viceversa.
--    Tras 5 códigos fallidos en una hora, esa cuenta de Telegram queda frenada un rato.
--  · Solo administradores y asesores activos. El administrador ve quién está vinculado y puede revocar a cualquiera.
--  · Cada actualización de Telegram se procesa UNA vez (telegram_seen): los reintentos de Telegram no repiten nada.
--  · Memoria de la conversación por persona (telegram_messages): las últimas 30 líneas, máximo 3 días; nunca se mezcla entre personas.
--  · Resúmenes programados (mañana y cierre del día): a la hora de los ajustes, una sola vez por persona y por día (se apartan antes de
--    mandarlos: telegram_notification_claim).
--  · craby_actions.channel: si la acción se preparó en el panel o en Telegram (Auditoría).
--
-- SOLO AGREGA (tablas y funciones; craby_action_propose recibe el canal). Es idempotente.
-- ============================================================================================================

create table if not exists public.telegram_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  bot_username text check (bot_username is null or bot_username ~ '^[A-Za-z0-9_]{5,64}$'),
  morning_on boolean not null default true,
  morning_at time not null default '07:30',
  evening_on boolean not null default true,
  evening_at time not null default '19:00',
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.telegram_settings is 'Copiloto en Telegram: encendido, el bot y las horas de los resúmenes (hora de Colombia). Apagado por defecto.';
insert into public.telegram_settings (singleton) values (true) on conflict do nothing;

create table if not exists public.telegram_links (
  user_id uuid primary key,
  tg_user_id bigint not null unique check (tg_user_id > 0),
  chat_id bigint not null,
  tg_name text not null default '' check (char_length(tg_name) <= 120),
  active boolean not null default true,
  linked_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  last_seen_at timestamptz,
  notify_morning boolean not null default true,
  notify_evening boolean not null default true
);
comment on table public.telegram_links is 'Copiloto en Telegram: qué cuenta de Telegram (por su id, nunca por el @nombre) es de qué persona del equipo.';

create table if not exists public.telegram_link_codes (
  code_hash text primary key,
  user_id uuid not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists telegram_link_codes_user_idx on public.telegram_link_codes (user_id);

create table if not exists public.telegram_link_failures (
  tg_user_id bigint not null,
  at timestamptz not null default now()
);
create index if not exists telegram_link_failures_idx on public.telegram_link_failures (tg_user_id, at);

create table if not exists public.telegram_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);

create table if not exists public.telegram_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  text text not null check (char_length(text) between 1 and 6000),
  created_at timestamptz not null default now()
);
create index if not exists telegram_messages_user_idx on public.telegram_messages (user_id, created_at desc);

create table if not exists public.telegram_notifications (
  user_id uuid not null,
  kind text not null check (kind in ('morning', 'evening')),
  day date not null,
  status text not null check (status in ('sending', 'sent', 'failed')),
  error text check (error is null or char_length(error) <= 80),
  at timestamptz not null default now(),
  primary key (user_id, kind, day)
);

alter table public.telegram_settings enable row level security;
alter table public.telegram_links enable row level security;
alter table public.telegram_link_codes enable row level security;
alter table public.telegram_link_failures enable row level security;
alter table public.telegram_updates enable row level security;
alter table public.telegram_messages enable row level security;
alter table public.telegram_notifications enable row level security;
revoke all on public.telegram_settings, public.telegram_links, public.telegram_link_codes, public.telegram_link_failures, public.telegram_updates,
              public.telegram_messages, public.telegram_notifications from anon, authenticated;
grant select on public.telegram_settings to authenticated;
drop policy if exists telegram_settings_admin on public.telegram_settings;
create policy telegram_settings_admin on public.telegram_settings for select to authenticated using (public.is_admin());

drop trigger if exists telegram_settings_touch on public.telegram_settings;
create trigger telegram_settings_touch before update on public.telegram_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_telegram_settings on public.telegram_settings;
create trigger audit_telegram_settings after update on public.telegram_settings for each row execute function public.audit_row();
drop trigger if exists audit_telegram_links on public.telegram_links;
create trigger audit_telegram_links after insert or update or delete on public.telegram_links for each row execute function public.audit_row();

/* ---------------------------------------------- Vinculación ---------------------------------------------- */

-- El código para vincular (lo pide la persona en el panel). Solo queda guardada su huella; vence en 10 minutos.
create or replace function public.telegram_link_code() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.telegram_settings; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; code text := ''; b bytea := uuid_send(gen_random_uuid()); i int;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.telegram_settings where singleton;
  if not coalesce(s.enabled, false) then raise exception 'telegram_off'; end if;
  for i in 0..7 loop code := code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;
  delete from public.telegram_link_codes where user_id = auth.uid() or expires_at < now() - interval '1 day';
  insert into public.telegram_link_codes (code_hash, user_id, expires_at) values (encode(sha256(convert_to(code, 'UTF8')), 'hex'), auth.uid(), now() + interval '10 minutes');
  return jsonb_build_object('code', code, 'expires_at', now() + interval '10 minutes', 'bot_username', s.bot_username);
end $$;
revoke all on function public.telegram_link_code() from public, anon;
grant execute on function public.telegram_link_code() to authenticated;

-- El bot recibió un código (solo el servidor): lo valida y vincula esa cuenta de Telegram con la persona. Responde un estado (sin lanzar
-- error) para que el intento fallido quede anotado: tras 5 en una hora, esa cuenta de Telegram queda frenada.
create or replace function public.telegram_link_claim(p_code text, p_tg_user bigint, p_chat bigint, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.telegram_link_codes; st public.staff; other uuid;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_tg_user is null or p_tg_user <= 0 or p_chat is null then raise exception 'invalid_data'; end if;
  if (select count(*) from public.telegram_link_failures where tg_user_id = p_tg_user and at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'too_many_attempts');
  end if;
  select * into c from public.telegram_link_codes
   where code_hash = encode(sha256(convert_to(upper(btrim(coalesce(p_code, ''))), 'UTF8')), 'hex') for update;
  if not found or c.used_at is not null or c.expires_at <= now() then
    insert into public.telegram_link_failures (tg_user_id) values (p_tg_user);
    delete from public.telegram_link_failures where at < now() - interval '1 day';
    return jsonb_build_object('status', 'invalid_code');
  end if;
  select * into st from public.staff where user_id = c.user_id;
  if not found or not st.active or st.role not in ('admin', 'advisor') then return jsonb_build_object('status', 'not_allowed'); end if;
  select user_id into other from public.telegram_links where tg_user_id = p_tg_user and user_id <> c.user_id and active;
  if other is not null then return jsonb_build_object('status', 'tg_in_use'); end if;
  update public.telegram_link_codes set used_at = now() where code_hash = c.code_hash;
  delete from public.telegram_links where tg_user_id = p_tg_user and user_id <> c.user_id;
  insert into public.telegram_links (user_id, tg_user_id, chat_id, tg_name, active, linked_at, revoked_at, revoked_by, last_seen_at)
  values (c.user_id, p_tg_user, p_chat, left(coalesce(p_name, ''), 120), true, now(), null, null, now())
  on conflict (user_id) do update
    set tg_user_id = excluded.tg_user_id, chat_id = excluded.chat_id, tg_name = excluded.tg_name, active = true,
        linked_at = now(), revoked_at = null, revoked_by = null, last_seen_at = now();
  -- La memoria de un vínculo anterior no pasa al nuevo.
  delete from public.telegram_messages where user_id = c.user_id;
  return jsonb_build_object('status', 'ok', 'user_id', c.user_id, 'name', st.full_name, 'role', st.role);
end $$;
revoke all on function public.telegram_link_claim(text, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.telegram_link_claim(text, bigint, bigint, text) to service_role;

/**
 * Quién escribe (solo el servidor): la persona vinculada a esa cuenta de Telegram, si el vínculo está activo, sigue en el equipo como
 * administrador o asesor y Copiloto en Telegram está encendido. Con su correo, para abrirle una sesión y consultar CON SUS PERMISOS.
 */
create or replace function public.telegram_identity(p_tg_user bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.telegram_links; st public.staff; em text;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from public.telegram_links where tg_user_id = p_tg_user;
  if not found then return jsonb_build_object('status', 'unlinked'); end if;
  if not l.active then return jsonb_build_object('status', 'revoked'); end if;
  select * into st from public.staff where user_id = l.user_id;
  if not found or not st.active or st.role not in ('admin', 'advisor') then return jsonb_build_object('status', 'not_allowed'); end if;
  if not coalesce((select enabled from public.telegram_settings where singleton), false) then return jsonb_build_object('status', 'off'); end if;
  select u.email into em from auth.users u where u.id = l.user_id;
  update public.telegram_links set last_seen_at = now() where user_id = l.user_id;
  return jsonb_build_object('status', 'ok', 'user_id', l.user_id, 'email', em, 'name', st.full_name, 'role', st.role, 'chat_id', l.chat_id);
end $$;
revoke all on function public.telegram_identity(bigint) from public, anon, authenticated;
grant execute on function public.telegram_identity(bigint) to service_role;

-- Cada actualización de Telegram, una sola vez (los reintentos y los duplicados no se procesan de nuevo).
create or replace function public.telegram_seen(p_update_id bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.telegram_updates (update_id) values (p_update_id) on conflict do nothing;
  get diagnostics n = row_count;
  if random() < 0.02 then delete from public.telegram_updates where received_at < now() - interval '7 days'; end if;
  return n = 1;
end $$;
revoke all on function public.telegram_seen(bigint) from public, anon, authenticated;
grant execute on function public.telegram_seen(bigint) to service_role;

/* ---------------------------------------------- Memoria ---------------------------------------------- */

create or replace function public.telegram_history(p_user uuid, p_limit int default 12) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('role', x.role, 'text', x.text) order by x.created_at, x.id)
                     from (select * from public.telegram_messages where user_id = p_user and created_at > now() - interval '3 days'
                            order by created_at desc, id desc limit greatest(1, least(30, coalesce(p_limit, 12)))) x), '[]'::jsonb);
end $$;
revoke all on function public.telegram_history(uuid, int) from public, anon, authenticated;
grant execute on function public.telegram_history(uuid, int) to service_role;

create or replace function public.telegram_remember(p_user uuid, p_role text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_role not in ('user', 'assistant') or p_text is null or btrim(p_text) = '' then raise exception 'invalid_data'; end if;
  insert into public.telegram_messages (user_id, role, text) values (p_user, p_role, left(p_text, 6000));
  delete from public.telegram_messages where user_id = p_user and id not in (
    select id from public.telegram_messages where user_id = p_user order by created_at desc, id desc limit 30);
  delete from public.telegram_messages where created_at < now() - interval '3 days';
end $$;
revoke all on function public.telegram_remember(uuid, text, text) from public, anon, authenticated;
grant execute on function public.telegram_remember(uuid, text, text) to service_role;

create or replace function public.telegram_forget(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.telegram_messages where user_id = p_user;
end $$;
revoke all on function public.telegram_forget(uuid) from public, anon, authenticated;
grant execute on function public.telegram_forget(uuid) to service_role;

/* ---------------------------------------------- Resúmenes programados ---------------------------------------------- */

-- A quién toca mandarle el resumen ahora (solo el servidor): ya pasó la hora de hoy (Colombia, con 3 horas de margen), está activo y no
-- se le mandó hoy.
create or replace function public.telegram_notifications_due(p_kind text) returns table (user_id uuid, email text, chat_id bigint, name text, role text)
language plpgsql stable security definer set search_path = public as $$
declare s public.telegram_settings; now_bog timestamp := (now() at time zone 'America/Bogota'); today date := public.bogota_date(now());
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('morning', 'evening') then raise exception 'invalid_data'; end if;
  select * into s from public.telegram_settings where singleton;
  if not coalesce(s.enabled, false) then return; end if;
  -- Desde la hora y hasta 3 horas después (si se enciende tarde, no llega el resumen de la mañana por la noche).
  if p_kind = 'morning' and (not s.morning_on or now_bog::time - s.morning_at not between interval '0' and interval '3 hours') then return; end if;
  if p_kind = 'evening' and (not s.evening_on or now_bog::time - s.evening_at not between interval '0' and interval '3 hours') then return; end if;
  return query
  select l.user_id, u.email::text, l.chat_id, st.full_name, st.role
    from public.telegram_links l
    join public.staff st on st.user_id = l.user_id and st.active and st.role in ('admin', 'advisor')
    join auth.users u on u.id = l.user_id
   where l.active and (case when p_kind = 'morning' then l.notify_morning else l.notify_evening end)
     and not exists (select 1 from public.telegram_notifications n where n.user_id = l.user_id and n.kind = p_kind and n.day = today);
end $$;
revoke all on function public.telegram_notifications_due(text) from public, anon, authenticated;
grant execute on function public.telegram_notifications_due(text) to service_role;

-- Apartar el resumen del día ANTES de mandarlo (una sola vez por persona, tipo y día): si dos revisiones coinciden, solo una lo manda.
create or replace function public.telegram_notification_claim(p_user uuid, p_kind text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('morning', 'evening') then raise exception 'invalid_data'; end if;
  insert into public.telegram_notifications (user_id, kind, day, status) values (p_user, p_kind, public.bogota_date(now()), 'sending') on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke all on function public.telegram_notification_claim(uuid, text) from public, anon, authenticated;
grant execute on function public.telegram_notification_claim(uuid, text) to service_role;

-- Cómo salió el que se apartó (enviado o falló, con el motivo). Solo cambia uno que esté «enviando».
create or replace function public.telegram_notification_done(p_user uuid, p_kind text, p_status text, p_error text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('morning', 'evening') or p_status not in ('sent', 'failed') then raise exception 'invalid_data'; end if;
  update public.telegram_notifications set status = p_status, error = left(p_error, 80), at = now()
   where user_id = p_user and kind = p_kind and status = 'sending' and day >= public.bogota_date(now()) - 1;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.telegram_notification_done(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_notification_done(uuid, text, text, text) to service_role;

/* ---------------------------------------------- La persona y el administrador ---------------------------------------------- */

create or replace function public.telegram_my_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.telegram_settings; l public.telegram_links;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.telegram_settings where singleton;
  select * into l from public.telegram_links where user_id = auth.uid() and active;
  return jsonb_build_object('enabled', coalesce(s.enabled, false), 'bot_username', s.bot_username, 'linked', l.user_id is not null,
    'tg_name', l.tg_name, 'linked_at', l.linked_at, 'notify_morning', coalesce(l.notify_morning, true), 'notify_evening', coalesce(l.notify_evening, true),
    'morning_at', to_char(s.morning_at, 'HH24:MI'), 'evening_at', to_char(s.evening_at, 'HH24:MI'), 'morning_on', s.morning_on, 'evening_on', s.evening_on);
end $$;
revoke all on function public.telegram_my_status() from public, anon;
grant execute on function public.telegram_my_status() to authenticated;

create or replace function public.telegram_set_my_notifications(p_morning boolean, p_evening boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if p_morning is null or p_evening is null then raise exception 'invalid_data'; end if;
  update public.telegram_links set notify_morning = p_morning, notify_evening = p_evening where user_id = auth.uid() and active;
  if not found then raise exception 'not_linked'; end if;
end $$;
revoke all on function public.telegram_set_my_notifications(boolean, boolean) from public, anon;
grant execute on function public.telegram_set_my_notifications(boolean, boolean) to authenticated;

-- Desvincular: la persona la suya, el administrador la de cualquiera (p_user). Queda en Auditoría.
create or replace function public.telegram_unlink(p_user uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r text; who uuid;
begin
  r := public.require_role('admin', 'advisor');
  who := coalesce(p_user, auth.uid());
  if who <> auth.uid() and r <> 'admin' then raise exception 'forbidden'; end if;
  update public.telegram_links set active = false, revoked_at = now(), revoked_by = auth.uid() where user_id = who and active;
  if not found then raise exception 'not_linked'; end if;
  delete from public.telegram_messages where user_id = who;
end $$;
revoke all on function public.telegram_unlink(uuid) from public, anon;
grant execute on function public.telegram_unlink(uuid) to authenticated;

create or replace function public.save_telegram_settings(p_enabled boolean, p_morning_on boolean, p_morning_at text, p_evening_on boolean, p_evening_at text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_enabled is null or p_morning_on is null or p_evening_on is null then raise exception 'invalid_data'; end if;
  if p_morning_at !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_evening_at !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  update public.telegram_settings set enabled = p_enabled, morning_on = p_morning_on, morning_at = p_morning_at::time,
         evening_on = p_evening_on, evening_at = p_evening_at::time, updated_by = auth.uid() where singleton;
end $$;
revoke all on function public.save_telegram_settings(boolean, boolean, text, boolean, text) from public, anon;
grant execute on function public.save_telegram_settings(boolean, boolean, text, boolean, text) to authenticated;

-- El servidor guarda el @ del bot al conectarlo (solo el servidor).
create or replace function public.telegram_set_bot(p_username text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_username is null or p_username !~ '^[A-Za-z0-9_]{5,64}$' then raise exception 'invalid_data'; end if;
  update public.telegram_settings set bot_username = p_username where singleton;
end $$;
revoke all on function public.telegram_set_bot(text) from public, anon, authenticated;
grant execute on function public.telegram_set_bot(text) to service_role;

-- Para el administrador: ajustes, quién está vinculado y la actividad de los últimos 7 días.
create or replace function public.telegram_admin_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.telegram_settings;
begin
  perform public.require_role('admin');
  select * into s from public.telegram_settings where singleton;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', s.enabled, 'bot_username', s.bot_username, 'morning_on', s.morning_on, 'morning_at', to_char(s.morning_at, 'HH24:MI'),
                                   'evening_on', s.evening_on, 'evening_at', to_char(s.evening_at, 'HH24:MI'), 'updated_at', s.updated_at),
    'links', coalesce((select jsonb_agg(jsonb_build_object('user_id', l.user_id, 'name', coalesce(st.full_name, 'Sin nombre'), 'role', st.role, 'tg_name', l.tg_name,
                                   'active', l.active and coalesce(st.active, false), 'linked_at', l.linked_at, 'last_seen_at', l.last_seen_at, 'revoked_at', l.revoked_at,
                                   'messages_7d', (select count(*) from public.telegram_messages m where m.user_id = l.user_id and m.role = 'user' and m.created_at > now() - interval '7 days'))
                                   order by l.active desc, st.full_name)
                         from public.telegram_links l left join public.staff st on st.user_id = l.user_id), '[]'::jsonb),
    'notifications_7d', (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'failed', count(*) filter (where status = 'failed'))
                           from public.telegram_notifications where day > public.bogota_date(now()) - 7),
    'actions_7d', (select count(*) from public.craby_actions where channel = 'telegram' and created_at > now() - interval '7 days'));
end $$;
revoke all on function public.telegram_admin_summary() from public, anon;
grant execute on function public.telegram_admin_summary() to authenticated;

/* ---------------------------------------------- Acciones: de qué canal ---------------------------------------------- */

alter table public.craby_actions add column if not exists channel text not null default 'panel' check (channel in ('panel', 'telegram'));

drop function if exists public.craby_action_propose(text, uuid, jsonb, text);
create or replace function public.craby_action_propose(p_kind text, p_target uuid, p_params jsonb, p_summary text, p_channel text default 'panel') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text; me uuid := auth.uid(); s public.ai_settings; a public.craby_actions;
begin
  r := public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  if not coalesce(s.enabled and s.copilot_enabled, false) then raise exception 'copilot_off'; end if;
  if p_kind is null or p_kind not in ('prospect_followup', 'prospect_reminder', 'prospect_take', 'prospect_lost',
                                      'prospect_assign', 'quote_reminder', 'quote_send', 'prospect_template') then raise exception 'invalid_data'; end if;
  if p_channel is null or p_channel not in ('panel', 'telegram') then raise exception 'invalid_data'; end if;
  if p_target is null or p_params is null or jsonb_typeof(p_params) <> 'object' or pg_column_size(p_params) > 4000
     or p_summary is null or char_length(btrim(p_summary)) < 1 or char_length(p_summary) > 600 then raise exception 'invalid_data'; end if;
  if p_kind = 'prospect_assign' and r <> 'admin' then raise exception 'forbidden'; end if;
  select * into a from public.craby_actions
   where user_id = me and kind = p_kind and target_id = p_target and params = p_params and status = 'pending' and expires_at > now()
   order by created_at desc limit 1;
  if found then return jsonb_build_object('id', a.id, 'expires_at', a.expires_at, 'reused', true); end if;
  if (select count(*) from public.craby_actions where user_id = me and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too_many_actions';
  end if;
  insert into public.craby_actions (user_id, kind, target_id, params, summary, channel)
  values (me, p_kind, p_target, p_params, btrim(p_summary), p_channel) returning * into a;
  return jsonb_build_object('id', a.id, 'expires_at', a.expires_at, 'reused', false);
end $$;
revoke all on function public.craby_action_propose(text, uuid, jsonb, text, text) from public, anon;
grant execute on function public.craby_action_propose(text, uuid, jsonb, text, text) to authenticated;

-- El historial de acciones (Ajustes → Asistente IA) dice de qué canal vino cada una.
create or replace function public.craby_actions_recent(p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', public.bogota_date(now()))::date;
begin
  perform public.require_role('admin');
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
                 'done', count(*) filter (where x.st = 'done'), 'failed', count(*) filter (where x.st = 'failed'),
                 'cancelled', count(*) filter (where x.st = 'cancelled'), 'expired', count(*) filter (where x.st = 'expired'),
                 'pending', count(*) filter (where x.st in ('pending', 'executing')))
                 from (select case when a.status = 'pending' and a.expires_at <= now() then 'expired' else a.status end as st
                         from public.craby_actions a where public.bogota_date(a.created_at) >= m) x),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
               'id', a.id, 'kind', a.kind, 'channel', a.channel, 'summary', a.summary, 'error', a.error, 'created_at', a.created_at, 'finished_at', a.finished_at,
               'user', coalesce(st.full_name, 'Sin nombre'),
               'status', case when a.status = 'pending' and a.expires_at <= now() then 'expired'
                              when a.status = 'executing' and a.decided_at < now() - interval '3 minutes' then 'unknown'
                              else a.status end) order by a.created_at desc)
                       from (select * from public.craby_actions order by created_at desc limit greatest(1, least(100, coalesce(p_limit, 30)))) a
                       left join public.staff st on st.user_id = a.user_id), '[]'::jsonb));
end $$;
revoke all on function public.craby_actions_recent(int) from public, anon;
grant execute on function public.craby_actions_recent(int) to authenticated;
