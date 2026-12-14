-- ============================================================================================================
-- Notificaciones por producto: columna «Otros productos».
--
-- La matriz persona × producto de los avisos de venta (whatsapp_recipient_products) solo tenía parasail, parasail y parasail. Las ventas
-- de cualquier otro plan (p. ej. parasail, vendido como «Otro producto o plan…», experience_id = 'otro') les llegaban a TODAS las
-- personas, también a quien solo debe ver un producto (el contacto del proveedor, solo parasail). Ahora la matriz admite 'otro': apagarlo deja a esa
-- persona sin los avisos de esas ventas.
--
-- SOLO AGREGA: sin fila = encendido, así que nadie deja de recibir nada hasta que el administrador apague «Otros productos».
-- Idempotente y en una transacción.
-- ============================================================================================================
begin;

do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.whatsapp_recipient_products'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%experience_id%' loop
    execute format('alter table public.whatsapp_recipient_products drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.whatsapp_recipient_products add constraint whatsapp_recipient_products_experience_id_check
  check (experience_id in ('parasail', 'otro'));
comment on column public.whatsapp_recipient_products.experience_id is 'parasail, parasail, parasail u otro (cualquier venta de otro plan, p. ej. parasail)';

create or replace function public.admin_set_recipient_product(p_recipient uuid, p_experience text, p_enabled boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_experience not in ('parasail', 'otro') then raise exception 'invalid_experience'; end if;
  if p_enabled is null then raise exception 'invalid_data'; end if;
  if not exists (select 1 from public.whatsapp_recipients where id = p_recipient) then raise exception 'not_found'; end if;
  insert into public.whatsapp_recipient_products (recipient_id, experience_id, enabled, updated_by)
  values (p_recipient, p_experience, p_enabled, auth.uid())
  on conflict (recipient_id, experience_id) do update set enabled = excluded.enabled, updated_by = excluded.updated_by
  where public.whatsapp_recipient_products.enabled is distinct from excluded.enabled;
end $$;

commit;
