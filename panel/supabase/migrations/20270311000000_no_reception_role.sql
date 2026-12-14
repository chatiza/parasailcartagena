-- ============================================================================================================
-- PARASAIL CARTAGENA · Sin rol «Recepción»
--
-- Recepción existía en el panel de Mr. Crab para las visitas al club, que Parasail no tiene: el panel no le da ninguna pantalla.
-- Esta migración quita 'reception' de los roles válidos del equipo, para que nadie pueda quedar con un rol sin acceso.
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
