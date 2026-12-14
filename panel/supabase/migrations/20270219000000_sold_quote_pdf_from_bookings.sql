-- ============================================================================================================
-- EL PDF DE UNA COTIZACIÓN VENDIDA SE LEE DE SUS RESERVAS.
--
-- Al vender, la cotización crea una reserva por producto. Si después se cambia la reserva (fecha, hora, personas, valor u hotel), el
-- PDF y la página del cliente seguían mostrando lo cotizado: la fecha anterior. Ahora, en una cotización VENDIDA:
--  · cada producto toma de su reserva la fecha, la hora, las personas, el nombre del plan y el valor (ordenados por fecha);
--  · las reservas anuladas no salen (si todas lo están, se muestra lo cotizado);
--  · el TOTAL es el de las reservas (igual que el abonado y el saldo, que ya eran en vivo) y el hospedaje, el de la reserva.
-- Las cotizaciones sin vender no cambian.
--
-- SOLO REEMPLAZA la función quote_by_token. No cambia tablas ni datos. Es idempotente.
-- ============================================================================================================

begin;

create or replace function public.quote_by_token(p_token text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; today date := public.bogota_date(now()); seller text; k text := coalesce(p_token, '');
        paid int := 0; payable int; ids uuid[]; live boolean := false; stay text;
begin
  if upper(k) ~ '^([2-9A-HJ-NP-Z]{8}|[2-9A-HJ-NP-Z]{10})$' then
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
  -- Lo abonado y el saldo. Vendida: EN VIVO, de los pagos de sus reservas (transferencia, Nequi, Bold, abonos posteriores; menos
  -- reembolsos; los pagos «por verificar» también cuentan: el cliente ya pagó). Sin vender: lo que pagó en línea, si pagó.
  if q.status = 'sold' then
    select array_agg(i.booking_id) into ids from public.quote_items i where i.quote_id = q.id and i.booking_id is not null;
    select coalesce(sum(p.amount_cop) filter (where p.kind in ('online', 'manual') and p.status in ('approved', 'pending_verification')), 0)
         - coalesce(sum(p.amount_cop) filter (where p.kind = 'refund' and p.status = 'approved'), 0)
      into paid from public.payments p where p.booking_id = any(coalesce(ids, '{}'));
    select sum(b.total_cop - b.discount_cop), count(*) > 0 into payable, live
      from public.bookings b where b.id = any(coalesce(ids, '{}')) and b.booking_status <> 'cancelled';
    -- El hotel de la reserva (se cambia en la reserva, no en la cotización).
    select nullif(btrim(b.lodging), '') into stay from public.bookings b
      where b.id = any(coalesce(ids, '{}')) and b.booking_status <> 'cancelled' and nullif(btrim(b.lodging), '') is not null
      order by b.date limit 1;
  else
    paid := coalesce(q.online_paid_cop, 0);
  end if;
  paid := greatest(paid, 0);
  payable := coalesce(payable, q.total_cop);
  return jsonb_build_object(
    'id', q.id, 'slug', q.slug, 'code', public.quote_code(q.number), 'created_at', q.created_at, 'valid_until', q.valid_until,
    'state', case when q.status = 'sold' then 'sold' when q.status = 'cancelled' then 'cancelled'
                  when q.online_paid_cop is not null then 'paid' when q.valid_until < today then 'expired' else 'open' end,
    'first_name', q.first_name, 'last_name', q.last_name, 'hotel', coalesce(stay, q.hotel), 'message', q.message,
    'total_cop', case when live then payable else q.total_cop end, 'deposit_cop', q.deposit_cop, 'paid_cop', paid, 'balance_cop', greatest(payable - paid, 0), 'seller', seller,
    'bold_link_id', q.bold_link_id, 'bold_link_url', q.bold_link_url, 'bold_link_amount', q.bold_link_amount, 'bold_link_at', q.bold_link_at,
    -- Vendida: cada producto se lee de SU RESERVA (fecha, hora, personas, valor): si después se cambió la reserva, el PDF y la página
    -- lo muestran. Las reservas anuladas no salen (si todas lo están, se muestran todas como se cotizaron). Sin vender: lo cotizado.
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'name', coalesce(nullif(btrim(b.plan_name), ''), i.name), 'description', i.description,
                'date', coalesce(b.date, i.date), 'start_time', case when b.id is null then i.start_time else coalesce(b.start_time, i.start_time) end,
                'adults', coalesce(b.adults, i.adults), 'children', coalesce(b.children, i.children), 'infants', coalesce(b.infants, i.infants),
                'per_person', case when b.id is null then i.per_person
                                   else i.per_person and b.adults + b.children > 0 and b.total_cop % (b.adults + b.children) = 0 end,
                'unit_price_cop', case when b.id is null then i.unit_price_cop
                                       when i.per_person and b.adults + b.children > 0 and b.total_cop % (b.adults + b.children) = 0
                                         then b.total_cop / (b.adults + b.children)
                                       else b.total_cop end,
                'discount_cop', coalesce(b.discount_cop, i.discount_cop), 'total_cop', coalesce(b.total_cop - b.discount_cop, i.total_cop),
                'photo', coalesce(i.photo_url, sp.photo_url)) order by coalesce(b.date, i.date), i.position)
              from public.quote_items i
              left join public.sale_products sp on sp.id = i.product_id
              left join public.bookings b on q.status = 'sold' and b.id = i.booking_id
              where i.quote_id = q.id
                and (b.id is null or b.booking_status <> 'cancelled' or not live)), '[]'::jsonb)
  );
end $$;

revoke all on function public.quote_by_token(text, boolean) from public, anon, authenticated;
grant execute on function public.quote_by_token(text, boolean) to service_role;

commit;
