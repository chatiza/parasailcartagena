-- ============================================================================================================
-- Control de disponibilidad · LISTA DE HOTELES para el proveedor.
--
-- Al registrar una venta (o editar el hotel desde el Historial), el proveedor elige el hotel de una lista en vez de escribirlo
-- cada vez. La lista sale de los hoteles de recogida que ya se usan en las reservas de la empresa (los más usados primero) más
-- los que ese mismo proveedor ya anotó en sus ventas. Solo devuelve NOMBRES de hoteles: ningún dato de clientes ni de reservas.
--
--  · availability_hotel_names(): json con la lista (máximo 80), para el rol de disponibilidad.
--
-- No cambia ni borra datos. Idempotente y en una transacción.
-- ============================================================================================================
begin;

create or replace function public.availability_hotel_names() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('availability');
  return coalesce((
    select json_agg(x.n order by x.uses desc, x.n)
      from (
        select n, sum(uses) as uses
          from (
            select regexp_replace(btrim(b.lodging), '\s+', ' ', 'g') as n, count(*) as uses
              from public.bookings b
             where nullif(btrim(b.lodging), '') is not null and b.created_at > now() - interval '2 years'
             group by 1
            union all
            select regexp_replace(btrim(c.lodging), '\s+', ' ', 'g'), count(*)
              from public.inventory_sale_contacts c
             where c.created_by = auth.uid() and c.lodging is not null
             group by 1
          ) u
         where char_length(n) between 2 and 160
         group by n
         order by sum(uses) desc, n
         limit 80
      ) x), '[]'::json);
end $$;
revoke all on function public.availability_hotel_names() from public, anon;
grant execute on function public.availability_hotel_names() to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
