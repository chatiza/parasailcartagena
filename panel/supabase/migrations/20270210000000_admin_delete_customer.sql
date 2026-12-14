-- ============================================================================================================
-- Clientes (directorio) · eliminar uno (solo administrador): clientes de prueba o creados con un número equivocado.
--
-- SOLO AGREGA una función. Es irreversible, por eso exige motivo y escribir ELIMINAR (igual que «Sin pagar», visitas y reservas).
--  · Un cliente con VENTAS reales (reservas confirmadas, reprogramadas o realizadas) NO se elimina: son la contabilidad.
--  · Tampoco si hay plata en camino en una de sus cotizaciones (las mismas reglas que delete_quote, para que ningún pago de Bold
--    quede sin cotización):
--      - una cotización con un pago en línea registrado (online_paid_cop), aunque esté abierta o anulada → customer_quote_paid_online;
--      - una cotización cuyo link de Bold se abrió hace menos de 35 min (el cliente podría estar pagando) → customer_quote_payment_in_progress.
--  · Sin ventas, se borran el cliente y lo que lo hizo aparecer en el directorio con ese celular: sus potenciales, sus «Sin pagar» y
--    sus cotizaciones no vendidas (con sus productos y envíos). Se dejan las cotizaciones vendidas o con un producto ya convertido en
--    reserva, y los intentos de pago web que no se pagaron (son reservas; no traen al cliente de vuelta: el directorio solo se llena al
--    crear o cambiar datos).
--  · Queda una constancia en audit_log con el motivo, quién lo hizo y cuántos registros se borraron (sin nombre ni celular del cliente).
--    Cada cotización borrada además deja su propia línea de auditoría (disparador audit_quotes), con el mismo motivo.
-- Idempotente: se puede ejecutar más de una vez. Aplicar ANTES de publicar el panel que trae el botón «Eliminar cliente».
-- ============================================================================================================

create or replace function public.admin_delete_customer(p_id uuid, p_reason text, p_confirm text) returns json
language plpgsql security definer set search_path = public as
$$
declare
  c public.customers;
  n_quotes int := 0; n_prospects int := 0; n_leads int := 0;
  qids uuid[];
begin
  perform public.require_role('admin');
  if p_confirm is distinct from 'ELIMINAR' then raise exception 'confirmation_required'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;

  select * into c from public.customers where customers.id = p_id for update;
  if not found then raise exception 'not_found'; end if;

  if exists (
    select 1 from public.bookings b
    where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  ) then
    raise exception 'customer_has_sales';
  end if;

  -- Cotizaciones que se borrarían: las no vendidas y sin ningún producto convertido en reserva.
  qids := array(
    select q.id from public.quotes q
    where public.phone_key(q.phone) = c.phone_key and q.status <> 'sold'
      and not exists (select 1 from public.quote_items i where i.quote_id = q.id and i.booking_id is not null)
    for update of q
  );
  if exists (select 1 from public.quotes q where q.id = any(qids) and q.online_paid_cop is not null) then
    raise exception 'customer_quote_paid_online';
  end if;
  if exists (select 1 from public.quotes q where q.id = any(qids) and q.bold_link_at is not null and q.bold_link_at > now() - interval '35 minutes') then
    raise exception 'customer_quote_payment_in_progress';
  end if;

  perform public.set_reason('Eliminó el cliente: ' || left(btrim(p_reason), 300));

  delete from public.quotes q where q.id = any(qids);
  get diagnostics n_quotes = row_count;
  delete from public.prospects p where public.phone_key(p.holder_phone) = c.phone_key;
  get diagnostics n_prospects = row_count;
  delete from public.booking_leads l where public.phone_key(l.holder_phone) = c.phone_key;
  get diagnostics n_leads = row_count;

  insert into public.audit_log (actor_id, actor_role, action, table_name, record_id, old_values, reason)
  values (auth.uid(), 'admin', 'delete', 'customers', c.id::text,
          jsonb_build_object('quotes', n_quotes, 'prospects', n_prospects, 'leads', n_leads, 'first_seen_at', c.first_seen_at, 'last_seen_at', c.last_seen_at),
          'Eliminación: ' || btrim(p_reason));
  delete from public.customers where customers.id = c.id;

  return json_build_object('quotes', n_quotes, 'prospects', n_prospects, 'leads', n_leads);
end $$;

revoke all on function public.admin_delete_customer(uuid, text, text) from public, anon;
grant execute on function public.admin_delete_customer(uuid, text, text) to authenticated, service_role;
