-- ============================================================================================================
-- Dashboard administrativo · Parte 3: vistas y funciones de operación.
-- Toda función valida el rol DENTRO de la base (no basta con ocultar botones). Se ejecutan con el JWT del usuario.
-- ============================================================================================================

-- ---------- Finanzas por reserva (derivadas del ledger) ----------
create or replace view public.booking_finance with (security_invoker = true) as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'pending_verification'), 0)::int as unverified_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

-- Misma cuenta, pero SIN security_invoker: solo la usa ops_bookings (que filtra por rol) para que asesores y proveedores no necesiten permiso sobre payments.
create or replace view public.booking_finance_def as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

-- Vista para el administrador: la reserva completa con su estado de pago derivado. El RLS de bookings (solo admin) aplica.
create or replace view public.admin_bookings with (security_invoker = true) as
select
  b.id, b.created_at, b.updated_at, b.date, b.slot_id, b.experience_id, b.duration_id, b.adults, b.children,
  (b.adults + b.children) as pax,
  b.holder_name, b.holder_email, b.holder_phone, b.lodging, b.lang,
  b.status as online_status, b.booking_status, b.attendance_status,
  b.total_cop, b.discount_cop, (b.total_cop - b.discount_cop) as payable_cop,
  round(b.total_cop::numeric / nullif(b.adults + b.children, 0))::int as unit_price_cop,
  b.amount_due_cop as deposit_cop,
  f.received_cop, f.refunded_cop, (f.received_cop - f.refunded_cop) as net_paid_cop, f.unverified_cop, f.unverified_n,
  case when (f.received_cop - f.refunded_cop) > 0 and b.booking_status <> 'cancelled'
       then greatest(b.total_cop - b.discount_cop - (f.received_cop - f.refunded_cop), 0) else 0 end as balance_due_cop,
  case
    when f.refunded_cop > 0 and f.received_cop - f.refunded_cop <= 0 then 'refunded'
    when f.refunded_cop > 0 then 'partial_refund'
    when f.unverified_n > 0 and f.received_cop - f.refunded_cop < b.total_cop - b.discount_cop then 'in_verification'
    when f.received_cop - f.refunded_cop > 0 and f.received_cop - f.refunded_cop >= b.total_cop - b.discount_cop then 'paid'
    when f.received_cop - f.refunded_cop > 0 then 'partial'
    else 'pending' end as payment_status,
  (b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')) as is_sale,
  b.original_date, b.reschedule_count, b.cancel_reason, b.cancelled_at, b.notes, b.source,
  b.provider_id, pr.name as provider_name, b.advisor_id, st.full_name as advisor_name,
  b.commission_cop, b.commission_rule, b.commission_status, b.settlement_id,
  b.bold_payment_id,
  coalesce(b.attribution->>'utm_source', case when b.attribution->>'fbclid' is not null then 'facebook'
    when b.attribution->>'gclid' is not null then 'google' else 'directo' end) as origin
from public.bookings b
join public.booking_finance f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id;

-- Vista operativa para asesores y proveedores: SIN precios, pagos ni comisiones. El filtro de filas vive en la vista
-- (propietario = postgres), por eso ellos no necesitan —ni tienen— permiso sobre la tabla bookings.
create or replace view public.ops_bookings as
select
  b.id, b.date, b.slot_id, b.experience_id, b.adults, b.children, (b.adults + b.children) as pax,
  b.booking_status, b.attendance_status,
  b.holder_name,
  case when public.app_role() in ('admin', 'advisor') then b.holder_phone end as holder_phone,
  case when public.app_role() in ('admin', 'advisor') then b.lodging end as lodging,
  case when public.app_role() in ('admin', 'advisor') then pr.name end as provider_name,
  case when public.app_role() in ('admin', 'advisor') and (f.received_cop - f.refunded_cop) > 0
       then greatest(b.total_cop - b.discount_cop - (f.received_cop - f.refunded_cop), 0) end as balance_due_cop,
  b.notes, b.original_date, b.reschedule_count,
  (select count(*) from public.booking_changes c where c.booking_id = b.id and c.approval_status = 'pending')::int as pending_changes
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() = 'admin'
       or (public.app_role() = 'advisor' and (b.advisor_id = auth.uid() or b.advisor_id is null))
       or (public.app_role() = 'provider' and b.provider_id = public.app_provider_id()));

