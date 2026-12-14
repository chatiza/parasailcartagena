-- ============================================================================================================
-- Cotizaciones: el PDF y el enlace muestran lo ABONADO y el SALDO cuando la cotización ya es venta
--
-- Antes `paid_cop` solo era el pago en línea (Bold). Una cotización convertida en venta con un abono registrado a mano (transferencia,
-- Nequi…) seguía mostrando «Para confirmar» en vez de lo que el cliente ya pagó. Ahora quote_by_token devuelve:
--   · paid_cop:    vendida → lo pagado EN VIVO en sus reservas (pagos aprobados y por verificar, menos reembolsos; así un abono o el
--                  saldo que se registre después también sale); sin vender → lo pagado en línea (o 0).
--   · balance_cop: lo que falta: valor de sus reservas activas (con los cambios que se les hayan hecho) − lo pagado, nunca negativo.
--
-- Solo reemplaza quote_by_token. Idempotente y en una transacción.
-- ============================================================================================================
begin;

create or replace function public.quote_by_token(p_token text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; today date := public.bogota_date(now()); seller text; k text := coalesce(p_token, '');
        paid int := 0; payable int; ids uuid[];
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
  -- Lo abonado y el saldo. Vendida: EN VIVO, de los pagos de sus reservas (transferencia, Nequi, Bold, abonos posteriores; menos
  -- reembolsos; los pagos «por verificar» también cuentan: el cliente ya pagó). Sin vender: lo que pagó en línea, si pagó.
  if q.status = 'sold' then
    select array_agg(i.booking_id) into ids from public.quote_items i where i.quote_id = q.id and i.booking_id is not null;
    select coalesce(sum(p.amount_cop) filter (where p.kind in ('online', 'manual') and p.status in ('approved', 'pending_verification')), 0)
         - coalesce(sum(p.amount_cop) filter (where p.kind = 'refund' and p.status = 'approved'), 0)
      into paid from public.payments p where p.booking_id = any(coalesce(ids, '{}'));
    select sum(b.total_cop - b.discount_cop) into payable from public.bookings b where b.id = any(coalesce(ids, '{}')) and b.booking_status <> 'cancelled';
  else
    paid := coalesce(q.online_paid_cop, 0);
  end if;
  paid := greatest(paid, 0);
  payable := coalesce(payable, q.total_cop);
  return jsonb_build_object(
    'id', q.id, 'slug', q.slug, 'code', public.quote_code(q.number), 'created_at', q.created_at, 'valid_until', q.valid_until,
    'state', case when q.status = 'sold' then 'sold' when q.status = 'cancelled' then 'cancelled'
                  when q.online_paid_cop is not null then 'paid' when q.valid_until < today then 'expired' else 'open' end,
    'first_name', q.first_name, 'last_name', q.last_name, 'hotel', q.hotel, 'message', q.message,
    'total_cop', q.total_cop, 'deposit_cop', q.deposit_cop, 'paid_cop', paid, 'balance_cop', greatest(payable - paid, 0), 'seller', seller,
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
