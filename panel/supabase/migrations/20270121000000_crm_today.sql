-- ============================================================================================================
-- CRM · Paso 5: «Hoy» — seguimiento con dueño, para que ningún cliente se enfríe.
--
--  · Dueño del potencial (prospects.owner_id): el PRIMERO del equipo (administrador o asesor) que lo atiende queda a cargo. Atender es
--    registrar un seguimiento («Escribí»), enviarle una plantilla, programar el recordatorio o cambiar la fecha del recontacto, cotizarle
--    desde el potencial, venderle o cerrarlo. Lo que llega de Superchat (sin sesión de nadie) nunca asigna dueño. Editar solo los datos de
--    la ficha (nombre, celular…) tampoco.
--      take_prospect(p_id)              «Tomar» un potencial sin dueño (administrador y asesores).
--      assign_prospect(p_id, p_owner)   El administrador lo reasigna o lo deja «por tomar» (p_owner null).
--      crm_team()                       Nombres del equipo comercial, para mostrar el dueño (el asesor no puede leer `staff`).
--  · WhatsApp de cada persona del equipo (staff.whatsapp): ahí le llega el aviso «abrió tu cotización». set_staff_whatsapp(p_user, p_phone):
--    el administrador cambia el de cualquiera; el asesor, solo el suyo. admin_list_staff lo incluye.
--  · Cotizaciones:
--      hot_alerted_at          cuándo se avisó al asesor que el cliente la abrió (uno por visita nueva; otro si vuelve a abrirla un día después).
--      remind_expiry           el asesor activa en la cotización «recordarle al cliente un día antes de que venza» (apagado por defecto).
--      expiry_reminded_at      cuándo salió ese recordatorio (una sola vez; se vuelve a programar si cambia la fecha de vencimiento).
--      set_quote_expiry_reminder(p_id, p_on)   administrador o el asesor que la hizo.
--      claim_hot_quotes / claim_quote_expiry_reminders   SOLO el servidor (tarea cada 5 minutos): reclaman de forma atómica lo que toca
--                                                         avisar, así dos ejecuciones nunca mandan el mismo mensaje.
--  · whatsapp_template_settings.quote_expiry_template_id: la plantilla del recordatorio de vencimiento (vacía = la de reactivación).
--  · crm_today(p_user): la lista «Hoy» del asesor (o de todo el equipo, para el administrador), ordenada por urgencia.
--  · crm_funnel: por asesor agrega potenciales abiertos a su cargo y atrasados; arriba, los abiertos «por tomar».
--
-- SOLO AGREGA columnas, funciones y disparadores (reemplaza admin_list_staff, crm_funnel y el disparador de auditoría de potenciales con la
-- misma firma). Llena el dueño de los potenciales que ya alguien atendió. Es idempotente.
-- ============================================================================================================

-- ---------- Dueño del potencial ----------
alter table public.prospects add column if not exists owner_id uuid;
alter table public.prospects add column if not exists owner_at timestamptz;
do $$ begin
  alter table public.prospects add constraint prospects_owner_fk foreign key (owner_id) references public.staff (user_id) on delete set null;
exception when duplicate_object then null; end $$;
comment on column public.prospects.owner_id is 'Asesor a cargo: el primero del equipo que lo atendió (o a quien el administrador se lo asignó). Null = «por tomar».';
comment on column public.prospects.owner_at is 'Desde cuándo lo tiene su dueño actual.';
create index if not exists prospects_owner_idx on public.prospects (owner_id, followup_date) where status = 'open';

-- Los que ya alguien atendió quedan con su dueño: quien registró el último contacto; si no, quien le hizo la primera cotización; si no,
-- quien registró la venta. Solo personas del equipo comercial que sigan existiendo.
update public.prospects p
   set owner_id = p.last_contact_by, owner_at = coalesce(p.last_contact_at, now())
 where p.owner_id is null and p.last_contact_by is not null
   and exists (select 1 from public.staff s where s.user_id = p.last_contact_by and s.role in ('admin', 'advisor'));
