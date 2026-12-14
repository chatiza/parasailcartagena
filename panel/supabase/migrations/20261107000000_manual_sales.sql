-- ============================================================================================================
-- Ventas manuales (WhatsApp / llamada): formulario rápido de asesores y administrador.
-- Una sola función crea la reserva (confirmada, source = 'manual') y su abono en el ledger. El abono de un asesor queda
-- «por verificar»; el del administrador se aprueba de una vez. No toca el flujo de la web (Bold, correos, WhatsApp).
-- ============================================================================================================

alter table public.bookings
  add column if not exists sale_channel text not null default 'web' check (sale_channel in ('web', 'whatsapp', 'call')),
  add column if not exists plan_name text,
  add column if not exists hotel_name text,
  add column if not exists check_out date;

-- Una venta manual puede registrarse sin abono todavía.
alter table public.bookings drop constraint if exists bookings_amount_due_cop_check;
alter table public.bookings add constraint bookings_amount_due_cop_check check (amount_due_cop >= 0);

create or replace function public.bookings_ledger() returns trigger language plpgsql security definer set search_path = public as
$$
declare remaining int;
begin
  if tg_op = 'INSERT' then
    -- Las ventas manuales (WhatsApp / llamada) no pasan por Bold: sus abonos se registran a mano en el ledger.
    if new.source is distinct from 'manual' then
      insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, source)
      values (new.id, 'online', 'initiated', new.amount_due_cop, 'bold', new.created_at, 'system') on conflict do nothing;
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'paid' then
      update public.payments set status = 'approved', provider_txn_id = coalesce(new.bold_payment_id, provider_txn_id),
        occurred_at = coalesce(new.paid_at, now()), amount_cop = new.amount_due_cop, verification_result = 'webhook_bold_firmado', error = null
       where booking_id = new.id and kind = 'online';
      if not found then
        insert into public.payments (booking_id, kind, status, amount_cop, method, provider_txn_id, occurred_at, verification_result, source)
        values (new.id, 'online', 'approved', new.amount_due_cop, 'bold', new.bold_payment_id, coalesce(new.paid_at, now()), 'webhook_bold_firmado', 'system');
      end if;
    elsif new.status = 'payment_failed' then
      update public.payments set status = 'rejected', provider_txn_id = coalesce(new.bold_payment_id, provider_txn_id), error = 'Pago rechazado por Bold'
       where booking_id = new.id and kind = 'online' and status in ('initiated', 'expired');
    elsif new.status = 'expired' then
      update public.payments set status = 'expired' where booking_id = new.id and kind = 'online' and status = 'initiated';
    elsif new.status = 'refunded' then
      -- Si el administrador ya registró reembolsos, solo se anota el resto: el neto nunca queda negativo.
      remaining := public.net_paid(new.id);
      if remaining > 0 then
        insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, verification_result, source, note)
        values (new.id, 'refund', 'approved', least(new.amount_due_cop, remaining), 'bold', now(), 'webhook_bold_firmado', 'system', 'Anulación aprobada en Bold')
        on conflict do nothing;
      end if;
    end if;
  end if;
  return null;
end $$;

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
    when b.attribution->>'gclid' is not null then 'google' else 'directo' end) as origin,
  b.sale_channel, b.plan_name, b.hotel_name, b.check_out
from public.bookings b
join public.booking_finance f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id;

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
  (select count(*) from public.booking_changes c where c.booking_id = b.id and c.approval_status = 'pending')::int as pending_changes,
  case when public.app_role() in ('admin', 'advisor') then b.total_cop - b.discount_cop end as payable_cop,
  case when public.app_role() in ('admin', 'advisor') then greatest(f.received_cop - f.refunded_cop, 0) end as paid_cop,
  -- nuevas
  case when public.app_role() in ('admin', 'advisor') then
    case
      when f.refunded_cop > 0 and f.received_cop - f.refunded_cop <= 0 then 'refunded'
      when f.refunded_cop > 0 then 'partial_refund'
      when f.unverified_n > 0 and f.received_cop - f.refunded_cop < b.total_cop - b.discount_cop then 'in_verification'
      when f.received_cop - f.refunded_cop > 0 and f.received_cop - f.refunded_cop >= b.total_cop - b.discount_cop then 'paid'
      when f.received_cop - f.refunded_cop > 0 then 'partial'
      else 'pending' end
  end as payment_status,
  b.created_at,
  case when public.app_role() in ('admin', 'advisor') then st.full_name end as advisor_name,
  b.sale_channel, b.plan_name,
  case when public.app_role() in ('admin', 'advisor') then b.hotel_name end as hotel_name,
  b.check_out
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() = 'admin'
       or (public.app_role() = 'advisor' and (b.advisor_id = auth.uid() or b.advisor_id is null))
       or (public.app_role() = 'provider' and b.provider_id = public.app_provider_id()));

