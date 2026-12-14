-- ============================================================================================================
-- «SOLO DEBO LO QUE YO RECIBO»: el saldo que el cliente no le pagó a Parasail Cartagena se da por cobrado por el proveedor.
--
-- Regla de Jaider (2026-12-02): Parasail Cartagena solo le debe al proveedor lo que Parasail Cartagena recibió menos su parte. Lo que cobró el proveedor (o
-- el dueño) se descuenta del valor neto (eso ya era así), y el SALDO del cliente que no está registrado también: en la práctica el cliente
-- lo paga en el sitio, al proveedor. Ejemplo: parasail de $560.000, neto de Marine Parasail $400.000 (parte de Parasail Cartagena $160.000); el cliente le
-- pagó $200.000 a Parasail Cartagena y el resto no está registrado → Parasail Cartagena le debe a Marine Parasail $40.000 ($200.000 − $160.000), no $400.000.
-- Si Parasail Cartagena recibió menos que su parte, el proveedor le debe la diferencia.
--
--  · client_unpaid_cop(reserva): el saldo del cliente que se da por cobrado por el proveedor. Solo cuando la actividad ya pasó y el
--    cliente no faltó (si no asistió, nadie le cobró el resto), y la reserva no está cancelada. Los pagos por verificar cuentan como
--    pagados (ya dicen quién los recibió).
--  · Se descuenta, junto con lo que cobró el proveedor o el dueño, en: create_settlement, pay_settlement (que lo recalcula al pagar),
--    settle_booking, settlement_review (por reserva: client_unpaid_cop; en totales: unpaid_cop) y provider_summary («Le debemos hoy»).
--    En provider_settlements queda dentro de collected_cop.
--
-- SOLO CAMBIA EL CÁLCULO de lo que se le paga al proveedor desde ahora: no toca liquidaciones ya pagadas ni datos. Requiere
-- 20270303000000_settle_one_booking.sql. Idempotente y en una transacción.
-- ============================================================================================================
begin;

do $$ begin
  if to_regprocedure('public.settle_booking(uuid,boolean,text,text,text)') is null then
    raise exception 'Primero aplica docs/dashboard/aplicar-liquidar-una-reserva.sql (migración 20270303000000).';
  end if;
end $$;

-- ---------- 1. El saldo del cliente que se da por cobrado por el proveedor ----------
create or replace function public.client_unpaid_cop(p_booking uuid) returns int language sql stable security definer set search_path = public as
$$
  select coalesce((
    select greatest(b.total_cop - b.discount_cop - public.net_paid(b.id)
             - coalesce((select sum(p.amount_cop) from public.payments p where p.booking_id = b.id and p.status = 'pending_verification' and p.kind <> 'refund'), 0), 0)
      from public.bookings b
     where b.id = p_booking and b.provider_id is not null and b.booking_status <> 'cancelled'
       and b.date <= public.bogota_date(now()) and b.attendance_status <> 'no_show'
       and (public.app_role() is not null or public.is_system())), 0)::int
$$;
comment on function public.client_unpaid_cop(uuid) is 'Saldo del cliente que se da por cobrado por el proveedor (actividad ya pasada, el cliente no faltó): se descuenta de lo que Parasail Cartagena le paga.';
revoke all on function public.client_unpaid_cop(uuid) from public, anon;
grant execute on function public.client_unpaid_cop(uuid) to authenticated, service_role;

comment on column public.provider_settlements.collected_cop is 'Lo que el proveedor (o el dueño) ya cobró a los clientes de estas reservas, el dinero suyo que llegó por traslados y el saldo de los clientes que se da por cobrado por él (se descuenta)';

-- ---------- 2. Liquidar todas (20270302000000 + el saldo del cliente) ----------
create or replace function public.create_settlement(p_provider uuid, p_from date, p_to date, p_notes text default null,
  p_experience text default null, p_only_attended boolean default false) returns uuid