update public.prospects p
   set owner_id = q.created_by, owner_at = q.created_at
  from (select distinct on (prospect_id) prospect_id, created_by, created_at
          from public.quotes where prospect_id is not null and created_by is not null order by prospect_id, created_at) q
 where p.id = q.prospect_id and p.owner_id is null
   and exists (select 1 from public.staff s where s.user_id = q.created_by and s.role in ('admin', 'advisor'));
update public.prospects p
   set owner_id = b.advisor_id, owner_at = coalesce(p.closed_at, b.created_at)
  from public.bookings b
 where b.id = p.booking_id and p.owner_id is null and b.advisor_id is not null
   and exists (select 1 from public.staff s where s.user_id = b.advisor_id and s.role in ('admin', 'advisor'));

-- El primero que lo atiende se queda con él. Nunca impide la acción: cualquier fallo aquí se ignora.
create or replace function public.prospect_take_owner() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  begin
    uid := auth.uid();
    if uid is not null
       and (new.followups > old.followups or new.followup_date is distinct from old.followup_date or new.auto_remind is distinct from old.auto_remind
            or new.status is distinct from old.status or new.booking_id is distinct from old.booking_id or new.last_template_at is distinct from old.last_template_at)
       and exists (select 1 from public.staff s where s.user_id = uid and s.active and s.role in ('admin', 'advisor')) then
      new.owner_id := uid;
      new.owner_at := now();
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.prospect_take_owner() from public, anon, authenticated;
drop trigger if exists prospects_take_owner on public.prospects;
create trigger prospects_take_owner before update on public.prospects for each row
  when (old.owner_id is null and new.owner_id is null)
  execute function public.prospect_take_owner();

-- Cotizarle desde el potencial también es atenderlo: quien hizo la cotización queda a cargo (si nadie lo tenía).
create or replace function public.quote_prospect_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.prospect_id is not null and new.created_by is not null and (tg_op = 'INSERT' or old.prospect_id is distinct from new.prospect_id) then
      update public.prospects
         set owner_id = new.created_by, owner_at = now()
       where id = new.prospect_id and owner_id is null
         and exists (select 1 from public.staff s where s.user_id = new.created_by and s.active and s.role in ('admin', 'advisor'));
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.quote_prospect_owner() from public, anon, authenticated;
drop trigger if exists quotes_prospect_owner on public.quotes;
create trigger quotes_prospect_owner after insert or update of prospect_id on public.quotes for each row execute function public.quote_prospect_owner();

-- La auditoría registra también los cambios de dueño.
drop trigger if exists audit_prospects on public.prospects;
create trigger audit_prospects after update on public.prospects for each row
  when (old.status is distinct from new.status or old.followup_date is distinct from new.followup_date or old.note is distinct from new.note
        or old.auto_remind is distinct from new.auto_remind or old.holder_name is distinct from new.holder_name
        or old.holder_phone is distinct from new.holder_phone or old.wa_username is distinct from new.wa_username or old.plan is distinct from new.plan
        or old.plan_date is distinct from new.plan_date or old.pax is distinct from new.pax or old.notes is distinct from new.notes
        or old.last_template_at is distinct from new.last_template_at or old.owner_id is distinct from new.owner_id)
  execute function public.audit_row();

-- «Tomar»: un potencial abierto sin dueño pasa a quien lo toma. Si ya es de otro, solo el administrador lo cambia (assign_prospect).
create or replace function public.take_prospect(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cur uuid; st text;
begin
  perform public.require_role('admin', 'advisor');
  select owner_id, status into cur, st from public.prospects where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if st <> 'open' then raise exception 'prospect_closed'; end if;
  if cur = auth.uid() then return; end if;
  if cur is not null then raise exception 'already_owned'; end if;
  update public.prospects set owner_id = auth.uid(), owner_at = now() where id = p_id;
end $$;
revoke all on function public.take_prospect(uuid) from public, anon;
grant execute on function public.take_prospect(uuid) to authenticated;

create or replace function public.assign_prospect(p_id uuid, p_owner uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_owner is not null and not exists (select 1 from public.staff s where s.user_id = p_owner and s.active and s.role in ('admin', 'advisor')) then
    raise exception 'invalid_owner';
  end if;
  update public.prospects
     set owner_id = p_owner, owner_at = case when p_owner is null then null else now() end
   where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.assign_prospect(uuid, uuid) from public, anon;
grant execute on function public.assign_prospect(uuid, uuid) to authenticated;

create or replace function public.crm_team() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.user_id, 'name', s.full_name, 'role', s.role) order by s.full_name)
                     from public.staff s where s.active and s.role in ('admin', 'advisor')), '[]'::jsonb);
