-- ============================================================================================================
-- OPERADOR ALTERNATIVO desde la COTIZACIÓN («Confirmar venta» → «¿Quién opera?»).
--
-- Hasta ahora una cotización solo se convertía con la capacidad habitual: la reserva nacía con Marine Parasail, ocupaba sus cupos (o la
-- frenaba el «sin cupos») y el aviso de venta le llegaba a el contacto del proveedor (el dueño) al instante, antes de poder pasarla a otro barco.
--
-- convert_quote_alternative(): lo mismo que convert_quote (mismo pago, mismo reparto, mismo «por verificar» del asesor y, si ya pagó en
-- línea, ese pago) pero UNO de los productos de la cotización (p_item) nace con operador alternativo, igual que en Nueva venta
-- (create_alternative_sale):
--   · no ocupa cupos del habitual ni lo frena el «sin cupos»;
--   · el aviso de venta sale ya con los destinatarios correctos: a un número ligado a un proveedor («Es de…», contacto → proveedor) no le llega;
--   · el valor a pagar al operador queda fijo en la reserva y entra en el historial (booking_assignments).
--   p_data: igual que create_alternative_sale (provider_id o new_provider, operator_id opcional, cost_cop, reason, contacto).
-- Los demás productos de la cotización siguen con su capacidad habitual.
--
-- Cómo: quote_make_sale (la que crea las reservas de la cotización) pone, antes de crear cada reserva, la asignación de ESE producto
-- (parasail.assignment, la misma que usa create_alternative_sale y que lee el disparador bookings_aa_fulfillment_t). Fuera de esta
-- función la asignación queda vacía: convert_quote y el pago en línea siguen exactamente igual.
--
-- Requiere 20270221000000_alternative_operator.sql. Cambia una línea de quote_make_sale (si no la encuentra tal cual, no aplica nada)
-- y AGREGA dos funciones. Idempotente.
-- ============================================================================================================

begin;

do $$
begin
  if to_regprocedure('public.fulfillment_apply(uuid, jsonb, boolean)') is null then
    raise exception 'Primero aplica aplicar-operador-alternativo.sql (20270221000000_alternative_operator.sql).';
  end if;
end $$;

-- ---------- 1. La asignación del producto que va con operador alternativo (solo dentro de convert_quote_alternative) ----------
-- Devuelve el jsonb {provider_id, operator_id} si p_item es el producto elegido; si no, '' (reserva habitual).
create or replace function public.quote_alt_assignment(p_item uuid) returns text
language plpgsql set search_path = public as
$$
declare a jsonb;
begin
  begin
    a := nullif(current_setting('parasail.quote_alt', true), '')::jsonb;
  exception when others then a := null;
  end;
  if a is null or (a->>'item_id') is distinct from p_item::text then return ''; end if;
  return jsonb_build_object('provider_id', a->>'provider_id', 'operator_id', a->>'operator_id')::text;
end $$;
revoke all on function public.quote_alt_assignment(uuid) from public, anon, authenticated;

-- ---------- 2. quote_make_sale: la asignación de cada producto justo antes de crear su reserva ----------
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise exception 'Parche de %: la función no existe en esta base', p_name; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $$;

select pg_temp.patch_fn('quote_make_sale',
  $q$insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id,$q$,
  $q$perform set_config('parasail.assignment', public.quote_alt_assignment(it.id), true);
    insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id,$q$);

