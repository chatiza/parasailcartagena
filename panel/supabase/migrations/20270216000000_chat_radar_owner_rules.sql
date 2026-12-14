-- RADAR DE CHATS · LA CARTERA DE CADA ASESOR Y «TE DEJÓ EN VISTO» SOLO CON IA.
--  · Regla del negocio: cada asesor ve SOLO los chats asignados a él en Superchat; los que no tienen asesor (o con un asesor que no es del
--    panel) los ve solo el administrador. Antes, los sin asesor los veía cualquier asesor.
--  · «Te dejó en visto» cuenta solo los chats que la IA ya leyó y marcó con intención alta o media (antes contaban también los aún sin leer).
--  · Se recalcula el dueño de los chats que ya estaban en el radar.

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

-- Los que ya estaban: el dueño con la regla de ahora.
update public.chat_radar r set owner_id = (
  select s.user_id from public.staff s join auth.users u on u.id = s.user_id
   where r.assignee_email is not null and lower(u.email) = r.assignee_email and s.active and s.role in ('admin', 'advisor')
   limit 1)
 where r.assignee_email is not null;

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
           (r.last_dir = 'out' and r.last_out_at < now() - interval '20 hours' and r.intent in ('alta', 'media')) as f_ghosted,
           (r.arrival is not null and r.arrival <= today and coalesce(r.departure, r.arrival + 4) >= today) as f_island,
           (r.arrival is not null and r.arrival > today and r.arrival <= today + d) as f_arriving
      from public.chat_radar r
     where not r.archived
       and (role = 'admin' or r.owner_id = me)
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
               from public.chat_radar where role = 'admin' or owner_id = me),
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

create or replace function public.chat_radar_dismiss(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare role text := public.app_role(); r public.chat_radar;
begin
  if role is null or role not in ('admin', 'advisor') then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.chat_radar set dismissed_at = now(), dismissed_by = auth.uid()
   where id = p_id and (role = 'admin' or owner_id = auth.uid())
   returning * into r;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true, 'conversation_id', r.conversation_id, 'channel_id', r.channel_id);
end $$;


revoke all on function public.chat_radar_list(text, int, int, int), public.chat_radar_dismiss(uuid) from public, anon;
grant execute on function public.chat_radar_list(text, int, int, int), public.chat_radar_dismiss(uuid) to authenticated, service_role;
