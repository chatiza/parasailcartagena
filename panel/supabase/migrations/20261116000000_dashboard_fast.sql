-- El «Resumen» del panel carga rápido: misma salida de admin_dashboard, sin recalcular todas las reservas por cada día (ver
-- docs/dashboard/aplicar-resumen-rapido.sql). Solo cambia esta función.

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
        'bookings_new', (select count(*) from public.bookings x where public.bogota_date(x.created_at) between p_from and p_to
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
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day, 'sales_cop', coalesce(s.sales_cop, 0), 'received_cop', coalesce(r.received_cop, 0))
                                          order by g.day), '[]')
         from (select gs::date as day from generate_series(p_from, p_to, interval '1 day') gs) g
         left join (select public.bogota_date(x.created_at) as day, sum(x.total_cop - x.discount_cop) as sales_cop
                      from public.bookings x
                     where x.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
                       and public.bogota_date(x.created_at) between p_from and p_to
                       and (p_experience is null or x.experience_id = p_experience) and (p_provider is null or x.provider_id = p_provider)
                     group by 1) s on s.day = g.day
         left join (select public.bogota_date(p.occurred_at) as day, sum(case when p.kind = 'refund' then -p.amount_cop else p.amount_cop end) as received_cop
                      from public.payments p join public.bookings b on b.id = p.booking_id
                     where p.status = 'approved' and public.bogota_date(p.occurred_at) between p_from and p_to
                       and (p_experience is null or b.experience_id = p_experience) and (p_provider is null or b.provider_id = p_provider)
                     group by 1) r on r.day = g.day),
    'alerts', jsonb_build_object(
        'upcoming', (select coalesce(jsonb_agg(r order by r.date, r.slot_id), '[]') from (
            select id, date, slot_id, experience_id, holder_name, pax, provider_name, payment_status, balance_due_cop
              from public.admin_bookings where is_sale and date between today and today + 2 order by date, slot_id limit 12) r),
        'pending_payment_links', (select count(*) from public.bookings where booking_status = 'pending_confirmation' and status = 'pending_payment'),
        'pending_changes', (select count(*) from public.booking_changes where approval_status = 'pending'),
        'pending_verification', (select count(*) from public.payments where status = 'pending_verification'),
        'attendance_pending_past', (select count(*) from public.bookings where booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and date < today and attendance_status = 'pending'),
        'confirmed_without_provider', (select count(*) from public.bookings where booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and date >= today and provider_id is null),
        'provider_without_rule', (select count(*) from public.bookings where booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and provider_id is not null and commission_status = 'none'),
        'integration_errors', (select count(*) from public.integration_log where resolved_at is null and level = 'error'))
  ) into res;
  return res;
end $$;

revoke all on function public.admin_dashboard(date, date, text, text, uuid, text) from public, anon;
grant execute on function public.admin_dashboard(date, date, text, text, uuid, text) to authenticated, service_role;
