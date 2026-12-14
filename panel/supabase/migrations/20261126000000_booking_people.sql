-- ============================================================================================================
-- Adultos y niños: control del número de personas en la venta manual y edición por el administrador
--
-- Hasta ahora:
--   · La venta por WhatsApp / llamada guardaba solo «personas» (todas como adultos, children = 0).
--   · El administrador no podía cambiar el número de personas de una reserva si el cliente pedía una modificación.
--
-- Esta migración:
--   · create_manual_sale recibe p_adults y p_children (al FINAL, con valor por defecto). p_pax se mantiene y debe cuadrar:
--     adultos + niños = p_pax. Si un panel anterior no manda p_adults, todas las personas cuentan como adultos (comportamiento de antes),
--     así que se puede aplicar la migración antes o después de publicar el panel nuevo.
--   · admin_update_booking acepta `adults` y `children`:
--       - al menos 1 adulto, niños ≥ 0 y hasta 200 personas en total (si no: invalid_pax);
--       - no en una reserva cancelada (booking_cancelled);
--       - el precio de una compra de la web sigue siendo fijo, SALVO el precio total cuando el cambio trae un número de personas
--         distinto (si se agrega o quita a alguien, el valor tiene que poder ajustarse; el descuento sigue bloqueado);
--       - si la comisión ya está en una liquidación o el mes está cerrado, los disparadores existentes lo impiden (commission_locked /
--         period_closed); si el proveedor tiene valor «por pasajero» y la comisión sigue pendiente, se recalcula sola.
--       - queda en la auditoría (Historial de modificaciones) con el valor anterior y el nuevo, y el motivo.
--
-- NO cambia datos existentes: reemplaza dos funciones. Es idempotente (se puede aplicar dos veces) y va en una transacción:
-- si algo falla, no se aplica nada.
-- ============================================================================================================
begin;

-- La firma de create_manual_sale cambia (dos parámetros nuevos al final): se borra la anterior para que la API no encuentre dos funciones con el mismo nombre.
drop function if exists public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, int, text, text, text);

create or replace function public.create_manual_sale(
  p_channel text, p_first_name text, p_last_name text, p_phone text, p_product uuid, p_plan text, p_date date, p_start_time text,
  p_sale_date date, p_hotel text, p_pax int, p_total int, p_discount int, p_deposit int, p_method text, p_notes text default null, p_received_by text default 'us',
  p_adults int default null, p_children int default 0)
returns uuid language plpgsql security definer set search_path = public as
$$
declare r text; id uuid; exp text; phone text; plan text; hotel text; advisor uuid; admin boolean; prod public.sale_products; recv text := lower(coalesce(p_received_by, 'us')); prov uuid; today date; sold date; made timestamptz; tm text;
        chl int := coalesce(p_children, 0); adl int;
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
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  -- Personas: p_pax es el total; sin p_adults (panel anterior) todos cuentan como adultos. Al menos 1 adulto y adultos + niños = p_pax.
  if p_pax is null or p_pax not between 1 and 200 then raise exception 'invalid_pax'; end if;
  adl := coalesce(p_adults, p_pax - chl);
  if adl < 1 or chl < 0 or adl + chl <> p_pax then raise exception 'invalid_pax'; end if;
  if p_total is null or p_total <= 0 or p_total > 500000000 then raise exception 'invalid_total'; end if;
  if p_discount is null or p_discount < 0 or p_discount >= p_total then raise exception 'invalid_discount'; end if;
  if p_deposit is null or p_deposit < 0 then raise exception 'invalid_amount'; end if;
  if p_deposit > p_total - p_discount then raise exception 'amount_exceeds_balance'; end if;
  if p_deposit > 0 and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  select user_id into advisor from public.staff where user_id = auth.uid();
  insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id, adults, children, total_cop, discount_cop, amount_due_cop,
      lang, holder_name, holder_email, holder_phone, lodging, source, booking_status, advisor_id, notes,
      sale_channel, plan_name, start_time, product_id)
  values (made, 'paid', exp, p_date, 'manual', 'manual', adl, chl, p_total, p_discount, p_deposit,
      'es', btrim(p_first_name) || ' ' || btrim(p_last_name), '', phone, coalesce(hotel, ''), 'manual', 'confirmed', advisor,
      nullif(btrim(coalesce(p_notes, '')), ''), p_channel, plan, tm, p_product)
  returning bookings.id, bookings.provider_id into id, prov;
  if recv = 'provider' and p_deposit > 0 and prov is null then raise exception 'provider_required'; end if;
  if p_deposit > 0 then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note, received_by)
    values (id, 'manual', case when admin then 'approved' else 'pending_verification' end, p_deposit, lower(p_method), made, auth.uid(),
            case when admin then auth.uid() end, case when admin then now() end, case when admin then 'manual_aprobado' end, 'staff', 'Abono de la venta manual', case when p_deposit > 0 then recv end);
  end if;
  return id;
