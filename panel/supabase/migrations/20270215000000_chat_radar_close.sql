-- RADAR DE CHATS · «Ya no importa» CIERRA LA CONVERSACIÓN EN SUPERCHAT.
-- Al tocar «Ya no importa» el panel (api/_lib/admin/chatRadar.ts) cierra la conversación en la bandeja de Superchat, le QUITA todas las
-- etiquetas y le pone la etiqueta de «No compró» que el administrador elige aquí (una etiqueta de la carpeta de la marca en Superchat).
--  · chat_radar_settings: la etiqueta elegida (una sola fila).
--  · chat_radar_dismiss: ahora devuelve la conversación (para que el servidor la cierre en Superchat).
--  · chat_radar_closed: el servidor anota cómo salió el cierre (se ve en el radar y en la auditoría).

create table if not exists public.chat_radar_settings (
  singleton boolean primary key default true check (singleton),
  lost_label_id text check (lost_label_id is null or lost_label_id ~ '^la_[A-Za-z0-9]{1,64}$'),
  lost_label_name text check (lost_label_name is null or char_length(lost_label_name) <= 80),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.chat_radar_settings is 'Radar de chats: la etiqueta de Superchat que se le pone a una conversación al tocar «Ya no importa» (no compró). Una sola fila.';
alter table public.chat_radar_settings enable row level security;
revoke all on public.chat_radar_settings from anon, authenticated;

alter table public.chat_radar add column if not exists closed_at timestamptz;
alter table public.chat_radar add column if not exists close_result text check (close_result is null or char_length(close_result) <= 200);

-- La configuración (administrador y asesores la leen: el aviso de «Ya no importa» dice qué etiqueta se pondrá).
create or replace function public.chat_radar_settings_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare role text := public.app_role(); r public.chat_radar_settings;
begin
  if not public.is_system() and (role is null or role not in ('admin', 'advisor')) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.chat_radar_settings where singleton;
  return jsonb_build_object('lost_label_id', r.lost_label_id, 'lost_label_name', r.lost_label_name, 'updated_at', r.updated_at);
end $$;

-- Solo el administrador elige la etiqueta (el servidor ya comprobó que existe en Superchat). Vacía = no se pone ninguna.
create or replace function public.chat_radar_set_label(p_label text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l text := nullif(btrim(coalesce(p_label, '')), '');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if l is not null and l !~ '^la_[A-Za-z0-9]{1,64}$' then raise exception 'invalid_label' using errcode = '22023'; end if;
  insert into public.chat_radar_settings as s (singleton, lost_label_id, lost_label_name, updated_by, updated_at)
  values (true, l, case when l is null then null else left(nullif(btrim(coalesce(p_name, '')), ''), 80) end, auth.uid(), now())
  on conflict (singleton) do update set lost_label_id = excluded.lost_label_id, lost_label_name = excluded.lost_label_name, updated_by = excluded.updated_by, updated_at = now();
  return public.chat_radar_settings_get();
end $$;

-- «Ya no importa»: lo saca del radar y devuelve la conversación (el servidor la cierra en Superchat). El asesor solo los suyos o los sin asesor.
drop function if exists public.chat_radar_dismiss(uuid);
create or replace function public.chat_radar_dismiss(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare role text := public.app_role(); r public.chat_radar;
begin
  if role is null or role not in ('admin', 'advisor') then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.chat_radar set dismissed_at = now(), dismissed_by = auth.uid()
   where id = p_id and (role = 'admin' or owner_id = auth.uid() or owner_id is null)
   returning * into r;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true, 'conversation_id', r.conversation_id, 'channel_id', r.channel_id);
end $$;

-- Cómo salió el cierre en Superchat (solo el servidor).
create or replace function public.chat_radar_closed(p_id uuid, p_closed boolean, p_result text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.chat_radar set closed_at = case when p_closed then now() else closed_at end, close_result = left(p_result, 200) where id = p_id;
end $$;

revoke all on function public.chat_radar_settings_get(), public.chat_radar_set_label(text, text), public.chat_radar_dismiss(uuid), public.chat_radar_closed(uuid, boolean, text) from public, anon;
grant execute on function public.chat_radar_settings_get(), public.chat_radar_set_label(text, text), public.chat_radar_dismiss(uuid) to authenticated, service_role;
revoke all on function public.chat_radar_closed(uuid, boolean, text) from authenticated;
grant execute on function public.chat_radar_closed(uuid, boolean, text) to service_role;
