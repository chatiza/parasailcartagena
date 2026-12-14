-- ============================================================================================================
-- Una reserva reprogramada (de fecha o de horario) SIGUE «Confirmada»
--
-- Antes, al cambiar la fecha o el horario de una reserva, su estado pasaba a «Reprogramada» (azul) y dejaba de verse como las demás
-- confirmadas. Eso era engañoso: la reserva sigue confirmada y pagada; lo único que cambió es cuándo es. Ahora:
--   · El estado se queda en «Confirmada» (verde). «Reprogramación solicitada» se mantiene mientras haya un cambio pendiente de aprobar.
--   · Que se reprogramó se ve APARTE: «(reprog.)» junto a la fecha en la lista, y «Fecha original» y el conteo de reprogramaciones
--     (reschedule_count) en la ficha. Los reportes de reprogramaciones y el KPI del dashboard ya usaban reschedule_count, no el estado.
--   · Las que ya estaban en «Reprogramada» vuelven a «Confirmada» (su reschedule_count, la fecha original y el historial no se tocan).
--   · El valor 'rescheduled' sigue permitido en la base (no se borra del check) y las consultas que lo mencionan siguen sirviendo.
--
-- Reemplaza dos funciones de disparador y decide_change, y corrige datos con un UPDATE (queda en la auditoría con su motivo). Es idempotente:
-- se puede aplicar dos veces. Va dentro de una transacción: si algo falla, no se aplica nada.
-- ============================================================================================================
begin;

-- ---------- Cambio de fecha: ya no pasa a «reprogramada» ----------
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
      -- La reserva SIGUE «confirmada»: que se reprogramó se ve en la fecha («reprog.») y en reschedule_count, no en el estado.
      -- Si estaba en «reprogramación solicitada» (pendiente de aprobar), al aplicarse el cambio vuelve a «confirmada».
      if new.booking_status = 'reschedule_requested' then new.booking_status := 'confirmed'; end if;
    end if;
    if new.booking_status = 'cancelled' and old.booking_status <> 'cancelled' then
      new.cancelled_at := now();
      new.cancel_reason := coalesce(nullif(btrim(new.cancel_reason), ''), 'sin motivo registrado');
    end if;
    money_changed := new.provider_id is distinct from old.provider_id or new.total_cop is distinct from old.total_cop
      or new.discount_cop is distinct from old.discount_cop or new.adults is distinct from old.adults
      or new.children is distinct from old.children or new.experience_id is distinct from old.experience_id; -- la fecha no recalcula: reprogramar no cambia la comisión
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
      c := public.commission_for(new.provider_id, new.experience_id, new.date, new.adults, new.children, new.total_cop - new.discount_cop);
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

-- ---------- Cambio solo de horario: cuenta la reprogramación pero la reserva sigue «confirmada» ----------
create or replace function public.bookings_time_change() returns trigger language plpgsql set search_path = public as
$$
begin
  if new.date is not distinct from old.date
     and (new.slot_id is distinct from old.slot_id or new.start_time is distinct from old.start_time) then
    new.reschedule_count := old.reschedule_count + 1;
    if new.booking_status = 'reschedule_requested' then new.booking_status := 'confirmed'; end if;
  end if;
  return new;
end $$;

-- ---------- Rechazar una solicitud: la reserva vuelve a «confirmada» (haya sido reprogramada antes o no) ----------
create or replace function public.decide_change(p_id uuid, p_approve boolean, p_comment text default null) returns void
language plpgsql security definer set search_path = public as
$$
declare c public.booking_changes; b public.bookings; k text; v text;
begin
  perform public.require_role('admin');
  select * into c from public.booking_changes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if c.approval_status <> 'pending' then raise exception 'already_decided'; end if;
  if not p_approve and length(btrim(coalesce(p_comment, ''))) < 3 then raise exception 'comment_required'; end if;
  select * into b from public.bookings where id = c.booking_id for update;
  perform public.set_reason(concat_ws(' · ', c.kind, c.reason, p_comment));

  if p_approve then
    if c.kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule') then
      -- Fecha y/o horario: lo que la solicitud no trae se queda como está.
      update public.bookings set date = coalesce(c.new_date, date), slot_id = coalesce(c.new_slot_id, slot_id), start_time = coalesce(c.new_start_time, start_time)
       where id = c.booking_id;
      update public.booking_changes set original_date = b.date,
             original_slot_id = case when c.new_slot_id is not null then b.slot_id end,
             original_start_time = case when c.new_start_time is not null then b.start_time end
       where id = p_id;
    elsif c.kind in ('client_cancel', 'provider_cancel') then
      update public.bookings set booking_status = 'cancelled', cancel_reason = c.reason where id = c.booking_id;
    elsif c.kind = 'experience_change' then
      update public.bookings set experience_id = c.new_experience_id where id = c.booking_id;
    elsif c.kind = 'data_correction' then
      update public.bookings set
        holder_name = coalesce(btrim(c.correction->>'holder_name'), holder_name),
        holder_phone = coalesce(btrim(c.correction->>'holder_phone'), holder_phone),
        holder_email = coalesce(btrim(c.correction->>'holder_email'), holder_email),
        lodging = coalesce(btrim(c.correction->>'lodging'), lodging),
        notes = case when nullif(btrim(coalesce(c.correction->>'notes', '')), '') is null then notes
                     else coalesce(notes || E'\n', '') || btrim(c.correction->>'notes') end
      where id = c.booking_id;
    end if;
    update public.booking_changes set approval_status = 'approved', decided_by = auth.uid(), decided_at = now(), admin_comment = nullif(btrim(coalesce(p_comment, '')), ''), applied_at = now() where id = p_id;
  else
    if c.kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule') and b.booking_status = 'reschedule_requested'
       and not exists (select 1 from public.booking_changes o where o.booking_id = c.booking_id and o.id <> p_id and o.approval_status = 'pending'
                       and o.kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule')) then
      update public.bookings set booking_status = 'confirmed' where id = c.booking_id;
    end if;
    update public.booking_changes set approval_status = 'rejected', decided_by = auth.uid(), decided_at = now(), admin_comment = btrim(p_comment) where id = p_id;
  end if;
end $$;

-- ---------- Las que ya quedaron «Reprogramada» vuelven a «Confirmada» ----------
do $$
begin
  perform public.set_reason('Una reserva reprogramada sigue «Confirmada»: la reprogramación se ve en la fecha');
  update public.bookings set booking_status = 'confirmed' where booking_status = 'rescheduled';
end $$;

commit;
