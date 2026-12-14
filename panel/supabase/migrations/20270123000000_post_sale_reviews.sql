-- ============================================================================================================
-- CRM · Paso 6: POSTVENTA — encuesta después de la experiencia, reseña en Google y rescate de clientes insatisfechos.
--
--  · Cuando un cliente termina sus experiencias (la última fue ayer o antes y no tiene otra desde hoy), desde la hora elegida le llega una
--    sola encuesta por WhatsApp con el enlace /opina/<código>: califica de 1 a 5 estrellas y, si quiere, deja un comentario. Cubre todas
--    las experiencias de los últimos 10 días que aún no tenían encuesta.
--  · Nunca se le escribe a quien pidió no recibir mensajes (Campañas → no contactar), a quien no llegó (asistencia «No llegó»), ni a quien
--    ya recibió un mensaje nuestro de Campañas o de la venta cruzada en las últimas 36 h (o lo tiene en cola): así no recibe dos seguidos.
--  · Al calificar: a todos se les ofrece la reseña en Google (la política de Google no deja pedírsela solo a los contentos); si la
--    calificación es baja (menos de `alert_below`) se avisa al equipo por WhatsApp, una sola vez, y queda «Por atender» en Postventa.
--
--  review_settings          encendido, enlace de reseñas de Google, hora de envío y desde cuántas estrellas es «baja». Solo el administrador.
--  reviews                  una encuesta por cliente y viaje: a quién, qué experiencias, cuándo se envió, abrió y respondió, y el rescate.
--  claim_review_requests    SOLO el servidor (tarea de cada 5 min): arma y reclama de forma atómica las encuestas por enviar.
--  review_mark_sent         SOLO el servidor: si salió o por qué no.
--  review_by_code / review_submit / review_google_click   SOLO el servidor (página pública /opina/<código>).
--  resolve_review           administrador y asesores: «Ya lo atendimos», con nota.
--  reviews_summary          administrador: el tablero de Postventa del periodo.
--  whatsapp_template_settings.review_request_template_id: la plantilla de la encuesta.
--
-- SOLO AGREGA tablas, columnas y funciones. Queda APAGADA hasta que el administrador la encienda. Es idempotente.
-- ============================================================================================================

-- ---------- Ajustes ----------
create table if not exists public.review_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  google_url text not null default '' check (google_url = '' or (google_url ~ '^https://[^\s]+$' and char_length(google_url) <= 300)),
  send_hour smallint not null default 11 check (send_hour between 8 and 19),       -- desde esta hora (Colombia) salen las del día
  alert_below smallint not null default 4 check (alert_below between 2 and 5),    -- menos de esto es «baja»: aviso al equipo
  last_run_on date,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.review_settings is 'Postventa: encuesta después de la experiencia (encendido, enlace de Google, hora y qué calificación es baja).';
insert into public.review_settings (singleton) values (true) on conflict do nothing;
alter table public.review_settings enable row level security;
drop policy if exists review_settings_admin on public.review_settings;
create policy review_settings_admin on public.review_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop trigger if exists review_settings_touch on public.review_settings;
create trigger review_settings_touch before update on public.review_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_review_settings on public.review_settings;
create trigger audit_review_settings after update on public.review_settings for each row execute function public.audit_row();

-- ---------- Encuestas ----------
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[2-9A-HJ-NP-Z]{8}$'),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  phone_key text not null,
  name text not null default '' check (char_length(name) <= 120),
  booking_ids uuid[] not null check (cardinality(booking_ids) >= 1),
  plans text not null default '' check (char_length(plans) <= 300),
  visit_date date not null,                      -- la última experiencia que cubre
  advisor_id uuid,                               -- quién vendió (recibe el aviso si la calificación es baja)
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  send_error text check (send_error is null or char_length(send_error) <= 200),
  opened_at timestamptz,
  rating smallint check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 1000),
  answered_at timestamptz,
  google_clicked_at timestamptz,
  alerted_at timestamptz,
  followup text not null default 'none' check (followup in ('none', 'pending', 'done')),
  followup_note text check (followup_note is null or char_length(followup_note) <= 500),
  followup_by uuid,
  followup_at timestamptz
);
comment on table public.reviews is 'Postventa: una encuesta por cliente y viaje (enlace /opina/<código>), su calificación y el rescate si fue baja.';
create index if not exists reviews_created_idx on public.reviews (created_at desc);
create index if not exists reviews_pending_idx on public.reviews (answered_at) where followup = 'pending';
create index if not exists reviews_bookings_idx on public.reviews using gin (booking_ids);
alter table public.reviews enable row level security;
drop policy if exists reviews_admin_select on public.reviews;
create policy reviews_admin_select on public.reviews for select to authenticated using (public.is_admin());

