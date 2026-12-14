-- ============================================================================================================
-- Copiloto en WhatsApp: el mismo Copiloto (mismo cerebro, herramientas, permisos y acciones con confirmación) desde un número de WhatsApp
-- EXCLUSIVO para el equipo, con la API oficial de Meta (WhatsApp Cloud API). No usa el número de ventas ni Superchat.
--
--  · Vinculación segura: la persona pide en el panel un CÓDIGO de un solo uso (vence en 10 minutos) y se lo manda al número de Copiloto desde
--    su WhatsApp. El número la identifica por su id de WhatsApp (su celular, que Meta verifica): una cuenta de WhatsApp por persona del
--    equipo y viceversa. Tras 5 códigos fallidos en una hora, ese WhatsApp queda frenado un rato.
--  · Solo administradores y asesores activos. El administrador ve quién está vinculado y puede revocar a cualquiera.
--  · Cada mensaje de WhatsApp se procesa UNA vez (craby_wa_seen, por su id «wamid»): los reintentos de Meta no repiten nada.
--  · Memoria de la conversación por persona (craby_wa_messages): las últimas 30 líneas, máximo 3 días; nunca se mezcla entre personas.
--  · Ventana de 24 horas de WhatsApp: craby_wa_links.last_seen_at es el último mensaje de la persona. Los resúmenes programados salen como
--    texto libre (gratis) si la ventana está abierta; si no, con la plantilla aprobada que configure el administrador.
--  · craby_actions.channel admite 'whatsapp' (Auditoría).
--
-- SOLO AGREGA (tablas y funciones; amplía los canales de craby_actions). Es idempotente.
-- ============================================================================================================