language plpgsql security definer set search_path = public as
$$
declare sid uuid; total bigint; n int; coll bigint; exp text := nullif(btrim(coalesce(p_experience, '')), ''); only_att boolean := coalesce(p_only_attended, false);
begin
  perform public.require_role('admin');
  if exp is not null and exp not in ('parasail') then raise exception 'invalid_experience'; end if;
  insert into public.provider_settlements (provider_id, period_from, period_to, commission_total_cop, notes, created_by, experience_id, only_attended)
  values (p_provider, p_from, p_to, 0, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid(), exp, only_att) returning provider_settlements.id into sid;
  -- Se reclaman las reservas y el total se calcula de lo REALMENTE reclamado (una segunda sesión concurrente reclama 0 y falla).
  with claimed as (
    update public.bookings set settlement_id = sid, commission_status = 'in_settlement'
     where provider_id = p_provider and commission_status = 'pending' and settlement_id is null
       and date between p_from and p_to and date <= public.bogota_date(now())
       and (exp is null or experience_id = exp)
       and (not only_att or attendance_status = 'attended')
     returning commission_cop)
  select coalesce(sum(commission_cop), 0), count(*) into total, n from claimed;
  if n = 0 then raise exception 'nothing_to_settle'; end if;
  -- Se descuenta lo que el proveedor (o el dueño) ya cobró, su dinero que llegó por traslados y el saldo de los clientes que cobra él.
  select coalesce(sum(pay.amount_cop), 0) into coll
    from public.payments pay join public.bookings bk on bk.id = pay.booking_id
   where bk.settlement_id = sid and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by in ('provider', 'owner');
  coll := coll + (select coalesce(sum(public.provider_transfer_net(bk.id) + public.client_unpaid_cop(bk.id)), 0) from public.bookings bk where bk.settlement_id = sid);
  update public.provider_settlements set commission_total_cop = total, collected_cop = coll where id = sid;
  return sid;
end $$;
revoke all on function public.create_settlement(uuid, date, date, text, text, boolean) from public, anon;
grant execute on function public.create_settlement(uuid, date, date, text, text, boolean) to authenticated;

-- ---------- 3. Marcarla pagada (lo vigente + el saldo del cliente en el recálculo) ----------
create or replace function public.pay_settlement(p_id uuid, p_method text, p_reference text default null, p_paid_at timestamptz default now()) returns void
language plpgsql security definer set search_path = public as
$$
declare s public.provider_settlements; coll bigint;
begin
  perform public.require_role('admin');
  select * into s from public.provider_settlements where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if s.status <> 'draft' then raise exception 'settlement_not_draft'; end if;
  if exists (select 1 from public.bookings where settlement_id = p_id and booking_status = 'cancelled') then raise exception 'settlement_has_cancelled'; end if;
  if s.commission_total_cop is distinct from (select coalesce(sum(commission_cop), 0) from public.bookings where settlement_id = p_id) then raise exception 'settlement_inconsistent'; end if;
  if public.period_locked(public.bogota_date(coalesce(p_paid_at, now()))) then raise exception 'period_closed'; end if;
  -- El cobro del proveedor se recalcula al cerrar: así incluye lo que se registró después de crear la liquidación.
  select coalesce(sum(pay.amount_cop), 0) into coll
    from public.payments pay join public.bookings bk on bk.id = pay.booking_id
   where bk.settlement_id = p_id and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by in ('provider', 'owner');
  coll := coll + (select coalesce(sum(public.provider_transfer_net(bk.id) + public.client_unpaid_cop(bk.id)), 0) from public.bookings bk where bk.settlement_id = p_id);
  update public.provider_settlements set collected_cop = coll where id = p_id;
  update public.provider_settlements set status = 'paid', paid_at = coalesce(p_paid_at, now()), paid_by = auth.uid(),
    payment_method = lower(coalesce(nullif(btrim(p_method), ''), 'otro')), payment_reference = nullif(btrim(coalesce(p_reference, '')), '') where id = p_id;
  update public.bookings set commission_status = 'paid' where settlement_id = p_id;
