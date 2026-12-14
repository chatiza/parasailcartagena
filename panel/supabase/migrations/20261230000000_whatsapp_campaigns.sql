-- ============================================================================================================
-- Comunicación → Campañas: envío masivo de plantillas de WhatsApp (Marketing) con Superchat.
--
-- Superchat NO tiene envío masivo por API (POST /messages acepta un solo destinatario), así que la campaña es una COLA en esta base:
--  · campaign_contacts: la base de clientes que se carga desde Excel/CSV (un contacto por celular E.164). Nombre, ciudad, llegada y
--    salida de Cartagena, tipo, estado, observaciones, etiquetas, columnas extra y su AUTORIZACIÓN de mensajes comerciales.
--  · campaign_imports: cada archivo cargado (quién, cuándo, cómo se leyeron las columnas y cuántos quedaron).
--  · campaign_optouts: «no contactar». Gana siempre: quien pide la baja (respondiendo BAJA, con el botón de la plantilla o a mano en el
--    panel) no vuelve a recibir campañas, aunque se cargue otra vez en un archivo.
--  · campaigns: cada campaña (plantilla, cómo se llenan sus variables, filtros usados y qué se excluyó) y su estado.
--  · campaign_recipients: la cola. Un destinatario por campaña y celular (nunca dos veces el mismo número en una campaña), con su
--    estado (pendiente → enviando → enviado → entregado → leído, o fallido), intentos, id del mensaje en Superchat y fechas.
--  · campaign_settings: interruptor general (APAGADO de entrada), topes diario y mensual, ritmo, horario y días de envío.
--
-- El envío lo hace el servidor (api/campaigns.ts, tarea cada minuto) con la llave de servicio: toma un lote con campaign_claim (que
-- bloquea las filas, así dos tareas a la vez nunca envían el mismo mensaje) y escribe el resultado de cada uno.
--
-- SOLO AGREGA: no toca reservas, pagos ni nada que use el código vivo. Es idempotente (se puede aplicar dos veces).
-- Seguridad: RLS activado; solo el administrador lee y escribe desde el panel. El servidor (service_role) envía y actualiza estados.
-- Requiere las migraciones del dashboard (is_admin, is_system, bogota_date, audit_row, touch_updated_at_generic) y las reservas.
-- ============================================================================================================

