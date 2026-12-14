-- ============================================================================================================
-- Cotizaciones: ningún pago de Bold se pierde, eliminar una cotización y constancia del envío por WhatsApp (Superchat)
--
-- 1) quote_paid_online (SOLO el servidor: webhook de Bold y conciliación). Antes, algunos pagos quedaban sin rastro:
--      · Cotización YA VENDIDA (el asesor la convirtió a mano) y llega OTRO pago de Bold (p. ej. convirtió con abono 0 y el cliente pagó el
--        link que tenía abierto, o el cliente pagó por transferencia y además por Bold): antes se ignoraba. Ahora queda en sus reservas como
--        pago «por verificar» (repartido como en la conversión) para que el administrador lo apruebe o lo rechace y reembolse.
--      · Cotización ANULADA mientras el cliente pagaba (el link de Bold vive 30 min): antes el pago quedaba escondido en «Anuladas» y el cliente
--        veía «ya no está activa». Ahora vuelve a abierta como «Pagó en línea · por convertir» (convert_error = 'quote_cancelled').
--      · Pago por un valor DISTINTO al del link vigente (el asesor cambió el abono y el cliente pagó el link viejo): antes solo quedaba en la
--        bitácora. Ahora (p_convert = false) se guarda en la cotización como «Pagó en línea · por convertir» (convert_error = 'amount_mismatch').
--      · El mismo pago repetido (Bold reintenta, o la conciliación lo ve después del aviso): no hace nada ('already_sold' / 'duplicate').
--      · Un SEGUNDO pago distinto sobre una cotización pagada aún sin convertir: 'extra_payment' (el servidor lo deja en la bitácora como error).
--    Firma nueva: quote_paid_online(p_id, p_amount, p_payment_id, p_convert default true). Con 3 argumentos sigue funcionando como antes.
-- 2) delete_quote(p_id, p_reason): eliminar una cotización que no sirve (p. ej. el cliente terminó pagando por la web). Administrador, o el
--    asesor que la creó. Nunca una vendida, ni una con pago en línea, ni una con link de Bold de hace menos de 35 min (el cliente podría estar
--    pagando). Queda en Auditoría con el motivo.
-- 3) Envío por WhatsApp desde el panel (Superchat, mensaje en la conversación abierta): wa_sent_at (último envío) y wa_sends (cuántos).
--    quote_sent_whatsapp(p_id) los marca; SOLO el servidor.
--
-- Solo agrega columnas y funciones (y reabre las anuladas que ya tuvieran un pago en línea). Idempotente y en una transacción.
-- ============================================================================================================
begin;

alter table public.quotes add column if not exists wa_sent_at timestamptz;
alter table public.quotes add column if not exists wa_sends int not null default 0;

-- ---------- 1) Pago en línea ----------
drop function if exists public.quote_paid_online(uuid, int, text);
create or replace function public.quote_paid_online(p_id uuid, p_amount int, p_payment_id text, p_convert boolean default true) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; first_id uuid; err text; txn text := nullif(btrim(coalesce(p_payment_id, '')), ''); n int; k int := 0; left_amt int; share int; it record;
        linked int := 0;
