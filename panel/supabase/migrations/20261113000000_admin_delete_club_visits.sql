-- ============================================================================================================
-- Visitas al club · eliminar visitas (solo administrador), p. ej. los registros de prueba.
--
-- SOLO AGREGA una función. Es irreversible, por eso exige motivo y escribir ELIMINAR (igual que borrar reservas).
-- Se borran la visita y, en cascada, sus notas, historial, notificaciones y lecturas. Las notas y el historial siguen siendo
-- inmutables para todo lo demás (el guardia solo deja pasar el borrado en cascada, no uno directo).
-- Queda una constancia SIN datos personales en audit_log (una fila por visita: fecha, hora, personas, origen y estado;
-- nunca nombre ni teléfono) con quién la eliminó y por qué.
-- Recepción NO puede eliminar: solo el administrador.
-- Idempotente: se puede ejecutar más de una vez.
-- ============================================================================================================

create or replace function public.admin_delete_club_visits(p_ids uuid[], p_reason text, p_confirm text) returns json
language plpgsql security definer set search_path = public as
$$
declare
  v public.club_visits; vid uuid; ids uuid[]; done uuid[] := '{}'; missing uuid[] := '{}';
begin
  perform public.require_role('admin');
  if p_confirm is distinct from 'ELIMINAR' then raise exception 'confirmation_required'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  ids := array(select distinct x from unnest(coalesce(p_ids, '{}'::uuid[])) as x);
  if coalesce(array_length(ids, 1), 0) = 0 or array_length(ids, 1) > 200 then raise exception 'invalid_data'; end if;

  foreach vid in array ids loop
    select * into v from public.club_visits where club_visits.id = vid for update;
    if not found then
      missing := missing || vid; -- ya no existe (p. ej. otro administrador la eliminó): se omite sin error
      continue;
    end if;
    insert into public.audit_log (actor_id, actor_role, action, table_name, record_id, old_values, reason)
    values (auth.uid(), 'admin', 'delete', 'club_visits', vid::text,
            jsonb_build_object('visit_date', v.visit_date, 'arrival_time', to_char(v.arrival_time, 'HH24:MI'), 'visitor_count', v.visitor_count, 'source', v.source, 'status', v.status),
            'Eliminación: ' || btrim(p_reason));
    delete from public.club_visits where club_visits.id = vid;
    done := done || vid;
  end loop;
  return json_build_object('deleted', to_json(done), 'missing', to_json(missing));
end $$;

revoke all on function public.admin_delete_club_visits(uuid[], text, text) from public, anon;
grant execute on function public.admin_delete_club_visits(uuid[], text, text) to authenticated, service_role;