create or replace function public.review_new_code() returns text language plpgsql volatile set search_path = public as
$$
declare b bytea; s text; i int;
begin
  loop
    b := uuid_send(gen_random_uuid());
    s := '';
    foreach i in array array[0, 1, 2, 3, 4, 5, 9, 10] loop
      s := s || substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + (get_byte(b, i) % 32), 1);
    end loop;
    exit when not exists (select 1 from public.reviews where code = s);
  end loop;
  return s;
end $$;
revoke all on function public.review_new_code() from public, anon, authenticated;

-- La plantilla de la encuesta se escribe en Comunicación → WhatsApp → Plantillas (vacía = la variable de Vercel).
alter table public.whatsapp_template_settings add column if not exists review_request_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_review_request_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_review_request_ok check (review_request_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

-- ---------- Armar las encuestas del día (servidor) ----------
create or replace function public.claim_review_requests(p_limit int default 50, p_hour int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.review_settings; today date := public.bogota_date(now()); res jsonb;
        hour int := coalesce(p_hour, extract(hour from now() at time zone 'America/Bogota')::int);  -- p_hour: solo para las pruebas
begin
  select * into s from public.review_settings where singleton;
  if not found or not s.enabled or hour < s.send_hour or hour >= 20 then return '[]'::jsonb; end if;
  -- Dos ejecuciones a la vez nunca arman la misma encuesta.
  perform pg_advisory_xact_lock(hashtext('claim_review_requests'));
  with b as (
    select bk.id, public.phone_key(bk.holder_phone) as k, public.e164_phone(bk.holder_phone) as e164, bk.holder_name, bk.date, bk.created_at,
           bk.advisor_id, public.booking_plan_label(bk.plan_name, bk.experience_id) as plan
      from public.bookings bk
     where bk.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and bk.attendance_status <> 'no_show'
       and bk.date between today - 10 and today - 1
       and public.phone_key(bk.holder_phone) is not null
       and not exists (select 1 from public.reviews r where bk.id = any(r.booking_ids))
  ),
  g as (
    select k, max(e164) as e164, (array_agg(holder_name order by date desc, created_at desc))[1] as name, max(date) as last_date,
           array_agg(id order by date, created_at) as ids, string_agg(distinct plan, ', ') as plans,
           (array_agg(advisor_id order by date desc, created_at desc) filter (where advisor_id is not null))[1] as advisor
      from b group by k
  ),
  ok as (
    select g.* from g
     where g.e164 is not null
       -- Ya terminó: no tiene otra experiencia desde hoy (se le pregunta después de la última).
       and not exists (select 1 from public.bookings f where public.phone_key(f.holder_phone) = g.k and f.date >= today
                         and f.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))
       and not exists (select 1 from public.campaign_optouts o where public.phone_key(o.phone) = g.k)
       -- Ningún otro mensaje nuestro (Campañas o venta cruzada) en las últimas 36 h, ni en cola.
       and not exists (select 1 from public.campaign_recipients r where public.phone_key(r.phone) = g.k
                         and (r.status in ('pending', 'sending') or r.sent_at > now() - interval '36 hours'))
     order by g.last_date, g.k
     limit greatest(1, least(coalesce(p_limit, 50), 200))
  ),
  ins as (
    insert into public.reviews (code, phone, phone_key, name, booking_ids, plans, visit_date, advisor_id)
    select public.review_new_code(), e164, k, left(coalesce(name, ''), 120), ids, left(coalesce(plans, ''), 300), last_date, advisor from ok
    returning id, code, phone, name, plans, visit_date
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'phone', phone, 'name', name, 'plans', plans, 'visit_date', visit_date)), '[]'::jsonb)
    into res from ins;
  update public.review_settings set last_run_on = today where singleton and last_run_on is distinct from today;
  return res;
