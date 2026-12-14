-- ============================================================================================================
-- Cambio de HORARIO de una reserva (si el cliente lo decide)
--
-- Hasta ahora el panel solo permitía cambiar la FECHA de una reserva. Esta migración permite cambiar también el horario:
--   · Reserva de la web (source = 'web'): el horario es `slot_id` (p. ej. morning = 5:00 a. m., afternoon = 5:00 p. m.).
--   · Venta manual (source = 'manual'): el horario es `start_time` ('HH:MM'); su `slot_id` es siempre 'manual'.
-- Dos caminos, igual que la fecha:
--   · Administrador, directo: admin_update_booking acepta `slot_id` / `start_time` (y la fecha) en el mismo cambio.
--   · Asesor o proveedor: report_change («cambio por solicitud del cliente», etc.) acepta la nueva fecha y/o el nuevo horario y queda
--     PENDIENTE; el administrador lo aprueba con decide_change y recién entonces cambia la reserva.
-- Todo queda en booking_changes (horario original y nuevo) y en la auditoría. Un cambio solo de horario cuenta como reprogramación
-- (reschedule_count y estado «reprogramada»), igual que uno de fecha. NO cambia precios ni comisiones.
--
-- SOLO AGREGA columnas y reemplaza tres funciones (+ una vista con columnas nuevas al final): no borra ni reescribe datos. Es idempotente
-- (se puede aplicar dos veces). Va dentro de una transacción: si algo falla, no se aplica nada.
-- ============================================================================================================
begin;