create table if not exists public.campaign_imports (
  id uuid primary key default gen_random_uuid(),
  file_name text not null default '' check (char_length(file_name) <= 200),
  rows_total integer not null default 0 check (rows_total >= 0),
  created_count integer not null default 0 check (created_count >= 0),
  updated_count integer not null default 0 check (updated_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  -- Cómo se leyó el archivo: { "columna del archivo": "campo" } y el resumen de lo que no entró (inválidos, repetidos…).
  mapping jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  consent text not null default 'unknown' check (consent in ('yes', 'no', 'unknown')),
  consent_source text not null default '' check (char_length(consent_source) <= 120),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
comment on table public.campaign_imports is 'Archivos Excel/CSV cargados en Comunicación → Campañas → Contactos: columnas, totales y autorización declarada.';

create table if not exists public.campaign_contacts (
  id uuid primary key default gen_random_uuid(),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),               -- E.164: «+» y 8 a 15 dígitos
  name text not null default '' check (char_length(name) <= 120),
  city text not null default '' check (char_length(city) <= 80),              -- ciudad de origen, como venía en el archivo
  city_key text not null default '' check (char_length(city_key) <= 80),      -- la misma, sin tildes ni mayúsculas (para agrupar)
  arrival_date date,                                                            -- llegada a Cartagena
  departure_date date,                                                          -- salida (si se conoce)
  client_type text not null default '' check (char_length(client_type) <= 60),
  contact_status text not null default '' check (char_length(contact_status) <= 60),
  notes text not null default '' check (char_length(notes) <= 500),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  -- Columnas del archivo que no son un campo conocido (se pueden usar como variables de la plantilla).
  extra jsonb not null default '{}'::jsonb check (jsonb_typeof(extra) = 'object' and pg_column_size(extra) <= 4000),
  -- Autorización para recibir mensajes comerciales: yes / no / unknown (sin dato). Sin «yes» no entra a una campaña salvo que el
  -- administrador lo decida al armarla; con «no» nunca entra.
  consent text not null default 'unknown' check (consent in ('yes', 'no', 'unknown')),
  consent_source text not null default '' check (char_length(consent_source) <= 120),
  consent_at timestamptz,
  import_id uuid references public.campaign_imports (id) on delete set null,
  last_campaign_at timestamptz,                                                 -- última campaña que le llegó (para no saturar)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.campaign_contacts is 'Base de clientes para campañas de WhatsApp (Comunicación → Campañas). Un contacto por celular. Solo el administrador.';
create unique index if not exists campaign_contacts_phone_key on public.campaign_contacts (phone);
create index if not exists campaign_contacts_import_idx on public.campaign_contacts (import_id);
create index if not exists campaign_contacts_arrival_idx on public.campaign_contacts (arrival_date);

create table if not exists public.campaign_optouts (
  phone text primary key check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  source text not null check (source in ('reply', 'manual', 'import')),          -- respondió BAJA / el equipo / venía «no» en un archivo
  note text not null default '' check (char_length(note) <= 200),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
comment on table public.campaign_optouts is 'Lista de «no contactar» de las campañas de WhatsApp. Gana siempre sobre la autorización de un contacto.';

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  status text not null default 'sending' check (status in ('sending', 'paused', 'done', 'cancelled')),
  template_id text not null check (template_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  template_name text not null default '' check (char_length(template_name) <= 200),
  template_category text not null default '' check (char_length(template_category) <= 40),
  template_body text not null default '' check (char_length(template_body) <= 2000),
  -- Cómo se llena cada variable: [{ "position": 1, "source": "first_name", "fallback": "viajero" }, …]
  mapping jsonb not null default '[]'::jsonb check (jsonb_typeof(mapping) = 'array'),
  -- Los filtros con que se armó (para el historial) y lo que se excluyó y por qué.
  filters jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  total integer not null default 0 check (total >= 0),
  paused_reason text check (paused_reason is null or char_length(paused_reason) <= 300),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  last_synced_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.campaigns is 'Campañas de WhatsApp (Comunicación → Campañas): plantilla, variables, filtros, exclusiones y estado del envío.';
create index if not exists campaigns_status_idx on public.campaigns (status, started_at);

create table if not exists public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  contact_id uuid references public.campaign_contacts (id) on delete set null,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  name text not null default '' check (char_length(name) <= 120),
  -- Los valores ya resueltos de cada variable, en el orden de sus posiciones ({{1}}, {{2}}…).
  variables text[] not null default '{}' check (cardinality(variables) <= 20),
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'delivered', 'read', 'failed', 'unknown', 'cancelled')),
  attempts smallint not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  message_id text check (message_id is null or char_length(message_id) <= 80),
  conversation_id text check (conversation_id is null or char_length(conversation_id) <= 80),
  error_type text check (error_type is null or char_length(error_type) <= 80),
  error_detail text check (error_detail is null or char_length(error_detail) <= 300),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  replied_at timestamptz,
  clicked_at timestamptz,
  checked_at timestamptz,                                                       -- última vez que se consultó su estado en Superchat
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.campaign_recipients is 'Cola de cada campaña de WhatsApp: un destinatario por campaña y celular, con su estado, intentos y el id del mensaje en Superchat.';
comment on column public.campaign_recipients.status is
  'pending → sending (tomado por el envío) → sent (Superchat lo aceptó) → delivered → read; failed (no salió); unknown (el envío se cortó y no se sabe si salió: NO se reintenta solo); cancelled (campaña cancelada o se dio de baja antes de salir)';
create unique index if not exists campaign_recipients_key on public.campaign_recipients (campaign_id, phone);
create index if not exists campaign_recipients_queue_idx on public.campaign_recipients (campaign_id, created_at) where status = 'pending';
create index if not exists campaign_recipients_message_idx on public.campaign_recipients (message_id) where message_id is not null;
create index if not exists campaign_recipients_sent_idx on public.campaign_recipients (sent_at) where sent_at is not null;
create index if not exists campaign_recipients_phone_idx on public.campaign_recipients (phone);
create index if not exists campaign_recipients_check_idx on public.campaign_recipients (checked_at nulls first) where message_id is not null and status in ('sent', 'delivered', 'read');

create table if not exists public.campaign_settings (
  singleton boolean primary key default true check (singleton),
  -- Interruptor general: apagado no sale NINGÚN mensaje de campaña (las campañas esperan en su cola).
  enabled boolean not null default false,
  daily_cap integer not null default 300 check (daily_cap between 1 and 100000),
  monthly_cap integer not null default 10000 check (monthly_cap between 1 and 1000000),
  -- Mensajes por minuto (la tarea corre cada minuto y los envía uno a uno, sin ráfagas).
  per_minute integer not null default 30 check (per_minute between 1 and 120),
  -- Horario de envío (hora de Colombia): desde `from_hour` hasta antes de `to_hour`.
  from_hour smallint not null default 9 check (from_hour between 0 and 23),
  to_hour smallint not null default 19 check (to_hour between 1 and 24),
  -- Días de envío: 1 = lunes … 7 = domingo (ISO). De entrada, de lunes a sábado.
  weekdays smallint[] not null default '{1,2,3,4,5,6}' check (weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(weekdays) >= 1),
  -- Días mínimos entre dos campañas al mismo contacto (0 = sin límite).
  min_days_between integer not null default 7 check (min_days_between between 0 and 90),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint campaign_settings_hours_ok check (from_hour < to_hour)
);
comment on table public.campaign_settings is 'Interruptor, topes, ritmo y horario de las campañas de WhatsApp. Una sola fila; se cambia en el panel.';
insert into public.campaign_settings (singleton) values (true) on conflict do nothing;

-- Conexión de los avisos de Superchat (webhook) para las campañas: la clave de la URL y el secreto con que Superchat firma cada aviso.
-- SOLO el servidor la lee (RLS sin políticas y sin permisos para usuarios): el panel solo ve si está conectada, nunca la clave.
create table if not exists public.campaign_webhook (
  singleton boolean primary key default true check (singleton),
  subscription_id text not null check (char_length(subscription_id) between 1 and 80),
  token text not null check (char_length(token) between 24 and 128),
  secret text check (secret is null or char_length(secret) <= 200),
  target_host text not null default '' check (char_length(target_host) <= 200),
  created_by uuid,
  created_at timestamptz not null default now()
);
comment on table public.campaign_webhook is 'Suscripción de webhooks de Superchat de las campañas (fallos y respuestas para bajas). Clave y secreto: solo el servidor.';

-- ---------- Triggers ----------
drop trigger if exists campaign_contacts_touch on public.campaign_contacts;
create trigger campaign_contacts_touch before update on public.campaign_contacts for each row execute function public.touch_updated_at_generic();
drop trigger if exists campaigns_touch on public.campaigns;
create trigger campaigns_touch before update on public.campaigns for each row execute function public.touch_updated_at_generic();
drop trigger if exists campaign_recipients_touch on public.campaign_recipients;
create trigger campaign_recipients_touch before update on public.campaign_recipients for each row execute function public.touch_updated_at_generic();
drop trigger if exists campaign_settings_touch on public.campaign_settings;
create trigger campaign_settings_touch before update on public.campaign_settings for each row execute function public.touch_updated_at_generic();

-- Auditoría: quién creó, pausó o canceló una campaña y quién cambió los ajustes (los contactos y la cola no: son miles de filas y datos personales).
drop trigger if exists audit_campaigns on public.campaigns;
create trigger audit_campaigns after insert or update or delete on public.campaigns for each row execute function public.audit_row();
drop trigger if exists audit_campaign_settings on public.campaign_settings;
create trigger audit_campaign_settings after insert or update or delete on public.campaign_settings for each row execute function public.audit_row();

-- ---------- RLS: solo el administrador ----------
alter table public.campaign_imports enable row level security;
alter table public.campaign_contacts enable row level security;
alter table public.campaign_optouts enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;
alter table public.campaign_settings enable row level security;
alter table public.campaign_webhook enable row level security;
revoke all on public.campaign_webhook from anon, authenticated;
revoke all on public.campaign_imports, public.campaign_contacts, public.campaign_optouts, public.campaigns, public.campaign_recipients, public.campaign_settings
  from anon, authenticated;
grant select, insert, update, delete on public.campaign_imports, public.campaign_contacts, public.campaign_optouts, public.campaigns, public.campaign_recipients
  to authenticated;
grant select, update on public.campaign_settings to authenticated;

do $$
declare t text;
begin
  foreach t in array array['campaign_imports', 'campaign_contacts', 'campaign_optouts', 'campaigns', 'campaign_recipients', 'campaign_settings'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t || '_admin_all', t);
  end loop;
end $$;

-- ---------- Carga de contactos ----------
-- Une las filas de un archivo con la base: crea los nuevos y COMPLETA los existentes (un dato vacío en el archivo no borra lo que ya
-- había; las etiquetas se suman). La autorización solo cambia si el archivo trae un dato («yes» o «no»); con «no» el número pasa
-- también a «no contactar». Devuelve cuántos se crearon y cuántos se actualizaron.
create or replace function public.campaign_import_rows(p_import uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  imp public.campaign_imports%rowtype;
  n_new int := 0;
  n_upd int := 0;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into imp from public.campaign_imports where id = p_import;
  if not found then raise exception 'not_found'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'invalid_data'; end if;

  with src as (
    select distinct on (r.phone)
           r.phone, left(btrim(coalesce(r.name, '')), 120) as name, left(btrim(coalesce(r.city, '')), 80) as city,
           left(btrim(coalesce(r.city_key, '')), 80) as city_key, r.arrival_date, r.departure_date,
           left(btrim(coalesce(r.client_type, '')), 60) as client_type, left(btrim(coalesce(r.contact_status, '')), 60) as contact_status,
           left(btrim(coalesce(r.notes, '')), 500) as notes,
           (select coalesce(array_agg(distinct left(btrim(t), 40)), '{}') from unnest(coalesce(r.tags, '{}') || imp.tags) t where btrim(t) <> '')[1:20] as tags,
           case when jsonb_typeof(r.extra) = 'object' and pg_column_size(r.extra) <= 4000 then r.extra else '{}'::jsonb end as extra,
           case when r.consent in ('yes', 'no') then r.consent when imp.consent in ('yes', 'no') then imp.consent else 'unknown' end as consent
      from jsonb_to_recordset(p_rows) as r(phone text, name text, city text, city_key text, arrival_date date, departure_date date,
                                           client_type text, contact_status text, notes text, tags text[], extra jsonb, consent text)
     where r.phone ~ '^\+[1-9][0-9]{7,14}$'
     order by r.phone
  ), up as (
    insert into public.campaign_contacts as c (phone, name, city, city_key, arrival_date, departure_date, client_type, contact_status, notes, tags,
                                               extra, consent, consent_source, consent_at, import_id)
    select s.phone, s.name, s.city, s.city_key, s.arrival_date, s.departure_date, s.client_type, s.contact_status, s.notes, s.tags, s.extra,
           s.consent, case when s.consent = 'unknown' then '' else imp.consent_source end, case when s.consent = 'unknown' then null else now() end, imp.id
      from src s
    on conflict (phone) do update set
      name = coalesce(nullif(excluded.name, ''), c.name),
      city = coalesce(nullif(excluded.city, ''), c.city),
      city_key = coalesce(nullif(excluded.city_key, ''), c.city_key),
      arrival_date = coalesce(excluded.arrival_date, c.arrival_date),
      departure_date = coalesce(excluded.departure_date, c.departure_date),
      client_type = coalesce(nullif(excluded.client_type, ''), c.client_type),
      contact_status = coalesce(nullif(excluded.contact_status, ''), c.contact_status),
      notes = coalesce(nullif(excluded.notes, ''), c.notes),
      tags = (select coalesce(array_agg(distinct t), '{}') from unnest(c.tags || excluded.tags) t)[1:20],
      extra = case when pg_column_size(c.extra || excluded.extra) <= 4000 then c.extra || excluded.extra else c.extra end,
      consent = case when excluded.consent = 'unknown' then c.consent else excluded.consent end,
      consent_source = case when excluded.consent = 'unknown' then c.consent_source else excluded.consent_source end,
      consent_at = case when excluded.consent = 'unknown' then c.consent_at else now() end,
      import_id = excluded.import_id
    returning (xmax = 0) as inserted, c.phone, c.consent
  ), outs as (
    insert into public.campaign_optouts (phone, source, note)
    select u.phone, 'import', left('Archivo: ' || imp.file_name, 200) from up u where u.consent = 'no'
    on conflict (phone) do nothing
    returning 1
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into n_new, n_upd from up;

  update public.campaign_imports set created_count = created_count + n_new, updated_count = updated_count + n_upd where id = imp.id;
  return jsonb_build_object('created', n_new, 'updated', n_upd);
end $$;
revoke all on function public.campaign_import_rows(uuid, jsonb) from public, anon;
grant execute on function public.campaign_import_rows(uuid, jsonb) to authenticated;

-- ---------- Resumen de la base (para los filtros del constructor) ----------
create or replace function public.campaign_facets() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_system()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.campaign_contacts),
    'consent', (select coalesce(jsonb_object_agg(consent, n), '{}') from (select consent, count(*) n from public.campaign_contacts group by consent) x),
    'optouts', (select count(*) from public.campaign_optouts),
    'cities', (select coalesce(jsonb_agg(jsonb_build_object('key', city_key, 'label', label, 'n', n) order by n desc, label), '[]') from (
                 select city_key, mode() within group (order by city) as label, count(*) n from public.campaign_contacts where city_key <> '' group by city_key) x),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('label', client_type, 'n', n) order by n desc), '[]') from (
                 select client_type, count(*) n from public.campaign_contacts where client_type <> '' group by client_type) x),
    'statuses', (select coalesce(jsonb_agg(jsonb_build_object('label', contact_status, 'n', n) order by n desc), '[]') from (
                 select contact_status, count(*) n from public.campaign_contacts where contact_status <> '' group by contact_status) x),
    'tags', (select coalesce(jsonb_agg(jsonb_build_object('label', t, 'n', n) order by n desc, t), '[]') from (
                 select t, count(*) n from public.campaign_contacts, unnest(tags) t group by t) x),
    'imports', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'file_name', i.file_name, 'created_at', i.created_at,
                 'n', (select count(*) from public.campaign_contacts c where c.import_id = i.id)) order by i.created_at desc), '[]')
                 from public.campaign_imports i),
    'extra', (select coalesce(jsonb_agg(k order by k), '[]') from (select distinct jsonb_object_keys(extra) k from public.campaign_contacts) x)
  );