end $$;
revoke all on function public.claim_review_requests(int, int) from public, anon, authenticated;
grant execute on function public.claim_review_requests(int, int) to service_role;

create or replace function public.review_mark_sent(p_id uuid, p_ok boolean, p_error text default null) returns void
language sql security definer set search_path = public as $$
  update public.reviews
     set sent_at = case when p_ok then now() else sent_at end,
         send_error = case when p_ok then null else left(coalesce(p_error, 'error'), 200) end
   where id = p_id
$$;
revoke all on function public.review_mark_sent(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.review_mark_sent(uuid, boolean, text) to service_role;

-- ---------- Página pública /opina/<código> (servidor) ----------
create or replace function public.review_by_code(p_code text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reviews; s public.review_settings; k text := upper(coalesce(p_code, ''));
begin
  if k !~ '^[2-9A-HJ-NP-Z]{8}$' then return null; end if;
  select * into r from public.reviews where code = k;
  if not found then return null; end if;
  if p_track and r.opened_at is null then update public.reviews set opened_at = now() where id = r.id; end if;
  select * into s from public.review_settings where singleton;
  return jsonb_build_object(
    'code', r.code, 'first_name', split_part(btrim(r.name), ' ', 1), 'plans', r.plans, 'visit_date', r.visit_date,
    'rating', r.rating, 'comment', r.comment, 'answered', r.answered_at is not null,
    -- Se puede corregir durante 3 días.
    'can_change', r.answered_at is null or r.answered_at > now() - interval '3 days',
    'google_url', nullif(coalesce(s.google_url, ''), ''), 'alert_below', coalesce(s.alert_below, 4));
end $$;
revoke all on function public.review_by_code(text, boolean) from public, anon, authenticated;
grant execute on function public.review_by_code(text, boolean) to service_role;

create or replace function public.review_submit(p_code text, p_rating int, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reviews; s public.review_settings; k text := upper(coalesce(p_code, ''));
        c text := nullif(btrim(coalesce(p_comment, '')), ''); low boolean; alert boolean; who text;
begin
  if k !~ '^[2-9A-HJ-NP-Z]{8}$' then raise exception 'not_found'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if c is not null and char_length(c) > 1000 then raise exception 'invalid_comment'; end if;
  select * into r from public.reviews where code = k for update;
  if not found then raise exception 'not_found'; end if;
  if r.answered_at is not null and r.answered_at <= now() - interval '3 days' then raise exception 'review_closed'; end if;
  select * into s from public.review_settings where singleton;
  low := p_rating < coalesce(s.alert_below, 4);
  alert := low and r.alerted_at is null;
  update public.reviews
     set rating = p_rating, comment = c, answered_at = coalesce(answered_at, now()), opened_at = coalesce(opened_at, now()),
         alerted_at = case when alert then now() else alerted_at end,
         followup = case when low then (case when followup = 'done' then 'done' else 'pending' end) else 'none' end
   where id = r.id;
  select whatsapp into who from public.staff where user_id = r.advisor_id and active;
  return jsonb_build_object('rating', p_rating, 'low', low, 'alert', alert, 'google_url', nullif(coalesce(s.google_url, ''), ''),
    'name', r.name, 'phone', r.phone, 'plans', r.plans, 'visit_date', r.visit_date, 'comment', c, 'advisor_whatsapp', who);
end $$;
revoke all on function public.review_submit(text, int, text) from public, anon, authenticated;
grant execute on function public.review_submit(text, int, text) to service_role;

create or replace function public.review_google_click(p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare url text;
begin
  select nullif(google_url, '') into url from public.review_settings where singleton;
  if url is null then return null; end if;
  update public.reviews set google_clicked_at = coalesce(google_clicked_at, now()) where code = upper(coalesce(p_code, ''));
  return url;
end $$;
revoke all on function public.review_google_click(text) from public, anon, authenticated;
grant execute on function public.review_google_click(text) to service_role;

-- ---------- Rescate: «Ya lo atendimos» ----------
create or replace function public.resolve_review(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare n text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform public.require_role('admin', 'advisor');
  if n is not null and char_length(n) > 500 then raise exception 'invalid_data'; end if;
  update public.reviews set followup = 'done', followup_note = n, followup_by = auth.uid(), followup_at = now()
   where id = p_id and followup = 'pending';
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.resolve_review(uuid, text) from public, anon;
grant execute on function public.resolve_review(uuid, text) to authenticated;

-- ---------- Tablero de Postventa (administrador) ----------
create or replace function public.reviews_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f date := p_from; t date := p_to; res jsonb;
begin
  perform public.require_role('admin');
  if f is null or t is null or t < f or t - f > 400 then raise exception 'invalid_date'; end if;
  with
  rv as (select r.* from public.reviews r where public.bogota_date(r.created_at) between f and t),
  ans as (select * from rv where rating is not null),
  per_booking as (  -- cada experiencia de una encuesta respondida, con su calificación
    select a.rating, b.id as booking_id, public.booking_plan_label(b.plan_name, b.experience_id) as plan, b.provider_id
      from ans a join public.bookings b on b.id = any(a.booking_ids)
  )
  select jsonb_build_object(
    'from', f, 'to', t,
    'settings', (select to_jsonb(s) - 'singleton' from public.review_settings s where s.singleton),
    'kpis', (select jsonb_build_object(
        'created', count(*),
        'sent', count(*) filter (where sent_at is not null),
        'failed', count(*) filter (where sent_at is null and send_error is not null),
        'opened', count(*) filter (where opened_at is not null),
        'answered', count(*) filter (where rating is not null),
        'avg', round(avg(rating)::numeric, 2),
        'google', count(*) filter (where google_clicked_at is not null),
        'low', count(*) filter (where rating is not null and followup <> 'none')
      ) from rv),
    'distribution', (select jsonb_object_agg(n::text, coalesce((select count(*) from ans where rating = n), 0)) from generate_series(1, 5) n),
    'by_plan', coalesce((select jsonb_agg(x order by (x ->> 'answers')::int desc, x ->> 'plan') from (
        select jsonb_build_object('plan', plan, 'answers', count(*), 'avg', round(avg(rating)::numeric, 2)) as x
          from per_booking group by plan) z), '[]'::jsonb),
    'by_provider', coalesce((select jsonb_agg(x order by (x ->> 'answers')::int desc, x ->> 'provider') from (
        select jsonb_build_object('provider', coalesce(p.name, 'Sin proveedor'), 'answers', count(*), 'avg', round(avg(pb.rating)::numeric, 2)) as x
          from per_booking pb left join public.providers p on p.id = pb.provider_id group by p.name) z), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'plans', plans, 'rating', rating, 'comment', comment,
                                  'answered_at', answered_at, 'visit_date', visit_date) order by answered_at desc)
                            from (select * from ans where comment is not null order by answered_at desc limit 50) c), '[]'::jsonb),
    -- Por atender: TODAS las bajas sin resolver, sin importar el periodo.
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'phone', r.phone, 'plans', r.plans, 'rating', r.rating,
                                  'comment', r.comment, 'answered_at', r.answered_at, 'visit_date', r.visit_date, 'advisor', st.full_name)
                                  order by r.answered_at)
                           from public.reviews r left join public.staff st on st.user_id = r.advisor_id where r.followup = 'pending'), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.reviews_summary(date, date) from public, anon;
grant execute on function public.reviews_summary(date, date) to authenticated;