end $$;
revoke all on function public.pay_settlement(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.pay_settlement(uuid, text, text, timestamptz) to authenticated;

-- ---------- 4. Liquidar una sola (20270303000000 + el saldo del cliente) ----------
create or replace function public.settle_booking(p_booking uuid, p_paid boolean default true, p_method text default null,
  p_reference text default null, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare b public.bookings; sid uuid; coll bigint; s public.provider_settlements;
begin
  perform public.require_role('admin');
  select * into b from public.bookings where id = p_booking for update;
  if not found then raise exception 'not_found'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if b.settlement_id is not null or b.commission_status in ('in_settlement', 'paid') then raise exception 'already_settled'; end if;
  if b.provider_id is null or b.commission_status <> 'pending' or b.commission_cop is null then raise exception 'no_provider_net'; end if;
  if b.date > public.bogota_date(now()) then raise exception 'activity_not_started'; end if;
  if exists (select 1 from public.payments where booking_id = p_booking and status = 'pending_verification') then
    raise exception 'payment_pending_verification';
  end if;

  insert into public.provider_settlements (provider_id, period_from, period_to, commission_total_cop, notes, created_by, experience_id, only_attended)
  values (b.provider_id, b.date, b.date, b.commission_cop,
          coalesce(nullif(btrim(coalesce(p_notes, '')), ''), 'Una reserva: ' || b.holder_name), auth.uid(),
          case when b.experience_id in ('parasail') then b.experience_id end, b.attendance_status = 'attended')
  returning provider_settlements.id into sid;
  update public.bookings set settlement_id = sid, commission_status = 'in_settlement' where id = p_booking;

  -- Lo que el proveedor (o el dueño) ya cobró de esta reserva, su dinero que llegó por traslados y el saldo del cliente que cobra él.
  select coalesce(sum(amount_cop), 0) into coll from public.payments
   where booking_id = p_booking and status = 'approved' and kind in ('online', 'manual') and received_by in ('provider', 'owner');
  coll := coll + public.provider_transfer_net(p_booking) + public.client_unpaid_cop(p_booking);
  update public.provider_settlements set collected_cop = coll where id = sid;

  -- Liquidarla es haberla revisado.
  insert into public.booking_payment_reviews (booking_id, reviewed_by, reviewed_at) values (p_booking, auth.uid(), now())
  on conflict (booking_id) do nothing;

  if coalesce(p_paid, false) then
    perform public.pay_settlement(sid, p_method, p_reference, now());
  end if;

  select * into s from public.provider_settlements where id = sid;
  return jsonb_build_object('settlement_id', sid, 'status', s.status, 'commission_cop', s.commission_total_cop, 'collected_cop', s.collected_cop,
    'net_cop', s.net_cop, 'paid_at', s.paid_at, 'payment_method', s.payment_method, 'payment_reference', s.payment_reference);
end $$;
revoke all on function public.settle_booking(uuid, boolean, text, text, text) from public, anon;
grant execute on function public.settle_booking(uuid, boolean, text, text, text) to authenticated;

-- ---------- 5. La revisión (20270303000000 + el saldo del cliente por reserva y en totales) ----------
create or replace function public.settlement_review(p_provider uuid, p_from date, p_to date, p_experience text default null, p_only_attended boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as
$$
declare today date := public.bogota_date(now()); exp text := nullif(btrim(coalesce(p_experience, '')), ''); only_att boolean := coalesce(p_only_attended, false);
  res jsonb;
begin
  perform public.require_role('admin');
  if exp is not null and exp not in ('parasail') then raise exception 'invalid_experience'; end if;
  if p_provider is null or p_from is null or p_to is null or p_to < p_from then raise exception 'invalid_data'; end if;

  with base as (
    select b.*,
      case
        when b.commission_status in ('in_settlement', 'paid') or b.settlement_id is not null then 'already_settled'
        when b.commission_status <> 'pending' then 'no_net'
        when b.date > today then 'future'
        when only_att and b.attendance_status <> 'attended' then
          case b.attendance_status when 'no_show' then 'no_show' when 'incident' then 'incident' else 'attendance_pending' end
        else 'in' end as bucket
      from public.bookings b
     where b.provider_id = p_provider and b.date between p_from and p_to
       -- Lo por liquidar (lo mismo que reclama create_settlement) y, para saber qué queda por fuera, las demás ventas vigentes.
       and (b.commission_status = 'pending' or b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))
       and (exp is null or b.experience_id = exp)),
  pays as (
    select p.booking_id,
      jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'status', p.status, 'amount_cop', p.amount_cop, 'method', p.method,
        'received_by', p.received_by, 'occurred_at', p.occurred_at, 'reference', p.reference, 'note', p.note,
        'reported_by_name', (select s.full_name from public.staff s where s.user_id = p.reported_by)) order by p.occurred_at) as list,
      coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by in ('provider', 'owner')), 0) as prov_cop,
      coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'owner'), 0) as owner_cop,
      count(*) filter (where p.status = 'pending_verification') as unverified_n
      from public.payments p
     where p.booking_id in (select id from base) and p.status in ('approved', 'pending_verification')
     group by p.booking_id),
  inside as (
    select b.id, b.date, b.experience_id, b.plan_name, b.holder_name, b.holder_phone, (b.adults + b.children) as pax, b.attendance_status,
      b.booking_status, b.fulfillment, (b.total_cop - b.discount_cop) as payable_cop, b.commission_cop,
      public.net_paid(b.id) as net_paid_cop,
      greatest(b.total_cop - b.discount_cop - public.net_paid(b.id), 0) as balance_cop,
      coalesce(py.prov_cop, 0) + public.provider_transfer_net(b.id) as provider_collected_cop,
      public.client_unpaid_cop(b.id) as client_unpaid_cop,
      coalesce(py.owner_cop, 0) as owner_cop,
      (select coalesce(sum(case when t.to_booking_id = b.id then t.amount_cop else -t.amount_cop end), 0) from public.balance_transfers t
        where t.voided_at is null and (t.to_booking_id = b.id or t.from_booking_id = b.id))::int as transfer_net_cop,
      coalesce(py.unverified_n, 0) as unverified_n,
      coalesce(py.list, '[]'::jsonb) as payments,
      r.reviewed_at, r.note as review_note, (select s.full_name from public.staff s where s.user_id = r.reviewed_by) as reviewed_by_name,
      st.full_name as advisor_name
      from base b
      left join pays py on py.booking_id = b.id
      left join public.booking_payment_reviews r on r.booking_id = b.id
      left join public.staff st on st.user_id = b.advisor_id
     where b.bucket = 'in'),
  outside as (
    select b.bucket, b.id, b.date, b.experience_id, b.plan_name, b.holder_name, b.holder_phone, (b.adults + b.children) as pax, b.attendance_status
      from base b where b.bucket <> 'in'),
  -- Las ya liquidadas (solas o con otras): su liquidación y el neto de cada una (valor neto − lo que tiene o cobra el proveedor).
  settled as (
    select b.id, b.date, b.experience_id, b.plan_name, b.holder_name, b.holder_phone, (b.adults + b.children) as pax, b.attendance_status,
      b.commission_cop, b.settlement_id, ps.status as settlement_status, ps.paid_at, ps.payment_method, ps.payment_reference,
      (select count(*) from public.bookings x where x.settlement_id = b.settlement_id)::int as settlement_n,
      (coalesce(b.commission_cop, 0) - coalesce(py.prov_cop, 0) - public.provider_transfer_net(b.id) - public.client_unpaid_cop(b.id))::int as net_cop
      from base b
      left join pays py on py.booking_id = b.id
      left join public.provider_settlements ps on ps.id = b.settlement_id
     where b.bucket = 'already_settled' and b.settlement_id is not null)
  select jsonb_build_object(
    'provider_id', p_provider, 'provider_name', (select name from public.providers where id = p_provider),
    'from', p_from, 'to', p_to, 'experience_id', exp, 'only_attended', only_att,
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.date, x.holder_name) from inside x), '[]'::jsonb),
    'totals', (select jsonb_build_object(
        'n', count(*), 'pax', coalesce(sum(pax), 0), 'commission_cop', coalesce(sum(commission_cop), 0),
        'collected_cop', coalesce(sum(provider_collected_cop), 0),
        'unpaid_cop', coalesce(sum(client_unpaid_cop), 0),
        'net_cop', coalesce(sum(commission_cop), 0) - coalesce(sum(provider_collected_cop), 0) - coalesce(sum(client_unpaid_cop), 0),
        'reviewed_n', count(*) filter (where reviewed_at is not null), 'unverified_n', coalesce(sum(unverified_n), 0),
        'balance_cop', coalesce(sum(balance_cop), 0), 'with_balance_n', count(*) filter (where balance_cop > 0)) from inside),
    'left_out', coalesce((select jsonb_object_agg(bucket, n) from (select bucket, count(*) as n from outside group by bucket) c), '{}'::jsonb),
    -- Las que no entran por la asistencia (para marcarla) y las sin valor neto (para fijarlo), con nombre.
    'left_out_rows', coalesce((select jsonb_agg(to_jsonb(o) order by o.date, o.holder_name) from outside o
                               where o.bucket in ('attendance_pending', 'no_show', 'incident', 'no_net')), '[]'::jsonb),
    'settled_rows', coalesce((select jsonb_agg(to_jsonb(z) order by z.date, z.holder_name) from settled z), '[]'::jsonb),
    -- Con una experiencia elegida: lo por liquidar de ese proveedor en el rango que es de otras experiencias (no entra).
    'other_experiences_n', case when exp is null then 0 else (select count(*) from public.bookings b
        where b.provider_id = p_provider and b.date between p_from and p_to and b.experience_id <> exp
          and b.commission_status = 'pending' and b.settlement_id is null) end
  ) into res;
  return res;
