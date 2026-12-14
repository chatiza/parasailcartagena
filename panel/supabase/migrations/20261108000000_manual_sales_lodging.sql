-- ============================================================================================================
-- Ventas manuales · ajuste: en un tour también se registra el hotel o alojamiento del cliente (lugar de recogida).
-- `hotel_name` y la fecha de salida siguen siendo solo de las ventas de hotel; el alojamiento de un tour va en `lodging`
-- (el mismo campo de la web). Reemplaza las dos funciones; no cambia tablas ni vistas.
-- ============================================================================================================

create or replace function public.create_manual_sale(
  p_kind text, p_channel text, p_first_name text, p_last_name text, p_phone text, p_date date, p_check_out date,
  p_plan text, p_hotel text, p_pax int, p_total int, p_deposit int, p_method text, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare r text; id uuid; exp text; phone text; plan text; hotel text; advisor uuid; admin boolean;
begin
  r := public.require_role('admin', 'advisor');
  admin := r = 'admin';
  if p_kind not in ('tour', 'hotel') then raise exception 'invalid_kind'; end if;
  if p_channel not in ('whatsapp', 'call') then raise exception 'invalid_channel'; end if;
  if length(btrim(coalesce(p_first_name, ''))) < 1 or length(btrim(coalesce(p_last_name, ''))) < 1
     or length(btrim(p_first_name)) > 60 or length(btrim(p_last_name)) > 60 then raise exception 'invalid_name'; end if;
  phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(regexp_replace(phone, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone'; end if;
  if p_date is null then raise exception 'invalid_date'; end if;
  if p_kind = 'hotel' then
    hotel := btrim(coalesce(p_hotel, ''));
    if length(hotel) < 2 or length(hotel) > 120 then raise exception 'hotel_required'; end if;
    if p_check_out is null or p_check_out <= p_date then raise exception 'invalid_check_out'; end if;
    plan := nullif(btrim(coalesce(p_plan, '')), '');
    exp := 'hotel';
  else
    -- En un tour, «hotel» es el alojamiento del cliente (lugar de recogida): opcional.
    hotel := nullif(btrim(coalesce(p_hotel, '')), '');
    if hotel is not null and length(hotel) > 120 then raise exception 'hotel_required'; end if;
    plan := btrim(coalesce(p_plan, ''));
    if length(plan) < 2 or length(plan) > 120 then raise exception 'plan_required'; end if;
    exp := case lower(plan) when 'parasail' then 'parasail' else 'otro' end;
  end if;
  if p_pax is null or p_pax not between 1 and 200 then raise exception 'invalid_pax'; end if;
  if p_total is null or p_total <= 0 or p_total > 500000000 then raise exception 'invalid_total'; end if;
  if p_deposit is null or p_deposit < 0 then raise exception 'invalid_amount'; end if;
  if p_deposit > p_total then raise exception 'amount_exceeds_balance'; end if;
  if p_deposit > 0 and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  select user_id into advisor from public.staff where user_id = auth.uid();
  insert into public.bookings (status, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop,
      lang, holder_name, holder_email, holder_phone, lodging, source, booking_status, advisor_id, notes,
      sale_channel, plan_name, hotel_name, check_out)
  values ('paid', exp, p_date, 'manual', 'manual', p_pax, 0, p_total, p_deposit,
      'es', btrim(p_first_name) || ' ' || btrim(p_last_name), '', phone, coalesce(hotel, ''), 'manual', 'confirmed', advisor,
      nullif(btrim(coalesce(p_notes, '')), ''), p_channel, plan, case when p_kind = 'hotel' then hotel end, case when p_kind = 'hotel' then p_check_out end)
  returning bookings.id into id;
  if p_deposit > 0 then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note)
    values (id, 'manual', case when admin then 'approved' else 'pending_verification' end, p_deposit, lower(p_method), now(), auth.uid(),
            case when admin then auth.uid() end, case when admin then now() end, case when admin then 'manual_aprobado' end, 'staff', 'Abono de la venta manual');
  end if;
  return id;
end $$;

create or replace function public.sale_plan_names() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin', 'advisor');
  return json_build_object(
    'plans', coalesce((select json_agg(x.n) from (select plan_name n from public.bookings where source = 'manual' and hotel_name is null and plan_name is not null
                       group by plan_name order by count(*) desc, max(created_at) desc limit 40) x), '[]'::json),
    'hotels', coalesce((select json_agg(x.n) from (select lodging n from public.bookings where source = 'manual' and lodging <> ''
                       group by lodging order by count(*) desc, max(created_at) desc limit 40) x), '[]'::json));
end $$;

revoke all on function public.create_manual_sale(text, text, text, text, text, date, date, text, text, int, int, int, text, text) from public, anon;
grant execute on function public.create_manual_sale(text, text, text, text, text, date, date, text, text, int, int, int, text, text) to authenticated;
revoke all on function public.sale_plan_names() from public, anon;
grant execute on function public.sale_plan_names() to authenticated;
