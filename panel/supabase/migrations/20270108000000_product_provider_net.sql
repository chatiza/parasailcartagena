-- ============================================================================================================
-- Valor neto del proveedor POR PRODUCTO
--
-- Hasta ahora el valor neto a pagar al proveedor solo se definía por proveedor y experiencia de la web (Parasail),
-- en Proveedores → «Valor a pagar». Los productos del catálogo que no son de la web (tours, traslados, hoteles…) no generaban pago.
-- Ahora cada producto puede tener SU proveedor y SU valor neto (por persona o por reserva), y se edita desde Productos:
--   · product_provider_net: un registro por producto (proveedor, forma y valor). Solo el administrador lo ve: el asesor no ve costos.
--   · admin_set_product_provider_net(producto, proveedor, forma, valor): lo pone, lo cambia o lo quita (proveedor null = quitar).
--   · Reserva nueva sin proveedor y con producto → toma el proveedor del producto (antes que el de la experiencia).
--   · Pago al proveedor: si la reserva es de un producto con valor neto y el proveedor de la reserva es el del producto, manda el
--     valor del producto; si no, sigue la regla de «Valor a pagar» como siempre.
--   · Igual que con las reglas: cambiar el valor de un producto NO toca las reservas que ya tienen su valor calculado (lo conservan).
--
-- Solo agrega una tabla y una función, y reemplaza dos funciones de disparador (bookings_default_provider y bookings_state_sync)
-- con el mismo comportamiento de antes más el producto. Es idempotente y va dentro de una transacción.
-- ============================================================================================================
begin;

