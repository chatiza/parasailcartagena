-- ============================================================================================================
-- Gestión de visitas al club · rol «Recepción», visitas, notificaciones, notas, historial, horarios y días cerrados.
--
-- SOLO AGREGA: no modifica ninguna tabla de reservas, pagos ni proveedores. Lo único que se toca de lo existente es
--   * el CHECK de `staff.role` (acepta además 'reception'), y
--   * `admin_create_staff` / `admin_update_staff` (misma lógica, lista de roles ampliada).
-- El ingreso al club es gratuito: no hay precios, cobros ni cupos. `visitor_count` solo tiene un tope técnico (999) para
-- descartar basura; NO es un aforo y no bloquea fechas por capacidad. Lo único que bloquea una fecha es lo que el
-- administrador define: días cerrados (`club_closures`) y días/horas sin operación (`club_hours`).
--
-- Seguridad (mismo modelo que las demás tablas del dashboard):
--   * RLS activado en todas las tablas y SIN políticas: anon y authenticated no leen ni escriben nada directamente.
--   * Los usuarios (administrador y recepción) leen por la vista `club_visits_panel` y escriben por funciones que validan el rol.
--   * El formulario público NO toca la base: la API (service_role) llama a `create_club_visit`, que revalida todo.
-- ============================================================================================================

-- ---------- Rol «reception» (Recepción de visitas) ----------
-- El nombre del CHECK actual no se asume: se busca en el catálogo (el que menciona los roles) y se vuelve a crear ampliado.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.staff'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%advisor%' loop
    execute format('alter table public.staff drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('admin', 'advisor', 'provider', 'reception'));

create or replace function public.admin_create_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid default null) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'reception') then raise exception 'invalid_role'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  insert into public.staff (user_id, role, full_name, provider_id) values (p_user, p_role, btrim(p_full_name), case when p_role = 'provider' then p_provider end);
end $$;

create or replace function public.admin_update_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'reception') then raise exception 'invalid_role'; end if;
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'cannot_demote_self'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  update public.staff set role = p_role, full_name = btrim(p_full_name), provider_id = case when p_role = 'provider' then p_provider end, active = p_active
   where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
end $$;

revoke all on function public.admin_create_staff(uuid, text, text, uuid), public.admin_update_staff(uuid, text, text, uuid, boolean) from public, anon;
grant execute on function public.admin_create_staff(uuid, text, text, uuid), public.admin_update_staff(uuid, text, text, uuid, boolean) to authenticated, service_role;