create or replace function public.create_manual_sale(
  p_kind text, p_channel text, p_first_name text, p_last_name text, p_phone text, p_date date, p_check_out date,
  p_plan text, p_hotel text, p_pax int, p_total int, p_deposit int, p_method text, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare r text; id uuid; exp text; phone text; plan text; hotel text; advisor uuid; admin boolean;
begin
  r := public.require_role('admin', 'advisor');
  admin := r = 'admin';
  if p_kind not in ('tour', 'hotel') then raise exception 'invalid_kind'; end if;
  if p_channel not in ('whatsapp', 'call') then raise exception 'invalid_channel'; end if;
  if length(btrim(coalesce(p_first_name, ''))) < 1 or length(btrim(coalesce(p_last_name, ''))) < 1
     or length(btrim(p_first_name)) > 60 or length(btrim(p_last_name)) > 60 then raise exception 'invalid_name'; end if;
  phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(regexp_replace(phone, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone'; end if;
  if p_date is null then raise exception 'invalid_date'; end if;
  if p_kind = 'hotel' then
    hotel := btrim(coalesce(p_hotel, ''));
    if length(hotel) < 2 or length(hotel) > 120 then raise exception 'hotel_required'; end if;
    if p_check_out is null or p_check_out <= p_date then raise exception 'invalid_check_out'; end if;
    plan := nullif(btrim(coalesce(p_plan, '')), '');
    exp := 'hotel';
  else
    plan := btrim(coalesce(p_plan, ''));
    if length(plan) < 2 or length(plan) > 120 then raise exception 'plan_required'; end if;
    exp := case lower(plan) when 'parasail' then 'parasail' else 'otro' end;
  end if;
  if p_pax is null or p_pax not between 1 and 200 then raise exception 'invalid_pax'; end if;
  if p_total is null or p_total <= 0 or p_total > 500000000 then raise exception 'invalid_total'; end if;
  if p_deposit is null or p_deposit < 0 then raise exception 'invalid_amount'; end if;
  if p_deposit > p_total then raise exception 'amount_exceeds_balance'; end if;
  if p_deposit > 0 and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  select user_id into advisor from public.staff where user_id = auth.uid();
  insert into public.bookings (status, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop,
      lang, holder_name, holder_email, holder_phone, lodging, source, booking_status, advisor_id, notes,
      sale_channel, plan_name, hotel_name, check_out)
  values ('paid', exp, p_date, 'manual', 'manual', p_pax, 0, p_total, p_deposit,
      'es', btrim(p_first_name) || ' ' || btrim(p_last_name), '', phone, coalesce(hotel, ''), 'manual', 'confirmed', advisor,
      nullif(btrim(coalesce(p_notes, '')), ''), p_channel, plan, hotel, case when p_kind = 'hotel' then p_check_out end)
  returning bookings.id into id;
  if p_deposit > 0 then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note)
    values (id, 'manual', case when admin then 'approved' else 'pending_verification' end, p_deposit, lower(p_method), now(), auth.uid(),
            case when admin then auth.uid() end, case when admin then now() end, case when admin then 'manual_aprobado' end, 'staff', 'Abono de la venta manual');
  end if;
  return id;
end $$;

-- Sugerencias para el formulario: planes y hoteles usados antes (los más frecuentes primero).
create or replace function public.sale_plan_names() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin', 'advisor');
  return json_build_object(
    'plans', coalesce((select json_agg(x.n) from (select plan_name n from public.bookings where source = 'manual' and hotel_name is null and plan_name is not null
                       group by plan_name order by count(*) desc, max(created_at) desc limit 40) x), '[]'::json),
    'hotels', coalesce((select json_agg(x.n) from (select hotel_name n from public.bookings where source = 'manual' and hotel_name is not null
                       group by hotel_name order by count(*) desc, max(created_at) desc limit 40) x), '[]'::json));
end $$;

revoke all on function public.create_manual_sale(text, text, text, text, text, date, date, text, text, int, int, int, text, text) from public, anon;
grant execute on function public.create_manual_sale(text, text, text, text, text, date, date, text, text, int, int, int, text, text) to authenticated;
revoke all on function public.sale_plan_names() from public, anon;
grant execute on function public.sale_plan_names() to authenticated;
