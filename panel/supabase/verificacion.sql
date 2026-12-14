-- ============================================================================================================
-- PARASAIL CARTAGENA · Consulta de verificación (después de aplicar TODAS las migraciones de supabase/migrations en orden)
-- Pegar en Supabase → SQL Editor. Cada fila debe decir «OK». Solo lee: no cambia nada.
-- ============================================================================================================
with checks(n, prueba, ok) as (
  values
    (1, 'Proveedor Marine Parasail creado',
        exists (select 1 from public.providers where name = 'Marine Parasail')),
    (2, 'Parasail asignado a Marine Parasail',
        exists (select 1 from public.experience_providers ep join public.providers p on p.id = ep.provider_id
                 where ep.experience_id = 'parasail' and p.name = 'Marine Parasail')),
    (3, 'Producto «Parasail» en Productos (inactivo hasta poner la tarifa real)',
        exists (select 1 from public.sale_products where experience_id = 'parasail' and name = 'Parasail')),
    (4, 'La base no acepta productos de San Andrés (cabalgata, paddle, velero)',
        not exists (select 1 from public.sale_products where experience_id in ('cabalgata', 'paddle', 'velero'))
        and not exists (select 1 from public.bookings where experience_id in ('cabalgata', 'paddle', 'velero'))),
    (5, 'Tablas principales creadas',
        to_regclass('public.bookings') is not null and to_regclass('public.payments') is not null
        and to_regclass('public.quotes') is not null and to_regclass('public.prospects') is not null
        and to_regclass('public.staff') is not null and to_regclass('public.lodgings') is not null),
    (6, 'Seguridad por filas (RLS) encendida en reservas, pagos, cotizaciones y equipo',
        (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace s on s.oid = c.relnamespace
          where s.nspname = 'public' and c.relname in ('bookings', 'payments', 'quotes', 'staff'))),
    (7, 'Sin alojamientos de San Andrés (latitud ~12.5)',
        not exists (select 1 from public.lodgings where lat > 12)),
    (8, 'Pagos: «dueño aparte» desactivado (solo nosotros o el proveedor)',
        exists (select 1 from pg_trigger where tgname = 'payments_owner_guard_t'))
)
select n, prueba, case when ok then 'OK' else 'REVISAR' end as resultado
from checks order by n;