-- ---------- 3. Convertir la cotización con un producto en operador alternativo ----------
create or replace function public.convert_quote_alternative(p_id uuid, p_amount int, p_method text, p_received_by text, p_sale_date date,
                                                            p_item uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare
  r text; q public.quotes; it public.quote_items; prov uuid; op uuid; np jsonb := p_data->'new_provider';
  first_id uuid; bid uuid; d jsonb;
begin
  r := public.require_role('admin', 'advisor');
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  select * into it from public.quote_items where id = p_item and quote_id = p_id;
  if not found then raise exception 'quote_item_required'; end if;
  if length(btrim(coalesce(p_data->>'reason', ''))) < 5 then raise exception 'reason_required'; end if;
  if coalesce(p_data->>'cost_cop', '') !~ '^[0-9]{1,9}$' then raise exception 'cost_required'; end if;

  -- Proveedor (a quien se le paga) y operador: igual que create_alternative_sale.
  if nullif(p_data->>'provider_id', '') is not null then
    select p.id into prov from public.providers p where p.id = (p_data->>'provider_id')::uuid and p.active;
  elsif jsonb_typeof(np) = 'object' and length(btrim(coalesce(np->>'name', ''))) >= 2 then
    select p.id into prov from public.providers p where lower(btrim(p.name)) = lower(btrim(np->>'name')) and p.active;
    if prov is null then
      if exists (select 1 from public.providers p where lower(btrim(p.name)) = lower(btrim(np->>'name'))) then raise exception 'provider_inactive'; end if;
      insert into public.providers (name, contact_name, phone, notes)
      values (btrim(np->>'name'), nullif(btrim(coalesce(np->>'contact_name', '')), ''), nullif(btrim(coalesce(np->>'phone', '')), ''),
              'Operador alternativo (creado desde una cotización)')
      returning providers.id into prov;
    end if;
  end if;
  if prov is null then raise exception 'provider_required'; end if;
  if nullif(p_data->>'operator_id', '') is not null then
    select p.id into op from public.providers p where p.id = (p_data->>'operator_id')::uuid and p.active;
    if op is null then raise exception 'operator_required'; end if;
  else
    op := prov;
  end if;

  -- La venta, con el mismo camino de convert_quote; solo el producto elegido nace alternativo.
  perform set_config('parasail.quote_alt', jsonb_build_object('item_id', it.id, 'provider_id', prov, 'operator_id', op)::text, true);
  if q.online_paid_cop is not null then
    first_id := public.quote_make_sale(p_id, q.online_paid_cop, 'bold', 'us', true, q.online_payment_id, auth.uid(), true, null);
  else
    first_id := public.quote_make_sale(p_id, coalesce(p_amount, 0), p_method, p_received_by, false, null, auth.uid(), r = 'admin', p_sale_date);
  end if;
  perform set_config('parasail.quote_alt', '', true);
  perform set_config('parasail.assignment', '', true);

  select booking_id into bid from public.quote_items where id = it.id;
  if bid is null or not exists (select 1 from public.bookings b where b.id = bid and b.fulfillment = 'alternative') then
    raise exception 'quote_alternative_failed';
  end if;

  -- Valor a pagar e historial (el proveedor y el operador ya quedaron en la reserva).
  d := (p_data - 'new_provider' - 'mode') || jsonb_build_object('mode', 'alternative', 'provider_id', prov, 'operator_id', op);
  perform public.fulfillment_apply(bid, d, true);
  return first_id;
end $$;
revoke all on function public.convert_quote_alternative(uuid, int, text, text, date, uuid, jsonb) from public, anon;
grant execute on function public.convert_quote_alternative(uuid, int, text, text, date, uuid, jsonb) to authenticated, service_role;
comment on function public.convert_quote_alternative(uuid, int, text, text, date, uuid, jsonb) is
  'Cotización → Confirmar venta con «Operador alternativo»: como convert_quote, pero el producto p_item nace con otro operador (sin cupos del habitual ni aviso a su contacto).';

notify pgrst, 'reload schema';

commit;

-- Verificación (debe dar true, true):
-- select to_regprocedure('public.convert_quote_alternative(uuid, int, text, text, date, uuid, jsonb)') is not null as funcion_nueva,
--        position('quote_alt_assignment' in pg_get_functiondef('public.quote_make_sale'::regproc)) > 0 as cotizacion_lista;
