-- ============================================================================================================
-- Cotizaciones interactivas (Nueva venta → Cotizar)
--
-- El asesor arma una cotización con UNO O VARIOS productos: del catálogo (sale_products) o LIBRES (cualquier otro producto o servicio
-- que se le venda al cliente: hotel, traslado, paquete…), cada uno con su fecha, horario, personas, precio por persona o precio fijo y
-- descuento. El cliente la recibe como enlace en línea (/q/<enlace>) y en PDF. Cuando el cliente PAGA, la cotización se CONVIERTE EN VENTA:
-- se crea una reserva por producto (igual que «Nueva venta»: confirmada, con su abono en el ledger) y todas comparten `group_id`.
--
--   · quotes        Encabezado: cliente, vigencia, total, cuánto paga para confirmar (deposit_cop), enlace privado (token) y estado.
--                   Estados: open (abierta; «vencida» y «vista» se calculan) → sold (convertida en venta) | cancelled (anulada).
--   · quote_items   Productos de la cotización (1 a 20). booking_id = la reserva que creó al venderse.
--   · save_quote(p_id, p_data)                       Crear / editar una cotización abierta (asesor o administrador).
--   · mark_quote_sent(p_id)                           Constancia de que se le envió al cliente (primera vez).
--   · cancel_quote(p_id, p_reason) / reopen_quote(p_id)
--   · convert_quote(p_id, p_amount, p_method, p_received_by, p_sale_date)
--                   «El cliente pagó»: crea las reservas y reparte el abono entre ellas. El abono de un asesor queda por verificar
--                   (igual que en la venta manual); el del administrador, aprobado.
--   · quote_paid_online(p_id, p_amount, p_payment_id)  SOLO el servidor (webhook de Bold): registra el pago en línea y convierte sola la
--                   cotización. Si no se puede convertir (p. ej. ya no hay cupo), el pago queda guardado en la cotización y el asesor la
--                   convierte a mano con ese mismo pago (nunca se pierde un pago).
--   · quote_by_token(p_token, p_track)                SOLO el servidor: lo que ve el cliente en el enlace y en el PDF (sin notas internas).
--
-- No toca tablas existentes salvo lo que ya hacía la venta manual (insertar reservas y abonos). Idempotente y en una transacción.
-- ============================================================================================================
begin;

create sequence if not exists public.quote_number_seq;

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  number int not null unique default nextval('public.quote_number_seq'),
  -- Enlace privado del cliente: 64 caracteres hexadecimales al azar (dos UUID v4). Quien tiene el enlace ve la cotización; nadie lo adivina.
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  status text not null default 'open' check (status in ('open', 'sold', 'cancelled')),
  channel text not null default 'whatsapp' check (channel in ('whatsapp', 'call')),
  first_name text not null check (length(btrim(first_name)) between 1 and 60),
  last_name text not null default '' check (length(last_name) <= 60),
  phone text not null,
  document text,
  email text,
  hotel text check (hotel is null or length(hotel) <= 120),
  message text check (message is null or length(message) <= 1000),
  notes text check (notes is null or length(notes) <= 500),
  valid_until date not null,
  total_cop int not null default 0 check (total_cop >= 0),
  deposit_cop int not null default 0 check (deposit_cop >= 0),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  first_viewed_at timestamptz,
  last_viewed_at timestamptz,
  views int not null default 0,
  sold_at timestamptz,
  sold_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  group_id uuid,
  bold_link_id text,
  bold_link_url text,
  bold_link_amount int,
  bold_link_at timestamptz,
  online_paid_cop int,
  online_payment_id text,
  online_paid_at timestamptz,
  convert_error text
);
comment on table public.quotes is 'Cotizaciones (Nueva venta → Cotizar). Al pagarse se convierten en reservas (una por producto, mismo group_id).';
create index if not exists quotes_created_idx on public.quotes (created_at desc);
create index if not exists quotes_status_idx on public.quotes (status, valid_until);
create index if not exists quotes_phone_idx on public.quotes (phone);

