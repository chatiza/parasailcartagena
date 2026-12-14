-- ============================================================================================================
-- Dashboard administrativo · Parte 4: indicadores, reportes y cierres mensuales.
--
-- REGLAS DE CÁLCULO (documentadas también en docs/dashboard/):
--  * "Venta" = reserva con estado comercial confirmada/reprogramada/finalizada (is_sale). Una reserva recién creada con el
--    link de pago sin pagar NO es venta ni dinero recibido.
--  * "Venta neta" = total − descuento. "Venta bruta" = total.
--  * "Dinero recibido" = pagos aprobados (en línea o manuales verificados) por FECHA DEL PAGO (Bogotá), menos reembolsos.
--    Un pago pendiente de verificación NO cuenta.
--  * "Saldo pendiente" = venta neta − neto pagado, solo en reservas con algún pago aprobado y no canceladas.
--  * Fecha base: 'created' = fecha de creación (ventas); 'activity' = fecha de la actividad (operación). Son métricas distintas.
--  * Comisión generada = comisiones congeladas en estado pending/in_settlement/paid; pagada = liquidación pagada.
--  * Gastos y resultado operativo: sin datos confiables todavía → se devuelven null (no se inventan).
-- ============================================================================================================

create or replace function public.dash_base(p_from date, p_to date, p_basis text, p_experience text, p_provider uuid, p_status text)
returns setof public.admin_bookings language sql stable set search_path = public as
$$
  select * from public.admin_bookings b
   where (case when p_basis = 'activity' then b.date else public.bogota_date(b.created_at) end) between p_from and p_to
     and (p_experience is null or b.experience_id = p_experience)
     and (p_provider is null or b.provider_id = p_provider)
     and (p_status is null or b.booking_status = p_status)
$$;
revoke all on function public.dash_base(date, date, text, text, uuid, text) from public, anon, authenticated;

create or replace function public.admin_dashboard(p_from date, p_to date, p_basis text default 'created', p_experience text default null,
                                                   p_provider uuid default null, p_status text default null)
