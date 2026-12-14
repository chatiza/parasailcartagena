-- ============================================================================================================
-- Ventas manuales: descuento al registrar la venta; las compras de la web tienen el precio fijo.
--  · create_manual_sale recibe p_discount (se guarda en discount_cop: los reportes lo cuentan como descuento).
--    El abono no puede superar el valor menos el descuento.
--  · admin_update_booking: en una reserva de la web (source = 'web') no se cambia el precio ni el descuento
--    (se pagó en línea); en las ventas manuales sí.
-- ============================================================================================================

drop function if exists public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, text, text);

create or replace function public.create_manual_sale(
  p_channel text, p_first_name text, p_last_name text, p_phone text, p_product uuid, p_plan text, p_date date, p_start_time text,
  p_sale_date date, p_hotel text, p_pax int, p_total int, p_discount int, p_deposit int, p_method text, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare r text; id uuid; exp text; phone text; plan text; hotel text; advisor uuid; admin boolean; prod public.sale_products; today date; sold date; made timestamptz; tm text;
begin
  r := public.require_role('admin', 'advisor');
  admin := r = 'admin';
  today := public.bogota_date(now());
  if p_channel not in ('whatsapp', 'call') then raise exception 'invalid_channel'; end if;
  if length(btrim(coalesce(p_first_name, ''))) < 1 or length(btrim(coalesce(p_last_name, ''))) < 1
     or length(btrim(p_first_name)) > 60 or length(btrim(p_last_name)) > 60 then raise exception 'invalid_name'; end if;
  phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(regexp_replace(phone, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone'; end if;
  if p_date is null then raise exception 'invalid_date'; end if;
  if p_product is not null then
    select * into prod from public.sale_products sp where sp.id = p_product and sp.active;
    if not found then raise exception 'product_not_found'; end if;
    plan := prod.name;
    exp := coalesce(prod.experience_id, 'otro');
  else
    plan := btrim(coalesce(p_plan, ''));
    if length(plan) < 2 or length(plan) > 120 then raise exception 'plan_required'; end if;
    exp := case lower(plan) when 'parasail' then 'parasail' else 'otro' end;
  end if;
  tm := nullif(btrim(coalesce(p_start_time, '')), '');
  if tm is not null and tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  sold := coalesce(p_sale_date, today);
  if sold > today then raise exception 'future_date'; end if;
  if sold < today and public.period_locked(sold) then raise exception 'period_closed'; end if;
  made := case when sold = today then now() else ((sold::text || ' 12:00:00-05')::timestamptz) end;
  hotel := nullif(btrim(coalesce(p_hotel, '')), '');
  if hotel is not null and length(hotel) > 120 then raise exception 'hotel_required'; end if;
  if p_pax is null or p_pax not between 1 and 200 then raise exception 'invalid_pax'; end if;
  if p_total is null or p_total <= 0 or p_total > 500000000 then raise exception 'invalid_total'; end if;
  if p_discount is null or p_discount < 0 or p_discount >= p_total then raise exception 'invalid_discount'; end if;
  if p_deposit is null or p_deposit < 0 then raise exception 'invalid_amount'; end if;
  if p_deposit > p_total - p_discount then raise exception 'amount_exceeds_balance'; end if;
  if p_deposit > 0 and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  select user_id into advisor from public.staff where user_id = auth.uid();
  insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id, adults, children, total_cop, discount_cop, amount_due_cop,
      lang, holder_name, holder_email, holder_phone, lodging, source, booking_status, advisor_id, notes,
      sale_channel, plan_name, start_time, product_id)
  values (made, 'paid', exp, p_date, 'manual', 'manual', p_pax, 0, p_total, p_discount, p_deposit,
      'es', btrim(p_first_name) || ' ' || btrim(p_last_name), '', phone, coalesce(hotel, ''), 'manual', 'confirmed', advisor,
      nullif(btrim(coalesce(p_notes, '')), ''), p_channel, plan, tm, p_product)
  returning bookings.id into id;
  if p_deposit > 0 then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note)
    values (id, 'manual', case when admin then 'approved' else 'pending_verification' end, p_deposit, lower(p_method), made, auth.uid(),
            case when admin then auth.uid() end, case when admin then now() end, case when admin then 'manual_aprobado' end, 'staff', 'Abono de la venta manual');
  end if;
  return id;
end $$;

create or replace function public.admin_update_booking(p_id uuid, p_patch jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare allowed text[] := array['provider_id', 'advisor_id', 'discount_cop', 'total_cop', 'notes', 'date', 'holder_name', 'holder_phone', 'holder_email', 'lodging', 'experience_id'];
        k text; b public.bookings;
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'field_not_allowed: %', k; end if;
  end loop;
  if p_patch ? 'experience_id' and (p_patch->>'experience_id') not in ('parasail') then raise exception 'invalid_experience'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  -- El precio de lo que se compró en línea (Bold) es fijo: ni precio ni descuento se editan. Las ventas manuales (WhatsApp / llamada) sí.
  if b.source = 'web' and (p_patch ? 'total_cop' or p_patch ? 'discount_cop') then raise exception 'web_price_locked'; end if;
  perform public.set_reason(p_reason);
  update public.bookings set
    provider_id = case when p_patch ? 'provider_id' then nullif(p_patch->>'provider_id', '')::uuid else provider_id end,
    advisor_id = case when p_patch ? 'advisor_id' then nullif(p_patch->>'advisor_id', '')::uuid else advisor_id end,
    discount_cop = case when p_patch ? 'discount_cop' then (p_patch->>'discount_cop')::int else discount_cop end,
    total_cop = case when p_patch ? 'total_cop' then (p_patch->>'total_cop')::int else total_cop end,
    notes = case when p_patch ? 'notes' then nullif(btrim(p_patch->>'notes'), '') else notes end,
    date = case when p_patch ? 'date' then (p_patch->>'date')::date else date end,
    holder_name = case when p_patch ? 'holder_name' then btrim(p_patch->>'holder_name') else holder_name end,
    holder_phone = case when p_patch ? 'holder_phone' then btrim(p_patch->>'holder_phone') else holder_phone end,
    holder_email = case when p_patch ? 'holder_email' then btrim(p_patch->>'holder_email') else holder_email end,
    lodging = case when p_patch ? 'lodging' then btrim(p_patch->>'lodging') else lodging end,
    experience_id = case when p_patch ? 'experience_id' then p_patch->>'experience_id' else experience_id end
  where id = p_id;
  if p_patch ? 'date' and (p_patch->>'date')::date is distinct from b.date then
    insert into public.booking_changes (booking_id, kind, reason, reported_by, reported_role, original_date, new_date, approval_status, decided_by, decided_at, applied_at, admin_comment)
    values (p_id, 'admin_reschedule', p_reason, auth.uid(), 'admin', b.date, (p_patch->>'date')::date, 'approved', auth.uid(), now(), now(), 'Cambio directo del administrador');
  end if;
end $$;

revoke all on function public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, int, text, text) from public, anon;
grant execute on function public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, int, text, text) to authenticated;