create table if not exists public.quote_items (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes (id) on delete cascade,
  position int not null,
  product_id uuid references public.sale_products (id) on delete set null,
  experience_id text check (experience_id is null or experience_id in ('parasail')),
  name text not null check (length(btrim(name)) between 2 and 120),
  description text check (description is null or length(description) <= 500),
  date date,
  start_time text check (start_time is null or start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  adults int not null default 1 check (adults between 1 and 200),
  children int not null default 0 check (children between 0 and 200),
  infants int not null default 0 check (infants between 0 and 20),
  per_person boolean not null default true,
  unit_price_cop int not null check (unit_price_cop between 0 and 500000000),
  discount_cop int not null default 0 check (discount_cop >= 0),
  total_cop int not null check (total_cop >= 0),
  booking_id uuid references public.bookings (id) on delete set null,
  check (adults + children <= 200)
);
create index if not exists quote_items_quote_idx on public.quote_items (quote_id, position);

-- Lectura: administrador y asesores (igual que las reservas: los asesores ven todo). Escritura: SOLO por las funciones de abajo.
alter table public.quotes enable row level security;
alter table public.quote_items enable row level security;
revoke all on public.quotes, public.quote_items from anon, authenticated;
grant select on public.quotes, public.quote_items to authenticated;
grant all on public.quotes, public.quote_items to service_role;
drop policy if exists quotes_staff_select on public.quotes;
create policy quotes_staff_select on public.quotes for select to authenticated using (public.app_role() in ('admin', 'advisor'));
drop policy if exists quote_items_staff_select on public.quote_items;
create policy quote_items_staff_select on public.quote_items for select to authenticated using (public.app_role() in ('admin', 'advisor'));

drop trigger if exists quotes_touch on public.quotes;
create trigger quotes_touch before update on public.quotes for each row execute function public.touch_updated_at();
drop trigger if exists audit_quotes on public.quotes;
create trigger audit_quotes after insert or update or delete on public.quotes for each row execute function public.audit_row();

-- Código para mostrar: COT-0001.
create or replace function public.quote_code(p_number int) returns text language sql immutable as
$$ select 'COT-' || lpad(p_number::text, 4, '0') $$;

-- ---------- Crear / editar ----------
-- p_data: { channel, first_name, last_name, phone, document, email, hotel, message, notes, valid_until, deposit_cop,
--           items: [{ product_id, name, description, date, start_time, adults, children, infants, per_person, unit_price_cop, discount_cop }] }
create or replace function public.save_quote(p_id uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare r text; q public.quotes; rid uuid; today date := public.bogota_date(now());
        ch text; fn text; ln text; ph text; doc text; em text; ho text; msg text; nt text; vu date; dep int; tot int := 0;
        it jsonb; i int := 0; prod public.sale_products; pid uuid; nm text; ds text; dt date; tm text; ad int; chl int; inf int; pp boolean;
        up int; dc int; gross int; rows jsonb := '[]'::jsonb;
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
      'date', dt, 'start_time', tm, 'adults', ad, 'children', chl, 'infants', inf, 'per_person', pp, 'unit_price_cop', up, 'discount_cop', dc, 'total_cop', gross - dc);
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
                                  per_person, unit_price_cop, discount_cop, total_cop)
  select rid, (x->>'position')::int, nullif(x->>'product_id', '')::uuid, nullif(x->>'experience_id', ''), x->>'name', nullif(x->>'description', ''),
         nullif(x->>'date', '')::date, nullif(x->>'start_time', ''), (x->>'adults')::int, (x->>'children')::int, (x->>'infants')::int,
         (x->>'per_person')::boolean, (x->>'unit_price_cop')::int, (x->>'discount_cop')::int, (x->>'total_cop')::int
  from jsonb_array_elements(rows) x;
  return rid;
end $$;