returns jsonb language plpgsql stable security definer set search_path = public as
$$
declare res jsonb; today date := public.bogota_date(now()); in_scope uuid[];
begin
  perform public.require_role('admin');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'invalid_range'; end if;
  if p_to - p_from > 400 then raise exception 'range_too_large'; end if;
  if p_basis not in ('created', 'activity') then raise exception 'invalid_basis'; end if;

  with d as materialized (select * from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, p_status))
  select jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'basis', p_basis),
    'commercial', (select jsonb_build_object(
        'bookings_total', count(*) filter (where coalesce(cancel_reason, '') not like 'auto:%'),
        'bookings_new', (select count(*) from public.admin_bookings x where public.bogota_date(x.created_at) between p_from and p_to
                           and (p_experience is null or x.experience_id = p_experience) and (p_provider is null or x.provider_id = p_provider)),
        'confirmed', count(*) filter (where is_sale),
        'pending', count(*) filter (where booking_status = 'pending_confirmation'),
        'cancelled', count(*) filter (where booking_status = 'cancelled' and coalesce(cancel_reason, '') not like 'auto:%'),
        'abandoned', count(*) filter (where booking_status = 'cancelled' and coalesce(cancel_reason, '') like 'auto:%'),
        'rescheduled', count(*) filter (where reschedule_count > 0),
        'passengers', coalesce(sum(pax) filter (where is_sale), 0),
        'gross_sales_cop', coalesce(sum(total_cop) filter (where is_sale), 0),
        'discounts_cop', coalesce(sum(discount_cop) filter (where is_sale), 0),
        'net_sales_cop', coalesce(sum(payable_cop) filter (where is_sale), 0)) from d),
    'financial', jsonb_build_object(
        'received_in_range_cop', (select coalesce(sum(case when p.kind = 'refund' then 0 else p.amount_cop end), 0)
            from public.payments p join public.bookings b on b.id = p.booking_id
           where p.status = 'approved' and public.bogota_date(p.occurred_at) between p_from and p_to
             and (p_experience is null or b.experience_id = p_experience) and (p_provider is null or b.provider_id = p_provider)),
        'refunds_in_range_cop', (select coalesce(sum(p.amount_cop), 0)
            from public.payments p join public.bookings b on b.id = p.booking_id
           where p.status = 'approved' and p.kind = 'refund' and public.bogota_date(p.occurred_at) between p_from and p_to
             and (p_experience is null or b.experience_id = p_experience) and (p_provider is null or b.provider_id = p_provider)),
        'collected_on_these_bookings_cop', (select coalesce(sum(net_paid_cop) filter (where is_sale), 0) from d),
        'balance_pending_cop', (select coalesce(sum(balance_due_cop), 0) from d),
        'unverified_n', (select coalesce(sum(unverified_n), 0) from d),
        'unverified_cop', (select coalesce(sum(unverified_cop), 0) from d),
        'commission_generated_cop', (select coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid')), 0) from d),
        'commission_paid_cop', (select coalesce(sum(commission_cop) filter (where commission_status = 'paid'), 0) from d),
        'commission_in_settlement_cop', (select coalesce(sum(commission_cop) filter (where commission_status = 'in_settlement'), 0) from d),
        'commission_pending_cop', (select coalesce(sum(commission_cop) filter (where commission_status = 'pending'), 0) from d),
        'expenses_cop', null,
        'operating_result_cop', null,
        'note', 'Gastos y resultado operativo no se calculan hasta definir los costos y sus reglas.'),
    'by_experience', (select coalesce(jsonb_agg(r order by r.sales_cop desc), '[]') from (
        select experience_id, count(*) filter (where is_sale) as bookings, coalesce(sum(pax) filter (where is_sale), 0) as passengers,
               coalesce(sum(payable_cop) filter (where is_sale), 0) as sales_cop from d group by experience_id) r),
    'by_provider', (select coalesce(jsonb_agg(r order by r.sales_cop desc), '[]') from (
        select provider_id, coalesce(provider_name, 'Sin proveedor') as provider_name, count(*) filter (where is_sale) as bookings,
               coalesce(sum(pax) filter (where is_sale), 0) as passengers, coalesce(sum(payable_cop) filter (where is_sale), 0) as sales_cop,
               coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid')), 0) as commission_cop
          from d group by provider_id, provider_name) r),
    'by_advisor', (select coalesce(jsonb_agg(r order by r.sales_cop desc), '[]') from (
        select advisor_id, coalesce(advisor_name, 'Sin asesor (web)') as advisor_name, count(*) filter (where is_sale) as bookings,
               coalesce(sum(payable_cop) filter (where is_sale), 0) as sales_cop from d group by advisor_id, advisor_name) r),
    'by_origin', (select coalesce(jsonb_agg(r order by r.sales_cop desc), '[]') from (
        select origin, count(*) filter (where is_sale) as bookings, coalesce(sum(payable_cop) filter (where is_sale), 0) as sales_cop from d group by origin) r),
    'by_status', (select coalesce(jsonb_agg(r), '[]') from (
        select booking_status, payment_status, attendance_status, count(*) as n from d group by 1, 2, 3 order by 4 desc) r),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date,
        'sales_cop', coalesce((select sum(payable_cop) from public.admin_bookings x where is_sale and public.bogota_date(x.created_at) = d::date
                                and (p_experience is null or x.experience_id = p_experience) and (p_provider is null or x.provider_id = p_provider)), 0),
        'received_cop', coalesce((select sum(case when p.kind = 'refund' then -p.amount_cop else p.amount_cop end) from public.payments p join public.bookings b on b.id = p.booking_id
                                   where p.status = 'approved' and public.bogota_date(p.occurred_at) = d::date
                                     and (p_experience is null or b.experience_id = p_experience) and (p_provider is null or b.provider_id = p_provider)), 0)
      ) order by d), '[]') from generate_series(p_from, p_to, interval '1 day') d),
    'alerts', jsonb_build_object(
        'upcoming', (select coalesce(jsonb_agg(r order by r.date, r.slot_id), '[]') from (
            select id, date, slot_id, experience_id, holder_name, pax, provider_name, payment_status, balance_due_cop
              from public.admin_bookings where is_sale and date between today and today + 2 order by date, slot_id limit 12) r),
        'pending_payment_links', (select count(*) from public.admin_bookings where booking_status = 'pending_confirmation' and online_status = 'pending_payment'),
        'pending_changes', (select count(*) from public.booking_changes where approval_status = 'pending'),
        'pending_verification', (select count(*) from public.payments where status = 'pending_verification'),
        'attendance_pending_past', (select count(*) from public.admin_bookings where is_sale and date < today and attendance_status = 'pending'),
        'confirmed_without_provider', (select count(*) from public.admin_bookings where is_sale and date >= today and provider_id is null),
        'provider_without_rule', (select count(*) from public.admin_bookings where is_sale and provider_id is not null and commission_status = 'none'),
        'integration_errors', (select count(*) from public.integration_log where resolved_at is null and level = 'error'))
  ) into res;
  return res;
