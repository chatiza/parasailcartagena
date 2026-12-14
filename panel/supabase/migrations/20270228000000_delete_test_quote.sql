-- ============================================================================================================
-- Eliminar una cotización de PRUEBA ya vendida (solo administrador).
--
-- delete_quote no borra una cotización vendida ni pagada en línea (es la regla para el día a día). Para las de prueba, el administrador
-- puede borrar la cotización CON sus reservas y sus pagos, en una sola operación (todo o nada):
--  · con motivo y escribiendo ELIMINAR;
--  · las reservas se borran por la vía de siempre (admin_delete_bookings): constancia sin datos personales en `deleted_bookings`, y no toca
--    reservas con comisión liquidada, de un mes cerrado o con dinero trasladado. Si alguna no se puede, NO se borra nada;
--  · no se borra si el cliente abrió el pago hace menos de 35 min (podría estar pagando);
--  · el motivo queda en Auditoría.
-- Devuelve las reservas borradas (la API las quita también de la hoja de respaldo).
--
-- SOLO AGREGA una función. Idempotente.
-- ============================================================================================================

create or replace function public.admin_delete_test_quote(p_id uuid, p_reason text, p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  q public.quotes; ids uuid[]; res jsonb;
begin
  perform public.require_role('admin');
  if p_confirm is distinct from 'ELIMINAR' then raise exception 'confirmation_required'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if q.bold_link_at is not null and q.bold_link_at > now() - interval '35 minutes' then raise exception 'quote_payment_in_progress'; end if;

  select coalesce(array_agg(distinct qi.booking_id), '{}') into ids from public.quote_items qi where qi.quote_id = p_id and qi.booking_id is not null;
  if coalesce(array_length(ids, 1), 0) > 0 then
    res := public.admin_delete_bookings(ids, 'Cotización de prueba ' || public.quote_code(q.number) || ': ' || left(btrim(p_reason), 250), 'ELIMINAR')::jsonb;
    -- Una reserva que no se pudo borrar (comisión liquidada, mes cerrado, dinero trasladado): no se borra nada.
    if jsonb_array_length(coalesce(res -> 'skipped', '[]'::jsonb)) > 0 then
      raise exception 'quote_bookings_locked' using detail = (res -> 'skipped')::text;
    end if;
  end if;

  perform public.set_reason('Eliminó la cotización de prueba ' || public.quote_code(q.number) || ': ' || left(btrim(p_reason), 300));
  delete from public.quotes where id = p_id;
  return jsonb_build_object('deleted_bookings', to_jsonb(ids));
end $$;
revoke all on function public.admin_delete_test_quote(uuid, text, text) from public, anon;
grant execute on function public.admin_delete_test_quote(uuid, text, text) to authenticated;
comment on function public.admin_delete_test_quote(uuid, text, text) is 'Cotizaciones → Eliminar (prueba): borra una cotización vendida con sus reservas y pagos. Solo administrador, todo o nada.';