end $$;
revoke all on function public.campaign_facets() from public, anon;
grant execute on function public.campaign_facets() to authenticated, service_role;

-- ---------- Quién ya compró (para no ofrecerle lo que ya tiene) ----------
-- Celulares (últimos 10 dígitos) con una venta (la misma regla del resto del panel) cuya actividad es desde `p_from`.
create or replace function public.campaign_buyer_phones(p_from date) returns setof text
language sql stable security definer set search_path = public as $$
  select distinct right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10)
    from public.bookings b
   where (public.is_admin() or public.is_system())
     and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
     and b.date >= p_from
     and length(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g')) >= 10
$$;
revoke all on function public.campaign_buyer_phones(date) from public, anon;
grant execute on function public.campaign_buyer_phones(date) to authenticated, service_role;

-- ---------- Uso de la cuota ----------
-- Mensajes de campaña que Superchat aceptó hoy y este mes (hora de Colombia) y cuántos llegaron este mes (lo que Meta cobra).
create or replace function public.campaign_usage() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.bogota_date(now());
  m date := date_trunc('month', today)::date;
begin
  if not (public.is_admin() or public.is_system()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'today', (select count(*) from public.campaign_recipients where sent_at >= (today::timestamp at time zone 'America/Bogota')),
    'month', (select count(*) from public.campaign_recipients where sent_at >= (m::timestamp at time zone 'America/Bogota')),
    'month_delivered', (select count(*) from public.campaign_recipients
                         where sent_at >= (m::timestamp at time zone 'America/Bogota') and delivered_at is not null),
    'day', today
  );
end $$;
revoke all on function public.campaign_usage() from public, anon;
grant execute on function public.campaign_usage() to authenticated, service_role;

-- ---------- Conteos por campaña ----------
-- `p_campaign` null = todas. «delivered» y «read» cuentan a quien llegó a esa etapa o más allá (un leído también fue entregado).
create or replace function public.campaign_stats(p_campaign uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_system()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_object_agg(campaign_id, s) from (
      select campaign_id, jsonb_build_object(
        'total', count(*),
        'pending', count(*) filter (where status in ('pending', 'sending')),
        'sent', count(*) filter (where sent_at is not null),
        'delivered', count(*) filter (where delivered_at is not null or read_at is not null),
        'read', count(*) filter (where read_at is not null),
        'failed', count(*) filter (where status = 'failed'),
        'unknown', count(*) filter (where status = 'unknown'),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'replied', count(*) filter (where replied_at is not null),
        'clicked', count(*) filter (where clicked_at is not null),
        'errors', (select coalesce(jsonb_object_agg(e, n), '{}') from (
                     select coalesce(r2.error_type, 'sin_detalle') e, count(*) n from public.campaign_recipients r2
                      where r2.campaign_id = r.campaign_id and r2.status = 'failed' group by 1) x)
      ) s
        from public.campaign_recipients r
       where p_campaign is null or campaign_id = p_campaign
       group by campaign_id
    ) t), '{}'::jsonb);