end $$;

-- ---------- Reportes tabulares (el orden de las columnas se conserva: json, no jsonb) ----------
create or replace function public.admin_report(p_report text, p_from date, p_to date, p_basis text default 'created', p_experience text default null, p_provider uuid default null)
returns json language plpgsql stable security definer set search_path = public as
$$
declare res json;
begin
  perform public.require_role('admin');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'invalid_range'; end if;
  if p_report in ('reservas_dia', 'reservas_semana', 'reservas_mes') then
    select coalesce(json_agg(r order by r."Periodo"), '[]') into res from (
      select (date_trunc(case p_report when 'reservas_dia' then 'day' when 'reservas_semana' then 'week' else 'month' end,
              (case when p_basis = 'activity' then date else public.bogota_date(created_at) end)::timestamp))::date as "Periodo",
             count(*) filter (where is_sale) as "Reservas", coalesce(sum(pax) filter (where is_sale), 0) as "Pasajeros",
             coalesce(sum(payable_cop) filter (where is_sale), 0) as "Ventas netas (COP)"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) group by 1) r;
  elsif p_report = 'ventas_experiencia' then
    select coalesce(json_agg(r order by r."Ventas netas (COP)" desc), '[]') into res from (
      select experience_id as "Experiencia", count(*) filter (where is_sale) as "Reservas", coalesce(sum(pax) filter (where is_sale), 0) as "Pasajeros",
             coalesce(sum(total_cop) filter (where is_sale), 0) as "Ventas brutas (COP)", coalesce(sum(discount_cop) filter (where is_sale), 0) as "Descuentos (COP)",
             coalesce(sum(payable_cop) filter (where is_sale), 0) as "Ventas netas (COP)", coalesce(sum(net_paid_cop) filter (where is_sale), 0) as "Recibido (COP)"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) group by experience_id) r;
  elsif p_report = 'ventas_proveedor' then
    select coalesce(json_agg(r order by r."Ventas netas (COP)" desc), '[]') into res from (
      select coalesce(provider_name, 'Sin proveedor') as "Proveedor", count(*) filter (where is_sale) as "Reservas", coalesce(sum(pax) filter (where is_sale), 0) as "Pasajeros",
             coalesce(sum(payable_cop) filter (where is_sale), 0) as "Ventas netas (COP)",
             coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid')), 0) as "Comisión generada (COP)"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) group by provider_name) r;
  elsif p_report = 'reservas_estado' then
    select coalesce(json_agg(r order by r."Reservas" desc), '[]') into res from (
      select booking_status as "Estado de reserva", payment_status as "Estado de pago", attendance_status as "Asistencia", count(*) as "Reservas",
             coalesce(sum(payable_cop), 0) as "Valor (COP)" from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) group by 1, 2, 3) r;
  elsif p_report = 'asistencia' then
    select coalesce(json_agg(r order by r."Fecha"), '[]') into res from (
      select date as "Fecha", experience_id as "Experiencia", holder_name as "Cliente", pax as "Pasajeros", attendance_status as "Asistencia", provider_name as "Proveedor"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) where is_sale order by date) r;
  elsif p_report = 'saldos_pendientes' then
    select coalesce(json_agg(r order by r."Fecha"), '[]') into res from (
      select date as "Fecha", experience_id as "Experiencia", holder_name as "Cliente", holder_phone as "WhatsApp", payable_cop as "Venta neta (COP)",
             net_paid_cop as "Pagado (COP)", balance_due_cop as "Saldo (COP)", id as "ID de reserva"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) where balance_due_cop > 0 order by date) r;
  elsif p_report = 'pagos_recibidos' then
    select coalesce(json_agg(r order by r."Fecha"), '[]') into res from (
      select public.bogota_date(p.occurred_at) as "Fecha", b.holder_name as "Cliente", b.experience_id as "Experiencia",
             case p.kind when 'online' then 'En línea' when 'manual' then 'Manual' else 'Reembolso' end as "Tipo", p.status as "Estado", p.method as "Medio",
             case when p.kind = 'refund' then -p.amount_cop else p.amount_cop end as "Valor (COP)", p.provider_txn_id as "ID transacción", p.booking_id as "ID de reserva"
        from public.payments p join public.bookings b on b.id = p.booking_id
       where p.status in ('approved', 'pending_verification') and public.bogota_date(p.occurred_at) between p_from and p_to
         and (p_experience is null or b.experience_id = p_experience) and (p_provider is null or b.provider_id = p_provider)
       order by p.occurred_at) r;
  elsif p_report = 'comisiones_por_liquidar' then
    select coalesce(json_agg(r order by r."Fecha"), '[]') into res from (
      select date as "Fecha", provider_name as "Proveedor", experience_id as "Experiencia", pax as "Pasajeros", payable_cop as "Venta neta (COP)",
             commission_cop as "Comisión (COP)", commission_status as "Estado", id as "ID de reserva"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) where commission_status in ('pending', 'in_settlement') order by date) r;
  elsif p_report = 'cancelaciones_reprogramaciones' then
    select coalesce(json_agg(r order by r."Fecha"), '[]') into res from (
      select date as "Fecha", original_date as "Fecha original", holder_name as "Cliente", experience_id as "Experiencia", booking_status as "Estado",
             reschedule_count as "Reprogramaciones", cancel_reason as "Motivo", id as "ID de reserva"
        from public.dash_base(p_from, p_to, p_basis, p_experience, p_provider, null) where booking_status = 'cancelled' or reschedule_count > 0 order by date) r;
  elsif p_report = 'cierres' then
    select coalesce(json_agg(r order by r."Periodo" desc), '[]') into res from (
      select to_char(period, 'YYYY-MM') as "Periodo", version as "Versión", status as "Estado", approved_at as "Aprobado el",
             (snapshot->'totals'->>'sales_created_cop')::bigint as "Ventas (COP)", (snapshot->'totals'->>'cash_net_cop')::bigint as "Recaudo neto (COP)",
             (snapshot->'totals'->>'commissions_generated_cop')::bigint as "Comisiones generadas (COP)"
        from public.month_closings) r;
  else
    raise exception 'unknown_report';
  end if;
  return res;
