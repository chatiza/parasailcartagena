-- ============================================================================================================
-- Cotizaciones para quien solo deja su USUARIO de WhatsApp (escribe sin mostrar su número).
--
--  · quotes.wa_username: el usuario de WhatsApp del cliente (sin la @). Una cotización necesita el celular O el usuario.
--  · quotes.wa_handle_id: el chat de Superchat de ese usuario (`ch_…`), por donde se le envía la cotización (los 4 mensajes, el PDF de una
--    vendida y la plantilla de reactivación). Viene del potencial («Vender → Cotizar»); si no vino, save_quote lo busca en el potencial
--    con ese mismo usuario.
--  · save_quote acepta `wa_username` y `wa_handle_id`; sin celular exige el usuario (`contact_required`).
--  · claim_hot_quotes, claim_quote_expiry_reminders y crm_today devuelven también el usuario (y el chat, para el recordatorio).
--
-- SOLO AGREGA dos columnas (y su restricción para filas nuevas) y reemplaza esas cuatro funciones con la misma firma. Es idempotente.
-- ============================================================================================================

alter table public.quotes add column if not exists wa_username text;
alter table public.quotes add column if not exists wa_handle_id text;
do $$ begin
  alter table public.quotes add constraint quotes_wa_username_chk check (wa_username is null or (char_length(wa_username) between 1 and 100 and wa_username !~ '\s'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.quotes add constraint quotes_wa_handle_chk check (wa_handle_id is null or wa_handle_id ~ '^ch_[A-Za-z0-9]{1,64}$');
exception when duplicate_object then null; end $$;
-- Celular o usuario de WhatsApp (las cotizaciones de antes siempre tienen celular; se revisa en las nuevas y en las que se editen).
do $$ begin
  alter table public.quotes add constraint quotes_contact_chk check (btrim(phone) <> '' or wa_username is not null) not valid;
exception when duplicate_object then null; end $$;
comment on column public.quotes.wa_username is 'Usuario de WhatsApp del cliente (sin @), para quien escribe sin mostrar su número.';
comment on column public.quotes.wa_handle_id is 'Chat de Superchat (ch_…) de ese usuario: por donde se le envía la cotización si no hay celular.';

-- ---------- Guardar la cotización: celular o usuario de WhatsApp ----------
create or replace function public.save_quote(p_id uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare r text; q public.quotes; rid uuid; today date := public.bogota_date(now());
        ch text; fn text; ln text; ph text; doc text; em text; ho text; msg text; nt text; vu date; dep int; tot int := 0;
        it jsonb; i int := 0; prod public.sale_products; pid uuid; nm text; ds text; dt date; tm text; ad int; chl int; inf int; pp boolean;
        up int; dc int; gross int; rows jsonb := '[]'::jsonb; ft text; un text; hd text;
begin
  r := public.require_role('admin', 'advisor');
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_data'; end if;
  if p_id is not null then
    select * into q from public.quotes where id = p_id for update;
    if not found then raise exception 'not_found'; end if;
    if q.status <> 'open' then raise exception 'quote_closed'; end if;
    if q.online_paid_cop is not null then raise exception 'quote_paid_online'; end if;
  end if;

  ch := coalesce(nullif(p_data->>'channel', ''), 'whatsapp');
  if ch not in ('whatsapp', 'call') then raise exception 'invalid_channel'; end if;
  fn := btrim(coalesce(p_data->>'first_name', ''));
  ln := btrim(coalesce(p_data->>'last_name', ''));
  if length(fn) < 1 or length(fn) > 60 or length(ln) > 60 then raise exception 'invalid_name'; end if;
  ph := regexp_replace(coalesce(p_data->>'phone', ''), '[^0-9+]', '', 'g');
  -- Usuario de WhatsApp: para quien escribe sin mostrar su número (sin la @ del principio). Basta con el celular O con el usuario.
  un := nullif(regexp_replace(btrim(coalesce(p_data->>'wa_username', '')), '^@+', ''), '');
  if un is not null and (char_length(un) > 100 or un ~ '\s') then raise exception 'invalid_wa_username'; end if;
  hd := nullif(btrim(coalesce(p_data->>'wa_handle_id', '')), '');
  if hd is not null and hd !~ '^ch_[A-Za-z0-9]{1,64}$' then raise exception 'invalid_data'; end if;
  if ph = '' then
    if un is null then raise exception 'contact_required'; end if;
  elsif length(regexp_replace(ph, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone';
  end if;
  -- El chat de Superchat de ese usuario (por donde se le envía): el que venga del potencial o, si no, el del potencial con ese usuario.
  if un is null then hd := null;
  elsif hd is null then
    select p.wa_handle_id into hd from public.prospects p
     where p.wa_handle_id is not null and lower(regexp_replace(btrim(coalesce(p.wa_username, '')), '^@+', '')) = lower(un)
     order by p.updated_at desc limit 1;
  end if;
  doc := nullif(upper(regexp_replace(coalesce(p_data->>'document', ''), '[\s.,-]', '', 'g')), '');
  if doc is not null and doc !~ '^[A-Z0-9]{4,20}$' then raise exception 'invalid_document'; end if;
  em := nullif(lower(btrim(coalesce(p_data->>'email', ''))), '');
  if em is not null and (length(em) > 120 or em !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$') then raise exception 'invalid_email'; end if;
  ho := nullif(btrim(coalesce(p_data->>'hotel', '')), '');
  if ho is not null and length(ho) > 120 then raise exception 'hotel_required'; end if;
  msg := nullif(btrim(coalesce(p_data->>'message', '')), '');
  if msg is not null and length(msg) > 1000 then raise exception 'invalid_message'; end if;
  nt := nullif(btrim(coalesce(p_data->>'notes', '')), '');
  if nt is not null and length(nt) > 500 then raise exception 'invalid_notes'; end if;
  if coalesce(p_data->>'valid_until', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_valid_until'; end if;
  vu := (p_data->>'valid_until')::date;
  if vu < today or vu > today + 365 then raise exception 'invalid_valid_until'; end if;

  -- Productos: 1 a 20. Del catálogo (activo) o libres: cualquier nombre, con precio por persona o precio fijo.
  if jsonb_typeof(p_data->'items') <> 'array' or jsonb_array_length(p_data->'items') not between 1 and 20 then raise exception 'quote_items_required'; end if;
  for it in select value from jsonb_array_elements(p_data->'items') loop
    i := i + 1;
    if jsonb_typeof(it) <> 'object' then raise exception 'invalid_item'; end if;
    pid := null; prod := null;
    if coalesce(it->>'product_id', '') <> '' then
      if (it->>'product_id') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'product_not_found'; end if;
      pid := (it->>'product_id')::uuid;
      select * into prod from public.sale_products sp where sp.id = pid;
      -- Un producto desactivado solo se acepta si la cotización ya lo traía (editar una cotización vieja no obliga a cambiarlo).
      if not found or (not prod.active and not exists (select 1 from public.quote_items qi where qi.quote_id = p_id and qi.product_id = pid)) then
        raise exception 'product_not_found';
      end if;
    end if;
    nm := btrim(coalesce(nullif(btrim(coalesce(it->>'name', '')), ''), prod.name, ''));
    if length(nm) < 2 or length(nm) > 120 then raise exception 'plan_required'; end if;
    ds := nullif(btrim(coalesce(it->>'description', '')), '');
    if ds is not null and length(ds) > 500 then raise exception 'invalid_description'; end if;
    dt := null;
    if coalesce(it->>'date', '') <> '' then
      if (it->>'date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_date'; end if;
      dt := (it->>'date')::date;
      if dt < today then raise exception 'past_date'; end if;
    end if;
    -- Foto propia del producto en esta cotización (opcional): solo fotos subidas a nuestro Storage (/fotos/…).
    ft := nullif(btrim(coalesce(it->>'photo_url', '')), '');
    if ft is not null and ft !~ '^/fotos/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(jpg|jpeg)$' then raise exception 'invalid_photo'; end if;
    tm := nullif(btrim(coalesce(it->>'start_time', '')), '');
    if tm is not null and tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
    if coalesce(it->>'adults', '1') !~ '^[0-9]{1,3}$' or coalesce(it->>'children', '0') !~ '^[0-9]{1,3}$' or coalesce(it->>'infants', '0') !~ '^[0-9]{1,3}$' then raise exception 'invalid_pax'; end if;
    ad := coalesce((it->>'adults')::int, 1);
    chl := coalesce((it->>'children')::int, 0);
    inf := coalesce((it->>'infants')::int, 0);
    if ad < 1 or ad + chl > 200 then raise exception 'invalid_pax'; end if;
    if inf > 20 then raise exception 'invalid_infants'; end if;
    pp := coalesce((it->>'per_person')::boolean, true);
    if coalesce(it->>'unit_price_cop', '') !~ '^[0-9]{1,9}$' or coalesce(it->>'discount_cop', '0') !~ '^[0-9]{1,9}$' then raise exception 'invalid_total'; end if;
    up := (it->>'unit_price_cop')::int;
    dc := coalesce((it->>'discount_cop')::int, 0);
    if up > 500000000 then raise exception 'invalid_total'; end if;
    gross := case when pp then up * (ad + chl) else up end;
    if gross > 500000000 then raise exception 'invalid_total'; end if;
    if dc > 0 and dc >= gross then raise exception 'invalid_discount'; end if;
    tot := tot + gross - dc;
    rows := rows || jsonb_build_object('position', i, 'product_id', pid, 'experience_id', prod.experience_id, 'name', nm, 'description', ds,
      'date', dt, 'start_time', tm, 'adults', ad, 'children', chl, 'infants', inf, 'per_person', pp, 'unit_price_cop', up, 'discount_cop', dc, 'total_cop', gross - dc, 'photo_url', ft);
  end loop;
  if tot <= 0 or tot > 500000000 then raise exception 'invalid_total'; end if;

  -- Lo que el cliente paga para confirmar (el link de Bold): por defecto, el total.
  if coalesce(p_data->>'deposit_cop', '') = '' then dep := tot;
  elsif (p_data->>'deposit_cop') !~ '^[0-9]{1,9}$' then raise exception 'invalid_amount';
  else dep := (p_data->>'deposit_cop')::int;
  end if;
  if dep < 1 or dep > tot then raise exception 'invalid_deposit'; end if;

  if p_id is null then
    insert into public.quotes (channel, first_name, last_name, phone, wa_username, wa_handle_id, document, email, hotel, message, notes, valid_until, total_cop, deposit_cop, created_by)
    values (ch, fn, ln, ph, un, hd, doc, em, ho, msg, nt, vu, tot, dep, auth.uid()) returning id into rid;
  else
    update public.quotes set channel = ch, first_name = fn, last_name = ln, phone = ph, wa_username = un, wa_handle_id = hd, document = doc, email = em, hotel = ho, message = msg,
      notes = nt, valid_until = vu, total_cop = tot, deposit_cop = dep,
      -- Si cambió el valor a pagar, el link de Bold anterior ya no sirve: se crea uno nuevo cuando el cliente pulse «Pagar».
      bold_link_id = case when dep = q.deposit_cop then bold_link_id end,
      bold_link_url = case when dep = q.deposit_cop then bold_link_url end,
      bold_link_amount = case when dep = q.deposit_cop then bold_link_amount end,
      bold_link_at = case when dep = q.deposit_cop then bold_link_at end
    where id = p_id;
    rid := p_id;
    delete from public.quote_items where quote_id = rid;
  end if;
  insert into public.quote_items (quote_id, position, product_id, experience_id, name, description, date, start_time, adults, children, infants,
                                  per_person, unit_price_cop, discount_cop, total_cop, photo_url)
  select rid, (x->>'position')::int, nullif(x->>'product_id', '')::uuid, nullif(x->>'experience_id', ''), x->>'name', nullif(x->>'description', ''),
         nullif(x->>'date', '')::date, nullif(x->>'start_time', ''), (x->>'adults')::int, (x->>'children')::int, (x->>'infants')::int,
         (x->>'per_person')::boolean, (x->>'unit_price_cop')::int, (x->>'discount_cop')::int, (x->>'total_cop')::int, nullif(x->>'photo_url', '')
  from jsonb_array_elements(rows) x;
  return rid;
end $$;
revoke all on function public.save_quote(uuid, jsonb) from public, anon;
grant execute on function public.save_quote(uuid, jsonb) to authenticated, service_role;

-- ---------- Avisos y «Hoy»: también con el usuario ----------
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
    returning q.id, q.number, q.slug, q.first_name, q.last_name, q.phone, q.wa_username, q.total_cop, q.valid_until, q.views, q.created_by
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'number', c.number, 'slug', c.slug, 'first_name', c.first_name, 'last_name', c.last_name, 'phone', c.phone, 'wa_username', c.wa_username,
           'total_cop', c.total_cop, 'valid_until', c.valid_until, 'views', c.views, 'created_by', c.created_by,
           'advisor_name', s.full_name, 'advisor_whatsapp', case when s.active then s.whatsapp end, 'items', public.quote_items_brief(c.id))), '[]'::jsonb)
    into res
    from c left join public.staff s on s.user_id = c.created_by;
  return res;
end $$;
revoke all on function public.claim_hot_quotes(int, int) from public, anon, authenticated;
grant execute on function public.claim_hot_quotes(int, int) to service_role;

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
    returning q.id, q.number, q.slug, q.first_name, q.phone, q.wa_username, q.wa_handle_id, q.prospect_id, q.total_cop, q.valid_until, q.created_by
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'number', c.number, 'slug', c.slug, 'first_name', c.first_name, 'phone', c.phone, 'wa_username', c.wa_username,
           'wa_handle_id', coalesce(c.wa_handle_id, (select p.wa_handle_id from public.prospects p where p.id = c.prospect_id)), 'total_cop', c.total_cop,
           'valid_until', c.valid_until, 'today', today, 'created_by', c.created_by, 'items', public.quote_items_brief(c.id))), '[]'::jsonb)
    into res
    from c;
  return res;
end $$;
revoke all on function public.claim_quote_expiry_reminders() from public, anon, authenticated;
grant execute on function public.claim_quote_expiry_reminders() to service_role;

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
             'id', pq.id, 'number', pq.number, 'first_name', pq.first_name, 'last_name', pq.last_name, 'phone', pq.phone, 'wa_username', pq.wa_username,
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
