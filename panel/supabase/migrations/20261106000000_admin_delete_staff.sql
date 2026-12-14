-- Eliminar un usuario del equipo (solo administrador). La API borra después la cuenta de acceso en Supabase Auth.
--  * No puedes eliminarte a ti mismo ni al último administrador activo.
--  * Las reservas que tenía asignadas como asesor quedan "sin asesor" (siguen siendo visibles para todos los asesores).
--  * El historial (auditoría, pagos reportados, novedades) se conserva; solo deja de mostrar el nombre de esa persona.
create or replace function public.admin_delete_staff(p_user uuid) returns void
language plpgsql security definer set search_path = public as
$$
declare s public.staff;
begin
  perform public.require_role('admin');
  if p_user = auth.uid() then raise exception 'cannot_delete_self'; end if;
  select * into s from public.staff where user_id = p_user for update;
  if not found then raise exception 'not_found'; end if;
  if s.role = 'admin' and s.active and not exists (select 1 from public.staff where role = 'admin' and active and user_id <> p_user) then
    raise exception 'last_admin';
  end if;
  perform public.set_reason('Usuario eliminado');
  update public.bookings set advisor_id = null where advisor_id = p_user;
  delete from public.staff where user_id = p_user;
end $$;
revoke all on function public.admin_delete_staff(uuid) from public, anon;
grant execute on function public.admin_delete_staff(uuid) to authenticated, service_role;