end $$;
revoke all on function public.crm_team() from public, anon;
grant execute on function public.crm_team() to authenticated;

-- ---------- WhatsApp de cada persona del equipo ----------
alter table public.staff add column if not exists whatsapp text;
do $$ begin
  alter table public.staff add constraint staff_whatsapp_chk check (whatsapp is null or whatsapp ~ '^\+[1-9][0-9]{7,14}$');
exception when duplicate_object then null; end $$;
comment on column public.staff.whatsapp is 'WhatsApp de la persona (E.164): le llega el aviso «el cliente abrió tu cotización».';

create or replace function public.set_staff_whatsapp(p_user uuid, p_phone text) returns text
language plpgsql security definer set search_path = public as $$
declare r text; v text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  r := public.require_role('admin', 'advisor');
  if r <> 'admin' and p_user is distinct from auth.uid() then raise exception 'forbidden'; end if;
  if v is not null then
    v := public.e164_phone(v);
    if v is null then raise exception 'invalid_phone'; end if;
  end if;
  update public.staff set whatsapp = v where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
  return v;
end $$;
revoke all on function public.set_staff_whatsapp(uuid, text) from public, anon;
grant execute on function public.set_staff_whatsapp(uuid, text) to authenticated;

-- La lista de Usuarios muestra el WhatsApp (misma firma y mismos campos de antes, más `whatsapp`).
create or replace function public.admin_list_staff() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(json_build_object('user_id', s.user_id, 'email', u.email, 'role', s.role, 'full_name', s.full_name,
            'provider_id', s.provider_id, 'provider_name', p.name, 'active', s.active, 'created_at', s.created_at, 'whatsapp', s.whatsapp) order by s.created_at), '[]')
            from public.staff s join auth.users u on u.id = s.user_id left join public.providers p on p.id = s.provider_id);
end $$;

-- ---------- Cotizaciones: aviso al asesor y recordatorio de vencimiento ----------
alter table public.quotes add column if not exists hot_alerted_at timestamptz;
alter table public.quotes add column if not exists remind_expiry boolean not null default false;
alter table public.quotes add column if not exists expiry_reminded_at timestamptz;
comment on column public.quotes.hot_alerted_at is 'Cuándo se avisó al asesor por WhatsApp que el cliente abrió la cotización.';
comment on column public.quotes.remind_expiry is 'true = un día antes de vencer (si no ha pagado) se le envía al cliente un recordatorio por WhatsApp.';
comment on column public.quotes.expiry_reminded_at is 'Cuándo salió ese recordatorio; se borra si cambia la fecha de vencimiento.';
create index if not exists quotes_hot_idx on public.quotes (last_viewed_at) where status = 'open';
create index if not exists quotes_expiry_remind_idx on public.quotes (valid_until) where status = 'open' and remind_expiry and expiry_reminded_at is null;

-- Cambiar la fecha de vencimiento vuelve a programar el recordatorio.
create or replace function public.quote_expiry_reset() returns trigger language plpgsql as $$
begin
  if new.valid_until is distinct from old.valid_until then new.expiry_reminded_at := null; end if;
  return new;
end $$;
drop trigger if exists quotes_expiry_reset on public.quotes;
create trigger quotes_expiry_reset before update of valid_until on public.quotes for each row execute function public.quote_expiry_reset();

create or replace function public.set_quote_expiry_reminder(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r text; q public.quotes;
begin
  r := public.require_role('admin', 'advisor');
  if p_on is null then raise exception 'invalid_data'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if r <> 'admin' and q.created_by is distinct from auth.uid() then raise exception 'forbidden'; end if;
  if p_on and q.status <> 'open' then raise exception 'quote_closed'; end if;
  update public.quotes set remind_expiry = p_on where id = p_id;
end $$;
revoke all on function public.set_quote_expiry_reminder(uuid, boolean) from public, anon;
grant execute on function public.set_quote_expiry_reminder(uuid, boolean) to authenticated;

-- Productos de la cotización, lo justo para el mensaje («Parasail para el dom 15 nov · 2 personas»).
create or replace function public.quote_items_brief(p_quote uuid) returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'date', i.date, 'adults', i.adults, 'children', i.children, 'experience_id', i.experience_id)
                            order by i.position), '[]'::jsonb)
    from public.quote_items i where i.quote_id = p_quote