-- ---------- Visitas ----------
create table if not exists public.club_visits (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  phone text not null check (char_length(phone) between 7 and 30),         -- tal como se muestra: "+57 3001234567"
  phone_digits text not null check (phone_digits ~ '^[0-9]{8,15}$'),       -- solo dígitos (búsqueda y detección de duplicados)
  visit_date date not null,
  arrival_time time not null,                                              -- hora aproximada de llegada (hora de Colombia)
  visitor_count int not null check (visitor_count between 1 and 999),      -- tope técnico, NO es aforo
  interests text[] not null default '{}',                                  -- servicios adicionales de interés (opcional)
  notes text check (char_length(notes) <= 500),                            -- observaciones que escribió el visitante
  source text not null default 'directo' check (source in ('instagram', 'whatsapp', 'pauta', 'web', 'directo', 'no_identificado')),
  utm_source text check (char_length(utm_source) <= 200),
  utm_medium text check (char_length(utm_medium) <= 200),
  utm_campaign text check (char_length(utm_campaign) <= 200),
  utm_content text check (char_length(utm_content) <= 200),
  status text not null default 'confirmed' check (status in ('confirmed', 'arrived', 'no_show', 'cancelled')),
  status_reason text,                                                      -- motivo del último cambio de estado (opcional)
  arrived_at timestamptz,
  arrived_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancellation_reason text,
  consent_at timestamptz not null,                                         -- cuándo aceptó el tratamiento de datos
  consent_version text not null check (btrim(consent_version) <> ''),      -- versión de la política que aceptó
  idempotency_key text unique,                                             -- evita duplicados por doble clic / reenvío
  client_hash text,                                                        -- huella anónima (SHA-256 con sal) para limitar abusos; nunca la IP
  created_by uuid,                                                         -- null = registro público
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.club_visits is 'Visitas al club (ingreso gratuito). Independiente de las reservas de actividades. Sin cupos ni aforo.';
create index if not exists club_visits_date_idx on public.club_visits (visit_date, arrival_time);
create index if not exists club_visits_status_idx on public.club_visits (status);
create index if not exists club_visits_source_idx on public.club_visits (source);
create index if not exists club_visits_phone_idx on public.club_visits (phone_digits);
create index if not exists club_visits_created_idx on public.club_visits (created_at desc);
create index if not exists club_visits_hash_idx on public.club_visits (client_hash, created_at);

-- Notificaciones por canal. 'panel' = alerta dentro del panel; 'whatsapp' = aviso al encargado (una fila por destinatario).
-- Un envío ya hecho nunca se repite: la API reclama la fila (pending/failed → sending) antes de enviar.
create table if not exists public.visit_notifications (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.club_visits (id) on delete cascade,
  channel text not null check (channel in ('panel', 'whatsapp')),
  recipient text not null default '',
  status text not null check (status in ('pending', 'sending', 'sent', 'failed', 'not_configured', 'superseded')),
  attempts int not null default 0,
  provider_message_id text,
  error_message text,
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (visit_id, channel, recipient)
);
create index if not exists visit_notifications_open_idx on public.visit_notifications (created_at) where channel = 'whatsapp' and status in ('pending', 'failed', 'not_configured', 'sending');

-- Lectura de las alertas del panel, por usuario (que una persona la lea no la marca leída para otra).
create table if not exists public.visit_notification_reads (
  notification_id uuid not null references public.visit_notifications (id) on delete cascade,
  user_id uuid not null,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

-- Notas internas del equipo: no alteran lo que envió el visitante. No se editan ni se borran.
create table if not exists public.visit_internal_notes (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.club_visits (id) on delete cascade,
  author_user_id uuid,
  note text not null check (char_length(note) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists visit_internal_notes_visit_idx on public.visit_internal_notes (visit_id, created_at);

-- Historial de estados (quién, cuándo y por qué). No se edita ni se borra.
create table if not exists public.visit_status_history (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.club_visits (id) on delete cascade,
  old_status text,
  new_status text not null,
  changed_by uuid,                                                         -- null = registro público / sistema
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists visit_status_history_visit_idx on public.visit_status_history (visit_id, created_at);

-- Solo estructura para medir ventas adicionales a futuro. No tiene función de escritura ni datos: no se inventan conversiones.
create table if not exists public.visit_conversions (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.club_visits (id) on delete cascade,
  booking_id uuid references public.bookings (id),
  description text,
  amount_cop int check (amount_cop >= 0),
  source text not null,                                                    -- de dónde sale el dato (p. ej. 'booking', 'caja', validado por el equipo)
  recorded_by uuid,
  created_at timestamptz not null default now()
);

-- ---------- Horarios de apertura y días sin operación (los edita solo el administrador) ----------
-- Sin filas = sin restricción: NO se cargan horarios por defecto, los define el administrador.
create table if not exists public.club_hours (
  weekday smallint primary key check (weekday between 0 and 6),            -- 0 = domingo (igual que extract(dow))
  is_open boolean not null default true,
  opens_at time,
  closes_at time,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint club_hours_shape check (
    (is_open and ((opens_at is null and closes_at is null) or (opens_at is not null and closes_at is not null and closes_at > opens_at)))
    or (not is_open and opens_at is null and closes_at is null))
);
comment on table public.club_hours is 'Horario de apertura por día de la semana. Un día sin fila, o abierto sin horas, no restringe la hora de llegada.';

create table if not exists public.club_closures (
  id uuid primary key default gen_random_uuid(),
  date_from date not null,
  date_to date not null,
  reason text check (char_length(reason) <= 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint club_closures_range check (date_to >= date_from)
);
create index if not exists club_closures_range_idx on public.club_closures (date_from, date_to);

-- ---------- Triggers ----------
drop trigger if exists club_visits_touch on public.club_visits;
create trigger club_visits_touch before update on public.club_visits for each row execute function public.touch_updated_at_generic();
drop trigger if exists visit_notifications_touch on public.visit_notifications;
create trigger visit_notifications_touch before update on public.visit_notifications for each row execute function public.touch_updated_at_generic();

-- Notas e historial no se editan ni se borran. Única excepción: el borrado en cascada al eliminar una visita
-- (p. ej. solicitud de eliminación de datos personales atendida por el responsable con acceso de servicio).
create or replace function public.visit_records_guard() returns trigger language plpgsql as
$$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  raise exception 'audit_log_immutable' using hint = 'Las notas y el historial de una visita no se editan ni se borran.';
end $$;
drop trigger if exists visit_internal_notes_guard on public.visit_internal_notes;
create trigger visit_internal_notes_guard before update or delete on public.visit_internal_notes for each row execute function public.visit_records_guard();
drop trigger if exists visit_status_history_guard on public.visit_status_history;
create trigger visit_status_history_guard before update or delete on public.visit_status_history for each row execute function public.visit_records_guard();
drop trigger if exists visit_internal_notes_no_truncate on public.visit_internal_notes;
create trigger visit_internal_notes_no_truncate before truncate on public.visit_internal_notes for each statement execute function public.audit_log_immutable();
drop trigger if exists visit_status_history_no_truncate on public.visit_status_history;
create trigger visit_status_history_no_truncate before truncate on public.visit_status_history for each statement execute function public.audit_log_immutable();

-- Cambios de horarios y de días cerrados quedan en la auditoría general (no llevan datos personales).
drop trigger if exists audit_club_hours on public.club_hours;
create trigger audit_club_hours after insert or update or delete on public.club_hours for each row execute function public.audit_row();
drop trigger if exists audit_club_closures on public.club_closures;
create trigger audit_club_closures after insert or update or delete on public.club_closures for each row execute function public.audit_row();

-- ---------- RLS: activado y sin políticas; el acceso es solo por la vista y las funciones ----------
alter table public.club_visits enable row level security;
alter table public.visit_notifications enable row level security;
alter table public.visit_notification_reads enable row level security;
alter table public.visit_internal_notes enable row level security;
alter table public.visit_status_history enable row level security;
alter table public.visit_conversions enable row level security;
alter table public.club_hours enable row level security;
alter table public.club_closures enable row level security;
revoke all on public.club_visits, public.visit_notifications, public.visit_notification_reads, public.visit_internal_notes,
  public.visit_status_history, public.visit_conversions, public.club_hours, public.club_closures from anon, authenticated;

-- ---------- Vista del panel (administrador y recepción) ----------
-- Sin client_hash ni idempotency_key. `rank_key` ordena «las próximas primero»: hoy y futuro de menor a mayor, después el pasado del más reciente al más antiguo.
create or replace view public.club_visits_panel as
select v.id, v.full_name, v.phone, v.phone_digits, v.visit_date, v.arrival_time, v.visitor_count, v.interests, v.notes, v.source,
       v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content, v.status, v.status_reason,
       v.arrived_at, v.arrived_by, v.cancelled_at, v.cancelled_by, v.cancellation_reason,
       v.consent_at, v.consent_version, v.created_by, v.created_at, v.updated_at,
       case when v.visit_date >= public.bogota_date(now()) then (v.visit_date - public.bogota_date(now()))
            else 100000 + (public.bogota_date(now()) - v.visit_date) end as rank_key
from public.club_visits v
where public.app_role() in ('admin', 'reception');
revoke all on public.club_visits_panel from public, anon, authenticated;
grant select on public.club_visits_panel to authenticated;

-- ---------- Registro público (solo la API con service_role) ----------
create or replace function public.create_club_visit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  today date := public.bogota_date(now());
  v_name text;
  v_phone text;
  v_digits text;
  v_raw text;
  v_date date;
  v_time time;
  v_count int;
  v_source text;
  v_interests text[];
  v_notes text;
  v_consent text;
  v_key text;
  v_hash text;
  h public.club_hours;
  ex public.club_visits;
  v_id uuid;
begin
  v_key := nullif(left(btrim(coalesce(p->>'idempotency_key', '')), 100), '');
  v_hash := nullif(left(btrim(coalesce(p->>'client_hash', '')), 100), '');

  -- El mismo envío repetido (doble clic, reintento de red) devuelve la visita ya creada, sin duplicar.
  if v_key is not null then
    select * into ex from public.club_visits where idempotency_key = v_key;
    if found then
      return jsonb_build_object('id', ex.id, 'duplicate', true, 'full_name', ex.full_name, 'visit_date', ex.visit_date,
                                'arrival_time', to_char(ex.arrival_time, 'HH24:MI'), 'visitor_count', ex.visitor_count);
    end if;
  end if;

  -- Validación (el servidor ya validó; aquí se vuelve a comprobar: la base no confía en nadie).
  v_name := btrim(regexp_replace(coalesce(p->>'full_name', ''), '[[:cntrl:]\s]+', ' ', 'g'));
  if char_length(v_name) < 2 or char_length(v_name) > 120 or v_name !~ '[^\s\d[:punct:]]' then raise exception 'visit_invalid_name'; end if;

  v_phone := regexp_replace(btrim(coalesce(p->>'phone', '')), '\s+', ' ', 'g');
  if v_phone !~ '^[+0-9 ()\-]{7,30}$' then raise exception 'visit_invalid_phone'; end if;
  v_digits := regexp_replace(v_phone, '\D', '', 'g');
  if char_length(v_digits) not between 8 and 15 then raise exception 'visit_invalid_phone'; end if;

  v_raw := coalesce(p->>'visit_date', '');
  if v_raw !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'visit_invalid_date'; end if;
  begin
    v_date := v_raw::date;
  exception when others then
    raise exception 'visit_invalid_date';
  end;
  -- No se aceptan fechas pasadas (hora de Colombia) ni absurdamente lejanas.
  if v_date < today or v_date > today + 730 then raise exception 'visit_invalid_date'; end if;

  v_raw := coalesce(p->>'arrival_time', '');
  if v_raw !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then raise exception 'visit_invalid_time'; end if;
  v_time := left(v_raw, 5)::time;

  v_raw := coalesce(p->>'visitor_count', '');
  if v_raw !~ '^[0-9]{1,4}$' then raise exception 'visit_invalid_count'; end if;
  v_count := v_raw::int;
  if v_count < 1 or v_count > 999 then raise exception 'visit_invalid_count'; end if;

  v_consent := left(btrim(coalesce(p->>'consent_version', '')), 50);
  if v_consent = '' then raise exception 'visit_consent_required'; end if;

  v_source := lower(btrim(coalesce(p->>'source', '')));
  if v_source = '' then v_source := 'directo';
  elsif v_source not in ('instagram', 'whatsapp', 'pauta', 'web', 'directo', 'no_identificado') then v_source := 'no_identificado'; end if;

  v_interests := '{}';
  if jsonb_typeof(p->'interests') = 'array' then
    select coalesce(array_agg(i order by o), '{}') into v_interests from (
      select i, min(o) as o from (
        select lower(btrim(e)) as i, o from jsonb_array_elements_text(p->'interests') with ordinality as t(e, o)) s
       where i ~ '^[a-z0-9_-]{1,40}$' group by i order by min(o) limit 10) d;
  end if;

  v_notes := nullif(left(btrim(regexp_replace(coalesce(p->>'notes', ''), '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]', '', 'g')), 500), '');

  -- Una persona/fecha a la vez: serializa los reenvíos simultáneos del mismo visitante.
  perform pg_advisory_xact_lock(hashtextextended('club_visit:' || v_digits || ':' || v_date::text, 0));

  -- Reenvío accidental sin clave (p. ej. recargó la página): mismo teléfono, fecha, hora y personas en los últimos 10 minutos.
  select * into ex from public.club_visits
   where phone_digits = v_digits and visit_date = v_date and arrival_time = v_time and visitor_count = v_count
     and status <> 'cancelled' and created_at > now() - interval '10 minutes'
   order by created_at desc limit 1;
  if found then
    return jsonb_build_object('id', ex.id, 'duplicate', true, 'full_name', ex.full_name, 'visit_date', ex.visit_date,
                              'arrival_time', to_char(ex.arrival_time, 'HH24:MI'), 'visitor_count', ex.visitor_count);
  end if;

  -- Días y horarios que define el administrador. Sin filas configuradas no hay ninguna restricción.
  if exists (select 1 from public.club_closures c where v_date between c.date_from and c.date_to) then raise exception 'visit_day_closed'; end if;
  select * into h from public.club_hours where weekday = extract(dow from v_date)::int;
  if found then
    if not h.is_open then raise exception 'visit_day_closed'; end if;
    if h.opens_at is not null and not (v_time >= h.opens_at and v_time < h.closes_at) then raise exception 'visit_outside_hours'; end if;
  end if;

  insert into public.club_visits (full_name, phone, phone_digits, visit_date, arrival_time, visitor_count, interests, notes, source,
                                  utm_source, utm_medium, utm_campaign, utm_content, consent_at, consent_version, idempotency_key, client_hash)
  values (v_name, v_phone, v_digits, v_date, v_time, v_count, v_interests, v_notes, v_source,
          nullif(left(btrim(coalesce(p->>'utm_source', '')), 200), ''), nullif(left(btrim(coalesce(p->>'utm_medium', '')), 200), ''),
          nullif(left(btrim(coalesce(p->>'utm_campaign', '')), 200), ''), nullif(left(btrim(coalesce(p->>'utm_content', '')), 200), ''),
          now(), v_consent, v_key, v_hash)
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  -- Otra solicitud con la misma clave ganó la carrera: se devuelve esa visita.
  if v_id is null then
    select * into ex from public.club_visits where idempotency_key = v_key;
    return jsonb_build_object('id', ex.id, 'duplicate', true, 'full_name', ex.full_name, 'visit_date', ex.visit_date,
                              'arrival_time', to_char(ex.arrival_time, 'HH24:MI'), 'visitor_count', ex.visitor_count);
  end if;

  insert into public.visit_status_history (visit_id, old_status, new_status, changed_by, reason) values (v_id, null, 'confirmed', null, 'Registro público');
  insert into public.visit_notifications (visit_id, channel, recipient, status, sent_at) values (v_id, 'panel', '', 'sent', now());

  return jsonb_build_object('id', v_id, 'duplicate', false, 'full_name', v_name, 'visit_date', v_date,
                            'arrival_time', to_char(v_time, 'HH24:MI'), 'visitor_count', v_count);
end $$;

-- ---------- Estado, notas y detalle (administrador y recepción) ----------
-- Transiciones: confirmed → arrived | no_show | cancelled; arrived | no_show | cancelled → confirmed (deshacer); no_show → arrived (llegó tarde).
create or replace function public.set_club_visit_status(p_id uuid, p_status text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  v public.club_visits;
  reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
begin
  perform public.require_role('admin', 'reception');
  select * into v from public.club_visits where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_status is null or not ((v.status = 'confirmed' and p_status in ('arrived', 'no_show', 'cancelled'))
          or (v.status in ('arrived', 'no_show', 'cancelled') and p_status = 'confirmed')
          or (v.status = 'no_show' and p_status = 'arrived')) then
    raise exception 'visit_invalid_transition';
  end if;

  update public.club_visits set
    status = p_status,
    status_reason = reason,
    arrived_at = case when p_status = 'arrived' then now() when p_status = 'confirmed' then null else arrived_at end,
    arrived_by = case when p_status = 'arrived' then auth.uid() when p_status = 'confirmed' then null else arrived_by end,
    cancelled_at = case when p_status = 'cancelled' then now() when p_status = 'confirmed' then null else cancelled_at end,
    cancelled_by = case when p_status = 'cancelled' then auth.uid() when p_status = 'confirmed' then null else cancelled_by end,
    cancellation_reason = case when p_status = 'cancelled' then reason when p_status = 'confirmed' then null else cancellation_reason end
  where id = p_id;
  insert into public.visit_status_history (visit_id, old_status, new_status, changed_by, reason) values (p_id, v.status, p_status, auth.uid(), reason);
  return jsonb_build_object('id', p_id, 'status', p_status);
end $$;

create or replace function public.add_club_visit_note(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as
$$
declare n text := btrim(coalesce(p_note, ''));
begin
  perform public.require_role('admin', 'reception');
  if char_length(n) < 1 or char_length(n) > 1000 then raise exception 'visit_note_required'; end if;
  if not exists (select 1 from public.club_visits where id = p_id) then raise exception 'not_found'; end if;
  insert into public.visit_internal_notes (visit_id, author_user_id, note) values (p_id, auth.uid(), n);
end $$;

-- Detalle completo con nombres del equipo (recepción no puede leer `staff`, por eso va por función).
create or replace function public.club_visit_detail(p_id uuid) returns json
language plpgsql stable security definer set search_path = public as
$$
declare v public.club_visits;
begin
  perform public.require_role('admin', 'reception');
  select * into v from public.club_visits where id = p_id;
  if not found then raise exception 'not_found'; end if;
  return json_build_object(
    'visit', (to_jsonb(v) - 'client_hash' - 'idempotency_key') || jsonb_build_object(
      'arrived_by_name', (select s.full_name from public.staff s where s.user_id = v.arrived_by),
      'cancelled_by_name', (select s.full_name from public.staff s where s.user_id = v.cancelled_by)),
    'notes', (select coalesce(json_agg(json_build_object('id', n.id, 'note', n.note, 'created_at', n.created_at, 'author_name', s.full_name) order by n.created_at, n.id), '[]')
                from public.visit_internal_notes n left join public.staff s on s.user_id = n.author_user_id where n.visit_id = p_id),
    'history', (select coalesce(json_agg(json_build_object('id', h.id, 'old_status', h.old_status, 'new_status', h.new_status, 'reason', h.reason,
                         'created_at', h.created_at, 'changed_by_name', s.full_name) order by h.created_at desc, h.id), '[]')
                from public.visit_status_history h left join public.staff s on s.user_id = h.changed_by where h.visit_id = p_id),
    'notifications', (select coalesce(json_agg(json_build_object('id', n.id, 'channel', n.channel,
                         'recipient', case when n.recipient = '' then '' else '…' || right(n.recipient, 4) end,
                         'status', n.status, 'attempts', n.attempts, 'error_message', n.error_message, 'sent_at', n.sent_at, 'created_at', n.created_at)
                         order by n.created_at, n.id), '[]')
                from public.visit_notifications n where n.visit_id = p_id));
end $$;

-- ---------- Indicadores y reportes ----------
-- Las tarjetas son el desglose por ESTADO, por eso este filtro no se aplica; todos los demás sí.
create or replace function public.club_visits_stats(p_from date default null, p_to date default null, p_source text default null, p_q text default null, p_min_people int default null) returns json
language plpgsql stable security definer set search_path = public as
$$
declare
  q text := lower(btrim(coalesce(p_q, '')));
  qd text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  res json;
begin
  perform public.require_role('admin', 'reception');
  with f as (
    select v.status, v.visitor_count from public.club_visits v
     where (p_from is null or v.visit_date >= p_from) and (p_to is null or v.visit_date <= p_to)
       and (p_source is null or p_source = '' or v.source = p_source)
       and (q = '' or position(q in lower(v.full_name)) > 0 or (char_length(qd) >= 3 and v.phone_digits like '%' || qd || '%'))
       and (p_min_people is null or v.visitor_count >= p_min_people)
  ), agg as (
    select status, count(*)::int as visits, coalesce(sum(visitor_count), 0)::int as people from f group by status
  ), s as (
    select st.status, coalesce(a.visits, 0) as visits, coalesce(a.people, 0) as people
      from (values ('confirmed'), ('arrived'), ('no_show'), ('cancelled')) as st(status) left join agg a on a.status = st.status
  )
  select json_build_object(
    'visits', (select sum(visits)::int from s),
    'people', (select sum(people)::int from s),
    'by_status', (select json_object_agg(status, json_build_object('visits', visits, 'people', people)) from s)) into res;
  return res;
end $$;

-- p_basis 'visit' = periodo por fecha de la visita; 'created' = por fecha en que se recibió el registro (hora de Colombia).
-- Asistencia: esperadas = visitas no canceladas cuya fecha ya llegó (≤ hoy); sin resultado = confirmadas con fecha ya pasada.
create or replace function public.club_visits_report(p_from date default null, p_to date default null, p_source text default null, p_status text default null,
                                                     p_group text default 'day', p_basis text default 'visit') returns json
language plpgsql stable security definer set search_path = public as
$$
declare
  today date := public.bogota_date(now());
  g text := case when p_group in ('day', 'week', 'month') then p_group else 'day' end;
  basis text := case when p_basis = 'created' then 'created' else 'visit' end;
  res json;
begin
  perform public.require_role('admin', 'reception');
  with b as (
    select v.*, case when basis = 'created' then public.bogota_date(v.created_at) else v.visit_date end as d
      from public.club_visits v
     where (p_source is null or p_source = '' or v.source = p_source)
       and (p_status is null or p_status = '' or v.status = p_status)
  ), f as (
    select * from b where (p_from is null or d >= p_from) and (p_to is null or d <= p_to)
  )
  select json_build_object(
    'totals', (select json_build_object('visits', count(*)::int, 'people', coalesce(sum(visitor_count), 0)::int) from f),
    'series', (select coalesce(json_agg(json_build_object('bucket', s.bucket, 'visits', s.n, 'people', s.pe) order by s.bucket), '[]'::json) from (
        select case g when 'week' then date_trunc('week', d::timestamp)::date when 'month' then date_trunc('month', d::timestamp)::date else d end as bucket,
               count(*)::int as n, coalesce(sum(visitor_count), 0)::int as pe
          from f group by 1) s),
    'by_source', (select coalesce(json_agg(json_build_object('source', s.source, 'visits', s.n, 'people', s.pe) order by s.n desc, s.source), '[]'::json) from (
        select source, count(*)::int as n, coalesce(sum(visitor_count), 0)::int as pe from f group by source) s),
    'by_status', (select coalesce(json_agg(json_build_object('status', s.status, 'visits', s.n, 'people', s.pe) order by s.n desc, s.status), '[]'::json) from (
        select status, count(*)::int as n, coalesce(sum(visitor_count), 0)::int as pe from f group by status) s),
    'attendance', (select json_build_object(
        'expected', json_build_object('visits', count(*) filter (where status <> 'cancelled' and visit_date <= today)::int,
                                      'people', coalesce(sum(visitor_count) filter (where status <> 'cancelled' and visit_date <= today), 0)::int),
        'arrived', json_build_object('visits', count(*) filter (where status = 'arrived')::int,
                                     'people', coalesce(sum(visitor_count) filter (where status = 'arrived'), 0)::int),
        'no_show', json_build_object('visits', count(*) filter (where status = 'no_show')::int,
                                     'people', coalesce(sum(visitor_count) filter (where status = 'no_show'), 0)::int),
        'cancelled', json_build_object('visits', count(*) filter (where status = 'cancelled')::int,
                                       'people', coalesce(sum(visitor_count) filter (where status = 'cancelled'), 0)::int),
        'unresolved', json_build_object('visits', count(*) filter (where status = 'confirmed' and visit_date < today)::int,
                                        'people', coalesce(sum(visitor_count) filter (where status = 'confirmed' and visit_date < today), 0)::int))
        from f),
    'interests', (select coalesce(json_agg(json_build_object('interest', s.i, 'visits', s.n) order by s.n desc, s.i), '[]'::json) from (
        select t.i, count(*)::int as n from f, unnest(f.interests) as t(i) group by t.i) s)) into res;
  return res;
end $$;

-- ---------- Alertas dentro del panel ----------
create or replace function public.visit_notifications_feed(p_limit int default 30) returns json
language plpgsql stable security definer set search_path = public as
$$
declare lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  perform public.require_role('admin', 'reception');
  return json_build_object(
    'unread', (select count(*)::int from public.visit_notifications n
                where n.channel = 'panel' and not exists (select 1 from public.visit_notification_reads r where r.notification_id = n.id and r.user_id = auth.uid())),
    'items', (select coalesce(json_agg(x order by x.created_at desc, x.id), '[]'::json) from (
        select n.id, n.visit_id, n.created_at,
               exists (select 1 from public.visit_notification_reads r where r.notification_id = n.id and r.user_id = auth.uid()) as "read",
               v.full_name, v.visit_date, to_char(v.arrival_time, 'HH24:MI') as arrival_time, v.visitor_count, v.source, v.status
          from public.visit_notifications n join public.club_visits v on v.id = n.visit_id
         where n.channel = 'panel' order by n.created_at desc, n.id limit lim) x));
end $$;

-- p_ids null = todas las no leídas. Devuelve cuántas marcó (idempotente: repetir devuelve 0).
create or replace function public.mark_visit_notifications_read(p_ids uuid[] default null) returns int
language plpgsql security definer set search_path = public as
$$
declare c int;
begin
  perform public.require_role('admin', 'reception');
  with ins as (
    insert into public.visit_notification_reads (notification_id, user_id)
    select n.id, auth.uid() from public.visit_notifications n
     where n.channel = 'panel' and (p_ids is null or n.id = any (p_ids))
    on conflict do nothing returning 1)
  select count(*)::int into c from ins;
  return c;
end $$;

-- ---------- Horarios y días cerrados ----------
create or replace function public.club_schedule() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin', 'reception');
  return json_build_object(
    'hours', (select coalesce(json_agg(json_build_object('weekday', h.weekday, 'is_open', h.is_open, 'opens_at', to_char(h.opens_at, 'HH24:MI'),
                                                          'closes_at', to_char(h.closes_at, 'HH24:MI')) order by h.weekday), '[]'::json) from public.club_hours h),
    'closures', (select coalesce(json_agg(json_build_object('id', c.id, 'date_from', c.date_from, 'date_to', c.date_to, 'reason', c.reason,
                                                             'created_by_name', s.full_name, 'created_at', c.created_at) order by c.date_from, c.created_at), '[]'::json)
                   from public.club_closures c left join public.staff s on s.user_id = c.created_by where c.date_to >= public.bogota_date(now())));
end $$;

-- Para el formulario público (lo llama la API con service_role): sin motivos ni nombres.
create or replace function public.public_club_schedule() returns json
language sql stable security definer set search_path = public as
$$
  select json_build_object(
    'hours', (select coalesce(json_agg(json_build_object('weekday', h.weekday, 'is_open', h.is_open, 'opens_at', to_char(h.opens_at, 'HH24:MI'),
                                                          'closes_at', to_char(h.closes_at, 'HH24:MI')) order by h.weekday), '[]'::json) from public.club_hours h),
    'closures', (select coalesce(json_agg(json_build_object('date_from', c.date_from, 'date_to', c.date_to) order by c.date_from), '[]'::json)
                   from public.club_closures c where c.date_to >= public.bogota_date(now())))
$$;

-- Guarda el horario de la semana. Entrada: [{weekday 0..6, is_open, opens_at 'HH:MM'|null, closes_at 'HH:MM'|null}, …] (1 a 7 días, sin repetir).
-- Un día abierto sin horas = abierto sin restricción de hora. Un día cerrado ignora las horas que lleve.
create or replace function public.admin_save_club_hours(p_hours jsonb) returns void
language plpgsql security definer set search_path = public as
$$
declare
  e jsonb;
  wd int;
  op boolean;
  o time;
  c time;
  ot text;
  ct text;
  seen int[] := '{}';
  hhmm constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
begin
  perform public.require_role('admin');
  if p_hours is null or jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) not between 1 and 7 then raise exception 'invalid_schedule'; end if;
  perform public.set_reason('Horarios de apertura');
  for e in select * from jsonb_array_elements(p_hours) loop
    -- coalesce: una clave ausente da NULL y un NULL en un IF no falla, así que se compara siempre contra un valor.
    if coalesce(jsonb_typeof(e), '') <> 'object' or coalesce(jsonb_typeof(e->'weekday'), '') <> 'number' or coalesce(e->>'weekday', '') !~ '^[0-6]$'
       or coalesce(jsonb_typeof(e->'is_open'), '') <> 'boolean' then
      raise exception 'invalid_schedule';
    end if;
    wd := (e->>'weekday')::int;
    if wd = any (seen) then raise exception 'invalid_schedule'; end if;
    seen := seen || wd;
    op := (e->>'is_open')::boolean;
    o := null; c := null;
    if op then
      ot := e->>'opens_at'; ct := e->>'closes_at';
      if (ot is null) <> (ct is null) then raise exception 'invalid_schedule'; end if;
      if ot is not null then
        if ot !~ hhmm or ct !~ hhmm then raise exception 'invalid_schedule'; end if;
        o := ot::time; c := ct::time;
        if c <= o then raise exception 'invalid_schedule'; end if;
      end if;
    end if;
    insert into public.club_hours (weekday, is_open, opens_at, closes_at, updated_by, updated_at)
    values (wd, op, o, c, auth.uid(), now())
    on conflict (weekday) do update set is_open = excluded.is_open, opens_at = excluded.opens_at, closes_at = excluded.closes_at,
                                        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end loop;
end $$;

-- Bloquea un día o un rango de días sin operación. Informa cuántas visitas ya registradas caen en ese rango (NO las cancela:
-- recepción las contacta). Solo fechas desde hoy y hasta 366 días.
create or replace function public.admin_add_club_closure(p_from date, p_to date, p_reason text default null) returns json
language plpgsql security definer set search_path = public as
$$
declare
  today date := public.bogota_date(now());
  v_id uuid;
  n int;
  pe int;
begin
  perform public.require_role('admin');
  if p_from is null or p_to is null or p_to < p_from or p_from < today or (p_to - p_from) > 365 then raise exception 'invalid_closure_range'; end if;
  perform public.set_reason('Día(s) sin operación');
  insert into public.club_closures (date_from, date_to, reason, created_by)
  values (p_from, p_to, nullif(left(btrim(coalesce(p_reason, '')), 200), ''), auth.uid()) returning id into v_id;
  select count(*)::int, coalesce(sum(visitor_count), 0)::int into n, pe
    from public.club_visits where status <> 'cancelled' and visit_date between p_from and p_to;
  return json_build_object('id', v_id, 'affected_visits', n, 'affected_people', pe);
end $$;

create or replace function public.admin_delete_club_closure(p_id uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  perform public.set_reason('Día(s) sin operación');
  delete from public.club_closures where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;

-- ---------- Permisos de ejecución ----------
-- Solo la API con service_role: el registro público y el horario que lee el formulario.
revoke all on function public.create_club_visit(jsonb), public.public_club_schedule() from public, anon, authenticated;
grant execute on function public.create_club_visit(jsonb), public.public_club_schedule() to service_role;
-- Administrador y recepción (la función valida el rol).
revoke all on function public.set_club_visit_status(uuid, text, text), public.add_club_visit_note(uuid, text), public.club_visit_detail(uuid),
  public.club_visits_stats(date, date, text, text, int), public.club_visits_report(date, date, text, text, text, text),
  public.visit_notifications_feed(int), public.mark_visit_notifications_read(uuid[]), public.club_schedule(),
  public.admin_save_club_hours(jsonb), public.admin_add_club_closure(date, date, text), public.admin_delete_club_closure(uuid)
  from public, anon;
grant execute on function public.set_club_visit_status(uuid, text, text), public.add_club_visit_note(uuid, text), public.club_visit_detail(uuid),
  public.club_visits_stats(date, date, text, text, int), public.club_visits_report(date, date, text, text, text, text),
  public.visit_notifications_feed(int), public.mark_visit_notifications_read(uuid[]), public.club_schedule(),
  public.admin_save_club_hours(jsonb), public.admin_add_club_closure(date, date, text), public.admin_delete_club_closure(uuid)
  to authenticated, service_role;