begin
  select * into q from public.quotes where id = p_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if p_amount is null or p_amount <= 0 then return jsonb_build_object('status', 'invalid_amount'); end if;

  -- El mismo pago otra vez (Bold reintenta el aviso o la conciliación lo encuentra después): nada que hacer. También cuando ya hay un pago en
  -- línea por el MISMO valor: una cotización pagada ya no da links nuevos y un link de Bold se paga una sola vez, así que es el mismo pago
  -- visto por otra vía (el aviso y la consulta a Bold pueden traer el id de la transacción escrito distinto).
  if (txn is not null and (q.online_payment_id = txn or exists (select 1 from public.payments where left(source_key, length('cot:' || txn || ':')) = 'cot:' || txn || ':')))
     or q.online_paid_cop = p_amount then
    return jsonb_build_object('status', case when q.status = 'sold' then 'already_sold' else 'duplicate' end, 'booking_id', q.group_id);
  end if;

  -- Ya es venta y llega OTRO pago: queda en sus reservas «por verificar», repartido según el valor de cada producto (como en la conversión).
  if q.status = 'sold' then
    select count(*), coalesce(sum(total_cop), 0) into n, linked from public.quote_items where quote_id = p_id and booking_id is not null;
    if n = 0 then return jsonb_build_object('status', 'paid_after_sale', 'error', 'no_bookings'); end if;
    left_amt := p_amount;
    for it in select i.position, i.booking_id, i.total_cop from public.quote_items i where i.quote_id = p_id and i.booking_id is not null order by i.position loop
      k := k + 1;
      share := case when k = n then left_amt when linked > 0 then least(left_amt, floor(p_amount::numeric * it.total_cop / linked)::int) else 0 end;
      left_amt := left_amt - share;
      if share > 0 then
        insert into public.payments (booking_id, kind, status, amount_cop, method, provider_txn_id, occurred_at, verification_result, error, source, source_key, note, received_by)
        values (it.booking_id, 'manual', 'pending_verification', share, 'bold', txn, now(), 'pago_despues_de_vender',
                'Bold aprobó un pago de la cotización ' || public.quote_code(q.number) || ' después de convertirla en venta',
                'webhook', 'cot:' || coalesce(txn, gen_random_uuid()::text) || ':' || it.position,
                'Pago en línea (Bold) de la cotización ' || public.quote_code(q.number) || ' que llegó cuando ya era venta: revisa si es un abono (apruébalo) o un pago doble (recházalo y reembólsalo en Bold).', 'us')
        on conflict (source_key) do nothing;
      end if;
    end loop;
    return jsonb_build_object('status', 'paid_after_sale', 'booking_id', q.group_id);
  end if;

  -- Ya tenía un pago en línea sin convertir y llega OTRO distinto: no se suma (el servidor lo deja como error para revisarlo a mano).
  if q.online_paid_cop is not null then return jsonb_build_object('status', 'extra_payment'); end if;

  update public.quotes set online_paid_cop = p_amount, online_payment_id = txn, online_paid_at = now() where id = p_id;

  -- Anulada mientras el cliente pagaba: vuelve a abierta como «Pagó en línea · por convertir» (el asesor decide; el motivo queda a la vista).
  if q.status = 'cancelled' then
    update public.quotes set status = 'open', cancelled_at = null, convert_error = 'quote_cancelled' where id = p_id;
    return jsonb_build_object('status', 'paid_not_converted', 'error', 'quote_cancelled');
  end if;
  -- Pagó un valor distinto al del link vigente: se guarda, no se vende sola.
  if not coalesce(p_convert, true) then
    update public.quotes set convert_error = 'amount_mismatch' where id = p_id;
    return jsonb_build_object('status', 'paid_not_converted', 'error', 'amount_mismatch');
  end if;

  begin
    first_id := public.quote_make_sale(p_id, p_amount, 'bold', 'us', true, txn, null, true, null);
  exception when others then
    err := left(sqlerrm, 200);
  end;
  if err is not null then
    update public.quotes set convert_error = err where id = p_id;
    return jsonb_build_object('status', 'paid_not_converted', 'error', err);
  end if;
  return jsonb_build_object('status', 'sold', 'booking_id', first_id);
end $$;

-- Las que ya hubieran quedado anuladas con un pago en línea (antes de este cambio) vuelven a la vista del equipo.
update public.quotes set status = 'open', cancelled_at = null, convert_error = coalesce(convert_error, 'quote_cancelled')
 where status = 'cancelled' and online_paid_cop is not null;

-- ---------- 2) Eliminar ----------
create or replace function public.delete_quote(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare r text; q public.quotes;
begin
  r := public.require_role('admin', 'advisor');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if r <> 'admin' and q.created_by is distinct from auth.uid() then raise exception 'quote_not_yours'; end if;
  if q.status = 'sold' or exists (select 1 from public.quote_items where quote_id = p_id and booking_id is not null) then raise exception 'quote_sold'; end if;
  if q.online_paid_cop is not null then raise exception 'quote_paid_online'; end if;
  -- El link de Bold vive 30 min: si el cliente lo abrió hace poco podría estar pagando. Mejor anularla (si paga, vuelve sola a la vista).
  if q.bold_link_at is not null and q.bold_link_at > now() - interval '35 minutes' then raise exception 'quote_payment_in_progress'; end if;
  perform public.set_reason('Eliminó la cotización ' || public.quote_code(q.number) || ': ' || left(btrim(p_reason), 300));
  delete from public.quotes where id = p_id;
end $$;

-- ---------- 3) Constancia del envío por WhatsApp ----------
create or replace function public.quote_sent_whatsapp(p_id uuid) returns void
language plpgsql security definer set search_path = public as
$$
begin
  update public.quotes set sent_at = coalesce(sent_at, now()), wa_sent_at = now(), wa_sends = wa_sends + 1 where id = p_id;
end $$;

-- ---------- Permisos ----------
revoke all on function public.quote_paid_online(uuid, int, text, boolean) from public, anon, authenticated;
grant execute on function public.quote_paid_online(uuid, int, text, boolean) to service_role;
revoke all on function public.quote_sent_whatsapp(uuid) from public, anon, authenticated;
grant execute on function public.quote_sent_whatsapp(uuid) to service_role;
revoke all on function public.delete_quote(uuid, text) from public, anon;
grant execute on function public.delete_quote(uuid, text) to authenticated, service_role;

commit;
