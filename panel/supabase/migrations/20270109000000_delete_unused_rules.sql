-- ============================================================================================================
-- Eliminar valores netos (reglas de «Valor a pagar») que ya no se usan
--
-- Proveedores → «Valor a pagar» ahora muestra solo los valores vigentes; los anteriores (cerrados o desactivados) quedan en
-- «Ver valores anteriores». Desde ahí el administrador puede ELIMINAR uno, solo si:
--   · no está vigente (está cerrado o desactivado): el vigente se cambia con «Cambiar valor» o se desactiva, no se borra; y
--   · ninguna reserva lo usó para calcular su pago al proveedor (bookings.commission_rule->>'rule_id'). Si alguna lo usó, se
--     queda: es lo que respalda ese pago y sus liquidaciones.
-- El borrado queda en la auditoría con la regla completa y el motivo.
--
-- Solo agrega una función. Es idempotente y va dentro de una transacción.
-- ============================================================================================================
begin;

create or replace function public.admin_delete_commission_rule(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare r public.commission_rules;
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  select * into r from public.commission_rules where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if r.active and r.valid_to is null then raise exception 'rule_is_current'; end if;
  if exists (select 1 from public.bookings b where b.commission_rule->>'rule_id' = p_id::text) then raise exception 'rule_in_use'; end if;
  perform public.set_reason('Eliminar valor neto sin uso: ' || btrim(p_reason));
  delete from public.commission_rules where id = p_id;
end $$;
revoke all on function public.admin_delete_commission_rule(uuid, text) from public, anon;
grant execute on function public.admin_delete_commission_rule(uuid, text) to authenticated;

commit;