create table if not exists public.craby_wa_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  -- El número de Copiloto tal como lo muestra Meta (lo guarda el servidor al conectar) y solo sus dígitos para el enlace wa.me.
  display_phone text check (display_phone is null or char_length(display_phone) <= 40),
  phone_digits text check (phone_digits is null or phone_digits ~ '^[1-9][0-9]{7,14}$'),
  verified_name text check (verified_name is null or char_length(verified_name) <= 120),
  morning_on boolean not null default true,
  morning_at time not null default '07:30',
  evening_on boolean not null default true,
  evening_at time not null default '19:00',
  -- Plantillas aprobadas por Meta para los resúmenes fuera de la ventana de 24 horas (2 variables: nombre y resumen en una línea).
  template_morning text check (template_morning is null or (template_morning ~ '^[a-z0-9_]+$' and char_length(template_morning) <= 512)),
  template_evening text check (template_evening is null or (template_evening ~ '^[a-z0-9_]+$' and char_length(template_evening) <= 512)),
  template_lang text not null default 'es' check (template_lang ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.craby_wa_settings is 'Copiloto en WhatsApp: encendido, el número, las horas de los resúmenes (hora de Colombia) y sus plantillas. Apagado por defecto.';
insert into public.craby_wa_settings (singleton) values (true) on conflict do nothing;

create table if not exists public.craby_wa_links (
  user_id uuid primary key,
  wa_id text not null unique check (wa_id ~ '^[1-9][0-9]{7,14}$'),
  wa_name text not null default '' check (char_length(wa_name) <= 120),
  active boolean not null default true,
  linked_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  -- El último mensaje que mandó la persona: abre la ventana de 24 horas de WhatsApp.
  last_seen_at timestamptz,
  notify_morning boolean not null default true,
  notify_evening boolean not null default true
);
comment on table public.craby_wa_links is 'Copiloto en WhatsApp: qué WhatsApp (por su id, el celular verificado por Meta) es de qué persona del equipo.';

create table if not exists public.craby_wa_link_codes (
  code_hash text primary key,
  user_id uuid not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists craby_wa_link_codes_user_idx on public.craby_wa_link_codes (user_id);

create table if not exists public.craby_wa_link_failures (
  wa_id text not null,
  at timestamptz not null default now()
);
create index if not exists craby_wa_link_failures_idx on public.craby_wa_link_failures (wa_id, at);

create table if not exists public.craby_wa_inbound (
  message_id text primary key check (char_length(message_id) between 1 and 200),
  received_at timestamptz not null default now()
);

create table if not exists public.craby_wa_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  text text not null check (char_length(text) between 1 and 6000),
  created_at timestamptz not null default now()
);
create index if not exists craby_wa_messages_user_idx on public.craby_wa_messages (user_id, created_at desc);

create table if not exists public.craby_wa_notifications (
  user_id uuid not null,
  kind text not null check (kind in ('morning', 'evening')),
  day date not null,
  status text not null check (status in ('sending', 'sent', 'failed')),
  -- Cómo salió: 'text' (ventana abierta, gratis) o 'template' (plantilla, la cobra Meta).
  via text check (via is null or via in ('text', 'template')),
  error text check (error is null or char_length(error) <= 80),
  at timestamptz not null default now(),
  primary key (user_id, kind, day)
);

alter table public.craby_wa_settings enable row level security;
alter table public.craby_wa_links enable row level security;
alter table public.craby_wa_link_codes enable row level security;
alter table public.craby_wa_link_failures enable row level security;
alter table public.craby_wa_inbound enable row level security;
alter table public.craby_wa_messages enable row level security;
alter table public.craby_wa_notifications enable row level security;
revoke all on public.craby_wa_settings, public.craby_wa_links, public.craby_wa_link_codes, public.craby_wa_link_failures, public.craby_wa_inbound,
              public.craby_wa_messages, public.craby_wa_notifications from anon, authenticated;
grant select on public.craby_wa_settings to authenticated;
drop policy if exists craby_wa_settings_admin on public.craby_wa_settings;
create policy craby_wa_settings_admin on public.craby_wa_settings for select to authenticated using (public.is_admin());

drop trigger if exists craby_wa_settings_touch on public.craby_wa_settings;
create trigger craby_wa_settings_touch before update on public.craby_wa_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_craby_wa_settings on public.craby_wa_settings;
create trigger audit_craby_wa_settings after update on public.craby_wa_settings for each row execute function public.audit_row();
drop trigger if exists audit_craby_wa_links on public.craby_wa_links;
create trigger audit_craby_wa_links after insert or update or delete on public.craby_wa_links for each row execute function public.audit_row();

/* ---------------------------------------------- Vinculación ---------------------------------------------- */

-- El código para vincular (lo pide la persona en el panel). Solo queda guardada su huella; vence en 10 minutos.
create or replace function public.craby_wa_link_code() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.craby_wa_settings; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; code text := ''; b bytea := uuid_send(gen_random_uuid()); i int;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.craby_wa_settings where singleton;
  if not coalesce(s.enabled, false) then raise exception 'craby_wa_off'; end if;
  for i in 0..7 loop code := code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;
  delete from public.craby_wa_link_codes where user_id = auth.uid() or expires_at < now() - interval '1 day';
  insert into public.craby_wa_link_codes (code_hash, user_id, expires_at) values (encode(sha256(convert_to(code, 'UTF8')), 'hex'), auth.uid(), now() + interval '10 minutes');
  return jsonb_build_object('code', code, 'expires_at', now() + interval '10 minutes', 'phone_digits', s.phone_digits, 'display_phone', s.display_phone);
end $$;
revoke all on function public.craby_wa_link_code() from public, anon;
grant execute on function public.craby_wa_link_code() to authenticated;

-- El número recibió un código (solo el servidor): lo valida y vincula ese WhatsApp con la persona. Responde un estado (sin lanzar error)
-- para que el intento fallido quede anotado: tras 5 en una hora, ese WhatsApp queda frenado.
create or replace function public.craby_wa_link_claim(p_code text, p_wa text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.craby_wa_link_codes; st public.staff; other uuid;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_wa is null or p_wa !~ '^[1-9][0-9]{7,14}$' then raise exception 'invalid_data'; end if;
  if (select count(*) from public.craby_wa_link_failures where wa_id = p_wa and at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'too_many_attempts');
  end if;
  select * into c from public.craby_wa_link_codes
   where code_hash = encode(sha256(convert_to(upper(btrim(coalesce(p_code, ''))), 'UTF8')), 'hex') for update;
  if not found or c.used_at is not null or c.expires_at <= now() then
    insert into public.craby_wa_link_failures (wa_id) values (p_wa);
    delete from public.craby_wa_link_failures where at < now() - interval '1 day';
    return jsonb_build_object('status', 'invalid_code');
  end if;
  select * into st from public.staff where user_id = c.user_id;
  if not found or not st.active or st.role not in ('admin', 'advisor') then return jsonb_build_object('status', 'not_allowed'); end if;
  select user_id into other from public.craby_wa_links where wa_id = p_wa and user_id <> c.user_id and active;
  if other is not null then return jsonb_build_object('status', 'wa_in_use'); end if;
  update public.craby_wa_link_codes set used_at = now() where code_hash = c.code_hash;
  delete from public.craby_wa_links where wa_id = p_wa and user_id <> c.user_id;
  insert into public.craby_wa_links (user_id, wa_id, wa_name, active, linked_at, revoked_at, revoked_by, last_seen_at)
  values (c.user_id, p_wa, left(coalesce(p_name, ''), 120), true, now(), null, null, now())
  on conflict (user_id) do update
    set wa_id = excluded.wa_id, wa_name = excluded.wa_name, active = true,
        linked_at = now(), revoked_at = null, revoked_by = null, last_seen_at = now();
  -- La memoria de un vínculo anterior no pasa al nuevo.
  delete from public.craby_wa_messages where user_id = c.user_id;
  return jsonb_build_object('status', 'ok', 'user_id', c.user_id, 'name', st.full_name, 'role', st.role);
end $$;
revoke all on function public.craby_wa_link_claim(text, text, text) from public, anon, authenticated;
grant execute on function public.craby_wa_link_claim(text, text, text) to service_role;

/**
 * Quién escribe (solo el servidor): la persona vinculada a ese WhatsApp, si el vínculo está activo, sigue en el equipo como administrador
 * o asesor y Copiloto en WhatsApp está encendido. Con su correo, para abrirle una sesión y consultar CON SUS PERMISOS. Anota que escribió
 * (abre la ventana de 24 horas).
 */
create or replace function public.craby_wa_identity(p_wa text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.craby_wa_links; st public.staff; em text;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from public.craby_wa_links where wa_id = p_wa;
  if not found then return jsonb_build_object('status', 'unlinked'); end if;
  if not l.active then return jsonb_build_object('status', 'revoked'); end if;
  select * into st from public.staff where user_id = l.user_id;
  if not found or not st.active or st.role not in ('admin', 'advisor') then return jsonb_build_object('status', 'not_allowed'); end if;
  if not coalesce((select enabled from public.craby_wa_settings where singleton), false) then return jsonb_build_object('status', 'off'); end if;
  select u.email into em from auth.users u where u.id = l.user_id;
  update public.craby_wa_links set last_seen_at = now() where user_id = l.user_id;
  return jsonb_build_object('status', 'ok', 'user_id', l.user_id, 'email', em, 'name', st.full_name, 'role', st.role, 'wa_id', l.wa_id);
end $$;
revoke all on function public.craby_wa_identity(text) from public, anon, authenticated;
grant execute on function public.craby_wa_identity(text) to service_role;

-- Cada mensaje de WhatsApp, una sola vez (los reintentos y los duplicados no se procesan de nuevo).
create or replace function public.craby_wa_seen(p_message_id text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_message_id is null or char_length(p_message_id) not between 1 and 200 then raise exception 'invalid_data'; end if;
  insert into public.craby_wa_inbound (message_id) values (p_message_id) on conflict do nothing;
  get diagnostics n = row_count;
  if random() < 0.02 then delete from public.craby_wa_inbound where received_at < now() - interval '7 days'; end if;
  return n = 1;
end $$;
revoke all on function public.craby_wa_seen(text) from public, anon, authenticated;
grant execute on function public.craby_wa_seen(text) to service_role;

/* ---------------------------------------------- Memoria ---------------------------------------------- */

create or replace function public.craby_wa_history(p_user uuid, p_limit int default 12) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('role', x.role, 'text', x.text) order by x.created_at, x.id)
                     from (select * from public.craby_wa_messages where user_id = p_user and created_at > now() - interval '3 days'
                            order by created_at desc, id desc limit greatest(1, least(30, coalesce(p_limit, 12)))) x), '[]'::jsonb);
end $$;
revoke all on function public.craby_wa_history(uuid, int) from public, anon, authenticated;
grant execute on function public.craby_wa_history(uuid, int) to service_role;

create or replace function public.craby_wa_remember(p_user uuid, p_role text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_role not in ('user', 'assistant') or p_text is null or btrim(p_text) = '' then raise exception 'invalid_data'; end if;
  insert into public.craby_wa_messages (user_id, role, text) values (p_user, p_role, left(p_text, 6000));
  delete from public.craby_wa_messages where user_id = p_user and id not in (
    select id from public.craby_wa_messages where user_id = p_user order by created_at desc, id desc limit 30);
  delete from public.craby_wa_messages where created_at < now() - interval '3 days';
end $$;
revoke all on function public.craby_wa_remember(uuid, text, text) from public, anon, authenticated;
grant execute on function public.craby_wa_remember(uuid, text, text) to service_role;

create or replace function public.craby_wa_forget(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.craby_wa_messages where user_id = p_user;
end $$;
revoke all on function public.craby_wa_forget(uuid) from public, anon, authenticated;
grant execute on function public.craby_wa_forget(uuid) to service_role;

/* ---------------------------------------------- Resúmenes programados ---------------------------------------------- */

-- A quién toca mandarle el resumen ahora (solo el servidor): ya pasó la hora de hoy (Colombia, con 3 horas de margen), está activo y no
-- se le mandó hoy. Dice si su ventana de 24 horas sigue abierta (con 10 minutos de margen) y qué plantilla usar si no.
create or replace function public.craby_wa_notifications_due(p_kind text)
returns table (user_id uuid, email text, wa_id text, name text, role text, window_open boolean, template text, template_lang text)
language plpgsql stable security definer set search_path = public as $$
declare s public.craby_wa_settings; now_bog timestamp := (now() at time zone 'America/Bogota'); today date := public.bogota_date(now());
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('morning', 'evening') then raise exception 'invalid_data'; end if;
  select * into s from public.craby_wa_settings where singleton;
  if not coalesce(s.enabled, false) then return; end if;
  if p_kind = 'morning' and (not s.morning_on or now_bog::time - s.morning_at not between interval '0' and interval '3 hours') then return; end if;
  if p_kind = 'evening' and (not s.evening_on or now_bog::time - s.evening_at not between interval '0' and interval '3 hours') then return; end if;
  return query
  select l.user_id, u.email::text, l.wa_id, st.full_name, st.role,
         coalesce(l.last_seen_at > now() - interval '23 hours 50 minutes', false),
         case when p_kind = 'morning' then s.template_morning else s.template_evening end, s.template_lang
    from public.craby_wa_links l
    join public.staff st on st.user_id = l.user_id and st.active and st.role in ('admin', 'advisor')
    join auth.users u on u.id = l.user_id
   where l.active and (case when p_kind = 'morning' then l.notify_morning else l.notify_evening end)
     and not exists (select 1 from public.craby_wa_notifications n where n.user_id = l.user_id and n.kind = p_kind and n.day = today);
end $$;
revoke all on function public.craby_wa_notifications_due(text) from public, anon, authenticated;
grant execute on function public.craby_wa_notifications_due(text) to service_role;

-- Apartar el resumen del día ANTES de mandarlo (una sola vez por persona, tipo y día): si dos revisiones coinciden, solo una lo manda.
create or replace function public.craby_wa_notification_claim(p_user uuid, p_kind text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('morning', 'evening') then raise exception 'invalid_data'; end if;
  insert into public.craby_wa_notifications (user_id, kind, day, status) values (p_user, p_kind, public.bogota_date(now()), 'sending') on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke all on function public.craby_wa_notification_claim(uuid, text) from public, anon, authenticated;
grant execute on function public.craby_wa_notification_claim(uuid, text) to service_role;

-- Cómo salió el que se apartó (enviado o falló, por dónde y el motivo). Solo cambia uno que esté «enviando».
create or replace function public.craby_wa_notification_done(p_user uuid, p_kind text, p_status text, p_via text default null, p_error text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('morning', 'evening') or p_status not in ('sent', 'failed') or (p_via is not null and p_via not in ('text', 'template')) then
    raise exception 'invalid_data';
  end if;
  update public.craby_wa_notifications set status = p_status, via = p_via, error = left(p_error, 80), at = now()
   where user_id = p_user and kind = p_kind and status = 'sending' and day >= public.bogota_date(now()) - 1;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.craby_wa_notification_done(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.craby_wa_notification_done(uuid, text, text, text, text) to service_role;

/* ---------------------------------------------- La persona y el administrador ---------------------------------------------- */

create or replace function public.craby_wa_my_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.craby_wa_settings; l public.craby_wa_links;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.craby_wa_settings where singleton;
  select * into l from public.craby_wa_links where user_id = auth.uid() and active;
  return jsonb_build_object('enabled', coalesce(s.enabled, false), 'display_phone', s.display_phone, 'phone_digits', s.phone_digits,
    'linked', l.user_id is not null, 'wa_id', l.wa_id, 'linked_at', l.linked_at,
    'notify_morning', coalesce(l.notify_morning, true), 'notify_evening', coalesce(l.notify_evening, true),
    'morning_at', to_char(s.morning_at, 'HH24:MI'), 'evening_at', to_char(s.evening_at, 'HH24:MI'), 'morning_on', s.morning_on, 'evening_on', s.evening_on);
end $$;
revoke all on function public.craby_wa_my_status() from public, anon;
grant execute on function public.craby_wa_my_status() to authenticated;

create or replace function public.craby_wa_set_my_notifications(p_morning boolean, p_evening boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if p_morning is null or p_evening is null then raise exception 'invalid_data'; end if;
  update public.craby_wa_links set notify_morning = p_morning, notify_evening = p_evening where user_id = auth.uid() and active;
  if not found then raise exception 'not_linked'; end if;
end $$;
revoke all on function public.craby_wa_set_my_notifications(boolean, boolean) from public, anon;
grant execute on function public.craby_wa_set_my_notifications(boolean, boolean) to authenticated;

-- Desvincular: la persona la suya, el administrador la de cualquiera (p_user). Queda en Auditoría.
create or replace function public.craby_wa_unlink(p_user uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r text; who uuid;
begin
  r := public.require_role('admin', 'advisor');
  who := coalesce(p_user, auth.uid());
  if who <> auth.uid() and r <> 'admin' then raise exception 'forbidden'; end if;
  update public.craby_wa_links set active = false, revoked_at = now(), revoked_by = auth.uid() where user_id = who and active;
  if not found then raise exception 'not_linked'; end if;
  delete from public.craby_wa_messages where user_id = who;
end $$;
revoke all on function public.craby_wa_unlink(uuid) from public, anon;
grant execute on function public.craby_wa_unlink(uuid) to authenticated;

create or replace function public.save_craby_wa_settings(p_enabled boolean, p_morning_on boolean, p_morning_at text, p_evening_on boolean, p_evening_at text,
                                                          p_template_morning text, p_template_evening text, p_template_lang text) returns void
language plpgsql security definer set search_path = public as $$
declare tm text := nullif(btrim(coalesce(p_template_morning, '')), ''); te text := nullif(btrim(coalesce(p_template_evening, '')), '');
        lang text := coalesce(nullif(btrim(coalesce(p_template_lang, '')), ''), 'es');
begin
  perform public.require_role('admin');
  if p_enabled is null or p_morning_on is null or p_evening_on is null then raise exception 'invalid_data'; end if;
  if p_morning_at !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_evening_at !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  if (tm is not null and (tm !~ '^[a-z0-9_]+$' or char_length(tm) > 512)) or (te is not null and (te !~ '^[a-z0-9_]+$' or char_length(te) > 512)) then raise exception 'invalid_template_name'; end if;
  if lang !~ '^[a-z]{2,3}(_[A-Z]{2})?$' then raise exception 'invalid_template_name'; end if;
  update public.craby_wa_settings set enabled = p_enabled, morning_on = p_morning_on, morning_at = p_morning_at::time,
         evening_on = p_evening_on, evening_at = p_evening_at::time, template_morning = tm, template_evening = te, template_lang = lang,
         updated_by = auth.uid() where singleton;
end $$;
revoke all on function public.save_craby_wa_settings(boolean, boolean, text, boolean, text, text, text, text) from public, anon;
grant execute on function public.save_craby_wa_settings(boolean, boolean, text, boolean, text, text, text, text) to authenticated;

-- El servidor guarda el número al conectarlo (solo el servidor).
create or replace function public.craby_wa_set_number(p_display text, p_digits text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_digits is null or p_digits !~ '^[1-9][0-9]{7,14}$' then raise exception 'invalid_data'; end if;
  update public.craby_wa_settings set display_phone = left(coalesce(p_display, p_digits), 40), phone_digits = p_digits,
         verified_name = left(p_name, 120) where singleton;
end $$;
revoke all on function public.craby_wa_set_number(text, text, text) from public, anon, authenticated;
grant execute on function public.craby_wa_set_number(text, text, text) to service_role;

-- Para el administrador: ajustes, quién está vinculado y la actividad de los últimos 7 días.
create or replace function public.craby_wa_admin_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.craby_wa_settings;
begin
  perform public.require_role('admin');
  select * into s from public.craby_wa_settings where singleton;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', s.enabled, 'display_phone', s.display_phone, 'phone_digits', s.phone_digits, 'verified_name', s.verified_name,
                                   'morning_on', s.morning_on, 'morning_at', to_char(s.morning_at, 'HH24:MI'),
                                   'evening_on', s.evening_on, 'evening_at', to_char(s.evening_at, 'HH24:MI'),
                                   'template_morning', s.template_morning, 'template_evening', s.template_evening, 'template_lang', s.template_lang,
                                   'updated_at', s.updated_at),
    'links', coalesce((select jsonb_agg(jsonb_build_object('user_id', l.user_id, 'name', coalesce(st.full_name, 'Sin nombre'), 'role', st.role, 'wa_id', l.wa_id, 'wa_name', l.wa_name,
                                   'active', l.active and coalesce(st.active, false), 'linked_at', l.linked_at, 'last_seen_at', l.last_seen_at, 'revoked_at', l.revoked_at,
                                   'messages_7d', (select count(*) from public.craby_wa_messages m where m.user_id = l.user_id and m.role = 'user' and m.created_at > now() - interval '7 days'))
                                   order by l.active desc, st.full_name)
                         from public.craby_wa_links l left join public.staff st on st.user_id = l.user_id), '[]'::jsonb),
    'notifications_7d', (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'failed', count(*) filter (where status = 'failed'),
                                                   'template', count(*) filter (where status = 'sent' and via = 'template'))
                           from public.craby_wa_notifications where day > public.bogota_date(now()) - 7),
    'actions_7d', (select count(*) from public.craby_actions where channel = 'whatsapp' and created_at > now() - interval '7 days'));
end $$;
revoke all on function public.craby_wa_admin_summary() from public, anon;
grant execute on function public.craby_wa_admin_summary() to authenticated;

/* ---------------------------------------------- Acciones: el canal WhatsApp ---------------------------------------------- */

alter table public.craby_actions drop constraint if exists craby_actions_channel_check;
alter table public.craby_actions add constraint craby_actions_channel_check check (channel in ('panel', 'telegram', 'whatsapp'));

create or replace function public.craby_action_propose(p_kind text, p_target uuid, p_params jsonb, p_summary text, p_channel text default 'panel') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text; me uuid := auth.uid(); s public.ai_settings; a public.craby_actions;
begin
  r := public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  if not coalesce(s.enabled and s.copilot_enabled, false) then raise exception 'copilot_off'; end if;
  if p_kind is null or p_kind not in ('prospect_followup', 'prospect_reminder', 'prospect_take', 'prospect_lost',
                                      'prospect_assign', 'quote_reminder', 'quote_send', 'prospect_template') then raise exception 'invalid_data'; end if;
  if p_channel is null or p_channel not in ('panel', 'telegram', 'whatsapp') then raise exception 'invalid_data'; end if;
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
