-- ============================================================================================================
-- Control de disponibilidad · HOTEL Y CONTACTO del cliente en las ventas que registra el proveedor.
--
-- El proveedor (p. ej. el contacto del proveedor, parasail) puede anotar, en cada venta suya, el hotel del cliente y su contacto (número de WhatsApp o
-- usuario de Instagram/Facebook). Así lleva el control de sus propias reservas: a quién recoger y cómo escribirle.
--
--  · inventory_sale_contacts: una fila por venta (movement_id). Va APARTE de inventory_movements porque los movimientos son
--    inmutables y estos datos SÍ se pueden corregir o completar después (desde el Historial).
--  · set_sale_contact(id, hotel, contacto): guarda o cambia los datos de UNA venta propia. Vacíos los dos → se borran.
--
-- PRIVACIDAD (igual que el nombre del cliente): lo ve SOLO el proveedor que lo escribió (RLS por created_by). El administrador no
-- tiene política, la tabla no se audita y ni el tablero ni la lista de usuarios lo devuelven.
--
-- No cambia record_inventory_units ni las vistas existentes: volver a aplicar las migraciones anteriores no lo afecta.
-- No cambia ni borra datos. Idempotente y en una transacción.
-- ============================================================================================================
begin;

create table if not exists public.inventory_sale_contacts (
  movement_id uuid primary key references public.inventory_movements(id) on delete cascade,
  created_by uuid not null,
  lodging text check (lodging is null or char_length(btrim(lodging)) between 2 and 160),
  contact text check (contact is null or char_length(btrim(contact)) between 3 and 80),
  updated_at timestamptz not null default now()
);
comment on table public.inventory_sale_contacts is 'Hotel y contacto (WhatsApp o usuario) del cliente de una venta del proveedor. Solo lo ve ese proveedor.';

alter table public.inventory_sale_contacts enable row level security;
drop policy if exists inventory_sale_contacts_own on public.inventory_sale_contacts;
create policy inventory_sale_contacts_own on public.inventory_sale_contacts for select to authenticated
  using (created_by = auth.uid() and public.app_role() = 'availability');
revoke all on public.inventory_sale_contacts from public, anon, authenticated;
grant select on public.inventory_sale_contacts to authenticated;

-- Guardar o cambiar el hotel y el contacto de una venta PROPIA (los dos opcionales; vacíos los dos → se quita la fila).
create or replace function public.set_sale_contact(p_id uuid, p_lodging text default null, p_contact text default null) returns json
language plpgsql security definer set search_path = public as
$$
declare lodging text := nullif(regexp_replace(btrim(coalesce(p_lodging, '')), '\s+', ' ', 'g'), '');
        contact text := nullif(regexp_replace(btrim(coalesce(p_contact, '')), '\s+', ' ', 'g'), '');
begin
  perform public.require_role('availability');
  if not exists (select 1 from public.inventory_movements where id = p_id and kind = 'sale' and created_by = auth.uid()) then
    raise exception 'not_found';
  end if;
  if lodging is not null and char_length(lodging) not between 2 and 160 then raise exception 'invalid_lodging'; end if;
  if contact is not null and char_length(contact) not between 3 and 80 then raise exception 'invalid_contact'; end if;
  if lodging is null and contact is null then
    delete from public.inventory_sale_contacts where movement_id = p_id;
  else
    insert into public.inventory_sale_contacts (movement_id, created_by, lodging, contact) values (p_id, auth.uid(), lodging, contact)
    on conflict (movement_id) do update set lodging = excluded.lodging, contact = excluded.contact, updated_at = now();
  end if;
  return json_build_object('id', p_id, 'lodging', lodging, 'contact', contact);
end $$;
revoke all on function public.set_sale_contact(uuid, text, text) from public, anon;
grant execute on function public.set_sale_contact(uuid, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