create table if not exists public.product_provider_net (
  product_id uuid primary key references public.sale_products (id) on delete cascade,
  provider_id uuid not null references public.providers (id),
  kind text not null check (kind in ('fixed_per_pax', 'fixed_per_booking')),
  amount_cop int not null check (amount_cop between 0 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.product_provider_net enable row level security;
revoke all on public.product_provider_net from anon, authenticated;
grant select on public.product_provider_net to authenticated;
drop policy if exists product_provider_net_admin_select on public.product_provider_net;
create policy product_provider_net_admin_select on public.product_provider_net for select to authenticated using (public.is_admin());
drop trigger if exists audit_product_provider_net on public.product_provider_net;
create trigger audit_product_provider_net after insert or update or delete on public.product_provider_net for each row execute function public.audit_row();

-- Poner, cambiar o quitar (p_provider null) el proveedor y el valor neto de un producto. Solo el administrador.
create or replace function public.admin_set_product_provider_net(p_id uuid, p_provider uuid, p_kind text, p_amount int) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if not exists (select 1 from public.sale_products where id = p_id) then raise exception 'product_not_found'; end if;
  if p_provider is null then
    delete from public.product_provider_net where product_id = p_id;
    return;
  end if;
  if not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_not_found'; end if;
  if p_kind is null or p_kind not in ('fixed_per_pax', 'fixed_per_booking') then raise exception 'invalid_data'; end if;
  if p_amount is null or p_amount < 0 or p_amount > 100000000 then raise exception 'invalid_data'; end if;
  insert into public.product_provider_net (product_id, provider_id, kind, amount_cop, updated_at, updated_by)
  values (p_id, p_provider, p_kind, p_amount, now(), auth.uid())
  on conflict (product_id) do update set provider_id = excluded.provider_id, kind = excluded.kind, amount_cop = excluded.amount_cop,
    updated_at = now(), updated_by = excluded.updated_by;
end $$;
revoke all on function public.admin_set_product_provider_net(uuid, uuid, text, int) from public, anon;
grant execute on function public.admin_set_product_provider_net(uuid, uuid, text, int) to authenticated;

-- Valor neto de una reserva según su producto (null si el producto no tiene valor neto o es de otro proveedor).
-- Igual que commission_for: sin security definer, así quien no es administrador no lee costos (la tabla es solo del administrador);
-- las ventas se escriben por funciones con security definer, que sí la leen.
create or replace function public.product_commission_for(p_product uuid, p_provider uuid, p_adults int, p_children int, p_net_sale int)
returns jsonb language plpgsql stable set search_path = public as
$$
declare n public.product_provider_net; amount int;
begin
  if p_product is null or p_provider is null then return null; end if;
  select * into n from public.product_provider_net where product_id = p_product and provider_id = p_provider;
  if not found then return null; end if;
  amount := least(2000000000, case n.kind when 'fixed_per_pax' then n.amount_cop::numeric * (p_adults + p_children) else n.amount_cop end)::int;
  return jsonb_build_object('source', 'product', 'product_id', n.product_id, 'kind', n.kind, 'amount_cop', n.amount_cop,
                            'net_sale_cop', p_net_sale, 'commission_cop', amount, 'frozen_at', now());
end $$;

-- Reserva nueva sin proveedor → el de su producto; si no, el de su experiencia (como antes). Nunca falla el alta de una reserva.
create or replace function public.bookings_default_provider() returns trigger language plpgsql security definer set search_path = public as
$$
begin
  if new.provider_id is null and new.product_id is not null then
    begin
      select n.provider_id into new.provider_id
        from public.product_provider_net n join public.providers p on p.id = n.provider_id and p.active
       where n.product_id = new.product_id;
    exception when others then
      raise warning 'proveedor del producto no asignado: %', sqlerrm;
    end;
  end if;
  if new.provider_id is null then
    begin
      select ep.provider_id into new.provider_id
        from public.experience_providers ep join public.providers p on p.id = ep.provider_id and p.active
       where ep.experience_id = new.experience_id;
    exception when others then
      raise warning 'proveedor por defecto no asignado: %', sqlerrm;
    end;
  end if;
  return new;
end $$;

-- Estados y valor a pagar de la reserva: igual que antes (20261122000000), más el valor neto del producto.
create or replace function public.bookings_state_sync() returns trigger language plpgsql set search_path = public as
$$
declare c jsonb; active boolean; money_changed boolean;
begin
  if tg_op = 'UPDATE' then
    -- Cierre del pago en línea → estado comercial
    if new.status is distinct from old.status then
      if new.status = 'paid' and (new.booking_status = 'pending_confirmation'
         or (new.booking_status = 'cancelled' and coalesce(new.cancel_reason, '') like 'auto:%')) then
        new.booking_status := 'confirmed'; new.cancel_reason := null; new.cancelled_at := null;
      elsif new.status = 'refunded' and new.booking_status <> 'cancelled' then
        new.booking_status := 'cancelled'; new.cancel_reason := coalesce(new.cancel_reason, 'auto: reembolsada en Bold');
      elsif new.status = 'expired' and new.booking_status = 'pending_confirmation' then
        new.booking_status := 'cancelled'; new.cancel_reason := 'auto: link de pago vencido';
      end if;
    end if;
    -- Reprogramación: se conserva la fecha original y se cuenta el cambio
    if new.date is distinct from old.date then
      new.original_date := coalesce(old.original_date, old.date);
      new.reschedule_count := old.reschedule_count + 1;
      if new.booking_status = 'reschedule_requested' then new.booking_status := 'confirmed'; end if;
    end if;
    if new.booking_status = 'cancelled' and old.booking_status <> 'cancelled' then
      new.cancelled_at := now();
      new.cancel_reason := coalesce(nullif(btrim(new.cancel_reason), ''), 'sin motivo registrado');
    end if;
    money_changed := new.provider_id is distinct from old.provider_id or new.total_cop is distinct from old.total_cop
      or new.discount_cop is distinct from old.discount_cop or new.adults is distinct from old.adults
      or new.children is distinct from old.children or new.experience_id is distinct from old.experience_id
      or new.product_id is distinct from old.product_id; -- la fecha no recalcula: reprogramar no cambia la comisión
    if money_changed and old.commission_status in ('in_settlement', 'paid') then
      raise exception 'commission_locked' using hint = 'La comisión ya está en una liquidación; anula la liquidación o registra un ajuste.';
    end if;
  else
    money_changed := true;
    if new.booking_status = 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now()); end if;
  end if;

  -- Comisión: se congela al confirmarse con proveedor; se recalcula solo mientras esté pendiente y la reserva cambie.
  active := new.booking_status in ('confirmed', 'rescheduled', 'completed');
  if new.booking_status = 'cancelled' then
    if new.commission_status = 'pending' then new.commission_status := 'void'; end if;
  elsif new.provider_id is null then
    if new.commission_status in ('pending', 'void') then
      new.commission_status := 'none'; new.commission_cop := null; new.commission_rule := null;
    end if;
  elsif active and (new.commission_status in ('none', 'void')
        or (new.commission_status = 'pending' and money_changed and coalesce(new.commission_rule->>'kind', '') <> 'manual_override')) then
    begin
      -- Primero el valor neto del producto (si es del mismo proveedor); si no hay, la regla de «Valor a pagar».
      c := coalesce(public.product_commission_for(new.product_id, new.provider_id, new.adults, new.children, new.total_cop - new.discount_cop),
                    public.commission_for(new.provider_id, new.experience_id, new.date, new.adults, new.children, new.total_cop - new.discount_cop));
    exception when others then
      raise warning 'comisión no calculada para %: %', new.id, sqlerrm;
      c := null;
      if new.commission_status in ('none', 'void') then new.commission_status := 'none'; end if;
    end;
    if c is null then
      -- Sin regla vigente: si ya había una comisión congelada del mismo proveedor se conserva (no se borra por un cambio de fecha).
      if tg_op = 'UPDATE' and new.commission_status = 'pending' and new.provider_id is not distinct from old.provider_id then
        null;
      else
        new.commission_status := 'none'; new.commission_cop := null; new.commission_rule := null;
      end if;
    else
      new.commission_status := 'pending'; new.commission_cop := (c->>'commission_cop')::int; new.commission_rule := c;
    end if;
  end if;
  return new;
end $$;

commit;
