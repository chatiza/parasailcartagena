-- ============================================================================================================
-- Todo el valor neto del proveedor se toma de Productos (también las ventas de la web)
--
-- Antes: las ventas de la web (Parasail) no traen producto y su pago al proveedor salía de las reglas de
-- Proveedores → «Valor a pagar». Ahora hay UN solo lugar, Productos:
--   · web_product_for(experiencia): el producto del catálogo que usan las ventas de la web de esa experiencia = el que tiene
--     esa «Experiencia de la web» y valor neto; si hay varios, el activo de menor orden (sort, luego nombre).
--   · Reserva nueva sin proveedor: toma el de su producto; si no trae producto, el del producto de su experiencia; si no, el
--     proveedor por experiencia (como antes).
--   · Pago al proveedor: el valor neto de su producto, o el del producto de su experiencia; las reglas por experiencia quedan
--     solo como respaldo de lo anterior.
--   · Las reglas vigentes por experiencia cuyo valor ya está en su producto (mismo proveedor) se DESACTIVAN: quedan como
--     historial. Las reservas que ya tienen su valor calculado lo conservan.
--
-- Agrega una función y reemplaza bookings_default_provider y bookings_state_sync (mismo comportamiento + lo anterior).
-- Es idempotente y va dentro de una transacción.
-- ============================================================================================================
begin;

create or replace function public.web_product_for(p_experience text) returns uuid
language sql stable set search_path = public as
$$
  select sp.id from public.sale_products sp join public.product_provider_net n on n.product_id = sp.id
   where p_experience is not null and sp.experience_id = p_experience
   order by sp.active desc, sp.sort, sp.name, sp.id limit 1
$$;

create or replace function public.bookings_default_provider() returns trigger language plpgsql security definer set search_path = public as
$$
begin
  if new.provider_id is null then
    begin
      select n.provider_id into new.provider_id
        from public.product_provider_net n join public.providers p on p.id = n.provider_id and p.active
       where n.product_id = coalesce(new.product_id, public.web_product_for(new.experience_id));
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

-- Igual que 20270108000000; cambia solo el producto con que se calcula: el de la reserva o, si no trae, el de su experiencia.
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
      -- El valor neto del producto (el de la reserva o, si no trae, el de su experiencia); si no hay, la regla anterior.
      c := coalesce(public.product_commission_for(coalesce(new.product_id, public.web_product_for(new.experience_id)), new.provider_id,
                                                  new.adults, new.children, new.total_cop - new.discount_cop),
                    public.commission_for(new.provider_id, new.experience_id, new.date, new.adults, new.children, new.total_cop - new.discount_cop));
    exception when others then
      raise warning 'comisión no calculada para %: %', new.id, sqlerrm;
      c := null;
      if new.commission_status in ('none', 'void') then new.commission_status := 'none'; end if;
    end;
    if c is null then
      -- Sin valor: si ya había una comisión congelada del mismo proveedor se conserva (no se borra por un cambio de fecha).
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

-- Las reglas vigentes por experiencia que ya tienen su valor en el producto de esa experiencia (mismo proveedor) pasan a historial.
do $$
begin
  perform public.set_reason('El valor neto ahora se toma de Productos: la regla por experiencia queda como historial');
  update public.commission_rules r set active = false
   where r.active and r.valid_to is null and r.experience_id is not null
     and exists (select 1 from public.product_provider_net n
                  where n.product_id = public.web_product_for(r.experience_id) and n.provider_id = r.provider_id);
end $$;

commit;
