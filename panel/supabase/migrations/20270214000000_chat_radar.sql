-- RADAR DE CHATS (Copiloto): de TODAS las conversaciones de WhatsApp de la línea de la marca, cuáles son clientes que todavía pueden comprar:
--  · «Sin responder»: el cliente escribió de último y el equipo no le ha contestado (lo dejamos en visto).
--  · «Me dejó en visto»: el equipo escribió de último y el cliente no volvió a contestar (pero mostró interés).
--  · «En Cartagena» / «Llegan pronto»: según las fechas que el cliente dijo en el chat.
-- Los que ya se fueron, los que ya compraron, los que no tienen interés y los que el equipo descartó NO salen.
--
-- Cómo se llena (api/_lib/chatRadar.ts, tarea cada 15 minutos + avisos de Superchat):
--  1. Las conversaciones de la línea salen de `superchat_leads` (la sincronización de cada hora ya las encuentra entre todas las del
--     workspace compartido).
--  2. De cada una se lee en Superchat cuándo escribió el cliente y cuándo el equipo por última vez (y a quién está asignada).
--  3. Si hubo mensajes nuevos, Claude lee la conversación y anota: intención de compra, fechas de llegada y salida, personas, qué le
--     interesa, la objeción, un resumen de una línea y el siguiente paso.
-- Privacidad: NO se guardan los mensajes; solo ese resumen corto. Cuando el cliente se va (o el chat lleva 45 días quieto) se borra el
-- resumen y el nombre (la fila queda archivada sin datos del cliente, solo para no volver a leerla).

