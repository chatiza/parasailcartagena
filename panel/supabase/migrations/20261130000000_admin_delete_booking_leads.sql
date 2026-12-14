-- ============================================================================================================
-- Clientes «Sin pagar» · eliminar (solo administrador), p. ej. los registros de prueba.
--
-- SOLO AGREGA una función. Es irreversible, por eso exige motivo y escribir ELIMINAR (igual que borrar reservas y visitas).
-- Queda una constancia SIN datos personales en audit_log (una fila por cliente: estado, resumen de la actividad, total y fecha;
-- nunca nombre, correo ni teléfono) con quién lo eliminó y por qué.
-- Solo el administrador puede eliminar: los asesores solo dan seguimiento. Las reservas reales no se tocan.
-- Idempotente: se puede ejecutar más de una vez.
-- ============================================================================================================

create or replace function public.admin_delete_booking_leads(p_ids uuid[], p_reason text, p_confirm text) returns json
language plpgsql security definer set search_path = public as
$$
declare
  l public.booking_leads; lid uuid; ids uuid[]; done uuid[] := '{}'; missing uuid[] := '{}';
begin
  perform public.require_role('admin');
  if p_confirm is distinct from 'ELIMINAR' then raise exception 'confirmation_required'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  ids := array(select distinct x from unnest(coalesce(p_ids, '{}'::uuid[])) as x);
  if coalesce(array_length(ids, 1), 0) = 0 or array_length(ids, 1) > 200 then raise exception 'invalid_data'; end if;

  foreach lid in array ids loop
    select * into l from public.booking_leads where booking_leads.id = lid for update;
    if not found then
      missing := missing || lid; -- ya no existe (p. ej. otro administrador lo eliminó): se omite sin error
      continue;
    end if;
    insert into public.audit_log (actor_id, actor_role, action, table_name, record_id, old_values, reason)
    values (auth.uid(), 'admin', 'delete', 'booking_leads', lid::text,
            jsonb_build_object('status', l.status, 'summary', l.summary, 'total_cop', l.total_cop, 'activity_date', l.activity_date, 'created_at', l.created_at),
            'Eliminación: ' || btrim(p_reason));
    delete from public.booking_leads where booking_leads.id = lid;
    done := done || lid;
  end loop;
  return json_build_object('deleted', to_json(done), 'missing', to_json(missing));
end $$;

revoke all on function public.admin_delete_booking_leads(uuid[], text, text) from public, anon;
grant execute on function public.admin_delete_booking_leads(uuid[], text, text) to authenticated, service_role;