-- ---------- Historial: horario original y nuevo ----------
alter table public.booking_changes
  add column if not exists original_slot_id text,
  add column if not exists new_slot_id text check (new_slot_id is null or new_slot_id ~ '^[a-z0-9_]{2,30}$'),
  add column if not exists original_start_time text,
  add column if not exists new_start_time text check (new_start_time is null or new_start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- ---------- Horarios válidos por experiencia (los mismos de src/config/experiences.ts; una prueba comprueba que coincidan) ----------
create or replace function public.valid_slot(p_experience text, p_slot text) returns boolean
language sql immutable as
$$
  select case p_experience
    when 'parasail' then false -- PENDIENTE: horarios de la web de Parasail (src/config/experiences.ts)
    else false
  end
$$;

-- Valida el horario nuevo de una reserva: reserva de la web → un horario de su experiencia; venta manual → una hora HH:MM.
create or replace function public.check_booking_time(p_booking public.bookings, p_slot text, p_start_time text, p_experience text default null) returns void
language plpgsql immutable set search_path = public as
$$
declare exp text := coalesce(p_experience, p_booking.experience_id);
begin
  if p_slot is not null then
    if p_booking.source <> 'web' then raise exception 'slot_not_for_manual_sale'; end if;
    if not public.valid_slot(exp, p_slot) then raise exception 'invalid_slot'; end if;
  end if;
  if p_start_time is not null then
    if p_booking.source = 'web' then raise exception 'start_time_not_for_web'; end if;
    if p_start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_start_time'; end if;
  end if;
end $$;

-- ---------- Un cambio solo de horario también cuenta como reprogramación (el de fecha ya lo cuenta bookings_state_sync) ----------
-- Se ejecuta solo cuando la fecha NO cambió: si cambian fecha y horario a la vez, la cuenta una sola vez bookings_state_sync_t.
create or replace function public.bookings_time_change() returns trigger language plpgsql set search_path = public as
$$
begin
  if new.date is not distinct from old.date
     and (new.slot_id is distinct from old.slot_id or new.start_time is distinct from old.start_time) then
    new.reschedule_count := old.reschedule_count + 1;
    if new.booking_status in ('confirmed', 'reschedule_requested') then new.booking_status := 'rescheduled'; end if;
  end if;
  return new;
end $$;
drop trigger if exists bookings_time_change_t on public.bookings;
create trigger bookings_time_change_t before update on public.bookings for each row execute function public.bookings_time_change();

-- ---------- Administrador: edición directa (fecha y/o horario) ----------
create or replace function public.admin_update_booking(p_id uuid, p_patch jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare allowed text[] := array['provider_id', 'advisor_id', 'discount_cop', 'total_cop', 'notes', 'date', 'holder_name', 'holder_phone', 'holder_email', 'lodging', 'experience_id',
                                'slot_id', 'start_time'];
        k text; b public.bookings; new_slot text; new_time text; new_date date; changed boolean;
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'field_not_allowed: %', k; end if;
  end loop;
  if p_patch ? 'experience_id' and (p_patch->>'experience_id') not in ('parasail') then raise exception 'invalid_experience'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  -- El precio de lo que se compró en línea (Bold) es fijo: ni precio ni descuento se editan. Las ventas manuales (WhatsApp / llamada) sí.
  if b.source = 'web' and (p_patch ? 'total_cop' or p_patch ? 'discount_cop') then raise exception 'web_price_locked'; end if;

  -- Horario nuevo: solo cuenta si es distinto al actual. Reserva de la web → slot_id; venta manual → start_time.
  new_slot := case when p_patch ? 'slot_id' then nullif(btrim(p_patch->>'slot_id'), '') end;
  new_time := case when p_patch ? 'start_time' then nullif(btrim(p_patch->>'start_time'), '') end;
  new_date := case when p_patch ? 'date' then (p_patch->>'date')::date end;
  if p_patch ? 'slot_id' and new_slot is null then raise exception 'invalid_slot'; end if;
  if p_patch ? 'start_time' and new_time is null then raise exception 'invalid_start_time'; end if;
  if new_slot is not null or new_time is not null then
    if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
    perform public.check_booking_time(b, new_slot, new_time, case when p_patch ? 'experience_id' then p_patch->>'experience_id' end);
  end if;
  changed := new_date is distinct from b.date and new_date is not null
             or (new_slot is not null and new_slot is distinct from b.slot_id)
             or (new_time is not null and new_time is distinct from b.start_time);

  perform public.set_reason(p_reason);
  update public.bookings set
    provider_id = case when p_patch ? 'provider_id' then nullif(p_patch->>'provider_id', '')::uuid else provider_id end,
    advisor_id = case when p_patch ? 'advisor_id' then nullif(p_patch->>'advisor_id', '')::uuid else advisor_id end,
    discount_cop = case when p_patch ? 'discount_cop' then (p_patch->>'discount_cop')::int else discount_cop end,
    total_cop = case when p_patch ? 'total_cop' then (p_patch->>'total_cop')::int else total_cop end,
    notes = case when p_patch ? 'notes' then nullif(btrim(p_patch->>'notes'), '') else notes end,
    date = case when p_patch ? 'date' then (p_patch->>'date')::date else date end,
    holder_name = case when p_patch ? 'holder_name' then btrim(p_patch->>'holder_name') else holder_name end,
    holder_phone = case when p_patch ? 'holder_phone' then btrim(p_patch->>'holder_phone') else holder_phone end,
    holder_email = case when p_patch ? 'holder_email' then btrim(p_patch->>'holder_email') else holder_email end,
    lodging = case when p_patch ? 'lodging' then btrim(p_patch->>'lodging') else lodging end,
    experience_id = case when p_patch ? 'experience_id' then p_patch->>'experience_id' else experience_id end,
    slot_id = coalesce(new_slot, slot_id),
    start_time = coalesce(new_time, start_time)
  where id = p_id;
  if changed then
    insert into public.booking_changes (booking_id, kind, reason, reported_by, reported_role, original_date, new_date,
                                        original_slot_id, new_slot_id, original_start_time, new_start_time,
                                        approval_status, decided_by, decided_at, applied_at, admin_comment)
    values (p_id, 'admin_reschedule', p_reason, auth.uid(), 'admin', b.date, case when new_date is distinct from b.date then new_date end,
            case when new_slot is not null and new_slot is distinct from b.slot_id then b.slot_id end, case when new_slot is not null and new_slot is distinct from b.slot_id then new_slot end,
            case when new_time is not null and new_time is distinct from b.start_time then b.start_time end, case when new_time is not null and new_time is distinct from b.start_time then new_time end,
            'approved', auth.uid(), now(), now(), 'Cambio directo del administrador');
  end if;
end $$;

-- ---------- Asesor / proveedor / administrador: solicitar el cambio (queda pendiente hasta que el administrador lo apruebe) ----------
-- La firma cambia (dos parámetros nuevos al final): se borra la anterior para que la API no encuentre dos funciones con el mismo nombre.
drop function if exists public.report_change(uuid, text, text, date, text, jsonb, text);
create or replace function public.report_change(p_booking uuid, p_kind text, p_reason text, p_new_date date default null,
                                                 p_new_experience text default null, p_correction jsonb default null, p_evidence text default null,
                                                 p_new_slot text default null, p_new_start_time text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; r text := public.require_role('admin', 'advisor', 'provider'); new_id uuid; k text; needs boolean; today date := public.bogota_date(now());
        slot text := nullif(btrim(coalesce(p_new_slot, '')), ''); tm text := nullif(btrim(coalesce(p_new_start_time, '')), '');
begin
  b := public.visible_booking(p_booking);
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  if p_kind = 'admin_reschedule' then raise exception 'invalid_kind'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if p_kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule') then
    if slot is null and tm is null then
      -- Solo la fecha (como siempre): debe ser futura y distinta a la actual.
      if p_new_date is null or p_new_date < today or p_new_date = b.date then raise exception 'invalid_new_date'; end if;
    else
      -- Con horario: la fecha es opcional (si no se manda, es la misma), pero no puede ser pasada y algo tiene que cambiar.
      if p_new_date is not null and p_new_date < today then raise exception 'invalid_new_date'; end if;
      perform public.check_booking_time(b, slot, tm);
      if (p_new_date is null or p_new_date = b.date) and (slot is null or slot = b.slot_id) and (tm is null or tm is not distinct from b.start_time) then
        raise exception 'nothing_to_change';
      end if;
    end if;
  elsif slot is not null or tm is not null then
    raise exception 'invalid_kind';
  end if;
  if p_kind = 'experience_change' and (p_new_experience is null or p_new_experience = b.experience_id) then raise exception 'invalid_experience'; end if;
  if p_kind = 'data_correction' then
    if p_correction is null or p_correction = '{}'::jsonb then raise exception 'correction_required'; end if;
    for k in select jsonb_object_keys(p_correction) loop
      if k not in ('holder_name', 'holder_phone', 'holder_email', 'lodging', 'notes') then raise exception 'field_not_allowed: %', k; end if;
    end loop;
  end if;

  needs := p_kind not in ('no_show', 'other');
  insert into public.booking_changes (booking_id, kind, reason, reported_by, reported_role, original_date, new_date, new_experience_id, correction, evidence, approval_status,
                                      original_slot_id, new_slot_id, original_start_time, new_start_time)
  values (p_booking, p_kind, btrim(p_reason), auth.uid(), r, b.date, p_new_date, p_new_experience, p_correction, nullif(btrim(coalesce(p_evidence, '')), ''),
          case when needs then 'pending' else 'not_required' end,
          case when slot is not null then b.slot_id end, case when slot is distinct from b.slot_id then slot end,
          case when tm is not null then b.start_time end, case when tm is distinct from b.start_time then tm end)
  returning booking_changes.id into new_id;

  if p_kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule') and b.booking_status = 'confirmed' then
    update public.bookings set booking_status = 'reschedule_requested' where bookings.id = p_booking;
  elsif p_kind = 'no_show' then
    perform public.set_attendance(p_booking, 'no_show', p_reason);
    update public.booking_changes set applied_at = now() where booking_changes.id = new_id;
  elsif p_kind = 'other' then
    perform public.set_attendance(p_booking, 'incident', p_reason);
    update public.booking_changes set applied_at = now() where booking_changes.id = new_id;
  end if;
  return new_id;
end $$;

-- ---------- Administrador: aprobar o rechazar (al aprobar se aplican fecha y/o horario) ----------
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
      update public.bookings set booking_status = case when reschedule_count > 0 then 'rescheduled' else 'confirmed' end where id = c.booking_id;
    end if;
    update public.booking_changes set approval_status = 'rejected', decided_by = auth.uid(), decided_at = now(), admin_comment = btrim(p_comment) where id = p_id;
  end if;
end $$;

-- ---------- Vista de novedades: las columnas nuevas van AL FINAL (así la vista se puede reemplazar sin tocar lo existente) ----------
create or replace view public.my_changes as
select c.id, c.booking_id, c.kind, c.reason, c.reported_at, c.original_date, c.new_date, c.new_experience_id, c.evidence,
       c.approval_status, c.decided_at, c.admin_comment, c.applied_at,
       b.holder_name, b.experience_id, b.date as booking_date,
       case when public.app_role() = 'admin' then rs.full_name end as reported_by_name,
       c.original_slot_id, c.new_slot_id, c.original_start_time, c.new_start_time
from public.booking_changes c
join public.bookings b on b.id = c.booking_id
left join public.staff rs on rs.user_id = c.reported_by
where public.app_role() is not null and (public.app_role() = 'admin' or c.reported_by = auth.uid());
revoke all on public.my_changes from public, anon, authenticated;
grant select on public.my_changes to authenticated;

-- ---------- Permisos de ejecución (solo usuarios con sesión; el rol se valida dentro de cada función) ----------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('admin_update_booking', 'report_change', 'decide_change')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;
-- Utilidades internas: no invocables por la API de usuarios.
revoke all on function public.valid_slot(text, text), public.check_booking_time(public.bookings, text, text, text) from public, anon, authenticated;

commit;