end $$;
revoke all on function public.campaign_stats(uuid) from public, anon;
grant execute on function public.campaign_stats(uuid) to authenticated, service_role;

-- ---------- Ventas después de una campaña ----------
-- Reservas vendidas (misma regla del panel) de un celular al que la campaña le llegó, creadas desde el envío y hasta 30 días después.
-- Es una señal (el cliente pudo comprar por otra vía), no una atribución exacta.
create or replace function public.campaign_sales(p_campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_system()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (
    select jsonb_build_object('sales', count(*), 'net', coalesce(sum(x.net), 0))
      from (
        select distinct b.id, (b.total_cop - b.discount_cop)::bigint as net
          from public.campaign_recipients r
          join public.bookings b
            on right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) = right(regexp_replace(r.phone, '\D', '', 'g'), 10)
           and b.created_at >= r.sent_at and b.created_at < r.sent_at + interval '30 days'
           and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
         where r.campaign_id = p_campaign and r.sent_at is not null
      ) x
  );
end $$;
revoke all on function public.campaign_sales(uuid) from public, anon;
grant execute on function public.campaign_sales(uuid) to authenticated, service_role;

-- ---------- Tomar un lote para enviar (solo el servidor) ----------
-- 1) Lo que quedó «enviando» más de 10 minutos (la tarea se cortó a mitad de un envío) pasa a «unknown»: NO se reenvía solo, porque
--    pudo haber salido; el administrador decide desde el panel.
-- 2) Quien se dio de baja después de armar la campaña se cancela antes de salir.
-- 3) Toma hasta `p_limit` pendientes de campañas «sending» (la más antigua primero), los marca «sending» y los devuelve con la plantilla.
--    FOR UPDATE SKIP LOCKED: dos tareas a la vez nunca toman la misma fila.
create or replace function public.campaign_claim(p_limit int)
returns table (id uuid, campaign_id uuid, phone text, variables text[], attempts smallint, contact_id uuid, template_id text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;

  update public.campaign_recipients r
     set status = 'unknown', claimed_at = null,
         error_type = 'interrupted', error_detail = 'El envío se cortó antes de saber si Superchat lo aceptó. Revísalo antes de reintentar.'
   where r.status = 'sending' and r.claimed_at < now() - interval '10 minutes';

  update public.campaign_recipients r
     set status = 'cancelled', error_type = 'opted_out', error_detail = 'Pidió no recibir más mensajes antes de que saliera.'
   where r.status = 'pending'
     and exists (select 1 from public.campaign_optouts o where o.phone = r.phone)
     and exists (select 1 from public.campaigns c where c.id = r.campaign_id and c.status = 'sending');

  return query
  with picked as (
    select r.id
      from public.campaign_recipients r
      join public.campaigns c on c.id = r.campaign_id
     where r.status = 'pending' and (r.next_attempt_at is null or r.next_attempt_at <= now()) and c.status = 'sending'
     order by c.started_at, r.created_at, r.id
     limit greatest(least(coalesce(p_limit, 0), 200), 0)
     for update of r skip locked
  )
  update public.campaign_recipients r
     set status = 'sending', claimed_at = now()
    from picked, public.campaigns c
   where r.id = picked.id and c.id = r.campaign_id
  returning r.id, r.campaign_id, r.phone, r.variables, r.attempts, r.contact_id, c.template_id;
end $$;
revoke all on function public.campaign_claim(int) from public, anon, authenticated;
grant execute on function public.campaign_claim(int) to service_role;

-- Cierra las campañas «sending» que ya no tienen nada por enviar (todo salió, falló o se canceló). Solo el servidor.
create or replace function public.campaign_finish_done() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.campaigns c set status = 'done', finished_at = now()
   where c.status = 'sending'
     and not exists (select 1 from public.campaign_recipients r where r.campaign_id = c.id and r.status in ('pending', 'sending'));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.campaign_finish_done() from public, anon, authenticated;
grant execute on function public.campaign_finish_done() to service_role;

-- ---------- Estados que trae Superchat (solo el servidor) ----------
-- `p_rows`: [{ "id": "…", "delivered_at": "…", "read_at": "…", "failed_at": "…", "replied_at": "…", "clicked_at": "…" }]. Las fechas solo se
-- llenan (nunca se borran) y el estado avanza: enviado → entregado → leído. Un fallo sin entrega deja el mensaje «failed».
-- Marca `checked_at` en todas, así la siguiente consulta empieza por las que hace más que no se revisan.
create or replace function public.campaign_apply_statuses(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'invalid_data'; end if;
  update public.campaign_recipients r set
    delivered_at = coalesce(r.delivered_at, x.delivered_at),
    read_at = coalesce(r.read_at, x.read_at),
    replied_at = coalesce(r.replied_at, x.replied_at),
    clicked_at = coalesce(r.clicked_at, x.clicked_at),
    failed_at = case when coalesce(r.delivered_at, x.delivered_at, r.read_at, x.read_at) is null then coalesce(r.failed_at, x.failed_at) else r.failed_at end,
    status = case
      when r.status not in ('sent', 'delivered', 'read') then r.status
      when coalesce(r.read_at, x.read_at) is not null then 'read'
      when coalesce(r.delivered_at, x.delivered_at) is not null then 'delivered'
      when x.failed_at is not null then 'failed'
      else r.status end,
    error_type = case
      when r.status in ('sent', 'delivered', 'read') and coalesce(r.read_at, x.read_at, r.delivered_at, x.delivered_at) is null and x.failed_at is not null
        then coalesce(r.error_type, 'sending_failed')
      else r.error_type end,
    checked_at = now()
  from jsonb_to_recordset(p_rows) as x(id uuid, delivered_at timestamptz, read_at timestamptz, failed_at timestamptz, replied_at timestamptz, clicked_at timestamptz)
  where r.id = x.id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.campaign_apply_statuses(jsonb) from public, anon, authenticated;
grant execute on function public.campaign_apply_statuses(jsonb) to service_role;