end $$;

-- ---------- Administrador: edición directa (ahora también adultos y niños) ----------
create or replace function public.admin_update_booking(p_id uuid, p_patch jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare allowed text[] := array['provider_id', 'advisor_id', 'discount_cop', 'total_cop', 'notes', 'date', 'holder_name', 'holder_phone', 'holder_email', 'lodging', 'experience_id',
                                'slot_id', 'start_time', 'adults', 'children'];
        k text; b public.bookings; new_slot text; new_time text; new_date date; changed boolean;
        new_adults int; new_children int; people_changed boolean;
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'field_not_allowed: %', k; end if;
  end loop;
  if p_patch ? 'experience_id' and (p_patch->>'experience_id') not in ('parasail') then raise exception 'invalid_experience'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'not_found'; end if;

  -- Personas: enteros (adultos 1 a 200, niños 0 a 200) y, juntos, hasta 200. Lo que no se manda se queda como está.
  if (p_patch ? 'adults' and coalesce(p_patch->>'adults', '') !~ '^[0-9]{1,3}$') or (p_patch ? 'children' and coalesce(p_patch->>'children', '') !~ '^[0-9]{1,3}$') then
    raise exception 'invalid_pax';
  end if;
  new_adults := case when p_patch ? 'adults' then (p_patch->>'adults')::int else b.adults end;
  new_children := case when p_patch ? 'children' then (p_patch->>'children')::int else b.children end;
  people_changed := new_adults is distinct from b.adults or new_children is distinct from b.children;
  if people_changed then
    if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
    if new_adults < 1 or new_children < 0 or new_adults + new_children > 200 then raise exception 'invalid_pax'; end if;
  end if;

  -- El precio de lo que se compró en línea (Bold) es fijo: ni precio ni descuento se editan. Las ventas manuales (WhatsApp / llamada) sí.
  -- Excepción: si en el mismo cambio varía el número de personas, el precio total sí se puede ajustar (el descuento sigue bloqueado).
  if b.source = 'web' and (p_patch ? 'discount_cop' or (p_patch ? 'total_cop' and not people_changed)) then raise exception 'web_price_locked'; end if;

  -- Horario nuevo: solo cuenta si es distinto al actual. Reserva de la web → slot_id; venta manual → start_time.
  new_slot := case when p_patch ? 'slot_id' then nullif(btrim(p_patch->>'slot_id'), '') end;
  new_time := case when p_patch ? 'start_time' then nullif(btrim(p_patch->>'start_time'), '') end;
  new_date := case when p_patch ? 'date' then (p_patch->>'date')::date end;
  if p_patch ? 'slot_id' and new_slot is null then raise exception 'invalid_slot'; end if;
  if p_patch ? 'start_time' and new_time is null then raise exception 'invalid_start_time'; end if;
  if new_slot is not null or new_time is not null then
    if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
    perform public.check_booking_time(b, new_slot, new_time, case when p_patch ? 'experience_id' then p_patch->>'experience_id' end);
  end if;
  changed := new_date is distinct from b.date and new_date is not null
             or (new_slot is not null and new_slot is distinct from b.slot_id)
             or (new_time is not null and new_time is distinct from b.start_time);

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
    experience_id = case when p_patch ? 'experience_id' then p_patch->>'experience_id' else experience_id end,
    slot_id = coalesce(new_slot, slot_id),
    start_time = coalesce(new_time, start_time),
    adults = new_adults,
    children = new_children
  where id = p_id;
  if changed then
    insert into public.booking_changes (booking_id, kind, reason, reported_by, reported_role, original_date, new_date,
                                        original_slot_id, new_slot_id, original_start_time, new_start_time,
                                        approval_status, decided_by, decided_at, applied_at, admin_comment)
    values (p_id, 'admin_reschedule', p_reason, auth.uid(), 'admin', b.date, case when new_date is distinct from b.date then new_date end,
            case when new_slot is not null and new_slot is distinct from b.slot_id then b.slot_id end, case when new_slot is not null and new_slot is distinct from b.slot_id then new_slot end,
            case when new_time is not null and new_time is distinct from b.start_time then b.start_time end, case when new_time is not null and new_time is distinct from b.start_time then new_time end,
            'approved', auth.uid(), now(), now(), 'Cambio directo del administrador');
  end if;
end $$;

-- ---------- Permisos de ejecución (solo usuarios con sesión; el rol se valida dentro de cada función) ----------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('create_manual_sale', 'admin_update_booking')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

commit;