create table if not exists public.chat_radar (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null unique check (conversation_id ~ '^cv_[A-Za-z0-9]{1,64}$'),
  contact_id text check (contact_id is null or contact_id ~ '^ct_[A-Za-z0-9]{1,64}$'),
  channel_id text check (channel_id is null or channel_id ~ '^mc_[A-Za-z0-9]{1,64}$'),
  phone10 text check (phone10 is null or phone10 ~ '^[0-9]{10}$'),
  name text check (name is null or char_length(name) <= 120),
  -- Superchat: estado de la conversación y a quién está asignada (el dueño en el panel sale del correo, ver el disparador).
  sc_status text check (sc_status is null or char_length(sc_status) <= 20),
  assignee_email text check (assignee_email is null or char_length(assignee_email) <= 200),
  owner_id uuid,
  -- Quién habló de último y cuándo.
  first_at timestamptz,
  last_in_at timestamptz,
  last_out_at timestamptz,
  last_at timestamptz,
  last_dir text check (last_dir is null or last_dir in ('in', 'out')),
  dirty boolean not null default true,        -- hay algo nuevo por leer (aviso de Superchat o nunca leída)
  scanned_at timestamptz,
  scan_error text check (scan_error is null or char_length(scan_error) <= 60),
  -- Lo que dijo Claude (sobre la conversación hasta `classified_for`).
  classified_at timestamptz,
  classified_for timestamptz,
  intent text check (intent is null or intent in ('alta', 'media', 'baja', 'ninguna')),
  bought boolean,
  arrival date,
  departure date,
  pax int check (pax is null or pax between 1 and 999),
  interest text check (interest is null or char_length(interest) <= 200),
  objection text check (objection is null or char_length(objection) <= 200),
  summary text check (summary is null or char_length(summary) <= 400),
  next_step text check (next_step is null or char_length(next_step) <= 200),
  ai_error text check (ai_error is null or char_length(ai_error) <= 60),
  -- «Ya no importa» (el equipo lo saca del radar; vuelve si el cliente escribe de nuevo).
  dismissed_at timestamptz,
  dismissed_by uuid,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.chat_radar is 'Radar de chats de Copiloto: quién le debe la respuesta a quién en cada conversación de WhatsApp de la marca y, con IA, la intención de compra y las fechas del viaje. Sin mensajes: solo un resumen corto que se borra cuando el cliente se va. Lo llena api/_lib/chatRadar.ts.';
create index if not exists chat_radar_due_idx on public.chat_radar (dirty desc, scanned_at nulls first) where not archived;
create index if not exists chat_radar_phone_idx on public.chat_radar (phone10) where phone10 is not null;
create index if not exists chat_radar_owner_idx on public.chat_radar (owner_id) where not archived;

drop trigger if exists chat_radar_touch on public.chat_radar;
create trigger chat_radar_touch before update on public.chat_radar for each row execute function public.touch_updated_at_generic();

-- El dueño = la persona del equipo cuyo correo es el del asignado en Superchat (igual que en Potenciales).
create or replace function public.chat_radar_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.assignee_email is distinct from old.assignee_email then
    new.assignee_email := nullif(lower(btrim(coalesce(new.assignee_email, ''))), '');
    new.owner_id := (select s.user_id from public.staff s join auth.users u on u.id = s.user_id
                      where new.assignee_email is not null and lower(u.email) = new.assignee_email and s.active and s.role in ('admin', 'advisor')
                      limit 1);
  end if;
  return new;
end $$;
drop trigger if exists chat_radar_owner on public.chat_radar;
create trigger chat_radar_owner before insert or update on public.chat_radar for each row execute function public.chat_radar_owner();

alter table public.chat_radar enable row level security;
revoke all on public.chat_radar from anon, authenticated;
-- El panel y Copiloto leen con chat_radar_list (que filtra por dueño); nadie lee la tabla directo.

/* ---------------------------------------------- Del servidor (llave de servicio) ---------------------------------------------- */

-- Las conversaciones de la línea que escribieron en los últimos `p_days` días y todavía no están en el radar.
create or replace function public.chat_radar_seed(p_days int default 45) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.chat_radar (conversation_id, contact_id, channel_id, phone10, first_at)
  select l.conversation_id, l.contact_id, l.channel_id, l.phone10, l.arrived_at
    from public.superchat_leads l
   where l.arrived_at > now() - make_interval(days => greatest(1, least(365, coalesce(p_days, 45))))
  on conflict (conversation_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Las que toca leer en Superchat: primero las que tienen algo nuevo, luego las nunca leídas, y las activas más seguido que las quietas.
create or replace function public.chat_radar_due(p_limit int default 120, p_ai boolean default true)
returns table (id uuid, conversation_id text, contact_id text, has_name boolean, last_at timestamptz, classified_for timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.conversation_id, r.contact_id, r.name is not null, r.last_at, r.classified_for
    from public.chat_radar r
   where public.is_system() and not r.archived
     and (r.dirty or r.scanned_at is null
          or (r.dismissed_at is null and coalesce(r.bought, false) = false and (
                (r.last_at > now() - interval '3 days' and r.scanned_at < now() - interval '30 minutes')
             or (r.last_at > now() - interval '30 days' and r.scanned_at < now() - interval '3 hours')
             or r.scanned_at < now() - interval '24 hours'))
          -- Leída pero sin la IA al día (se acabó el tope de la corrida anterior). Con la IA apagada, no (se leería en cada vuelta).
          or (p_ai and r.last_at > now() - interval '30 days' and r.last_at is distinct from r.classified_for and r.ai_error is distinct from 'refused'))
   order by r.dirty desc, r.scanned_at nulls first, r.last_at desc nulls last
   limit greatest(1, least(500, coalesce(p_limit, 120)))
$$;

-- Un aviso de Superchat (mensaje que entra o sale): se marca para leer YA y, si se sabe, quién habló de último y cuándo.
create or replace function public.chat_radar_mark(p_conversation text, p_phone10 text, p_dir text default null, p_at timestamptz default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_dir is not null and p_dir not in ('in', 'out') then raise exception 'invalid_data' using errcode = '22023'; end if;
  update public.chat_radar r set
    dirty = true,
    archived = false,
    last_in_at = case when p_dir = 'in' and p_at is not null then greatest(r.last_in_at, p_at) else r.last_in_at end,
    last_out_at = case when p_dir = 'out' and p_at is not null then greatest(r.last_out_at, p_at) else r.last_out_at end,
    last_dir = case when p_dir is not null and p_at is not null and (r.last_at is null or p_at >= r.last_at) then p_dir else r.last_dir end,
    last_at = case when p_at is not null then greatest(r.last_at, p_at) else r.last_at end
   where (p_conversation is not null and r.conversation_id = p_conversation)
      or (p_conversation is null and p_phone10 ~ '^[0-9]{10}$' and r.phone10 = p_phone10);
  get diagnostics n = row_count;
  return n;
end $$;

-- Los que ya se fueron o llevan 45 días quietos: se borran el nombre y lo que dijo la IA (queda la fila archivada, sin datos del cliente).
create or replace function public.chat_radar_purge() returns int
language plpgsql security definer set search_path = public as $$
declare n int; today date := (now() at time zone 'America/Bogota')::date;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.chat_radar set archived = true, dirty = false, name = null, interest = null, objection = null, summary = null, next_step = null
   where not archived
     and not dirty
     and ((departure is not null and departure < today - 1)
       or (departure is null and arrival is not null and arrival < today - 7)
       or (arrival is null and departure is null and coalesce(last_at, first_at) < now() - interval '45 days'));
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.chat_radar_seed(int), public.chat_radar_due(int, boolean), public.chat_radar_mark(text, text, text, timestamptz), public.chat_radar_purge() from public, anon, authenticated;
grant execute on function public.chat_radar_seed(int), public.chat_radar_due(int, boolean), public.chat_radar_mark(text, text, text, timestamptz), public.chat_radar_purge() to service_role;

/* ---------------------------------------------- Para el equipo (panel, Copiloto, Telegram) ---------------------------------------------- */

/**
 * La lista del radar. `p_bucket`: todos | sin_responder | me_dejaron | en_la_isla | llegan.
 * `p_hours`: horas sin respuesta para contar como «sin responder» (por defecto 2). `p_days`: días hacia adelante para «llegan» (7).
 * El administrador ve todo; el asesor, lo asignado a él en Superchat y lo que no tiene asesor.
 * Devuelve { counts: {…}, meta: {…}, rows: [ … ordenados por prioridad ] }.
 */
create or replace function public.chat_radar_list(p_bucket text default 'todos', p_days int default 7, p_hours int default 2, p_limit int default 40)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  role text := public.app_role();
  me uuid := auth.uid();
  today date := (now() at time zone 'America/Bogota')::date;
  b text := coalesce(nullif(btrim(p_bucket), ''), 'todos');
  d int := greatest(1, least(60, coalesce(p_days, 7)));
  h int := greatest(0, least(72, coalesce(p_hours, 2)));
  res jsonb;
begin
  if role is null or role not in ('admin', 'advisor') then raise exception 'forbidden' using errcode = '42501'; end if;
  if b not in ('todos', 'sin_responder', 'me_dejaron', 'en_la_isla', 'llegan') then raise exception 'invalid_data' using errcode = '22023'; end if;

  with base as (
    select r.*,
           (r.last_dir = 'in' and r.last_in_at < now() - make_interval(hours => h)) as f_unanswered,
           (r.last_dir = 'out' and r.last_out_at < now() - interval '20 hours' and coalesce(r.intent, 'media') in ('alta', 'media')) as f_ghosted,
           (r.arrival is not null and r.arrival <= today and coalesce(r.departure, r.arrival + 4) >= today) as f_island,
           (r.arrival is not null and r.arrival > today and r.arrival <= today + d) as f_arriving
      from public.chat_radar r
     where not r.archived
       and (role = 'admin' or r.owner_id = me or r.owner_id is null)
       and (r.dismissed_at is null or r.last_at > r.dismissed_at)
       and coalesce(r.bought, false) = false
       and coalesce(r.intent, '') <> 'ninguna'
       -- Ya se fueron (o nunca dijeron fechas y el chat lleva un mes quieto): no importan.
       and not (r.departure is not null and r.departure < today)
       and not (r.departure is null and r.arrival is not null and r.arrival < today - 4)
       and not (r.arrival is null and r.departure is null and coalesce(r.last_at, r.first_at) < now() - interval '30 days')
       and r.last_at is not null
  ), scored as (
    select x.*,
           ( case x.intent when 'alta' then 30 when 'media' then 20 when 'baja' then 8 else 12 end
           + case when x.f_island then 30 when x.arrival between today and today + 3 then 25 when x.arrival <= today + 7 then 15 when x.arrival <= today + 30 then 5 else 0 end
           + case when x.f_unanswered then 20 else 0 end
           + least(coalesce(x.pax, 1), 10)
           - least(floor(extract(epoch from now() - x.last_at) / 86400)::int, 20) ) as score
      from base x
     where x.f_unanswered or x.f_ghosted or x.f_island or x.f_arriving
  ), picked as (
    select s.* from scored s
     where b = 'todos'
        or (b = 'sin_responder' and s.f_unanswered)
        or (b = 'me_dejaron' and s.f_ghosted)
        or (b = 'en_la_isla' and s.f_island)
        or (b = 'llegan' and s.f_arriving)
     order by s.score desc, s.last_at desc
     limit greatest(1, least(200, coalesce(p_limit, 40)))
  )
  select jsonb_build_object(
    'counts', (select jsonb_build_object(
                 'todos', count(*),
                 'sin_responder', count(*) filter (where f_unanswered),
                 'me_dejaron', count(*) filter (where f_ghosted),
                 'en_la_isla', count(*) filter (where f_island),
                 'llegan', count(*) filter (where f_arriving),
                 'alta', count(*) filter (where intent = 'alta')) from scored),
    'meta', (select jsonb_build_object('tracked', count(*) filter (where not archived), 'last_scan', max(scanned_at),
                                       'pending_ai', count(*) filter (where not archived and last_at > now() - interval '30 days' and last_at is distinct from classified_for))
               from public.chat_radar where role = 'admin' or owner_id = me or owner_id is null),
    'today', today,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'conversation_id', p.conversation_id, 'contact_id', p.contact_id, 'name', p.name, 'phone10', p.phone10,
        'owner', (select s.full_name from public.staff s where s.user_id = p.owner_id),
        'last_dir', p.last_dir, 'last_in_at', p.last_in_at, 'last_out_at', p.last_out_at, 'last_at', p.last_at,
        'intent', p.intent, 'arrival', p.arrival, 'departure', p.departure, 'pax', p.pax,
        'interest', p.interest, 'objection', p.objection, 'summary', p.summary, 'next_step', p.next_step,
        'classified', p.classified_for is not null and p.classified_for >= p.last_at,
        'window_open', p.last_in_at is not null and p.last_in_at > now() - interval '24 hours',
        'unanswered', p.f_unanswered, 'ghosted', p.f_ghosted, 'island', p.f_island, 'arriving', p.f_arriving,
        'score', p.score,
        'prospect_id', pr.id, 'prospect_status', pr.status
      ) order by p.score desc, p.last_at desc)
      from picked p
      left join lateral (select x.id, x.status from public.prospects x where p.contact_id is not null and x.superchat_contact_id = p.contact_id limit 1) pr on true), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- «Ya no importa»: lo saca del radar (vuelve solo si el cliente escribe otra vez). El asesor solo los suyos o los sin asesor.
create or replace function public.chat_radar_dismiss(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare role text := public.app_role(); n int;
begin
  if role is null or role not in ('admin', 'advisor') then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.chat_radar set dismissed_at = now(), dismissed_by = auth.uid()
   where id = p_id and (role = 'admin' or owner_id = auth.uid() or owner_id is null);
  get diagnostics n = row_count;
  if n = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.chat_radar_list(text, int, int, int), public.chat_radar_dismiss(uuid) from public, anon;
grant execute on function public.chat_radar_list(text, int, int, int), public.chat_radar_dismiss(uuid) to authenticated, service_role;