end $$;

-- ---------- Cierre mensual ----------
create or replace function public.month_report(p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare s date := date_trunc('month', p_period)::date; e date := (date_trunc('month', p_period) + interval '1 month')::date; res jsonb; totals jsonb;
begin
  perform public.require_role('admin');
  select jsonb_build_object(
    'sales_created_n', count(*) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e),
    'sales_created_cop', coalesce(sum(payable_cop) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e), 0),
    'activities_n', count(*) filter (where is_sale and date >= s and date < e),
    'activities_pax', coalesce(sum(pax) filter (where is_sale and date >= s and date < e), 0),
    'attended_n', count(*) filter (where is_sale and date >= s and date < e and attendance_status = 'attended'),
    'no_show_n', count(*) filter (where is_sale and date >= s and date < e and attendance_status = 'no_show'),
    'cancellations_n', count(*) filter (where booking_status = 'cancelled' and coalesce(cancel_reason, '') not like 'auto:%' and cancelled_at is not null
                                         and public.bogota_date(cancelled_at) >= s and public.bogota_date(cancelled_at) < e),
    'balance_pending_cop', coalesce(sum(balance_due_cop) filter (where is_sale and date >= s and date < e), 0),
    'commissions_generated_cop', coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid') and date >= s and date < e), 0),
    'commissions_pending_cop', coalesce(sum(commission_cop) filter (where commission_status = 'pending' and date >= s and date < e), 0)
  ) into totals from public.admin_bookings;

  totals := totals || jsonb_build_object(
    'reschedules_n', (select count(*) from public.booking_changes where approval_status = 'approved' and kind like '%reschedule' and applied_at >= s and applied_at < e),
    'cash_in_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind <> 'refund' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'cash_refunds_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind = 'refund' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'commissions_paid_cop', (select coalesce(sum(total_cop), 0) from public.provider_settlements where status = 'paid' and public.bogota_date(paid_at) >= s and public.bogota_date(paid_at) < e),
    'adjustments_cop', (select coalesce(sum(amount_cop), 0) from public.settlement_adjustments where public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e));
  totals := totals || jsonb_build_object('cash_net_cop', (totals->>'cash_in_cop')::bigint - (totals->>'cash_refunds_cop')::bigint);

  res := jsonb_build_object(
    'period', s,
    'totals', totals,
    'by_experience', (select coalesce(jsonb_agg(r), '[]') from (
        select experience_id, count(*) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e) as sales_n,
               coalesce(sum(payable_cop) filter (where is_sale and public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e), 0) as sales_cop,
               count(*) filter (where is_sale and date >= s and date < e) as activities_n
          from public.admin_bookings group by experience_id order by 1) r),
    'by_provider', (select coalesce(jsonb_agg(r), '[]') from (
        select coalesce(provider_name, 'Sin proveedor') as provider_name,
               count(*) filter (where is_sale and date >= s and date < e) as activities_n, coalesce(sum(pax) filter (where is_sale and date >= s and date < e), 0) as pax,
               coalesce(sum(payable_cop) filter (where is_sale and date >= s and date < e), 0) as sales_cop,
               coalesce(sum(commission_cop) filter (where commission_status in ('pending', 'in_settlement', 'paid') and date >= s and date < e), 0) as commission_cop
          from public.admin_bookings group by provider_name order by 1) r),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'date', date, 'created', public.bogota_date(created_at), 'experience', experience_id, 'pax', pax,
                    'provider', provider_name, 'payable_cop', payable_cop, 'net_paid_cop', net_paid_cop, 'balance_cop', balance_due_cop, 'status', booking_status,
                    'attendance', attendance_status, 'commission_cop', commission_cop) order by date, created_at), '[]')
          from public.admin_bookings where (date >= s and date < e) or (public.bogota_date(created_at) >= s and public.bogota_date(created_at) < e)),
    -- Diferencias de conciliación: cada una es algo que el administrador debe revisar antes de cerrar.
    'blockers', jsonb_build_object(
        'payments_pending_verification', (select count(*) from public.payments where status = 'pending_verification' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
        'changes_pending_approval', (select count(*) from public.booking_changes c join public.bookings b on b.id = c.booking_id where c.approval_status = 'pending' and b.date >= s and b.date < e)),
    'warnings', jsonb_build_object(
        'attendance_pending', (select count(*) from public.admin_bookings where is_sale and date >= s and date < e and date < public.bogota_date(now()) and attendance_status = 'pending'),
        'paid_online_without_ledger', (select count(*) from public.bookings b where b.status = 'paid' and b.date >= s and b.date < e
                                         and not exists (select 1 from public.payments p where p.booking_id = b.id and p.kind = 'online' and p.status = 'approved')),
        'online_amount_differs', (select count(*) from public.payments p join public.bookings b on b.id = p.booking_id
                                   where p.kind = 'online' and p.status = 'approved' and p.amount_cop <> b.amount_due_cop and b.date >= s and b.date < e),
        'sales_without_provider', (select count(*) from public.admin_bookings where is_sale and date >= s and date < e and provider_id is null),
        'provider_without_commission_rule', (select count(*) from public.admin_bookings where is_sale and date >= s and date < e and provider_id is not null and commission_status = 'none'),
        'overpaid', (select count(*) from public.admin_bookings where net_paid_cop > payable_cop and date >= s and date < e),
        'integration_errors_open', (select count(*) from public.integration_log where resolved_at is null and level = 'error' and public.bogota_date(at) >= s and public.bogota_date(at) < e)));
  return res;