-- ---------- Enviada / anulada / reabierta ----------
create or replace function public.mark_quote_sent(p_id uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin', 'advisor');
  update public.quotes set sent_at = coalesce(sent_at, now()) where id = p_id and status = 'open';
  if not found and not exists (select 1 from public.quotes where id = p_id) then raise exception 'not_found'; end if;
end $$;

create or replace function public.cancel_quote(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare q public.quotes;
begin
  perform public.require_role('admin', 'advisor');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'open' then raise exception 'quote_closed'; end if;
  -- Ya pagó en línea: no se anula (se convierte en venta y, si hace falta, se reembolsa desde la reserva).
  if q.online_paid_cop is not null then raise exception 'quote_paid_online'; end if;
  update public.quotes set status = 'cancelled', cancelled_at = now(), cancel_reason = left(btrim(p_reason), 300) where id = p_id;
end $$;

create or replace function public.reopen_quote(p_id uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin', 'advisor');
  update public.quotes set status = 'open', cancelled_at = null, cancel_reason = null where id = p_id and status = 'cancelled';
  if not found then
    if not exists (select 1 from public.quotes where id = p_id) then raise exception 'not_found'; end if;
    raise exception 'quote_not_cancelled';
  end if;
end $$;

-- ---------- Convertir en venta (uso interno: lo llaman convert_quote y quote_paid_online) ----------
-- Crea una reserva por producto (como create_manual_sale), reparte el pago entre ellas en proporción a su valor y marca la cotización vendida.
create or replace function public.quote_make_sale(p_id uuid, p_amount int, p_method text, p_received_by text, p_online boolean, p_txn text,
                                                  p_actor uuid, p_verified boolean, p_sale_date date) returns uuid
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; it public.quote_items; today date := public.bogota_date(now()); sold date; made timestamptz; recv text := lower(coalesce(p_received_by, 'us'));
        n int; k int := 0; left_amt int; share int; first_id uuid; bid uuid; prov uuid; holder text; note text;
begin
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'open' then raise exception 'quote_closed'; end if;
  select count(*) into n from public.quote_items where quote_id = p_id;
  if n = 0 then raise exception 'quote_items_required'; end if;
  if exists (select 1 from public.quote_items where quote_id = p_id and date is null) then raise exception 'quote_item_date_required'; end if;
  if p_amount is null or p_amount < 0 or p_amount > q.total_cop then raise exception 'amount_exceeds_balance'; end if;
  if p_amount > 0 and not p_online and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  sold := coalesce(p_sale_date, today);
  if sold > today then raise exception 'future_date'; end if;
  if sold < today and public.period_locked(sold) then raise exception 'period_closed'; end if;
  made := case when sold = today then now() else ((sold::text || ' 12:00:00-05')::timestamptz) end;
  holder := btrim(q.first_name || ' ' || q.last_name);
  left_amt := p_amount;

  for it in select * from public.quote_items where quote_id = p_id order by position loop
    k := k + 1;
    -- Reparto del pago: proporcional al valor de cada producto; el último se lleva el resto (la suma da exacto).
    share := case when k = n then left_amt
                  when q.total_cop > 0 then least(left_amt, floor(p_amount::numeric * it.total_cop / q.total_cop)::int) else 0 end;
    share := least(share, it.total_cop);
    left_amt := left_amt - share;
    note := public.quote_code(q.number) || coalesce(' · ' || it.description, '') || coalesce(' · ' || q.notes, '');
    insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id, adults, children, total_cop, discount_cop, amount_due_cop,
        lang, holder_name, holder_email, holder_phone, holder_document, lodging, source, booking_status, advisor_id, notes,
        sale_channel, plan_name, start_time, product_id, infants, group_id)
    values (made, 'paid', coalesce(it.experience_id, 'otro'), it.date, 'manual', 'manual', it.adults, it.children,
        it.total_cop + it.discount_cop, it.discount_cop, share,
        'es', holder, coalesce(q.email, ''), q.phone, q.document, coalesce(q.hotel, ''), 'manual', 'confirmed', q.created_by, left(note, 500),
        q.channel, it.name, it.start_time, it.product_id, it.infants, case when n > 1 then first_id end)
    returning bookings.id, bookings.provider_id into bid, prov;
    if first_id is null then
      first_id := bid;
      if n > 1 then update public.bookings set group_id = bid where id = bid; end if;
    end if;
    update public.quote_items set booking_id = bid where id = it.id;
    if share > 0 then
      if p_online then
        insert into public.payments (booking_id, kind, status, amount_cop, method, provider_txn_id, occurred_at, verification_result, source, note, received_by)
        values (bid, 'online', 'approved', share, 'bold', p_txn, coalesce(q.online_paid_at, now()), 'webhook_bold_firmado', 'webhook',
                'Pago en línea de la cotización ' || public.quote_code(q.number), 'us');
      else
        if recv = 'provider' and prov is null then raise exception 'provider_required'; end if;
        insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note, received_by)
        values (bid, 'manual', case when p_verified then 'approved' else 'pending_verification' end, share, lower(p_method), made, p_actor,
                case when p_verified then p_actor end, case when p_verified then now() end, case when p_verified then 'manual_aprobado' end, 'staff',
                'Abono de la cotización ' || public.quote_code(q.number), recv);
      end if;
    end if;
  end loop;

  update public.quotes set status = 'sold', sold_at = now(), sold_by = p_actor, group_id = first_id, convert_error = null where id = p_id;
  return first_id;
end $$;

-- «El cliente pagó» (asesor o administrador): convierte la cotización en venta. Si ya pagó en línea, usa ese pago (no se pide otro).
create or replace function public.convert_quote(p_id uuid, p_amount int, p_method text, p_received_by text default 'us', p_sale_date date default null) returns uuid
language plpgsql security definer set search_path = public as
$$
declare r text; q public.quotes;
begin
  r := public.require_role('admin', 'advisor');
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if q.online_paid_cop is not null then
    return public.quote_make_sale(p_id, q.online_paid_cop, 'bold', 'us', true, q.online_payment_id, auth.uid(), true, null);
  end if;
  return public.quote_make_sale(p_id, coalesce(p_amount, 0), p_method, p_received_by, false, null, auth.uid(), r = 'admin', p_sale_date);
end $$;

-- Pago en línea aprobado por Bold (solo el servidor, con la llave de servicio). Idempotente por cotización.
create or replace function public.quote_paid_online(p_id uuid, p_amount int, p_payment_id text) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; first_id uuid; err text;
begin
  select * into q from public.quotes where id = p_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if q.status = 'sold' then return jsonb_build_object('status', 'already_sold', 'booking_id', q.group_id); end if;
  if p_amount is null or p_amount <= 0 then return jsonb_build_object('status', 'invalid_amount'); end if;
  if q.online_paid_cop is null then
    update public.quotes set online_paid_cop = p_amount, online_payment_id = p_payment_id, online_paid_at = now() where id = p_id;
  end if;
  if q.status = 'cancelled' then
    update public.quotes set convert_error = 'quote_cancelled' where id = p_id;
    return jsonb_build_object('status', 'paid_not_converted', 'error', 'quote_cancelled');
  end if;
  begin
    first_id := public.quote_make_sale(p_id, (select online_paid_cop from public.quotes where id = p_id), 'bold', 'us', true,
                                       coalesce((select online_payment_id from public.quotes where id = p_id), p_payment_id), null, true, null);
  exception when others then
    err := left(sqlerrm, 200);
  end;
  if err is not null then
    update public.quotes set convert_error = err where id = p_id;
    return jsonb_build_object('status', 'paid_not_converted', 'error', err);
  end if;
  return jsonb_build_object('status', 'sold', 'booking_id', first_id);
end $$;

-- Lo que ve el cliente (enlace y PDF): sin notas internas, sin quién la creó por su id. p_track = contar la visita.
create or replace function public.quote_by_token(p_token text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; today date := public.bogota_date(now()); seller text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into q from public.quotes where token = p_token;
  if not found then return null; end if;
  if p_track and q.status = 'open' then
    update public.quotes set views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now() where id = q.id;
  end if;
  select full_name into seller from public.staff where user_id = q.created_by;
  return jsonb_build_object(
    'id', q.id, 'code', public.quote_code(q.number), 'created_at', q.created_at, 'valid_until', q.valid_until,
    'state', case when q.status = 'sold' then 'sold' when q.status = 'cancelled' then 'cancelled'
                  when q.online_paid_cop is not null then 'paid' when q.valid_until < today then 'expired' else 'open' end,
    'first_name', q.first_name, 'last_name', q.last_name, 'hotel', q.hotel, 'message', q.message,
    'total_cop', q.total_cop, 'deposit_cop', q.deposit_cop, 'paid_cop', coalesce(q.online_paid_cop, 0), 'seller', seller,
    'bold_link_id', q.bold_link_id, 'bold_link_url', q.bold_link_url, 'bold_link_amount', q.bold_link_amount, 'bold_link_at', q.bold_link_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'description', i.description, 'date', i.date, 'start_time', i.start_time,
              'adults', i.adults, 'children', i.children, 'infants', i.infants, 'per_person', i.per_person, 'unit_price_cop', i.unit_price_cop,
              'discount_cop', i.discount_cop, 'total_cop', i.total_cop) order by i.position) from public.quote_items i where i.quote_id = q.id), '[]'::jsonb)
  );
end $$;

-- ---------- Permisos ----------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('save_quote', 'mark_quote_sent', 'cancel_quote', 'reopen_quote', 'convert_quote', 'quote_make_sale', 'quote_paid_online', 'quote_by_token', 'quote_code')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('save_quote', 'mark_quote_sent', 'cancel_quote', 'reopen_quote', 'convert_quote', 'quote_code') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    elsif f.proname in ('quote_paid_online', 'quote_by_token') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
    -- quote_make_sale: sin permiso para nadie; solo la llaman convert_quote y quote_paid_online (security definer).
  end loop;
end $$;

commit;