revoke all on public.booking_finance, public.booking_finance_def, public.admin_bookings, public.ops_bookings from public, anon, authenticated;
grant select on public.booking_finance, public.admin_bookings, public.ops_bookings to authenticated; -- booking_finance es invoker: RLS deja ver solo al administrador
grant select on public.booking_finance, public.admin_bookings to service_role;

-- ---------- Utilidades ----------
create or replace function public.require_role(variadic p_roles text[]) returns text
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.app_role();
begin
  if r is null or not (r = any(p_roles)) then raise exception 'forbidden' using errcode = '42501'; end if;
  return r;
end $$;

create or replace function public.net_paid(p_booking uuid) returns int language sql stable security definer set search_path = public as
$$ select coalesce(sum(case when kind = 'refund' then -amount_cop else amount_cop end), 0)::int from public.payments where booking_id = p_booking and status = 'approved' $$;

-- Reserva visible para el rol de quien llama (admin: todas; asesor: asignadas o sin asignar; proveedor: las suyas).
create or replace function public.visible_booking(p_id uuid) returns public.bookings
language plpgsql stable security definer set search_path = public as
$$
declare b public.bookings; r text := public.require_role('admin', 'advisor', 'provider');
begin
  select * into b from public.bookings where id = p_id;
  if not found then raise exception 'not_found'; end if;
  if r = 'advisor' and not (b.advisor_id = auth.uid() or b.advisor_id is null) then raise exception 'forbidden' using errcode = '42501'; end if;
  if r = 'provider' and b.provider_id is distinct from public.app_provider_id() then raise exception 'forbidden' using errcode = '42501'; end if;
  if r <> 'admin' and b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then raise exception 'forbidden' using errcode = '42501'; end if;
  return b;
end $$;

create or replace function public.set_reason(p text) returns void language sql as
$$ select set_config('app.reason', coalesce(p, ''), true) $$;