end $$;
revoke all on function public.settlement_review(uuid, date, date, text, boolean) from public, anon;
grant execute on function public.settlement_review(uuid, date, date, text, boolean) to authenticated;

-- ---------- 6. Resumen por proveedor: «Le debemos hoy» también descuenta el saldo de los clientes que cobra él ----------
create or replace function public.provider_summary(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(r order by r.name), '[]') from (select q.*, q.owed_now_cop - q.provider_collected_cop as net_owed_now_cop from (
    select p.id, p.name, p.active,
      count(b.id) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to) as bookings,
      coalesce(sum(b.adults + b.children) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to), 0) as passengers,
      coalesce(sum(b.total_cop - b.discount_cop) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to), 0) as sales_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status in ('pending', 'in_settlement', 'paid') and b.date between p_from and p_to), 0) as commission_generated_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status = 'paid' and b.date between p_from and p_to), 0) as commission_paid_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status = 'pending' and b.date between p_from and p_to), 0) as commission_pending_cop,
      (select coalesce(sum(a.amount_cop), 0) from public.settlement_adjustments a join public.provider_settlements s on s.id = a.settlement_id
        where s.provider_id = p.id and s.status <> 'void' and public.bogota_date(a.created_at) between p_from and p_to) as adjustments_cop,
      (select coalesce(sum(s.net_cop), 0) from public.provider_settlements s where s.provider_id = p.id and s.status = 'paid' and public.bogota_date(s.paid_at) between p_from and p_to) as settled_cop,
      -- Saldo pendiente por pagar HOY: comisiones sin pagar + ajustes de liquidaciones en borrador
      coalesce(sum(b.commission_cop) filter (where b.commission_status in ('pending', 'in_settlement')), 0)
        + (select coalesce(sum(s.adjustments_cop), 0) from public.provider_settlements s where s.provider_id = p.id and s.status = 'draft') as owed_now_cop,
      -- Lo que el proveedor ya cobró a clientes de reservas aún sin liquidar (también por traslados) y el saldo de los clientes que
      -- cobra él (actividades ya pasadas): el saldo para cruzar (negativo = el proveedor nos debe)
      (select coalesce(sum(pay.amount_cop), 0) from public.payments pay join public.bookings bb on bb.id = pay.booking_id
        where bb.provider_id = p.id and bb.commission_status in ('pending', 'in_settlement') and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by in ('provider', 'owner'))
        + (select coalesce(sum(public.provider_transfer_net(bb.id) + public.client_unpaid_cop(bb.id)), 0) from public.bookings bb
            where bb.provider_id = p.id and bb.commission_status in ('pending', 'in_settlement')) as provider_collected_cop
    from public.providers p left join public.bookings b on b.provider_id = p.id
    group by p.id, p.name, p.active) q) r);
end $$;
revoke all on function public.provider_summary(date, date) from public, anon;
grant execute on function public.provider_summary(date, date) to authenticated;

notify pgrst, 'reload schema';

commit;