$$;
revoke all on function public.quote_items_brief(uuid) from public, anon;

-- El cliente acaba de abrir su cotización (en los últimos p_window_minutes) y no ha pagado: se reclama para avisar al asesor. Uno por visita
-- nueva; si la vuelve a abrir, otro aviso solo cuando pasaron p_gap_hours desde el anterior. SOLO el servidor.
create or replace function public.claim_hot_quotes(p_window_minutes int default 30, p_gap_hours int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  with c as (
    update public.quotes q
       set hot_alerted_at = now()
     where q.status = 'open' and q.online_paid_cop is null and q.valid_until >= public.bogota_date(now())
       and q.last_viewed_at >= now() - make_interval(mins => greatest(1, coalesce(p_window_minutes, 30)))
       and (q.hot_alerted_at is null
            or (q.hot_alerted_at < now() - make_interval(hours => greatest(1, coalesce(p_gap_hours, 20))) and q.last_viewed_at > q.hot_alerted_at))
    returning q.id, q.number, q.slug, q.first_name, q.last_name, q.phone, q.total_cop, q.valid_until, q.views, q.created_by
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'number', c.number, 'slug', c.slug, 'first_name', c.first_name, 'last_name', c.last_name, 'phone', c.phone,
           'total_cop', c.total_cop, 'valid_until', c.valid_until, 'views', c.views, 'created_by', c.created_by,
           'advisor_name', s.full_name, 'advisor_whatsapp', case when s.active then s.whatsapp end, 'items', public.quote_items_brief(c.id))), '[]'::jsonb)
    into res
    from c left join public.staff s on s.user_id = c.created_by;
  return res;
end $$;
revoke all on function public.claim_hot_quotes(int, int) from public, anon, authenticated;
grant execute on function public.claim_hot_quotes(int, int) to service_role;

-- Cotizaciones con «recordarle» activado que vencen hoy o mañana y siguen sin pagar: se reclaman para enviar el recordatorio, una sola vez.
-- Quien pidió no recibir mensajes (Campañas → no contactar) queda fuera. SOLO el servidor.
create or replace function public.claim_quote_expiry_reminders() returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb; today date := public.bogota_date(now());
begin
  with c as (
    update public.quotes q
       set expiry_reminded_at = now()
     where q.status = 'open' and q.online_paid_cop is null and q.remind_expiry and q.expiry_reminded_at is null
       and q.valid_until between today and today + 1
       and not exists (select 1 from public.campaign_optouts o where public.phone_key(o.phone) = public.phone_key(q.phone))
    returning q.id, q.number, q.slug, q.first_name, q.phone, q.total_cop, q.valid_until, q.created_by
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'number', c.number, 'slug', c.slug, 'first_name', c.first_name, 'phone', c.phone, 'total_cop', c.total_cop,
           'valid_until', c.valid_until, 'today', today, 'created_by', c.created_by, 'items', public.quote_items_brief(c.id))), '[]'::jsonb)
    into res
    from c;
  return res;
end $$;
revoke all on function public.claim_quote_expiry_reminders() from public, anon, authenticated;
grant execute on function public.claim_quote_expiry_reminders() to service_role;