end $$;

create or replace function public.approve_closing(p_period date, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as
$$
declare s date := date_trunc('month', p_period)::date; rep jsonb; prev public.month_closings; v int := 1; id uuid; blockers int;
begin
  perform public.require_role('admin');
  if (s + interval '1 month')::date > public.bogota_date(now()) then raise exception 'period_not_finished'; end if;
  select * into prev from public.month_closings where period = s and status = 'approved';
  if found and not exists (select 1 from public.closing_overrides where period = s and closed_at is null and expires_at > now()) then
    raise exception 'already_closed' using hint = 'Para corregir un mes cerrado, autoriza primero una corrección extraordinaria.';
  end if;
  rep := public.month_report(s);
  blockers := (rep->'blockers'->>'payments_pending_verification')::int + (rep->'blockers'->>'changes_pending_approval')::int;
  if blockers > 0 then raise exception 'closing_blocked' using hint = 'Hay pagos por verificar o novedades por aprobar en el periodo.'; end if;
  if found then
    v := prev.version + 1;
    update public.month_closings set status = 'superseded' where id = prev.id;
  end if;
  insert into public.month_closings (period, version, snapshot, notes, approved_by)
  values (s, v, rep, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()) returning month_closings.id into id;
  update public.closing_overrides set closed_at = now() where period = s and closed_at is null;
  return id;
end $$;

create or replace function public.authorize_period_correction(p_period date, p_reason text) returns uuid
language plpgsql security definer set search_path = public as
$$
declare s date := date_trunc('month', p_period)::date; id uuid;
begin
  perform public.require_role('admin');
  if not exists (select 1 from public.month_closings where period = s and status = 'approved') then raise exception 'period_not_closed'; end if;
  insert into public.closing_overrides (period, reason, authorized_by) values (s, btrim(p_reason), auth.uid()) returning closing_overrides.id into id;
  return id;
end $$;

-- Compara la evidencia del cierre vigente contra los datos de hoy: lo que cambió DESPUÉS de cerrar.
create or replace function public.closing_drift(p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare s date := date_trunc('month', p_period)::date; snap jsonb; live jsonb; k text; out jsonb := '[]';
        expected text[] := array['balance_pending_cop', 'commissions_pending_cop', 'commissions_generated_cop', 'commissions_paid_cop'];
begin
  perform public.require_role('admin');
  select snapshot->'totals' into snap from public.month_closings where period = s and status = 'approved';
  if snap is null then raise exception 'period_not_closed'; end if;
  live := public.month_report(s)->'totals';
  for k in select jsonb_object_keys(snap) loop
    if (snap->>k)::numeric is distinct from (live->>k)::numeric then
      out := out || jsonb_build_object('metric', k, 'closed', (snap->>k)::numeric, 'today', (live->>k)::numeric,
                                       'difference', (live->>k)::numeric - (snap->>k)::numeric, 'expected_change', k = any(expected));
    end if;
  end loop;
  return out;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('admin_dashboard', 'admin_report', 'month_report', 'approve_closing', 'authorize_period_correction', 'closing_drift')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;