-- ---------- Reservas (administrador) ----------
create or replace function public.admin_update_booking(p_id uuid, p_patch jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare allowed text[] := array['provider_id', 'advisor_id', 'discount_cop', 'total_cop', 'notes', 'date', 'holder_name', 'holder_phone', 'holder_email', 'lodging', 'experience_id'];
        k text; b public.bookings;
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'field_not_allowed: %', k; end if;
  end loop;
  if p_patch ? 'experience_id' and (p_patch->>'experience_id') not in ('parasail') then raise exception 'invalid_experience'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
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
    experience_id = case when p_patch ? 'experience_id' then p_patch->>'experience_id' else experience_id end
  where id = p_id;
  if p_patch ? 'date' and (p_patch->>'date')::date is distinct from b.date then
    insert into public.booking_changes (booking_id, kind, reason, reported_by, reported_role, original_date, new_date, approval_status, decided_by, decided_at, applied_at, admin_comment)
    values (p_id, 'admin_reschedule', p_reason, auth.uid(), 'admin', b.date, (p_patch->>'date')::date, 'approved', auth.uid(), now(), now(), 'Cambio directo del administrador');
  end if;
end $$;

create or replace function public.admin_cancel_booking(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  if exists (select 1 from public.bookings where id = p_id and commission_status = 'in_settlement') then raise exception 'commission_locked'; end if;
  perform public.set_reason(p_reason);
  -- Los pagos NO se tocan: un reembolso es una operación aparte (register_refund).
  update public.bookings set booking_status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_id and booking_status <> 'cancelled';
  if not found then raise exception 'not_found_or_already_cancelled'; end if;
end $$;

create or replace function public.set_booking_commission(p_id uuid, p_amount int, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.bookings;
begin
  perform public.require_role('admin');
  if p_amount < 0 then raise exception 'invalid_amount'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if b.provider_id is null then raise exception 'provider_required'; end if;
  if b.commission_status in ('in_settlement', 'paid') then raise exception 'commission_locked'; end if;
  perform public.set_reason(p_reason);
  update public.bookings set commission_cop = p_amount, commission_status = 'pending',
    commission_rule = jsonb_build_object('kind', 'manual_override', 'commission_cop', p_amount, 'reason', btrim(p_reason), 'by', auth.uid(), 'frozen_at', now())
   where id = p_id;
end $$;

-- ---------- Asistencia (administrador, asesor y proveedor) ----------
create or replace function public.set_attendance(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; r text := public.require_role('admin', 'advisor', 'provider'); today date := public.bogota_date(now());
begin
  if p_status not in ('pending', 'attended', 'no_show', 'incident') then raise exception 'invalid_status'; end if;
  if p_status = 'pending' and r <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  b := public.visible_booking(p_id);
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if r <> 'admin' and b.date > today then raise exception 'activity_not_started'; end if;
  perform public.set_reason(coalesce(nullif(btrim(p_note), ''), 'Asistencia registrada por ' || r));
  update public.bookings set
    attendance_status = p_status,
    booking_status = case when p_status in ('attended', 'no_show') and booking_status in ('confirmed', 'rescheduled') then 'completed' else booking_status end,
    notes = case when nullif(btrim(coalesce(p_note, '')), '') is null then notes
                 else coalesce(notes || E'\n', '') || '[' || to_char(now() at time zone 'America/Bogota', 'DD/MM HH24:MI') || ' ' || r || '] ' || btrim(p_note) end
   where id = p_id;
end $$;

-- ---------- Novedades ----------
create or replace function public.report_change(p_booking uuid, p_kind text, p_reason text, p_new_date date default null,
                                                 p_new_experience text default null, p_correction jsonb default null, p_evidence text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; r text := public.require_role('admin', 'advisor', 'provider'); new_id uuid; k text; needs boolean; today date := public.bogota_date(now());
begin
  b := public.visible_booking(p_booking);
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  if p_kind = 'admin_reschedule' then raise exception 'invalid_kind'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if p_kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule') and (p_new_date is null or p_new_date < today or p_new_date = b.date) then
    raise exception 'invalid_new_date';
  end if;
  if p_kind = 'experience_change' and (p_new_experience is null or p_new_experience = b.experience_id) then raise exception 'invalid_experience'; end if;
  if p_kind = 'data_correction' then
    if p_correction is null or p_correction = '{}'::jsonb then raise exception 'correction_required'; end if;
    for k in select jsonb_object_keys(p_correction) loop
      if k not in ('holder_name', 'holder_phone', 'holder_email', 'lodging', 'notes') then raise exception 'field_not_allowed: %', k; end if;
    end loop;
  end if;

  needs := p_kind not in ('no_show', 'other');
  insert into public.booking_changes (booking_id, kind, reason, reported_by, reported_role, original_date, new_date, new_experience_id, correction, evidence, approval_status)
  values (p_booking, p_kind, btrim(p_reason), auth.uid(), r, b.date, p_new_date, p_new_experience, p_correction, nullif(btrim(coalesce(p_evidence, '')), ''),
          case when needs then 'pending' else 'not_required' end)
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
      update public.bookings set date = c.new_date where id = c.booking_id;
      update public.booking_changes set original_date = b.date where id = p_id;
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

-- ---------- Pagos manuales, verificación y reembolsos ----------
create or replace function public.report_manual_payment(p_booking uuid, p_amount int, p_method text, p_occurred timestamptz default now(),
                                                         p_reference text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; id uuid; payable int; pending int;
begin
  perform public.require_role('admin', 'advisor');
  b := public.visible_booking(p_booking);
  perform 1 from public.bookings bk where bk.id = p_booking for update;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  payable := b.total_cop - b.discount_cop;
  select coalesce(sum(amount_cop), 0) into pending from public.payments where booking_id = p_booking and status = 'pending_verification';
  if public.net_paid(p_booking) + pending + p_amount > payable then raise exception 'amount_exceeds_balance'; end if;
  if p_occurred > now() + interval '5 minutes' then raise exception 'future_date'; end if;
  insert into public.payments (booking_id, kind, status, amount_cop, method, reference, note, occurred_at, reported_by, source)
  values (p_booking, 'manual', 'pending_verification', p_amount, lower(p_method), nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_note, '')), ''),
          coalesce(p_occurred, now()), auth.uid(), 'staff') returning payments.id into id;
  return id;
end $$;

create or replace function public.verify_payment(p_id uuid, p_approve boolean, p_comment text default null) returns void
language plpgsql security definer set search_path = public as
$$
declare p public.payments; b public.bookings;
begin
  perform public.require_role('admin');
  select * into p from public.payments where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p.status <> 'pending_verification' then raise exception 'not_pending_verification'; end if;
  if not p_approve and length(btrim(coalesce(p_comment, ''))) < 3 then raise exception 'comment_required'; end if;
  select * into b from public.bookings where id = p.booking_id for update;
  if p_approve and public.net_paid(p.booking_id) + p.amount_cop > b.total_cop - b.discount_cop then raise exception 'amount_exceeds_balance'; end if;
  perform public.set_reason(p_comment);
  update public.payments set status = case when p_approve then 'approved' else 'rejected' end,
    verified_by = auth.uid(), verified_at = now(),
    verification_result = case when p_approve then 'manual_aprobado' else 'manual_rechazado' end,
    note = concat_ws(' · ', note, nullif(btrim(coalesce(p_comment, '')), ''))
   where id = p_id;
  -- Una reserva que recibe su primer dinero verificado (transferencia, pago de Bold con monto distinto…) queda confirmada.
  if p_approve and (b.booking_status = 'pending_confirmation' or (b.booking_status = 'cancelled' and coalesce(b.cancel_reason, '') like 'auto:%')) then
    update public.bookings set booking_status = 'confirmed', cancel_reason = null, cancelled_at = null where id = b.id;
  end if;
end $$;

create or replace function public.register_refund(p_booking uuid, p_amount int, p_method text, p_reason text, p_occurred timestamptz default now()) returns uuid
language plpgsql security definer set search_path = public as
$$
declare id uuid;
begin
  perform public.require_role('admin');
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  perform 1 from public.bookings bk where bk.id = p_booking for update;   -- serializa reembolsos y el webhook de Bold sobre la misma reserva
  if not found then raise exception 'not_found'; end if;
  if p_amount > public.net_paid(p_booking) then raise exception 'refund_exceeds_paid'; end if;
  perform public.set_reason(p_reason);
  insert into public.payments (booking_id, kind, status, amount_cop, method, note, occurred_at, reported_by, verified_by, verified_at, verification_result, source)
  values (p_booking, 'refund', 'approved', p_amount, lower(coalesce(p_method, 'otro')), btrim(p_reason), coalesce(p_occurred, now()), auth.uid(), auth.uid(), now(), 'manual_aprobado', 'staff')
  returning payments.id into id;
  return id;
end $$;

-- ---------- Liquidaciones ----------
create or replace function public.create_settlement(p_provider uuid, p_from date, p_to date, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as
$$
declare sid uuid; total bigint; n int;
begin
  perform public.require_role('admin');
  insert into public.provider_settlements (provider_id, period_from, period_to, commission_total_cop, notes, created_by)
  values (p_provider, p_from, p_to, 0, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()) returning provider_settlements.id into sid;
  -- Se reclaman las reservas y el total se calcula de lo REALMENTE reclamado (una segunda sesión concurrente reclama 0 y falla).
  with claimed as (
    update public.bookings set settlement_id = sid, commission_status = 'in_settlement'
     where provider_id = p_provider and commission_status = 'pending' and settlement_id is null
       and date between p_from and p_to and date <= public.bogota_date(now())
     returning commission_cop)
  select coalesce(sum(commission_cop), 0), count(*) into total, n from claimed;
  if n = 0 then raise exception 'nothing_to_settle'; end if;
  update public.provider_settlements set commission_total_cop = total where id = sid;
  return sid;
end $$;

create or replace function public.add_settlement_adjustment(p_settlement uuid, p_amount int, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_amount is null or p_amount = 0 then raise exception 'invalid_amount'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not exists (select 1 from public.provider_settlements where id = p_settlement and status = 'draft') then raise exception 'settlement_not_draft'; end if;
  insert into public.settlement_adjustments (settlement_id, amount_cop, reason, approved_by) values (p_settlement, p_amount, btrim(p_reason), auth.uid());
  update public.provider_settlements set adjustments_cop = (select sum(amount_cop) from public.settlement_adjustments where settlement_id = p_settlement) where id = p_settlement;
end $$;

create or replace function public.pay_settlement(p_id uuid, p_method text, p_reference text default null, p_paid_at timestamptz default now()) returns void
language plpgsql security definer set search_path = public as
$$
declare s public.provider_settlements;
begin
  perform public.require_role('admin');
  select * into s from public.provider_settlements where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if s.status <> 'draft' then raise exception 'settlement_not_draft'; end if;
  if s.total_cop < 0 then raise exception 'negative_total'; end if;
  if exists (select 1 from public.bookings where settlement_id = p_id and booking_status = 'cancelled') then raise exception 'settlement_has_cancelled'; end if;
  if s.commission_total_cop is distinct from (select coalesce(sum(commission_cop), 0) from public.bookings where settlement_id = p_id) then raise exception 'settlement_inconsistent'; end if;
  if public.period_locked(public.bogota_date(coalesce(p_paid_at, now()))) then raise exception 'period_closed'; end if;
  update public.provider_settlements set status = 'paid', paid_at = coalesce(p_paid_at, now()), paid_by = auth.uid(),
    payment_method = lower(coalesce(nullif(btrim(p_method), ''), 'otro')), payment_reference = nullif(btrim(coalesce(p_reference, '')), '') where id = p_id;
  update public.bookings set commission_status = 'paid' where settlement_id = p_id;
end $$;

create or replace function public.void_settlement(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not exists (select 1 from public.provider_settlements where id = p_id and status = 'draft') then raise exception 'settlement_not_draft'; end if;
  perform public.set_reason(p_reason);
  update public.bookings set commission_status = 'pending', settlement_id = null where settlement_id = p_id;
  update public.provider_settlements set status = 'void', notes = concat_ws(' · ', notes, 'Anulada: ' || btrim(p_reason)) where id = p_id;
end $$;

-- Permisos de ejecución: solo usuarios con sesión; el rol se valida dentro de cada función.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('require_role', 'net_paid', 'visible_booking', 'set_reason', 'admin_update_booking', 'admin_cancel_booking',
             'set_booking_commission', 'set_attendance', 'report_change', 'decide_change', 'report_manual_payment', 'verify_payment', 'register_refund',
             'create_settlement', 'add_settlement_adjustment', 'pay_settlement', 'void_settlement', 'commission_for', 'period_locked', 'bogota_date')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;
-- Utilidades internas: no invocables por la API de usuarios.
revoke execute on function public.set_reason(text), public.net_paid(uuid), public.visible_booking(uuid), public.require_role(text[]) from authenticated;