-- La plantilla del recordatorio de vencimiento se escribe en Comunicación → WhatsApp → Plantillas (vacía = la variable de Vercel).
alter table public.whatsapp_template_settings add column if not exists quote_expiry_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_quote_expiry_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_quote_expiry_ok check (quote_expiry_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

-- ---------- «Hoy»: la lista de trabajo del asesor ----------
-- Asesor: sus cotizaciones y sus potenciales, más lo que es de todos (potenciales por tomar y «Sin pagar» de la web).
-- Administrador: lo de todo el equipo (p_user null) o lo de una persona.
create or replace function public.crm_today(p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r text; who uuid; today date := public.bogota_date(now()); res jsonb;
begin
  r := public.require_role('admin', 'advisor');
  who := case when r = 'admin' then p_user else auth.uid() end;

  with
  pq as (  -- cotizaciones abiertas sin pagar, vigentes, de quien corresponde
    select q.*, s.full_name as owner_name,
           coalesce(q.last_viewed_at >= now() - interval '24 hours', false) as hot
      from public.quotes q left join public.staff s on s.user_id = q.created_by
     where q.status = 'open' and q.online_paid_cop is null and q.valid_until >= today
       and (who is null or q.created_by = who)
  ),
  qj as (
    select pq.*, jsonb_build_object(
             'id', pq.id, 'number', pq.number, 'first_name', pq.first_name, 'last_name', pq.last_name, 'phone', pq.phone,
             'total_cop', pq.total_cop, 'valid_until', pq.valid_until, 'sent_at', pq.sent_at, 'first_viewed_at', pq.first_viewed_at,
             'last_viewed_at', pq.last_viewed_at, 'views', pq.views, 'remind_expiry', pq.remind_expiry, 'expiry_reminded_at', pq.expiry_reminded_at,
             'created_by', pq.created_by, 'owner_name', pq.owner_name, 'prospect_id', pq.prospect_id,
             'items', public.quote_items_brief(pq.id)) as j
      from pq
  ),
  pr as (  -- potenciales abiertos: los suyos para hoy o atrasados, y los que nadie ha tomado
    select p.*, s.full_name as owner_name
      from public.prospects p left join public.staff s on s.user_id = p.owner_id
     where p.status = 'open'
       and ((p.owner_id is not null and p.followup_date <= today and (who is null or p.owner_id = who)) or p.owner_id is null)
  ),
  pj as (
    select pr.*, (to_jsonb(pr) - 'sc_snapshot') || jsonb_build_object('quotes', coalesce((
             select jsonb_agg(jsonb_build_object('id', q.id, 'number', q.number, 'status', q.status, 'created_at', q.created_at, 'sent_at', q.sent_at,
                      'first_viewed_at', q.first_viewed_at, 'views', q.views, 'valid_until', q.valid_until, 'online_paid_cop', q.online_paid_cop))
               from public.quotes q where q.prospect_id = pr.id), '[]'::jsonb)) as j
      from pr
  ),
  ld as (  -- «Sin pagar» de la web de los últimos 3 días, sin contactar y con el plan aún por venir
    select l.* from public.booking_leads l
     where l.status = 'open' and l.created_at >= now() - interval '3 days' and (l.activity_date is null or l.activity_date >= today)
  ),
  hot as (select j from qj where hot order by last_viewed_at desc limit 50),
  expiring as (select j from qj where not hot and valid_until <= today + 1 order by valid_until, created_at limit 50),
  due as (select j from pj where owner_id is not null order by followup_date, created_at limit 100),
  fresh as (select j from pj where owner_id is null order by created_at desc limit 50),
  leads as (select jsonb_build_object('id', id, 'created_at', created_at, 'holder_name', holder_name, 'holder_phone', holder_phone,
                                      'summary', summary, 'total_cop', total_cop, 'activity_date', activity_date) as j
              from ld order by created_at desc limit 50)
  select jsonb_build_object(
    'user', who,
    'today', today,
    'whatsapp', (select s.whatsapp from public.staff s where s.user_id = auth.uid()),
    'hot', coalesce((select jsonb_agg(j) from hot), '[]'::jsonb),
    'expiring', coalesce((select jsonb_agg(j) from expiring), '[]'::jsonb),
    'due', coalesce((select jsonb_agg(j) from due), '[]'::jsonb),
    'fresh', coalesce((select jsonb_agg(j) from fresh), '[]'::jsonb),
    'leads', coalesce((select jsonb_agg(j) from leads), '[]'::jsonb),
    'counts', jsonb_build_object(
      'hot', (select count(*) from qj where hot),
      'expiring', (select count(*) from qj where not hot and valid_until <= today + 1),
      'due', (select count(*) from pr where owner_id is not null),
      'late', (select count(*) from pr where owner_id is not null and followup_date < today),
      'fresh', (select count(*) from pr where owner_id is null),
      'leads', (select count(*) from ld))
  ) into res;
  res := jsonb_set(res, '{counts,total}', to_jsonb(
    (res #>> '{counts,hot}')::int + (res #>> '{counts,expiring}')::int + (res #>> '{counts,due}')::int + (res #>> '{counts,fresh}')::int + (res #>> '{counts,leads}')::int));
  return res;
end $$;
revoke all on function public.crm_today(uuid) from public, anon;
grant execute on function public.crm_today(uuid) to authenticated;

-- ---------- Embudo: potenciales a cargo y atrasados por asesor ----------
create or replace function public.crm_funnel(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f date := p_from; t date := p_to; res jsonb; today date := public.bogota_date(now());
begin
  perform public.require_role('admin');
  if f is null or t is null or t < f or t - f > 400 then raise exception 'invalid_date'; end if;

  with
  pr as (
    select p.*,
           public.phone_key(p.holder_phone) as k,
           (exists (select 1 from public.quotes q where q.prospect_id = p.id)
            or (public.phone_key(p.holder_phone) is not null and exists (
                  select 1 from public.quotes q where public.phone_key(q.phone) = public.phone_key(p.holder_phone)
                     and q.created_at >= p.created_at - interval '1 day'))) as quoted
      from public.prospects p
     where public.bogota_date(p.created_at) between f and t
  ),
  pr2 as (
    select pr.*, (pr.followups > 0 or pr.last_template_at is not null or pr.reminder_sent_at is not null or pr.quoted or pr.status = 'won') as contacted
      from pr
  ),
  po as (  -- potenciales abiertos HOY (sin importar el periodo): a cargo de quién y si están atrasados
    select p.owner_id, p.followup_date from public.prospects p where p.status = 'open'
  ),
  sales as (
    select b.id, b.advisor_id, (b.total_cop - b.discount_cop) as net, public.phone_key(b.holder_phone) as k, b.created_at
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between f and t
  ),
  qs as (
    select q.* from public.quotes q where public.bogota_date(q.created_at) between f and t
  ),
  leads as (
    select l.*, extract(epoch from (l.contacted_at - l.created_at)) / 60.0 as minutes
      from public.booking_leads l
     where public.bogota_date(l.created_at) between f and t
  ),
  team as (
    select s.user_id as id, s.full_name as name from public.staff s where s.role in ('admin', 'advisor')
    union
    select distinct x.id, coalesce(st.full_name, 'Sin nombre') from (
      select advisor_id as id from sales where advisor_id is not null
      union select created_by from qs where created_by is not null
      union select contacted_by from leads where contacted_by is not null
    ) x left join public.staff st on st.user_id = x.id
  ),
  xs as (
    select c.id, c.created_at from public.campaigns c where c.filters ->> 'auto' = 'cross_sell' and public.bogota_date(c.created_at) between f and t
  ),
  xr as (
    select r.* from public.campaign_recipients r join xs on xs.id = r.campaign_id
  )
  select jsonb_build_object(
    'from', f, 'to', t,
    'prospects', (select jsonb_build_object(
        'created', count(*),
        'contacted', count(*) filter (where contacted),
        'quoted', count(*) filter (where quoted),
        'won', count(*) filter (where status = 'won'),
        'lost', count(*) filter (where status = 'lost'),
        'open', count(*) filter (where status = 'open'),
        'days_to_win', (select percentile_cont(0.5) within group (order by extract(epoch from (closed_at - created_at)) / 86400.0)
                          from pr2 where status = 'won' and closed_at is not null),
        'lost_reasons', coalesce((select jsonb_object_agg(coalesce(lost_reason, 'sin_motivo'), n) from (
                           select lost_reason, count(*) n from pr2 where status = 'lost' group by lost_reason) x), '{}'::jsonb)
      ) from pr2),
    'pending', (select jsonb_build_object(
        'unowned', count(*) filter (where owner_id is null),
        'overdue', count(*) filter (where owner_id is not null and followup_date < today)
      ) from po),
    'quotes', (select jsonb_build_object(
        'created', count(*),
        'sent', count(*) filter (where sent_at is not null),
        'viewed', count(*) filter (where first_viewed_at is not null),
        'sold', count(*) filter (where status = 'sold'),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'expired', count(*) filter (where status = 'open' and online_paid_cop is null and valid_until < today),
        'open', count(*) filter (where status = 'open' and (valid_until >= today or online_paid_cop is not null)),
        'value_cop', coalesce(sum(total_cop), 0),
        'sold_cop', coalesce(sum(total_cop) filter (where status = 'sold'), 0)
      ) from qs),
    'by_advisor', coalesce((select jsonb_agg(a order by (a ->> 'sales_cop')::bigint desc, a ->> 'name') from (
        select jsonb_build_object(
          'advisor_id', tm.id,
          'name', tm.name,
          'sales', (select count(*) from sales s where s.advisor_id = tm.id),
          'sales_cop', (select coalesce(sum(s.net), 0) from sales s where s.advisor_id = tm.id),
          'quotes', (select count(*) from qs where qs.created_by = tm.id),
          'quotes_sent', (select count(*) from qs where qs.created_by = tm.id and qs.sent_at is not null),
          'quotes_sold', (select count(*) from qs where qs.created_by = tm.id and qs.status = 'sold'),
          'quoted_cop', (select coalesce(sum(qs.total_cop), 0) from qs where qs.created_by = tm.id),
          'quotes_sold_cop', (select coalesce(sum(qs.total_cop), 0) from qs where qs.created_by = tm.id and qs.status = 'sold'),
          'prospects_won', (select count(*) from pr2 join public.bookings b on b.id = pr2.booking_id where pr2.status = 'won' and b.advisor_id = tm.id),
          'leads_contacted', (select count(*) from leads where leads.contacted_by = tm.id),
          'response_minutes', (select percentile_cont(0.5) within group (order by leads.minutes) from leads where leads.contacted_by = tm.id and leads.minutes >= 0),
          'open_owned', (select count(*) from po where po.owner_id = tm.id),
          'overdue', (select count(*) from po where po.owner_id = tm.id and po.followup_date < today)
        ) as a
        from team tm
      ) z
      where (a ->> 'sales')::int + (a ->> 'quotes')::int + (a ->> 'prospects_won')::int + (a ->> 'leads_contacted')::int + (a ->> 'open_owned')::int > 0), '[]'::jsonb),
    'web_sales', (select jsonb_build_object('sales', count(*), 'sales_cop', coalesce(sum(net), 0)) from sales where advisor_id is null),
    'leads', (select jsonb_build_object(
        'created', count(*),
        'contacted', count(*) filter (where contacted_at is not null),
        'paid', count(*) filter (where status = 'paid'),
        'response_minutes', percentile_cont(0.5) within group (order by minutes) filter (where minutes >= 0)
      ) from leads),
    'cross_sell', (select jsonb_build_object(
        'campaigns', (select count(*) from xs),
        'sent', count(*) filter (where xr.sent_at is not null),
        'delivered', count(*) filter (where xr.delivered_at is not null),
        'replied', count(*) filter (where xr.replied_at is not null),
        'sales', (select count(distinct b.id) from xr r2 join public.bookings b
                    on public.phone_key(b.holder_phone) = right(regexp_replace(r2.phone, '\D', '', 'g'), 10)
                   and b.created_at >= r2.sent_at and b.created_at < r2.sent_at + interval '30 days'
                   and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
                 where r2.sent_at is not null),
        'sales_cop', (select coalesce(sum(x.net), 0) from (
                        select distinct b.id, (b.total_cop - b.discount_cop) as net from xr r2 join public.bookings b
                          on public.phone_key(b.holder_phone) = right(regexp_replace(r2.phone, '\D', '', 'g'), 10)
                         and b.created_at >= r2.sent_at and b.created_at < r2.sent_at + interval '30 days'
                         and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
                       where r2.sent_at is not null) x)
      ) from xr)
  ) into res;
  return res;
end $$;
revoke all on function public.crm_funnel(date, date) from public, anon;
grant execute on function public.crm_funnel(date, date) to authenticated;
