-- ============================================================================================================
-- Control de disponibilidad · el BUSCADOR DE HOTEL usa el CATÁLOGO DE ALOJAMIENTOS de Cartagena.
--
-- Antes (20261218000000_availability_hotel_names.sql) la lista salía solo de los hoteles ya usados en reservas (máximo 80): salían
-- pocos. Ahora: todo el catálogo activo (`lodgings`, 86 iniciales y los que agregue el equipo) + los hoteles de las reservas de la
-- empresa + los que ese mismo proveedor anotó en sus ventas. Un mismo hotel escrito distinto (tildes, mayúsculas, «Hotel» al inicio)
-- sale UNA vez, con el nombre del catálogo. Los más usados primero; luego el resto del catálogo por nombre.
-- Sigue devolviendo solo NOMBRES (ningún dato de clientes) y los hoteles que anotó un proveedor no le salen a otro.
--
-- Requiere 20261220000000_lodgings.sql. Solo reemplaza availability_hotel_names(). Idempotente y en una transacción.
-- ============================================================================================================
begin;

create or replace function public.availability_hotel_names() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('availability');
  return coalesce((
    with used as (
      select regexp_replace(btrim(b.lodging), '\s+', ' ', 'g') as n, count(*) as uses
        from public.bookings b
       where nullif(btrim(b.lodging), '') is not null and b.created_at > now() - interval '2 years'
       group by 1
      union all
      select regexp_replace(btrim(c.lodging), '\s+', ' ', 'g'), count(*)
        from public.inventory_sale_contacts c
       where c.created_by = auth.uid() and c.lodging is not null
       group by 1),
    keyed as (
      select public.lodging_key(n) as k, n, uses from used where char_length(n) between 2 and 160 and public.lodging_key(n) <> ''),
    by_key as (
      select k, sum(uses) as uses, (array_agg(n order by uses desc, n))[1] as top from keyed group by k),
    catalog as (
      select l.name_key as k, l.name from public.lodgings l where l.active),
    merged as (
      select coalesce(c.name, u.top) as n, coalesce(u.uses, 0) as uses
        from by_key u full join catalog c on c.k = u.k)
    select json_agg(m.n order by m.uses desc, m.n) from (select * from merged order by uses desc, n limit 3000) m
  ), '[]'::json);
end $$;
revoke all on function public.availability_hotel_names() from public, anon;
grant execute on function public.availability_hotel_names() to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
