-- ============================================================================================================
-- PARASAIL CARTAGENA · Sin rol «Recepción»
--
-- Recepción existía en el panel de Mr. Crab para las visitas al club, que Parasail no tiene: el panel no le da ninguna pantalla.
-- Esta migración quita 'reception' de los roles válidos del equipo (la tabla y las funciones que crean o editan usuarios), para que
-- nadie pueda quedar con un rol sin acceso: pedir ese rol responde «invalid_role», como cualquier rol desconocido.
-- Si alguna cuenta ya tuviera ese rol, la migración se detiene con un aviso (hay que cambiarle el rol en Usuarios antes de aplicarla).
-- Idempotente.
-- ============================================================================================================
do $$
declare c record;
begin
  if exists (select 1 from public.staff where role = 'reception') then
    raise exception 'Hay cuentas con el rol reception: cámbiales el rol en Usuarios y vuelve a aplicar esta migración.';
  end if;
  for c in select conname from pg_constraint
            where conrelid = 'public.staff'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%advisor%' loop
    execute format('alter table public.staff drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.staff add constraint staff_role_check check (role in ('admin', 'advisor', 'provider', 'availability', 'driver'));

-- Crear y editar usuarios: las mismas funciones de 20261219000000_driver_role.sql, sin 'reception' en la lista de roles.
create or replace function public.admin_create_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid default null) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'availability', 'driver') then raise exception 'invalid_role'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  insert into public.staff (user_id, role, full_name, provider_id) values (p_user, p_role, btrim(p_full_name), case when p_role = 'provider' then p_provider end);
end $$;

create or replace function public.admin_update_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
declare old_role text;
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider', 'availability', 'driver') then raise exception 'invalid_role'; end if;
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'cannot_demote_self'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  select role into old_role from public.staff where user_id = p_user;
  update public.staff set role = p_role, full_name = btrim(p_full_name), provider_id = case when p_role = 'provider' then p_provider end, active = p_active
   where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
  -- Al cambiar de rol pierde sus productos (al volver, el administrador los asigna de nuevo): un guía no hereda los de conductor.
  if p_role not in ('availability', 'driver') or old_role is distinct from p_role then delete from public.staff_products where user_id = p_user; end if;
end $$;
