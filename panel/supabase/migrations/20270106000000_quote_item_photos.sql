-- ============================================================================================================
-- Cotizaciones: foto propia de cada producto (fase 2 de las fotos)
--
-- Hasta ahora solo los productos del catálogo tenían foto (sale_products.photo_url). Ahora cada producto de una cotización puede llevar
-- SU PROPIA foto, que el asesor sube al cotizar:
--   · los productos LIBRES (hotel, traslado, paquete…) por fin pueden mostrar foto;
--   · un producto del catálogo puede usar otra foto solo en esa cotización (p. ej. la habitación exacta); si no, usa la del catálogo.
--
--   · quote_items.photo_url: la foto propia (null = la del catálogo, o ninguna si es libre). Solo fotos subidas a nuestro Storage
--     (/fotos/<archivo>.jpg): el servidor que arma el PDF nunca descarga de otros sitios.
--   · save_quote: cada producto acepta `photo_url` (todo lo demás, igual que antes).
--   · quote_by_token: `photo` = la foto propia o, si no tiene, la del catálogo.
--
-- Idempotente y en una transacción. No cambia cotizaciones, ventas ni precios existentes.
-- ============================================================================================================
begin;

alter table public.quote_items add column if not exists photo_url text;
alter table public.quote_items drop constraint if exists quote_items_photo_url_check;
alter table public.quote_items add constraint quote_items_photo_url_check
  check (photo_url is null or photo_url ~ '^/fotos/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(jpg|jpeg)$');

-- ---------- Crear / editar: igual que antes + la foto propia de cada producto ----------
create or replace function public.save_quote(p_id uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare r text; q public.quotes; rid uuid; today date := public.bogota_date(now());
        ch text; fn text; ln text; ph text; doc text; em text; ho text; msg text; nt text; vu date; dep int; tot int := 0;
        it jsonb; i int := 0; prod public.sale_products; pid uuid; nm text; ds text; dt date; tm text; ad int; chl int; inf int; pp boolean;
        up int; dc int; gross int; rows jsonb := '[]'::jsonb; ft text;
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
  if length(regexp_replace(ph, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone'; end if;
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
    insert into public.quotes (channel, first_name, last_name, phone, document, email, hotel, message, notes, valid_until, total_cop, deposit_cop, created_by)
    values (ch, fn, ln, ph, doc, em, ho, msg, nt, vu, tot, dep, auth.uid()) returning id into rid;
  else
    update public.quotes set channel = ch, first_name = fn, last_name = ln, phone = ph, document = doc, email = em, hotel = ho, message = msg,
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

-- ---------- Lo que ve el cliente: la foto propia o, si no tiene, la del catálogo ----------
create or replace function public.quote_by_token(p_token text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; today date := public.bogota_date(now()); seller text; k text := coalesce(p_token, '');
begin
  if upper(k) ~ '^[2-9A-HJ-NP-Z]{10}$' then
    select * into q from public.quotes where slug = upper(k);
  elsif k ~ '^[0-9a-f]{64}$' then
    select * into q from public.quotes where token = k;
  else
    return null;
  end if;
  if not found then return null; end if;
  if p_track and q.status = 'open' then
    update public.quotes set views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now() where id = q.id;
  end if;
  select full_name into seller from public.staff where user_id = q.created_by;
  return jsonb_build_object(
    'id', q.id, 'slug', q.slug, 'code', public.quote_code(q.number), 'created_at', q.created_at, 'valid_until', q.valid_until,
    'state', case when q.status = 'sold' then 'sold' when q.status = 'cancelled' then 'cancelled'
                  when q.online_paid_cop is not null then 'paid' when q.valid_until < today then 'expired' else 'open' end,
    'first_name', q.first_name, 'last_name', q.last_name, 'hotel', q.hotel, 'message', q.message,
    'total_cop', q.total_cop, 'deposit_cop', q.deposit_cop, 'paid_cop', coalesce(q.online_paid_cop, 0), 'seller', seller,
    'bold_link_id', q.bold_link_id, 'bold_link_url', q.bold_link_url, 'bold_link_amount', q.bold_link_amount, 'bold_link_at', q.bold_link_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'description', i.description, 'date', i.date, 'start_time', i.start_time,
              'adults', i.adults, 'children', i.children, 'infants', i.infants, 'per_person', i.per_person, 'unit_price_cop', i.unit_price_cop,
              'discount_cop', i.discount_cop, 'total_cop', i.total_cop, 'photo', coalesce(i.photo_url, sp.photo_url)) order by i.position)
              from public.quote_items i left join public.sale_products sp on sp.id = i.product_id where i.quote_id = q.id), '[]'::jsonb)
  );
end $$;

revoke all on function public.save_quote(uuid, jsonb) from public, anon;
grant execute on function public.save_quote(uuid, jsonb) to authenticated, service_role;
revoke all on function public.quote_by_token(text, boolean) from public, anon, authenticated;
grant execute on function public.quote_by_token(text, boolean) to service_role;

commit;
