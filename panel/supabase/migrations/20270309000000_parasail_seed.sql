-- ============================================================================================================
-- PARASAIL CARTAGENA · Datos iniciales
--
-- Único producto: Parasail. Proveedor (operador): Marine Parasail.
--  · providers: Marine Parasail (sin contacto ni teléfono: se completan en Proveedores).
--  · experience_providers: toda reserva de parasail sin proveedor toma a Marine Parasail.
--  · sale_products: el producto «Parasail» para Nueva venta y Cotizar, INACTIVO y con precio 0 hasta que el administrador ponga la
--    tarifa real en Productos → Editar (y lo active). Nada se inventa: precio, duración, horarios y valor neto del proveedor
--    quedan pendientes.
-- Idempotente: se puede volver a aplicar sin duplicar.
-- ============================================================================================================
begin;

insert into public.providers (name, notes)
values ('Marine Parasail', 'Operador del parasail en Cartagena de Indias.')
on conflict (name) do nothing;

insert into public.experience_providers (experience_id, provider_id)
select 'parasail', id from public.providers where name = 'Marine Parasail'
on conflict (experience_id) do nothing;

insert into public.sale_products (name, price_cop, duration_min, times, experience_id, active, sort, photo_url)
values ('Parasail', 0, null, '{}', 'parasail', false, 10, '/photos/parasail-700.jpg')
on conflict do nothing;

commit;
