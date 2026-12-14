-- ============================================================================================================
-- LIQUIDAR UNA RESERVA SOLA (Proveedores → Liquidaciones → «Revisar y liquidar» → «Liquidar esta reserva»).
--
-- Caso: el cierre del parasail se revisa reserva por reserva. Cuando el cliente le pagó a Parasail Cartagena, Parasail Cartagena le transfiere a Marine Parasail
-- el valor neto de ESA reserva enseguida y lo avisa en el grupo de WhatsApp: la reserva queda liquidada sola, sin esperar a juntar
-- todas las del mes. Si el dinero lo cobró Marine Parasail (o el dueño), el cruce dice cuánto nos devuelve.
--
--  · settle_booking(reserva, pagada, medio, referencia, nota): crea una liquidación con SOLO esa reserva, con las mismas reglas que
--    create_settlement (del proveedor, valor neto por liquidar, sin otra liquidación, actividad ya realizada, no cancelada) y descontando
--    lo que el proveedor o el dueño ya cobraron (también el dinero del proveedor que llegó por traslados). Con «pagada», en el mismo paso
--    la marca pagada (pay_settlement: medio y referencia de la transferencia). Todo o nada. La reserva queda marcada «Revisada».
--    No se puede con un pago por verificar: primero se aprueba o se rechaza (si no, el cruce quedaría mal y ya no se corrige).
--  · settlement_review: además devuelve las reservas de esas fechas que ya están en una liquidación (settled_rows: estado, fecha de
--    pago, medio, referencia y el neto de cada una), para volver a copiar el mensaje del grupo sin buscarlas.
--
-- SOLO AGREGA: una función y una lista más en la revisión. No cambia ni borra datos. Requiere 20270302000000_settlement_review.sql.
-- Idempotente y en una transacción.
-- ============================================================================================================
begin;

do $$ begin
  if to_regprocedure('public.settlement_review(uuid,date,date,text,boolean)') is null then
    raise exception 'Primero aplica docs/dashboard/aplicar-revisar-y-liquidar.sql (migración 20270302000000).';
  end if;
end $$;

-- ---------- 1. Liquidar (y pagar) una sola reserva ----------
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

  -- Lo que el proveedor (o el dueño, el dueño del parasail) ya cobró de esta reserva, y el dinero del proveedor que llegó por traslados.
  select coalesce(sum(amount_cop), 0) into coll from public.payments
   where booking_id = p_booking and status = 'approved' and kind in ('online', 'manual') and received_by in ('provider', 'owner');
  coll := coll + public.provider_transfer_net(p_booking);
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

-- ---------- 2. La revisión: lo de 20270302000000 + las reservas ya liquidadas de esas fechas ----------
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
  -- Las ya liquidadas (solas o con otras): su liquidación y el neto de cada una (valor neto − lo que cobró el proveedor o el dueño).
  settled as (
    select b.id, b.date, b.experience_id, b.plan_name, b.holder_name, b.holder_phone, (b.adults + b.children) as pax, b.attendance_status,
      b.commission_cop, b.settlement_id, ps.status as settlement_status, ps.paid_at, ps.payment_method, ps.payment_reference,
      (select count(*) from public.bookings x where x.settlement_id = b.settlement_id)::int as settlement_n,
      (coalesce(b.commission_cop, 0) - coalesce(py.prov_cop, 0) - public.provider_transfer_net(b.id))::int as net_cop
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
        'net_cop', coalesce(sum(commission_cop), 0) - coalesce(sum(provider_collected_cop), 0),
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

notify pgrst, 'reload schema';

commit;
