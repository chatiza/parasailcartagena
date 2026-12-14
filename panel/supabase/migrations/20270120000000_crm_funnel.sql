-- ============================================================================================================
-- Embudo y desempeño por asesor (Resumen → Embudo, solo administrador).
--
--  · prospects.lost_reason: por qué se perdió un potencial. Al marcar «Perdido» el asesor elige: precio · fechas (ya no viaja) · no
--    respondió · compró con otro · cambió de plan · otro (con nota). mark_prospect_lost lo guarda (administrador y asesores).
--  · crm_funnel(p_from, p_to): todo el tablero en una sola consulta (fechas en hora de Colombia):
--      - Embudo de potenciales (los que llegaron en el periodo): nuevos → contactados → cotizados → vendidos, más abiertos y perdidos con
--        su motivo, y los días que tarda en venderse uno (mediana).
--        · Contactado = tiene un seguimiento registrado, una plantilla enviada, el recordatorio automático enviado, una cotización o ya compró.
--        · Cotizado = tiene una cotización enlazada (Vender → Cotizar) o una con su mismo celular desde el día antes de llegar.
--      - Cotizaciones creadas en el periodo: enviadas, vistas, vendidas, anuladas y vencidas sin pagar, con su valor.
--      - Por asesor: ventas (la misma regla del Resumen: reservas confirmadas, reprogramadas o realizadas, por fecha de creación), sus
--        cotizaciones (creadas, vendidas y % de cierre), potenciales ganados con su venta, y los «Sin pagar» de la web que contactó con su
--        tiempo de respuesta (mediana, en minutos).
--      - «Sin pagar» de la web: llegaron, contactados, pagaron y tiempo de respuesta.
--      - Venta cruzada automática: campañas del periodo, mensajes enviados, entregados, respondidos y ventas después del envío (mismo
--        celular, hasta 30 días: la misma regla de Campañas).
--
-- SOLO AGREGA (una columna y dos funciones). Es idempotente.
-- ============================================================================================================

alter table public.prospects add column if not exists lost_reason text;
do $$ begin
  alter table public.prospects add constraint prospects_lost_reason_chk
    check (lost_reason is null or lost_reason in ('precio', 'fechas', 'no_respondio', 'otro_proveedor', 'cambio_plan', 'otro'));
exception when duplicate_object then null; end $$;
comment on column public.prospects.lost_reason is 'Por qué se perdió (al marcarlo «Perdido»): precio, fechas, no_respondio, otro_proveedor, cambio_plan u otro.';

-- ---------- «Perdido» con su motivo (administrador y asesores) ----------
create or replace function public.mark_prospect_lost(p_id uuid, p_reason text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if p_reason is null or p_reason not in ('precio', 'fechas', 'no_respondio', 'otro_proveedor', 'cambio_plan', 'otro') then raise exception 'invalid_reason'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'invalid_data'; end if;
  if p_reason = 'otro' and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'reason_required'; end if;
  update public.prospects
     set status = 'lost', closed_at = now(), lost_reason = p_reason,
         note = case when nullif(btrim(coalesce(p_note, '')), '') is null then note else btrim(p_note) end
   where id = p_id and status <> 'won';
  if not found then
    if not exists (select 1 from public.prospects where id = p_id) then raise exception 'not_found'; end if;
    raise exception 'prospect_won';
  end if;
end $$;
revoke all on function public.mark_prospect_lost(uuid, text, text) from public, anon;
grant execute on function public.mark_prospect_lost(uuid, text, text) to authenticated;

-- ---------- El tablero ----------
create or replace function public.crm_funnel(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f date := p_from; t date := p_to; res jsonb;
begin
  perform public.require_role('admin');
  if f is null or t is null or t < f or t - f > 400 then raise exception 'invalid_date'; end if;

  with
  pr as (
    select p.*,
           public.phone_key(p.holder_phone) as k,
           (exists (select 1 from public.quotes q where q.prospect_id = p.id)
            or (public.phone_key(p.holder_phone) is not null and exists (
                  select 1 from public.quotes q where public.phone_key(q.phone) = public.phone_key(p.holder_phone)
                     and q.created_at >= p.created_at - interval '1 day'))) as quoted
      from public.prospects p
     where public.bogota_date(p.created_at) between f and t
  ),
  pr2 as (
    select pr.*, (pr.followups > 0 or pr.last_template_at is not null or pr.reminder_sent_at is not null or pr.quoted or pr.status = 'won') as contacted
      from pr
  ),
  sales as (
    select b.id, b.advisor_id, (b.total_cop - b.discount_cop) as net, public.phone_key(b.holder_phone) as k, b.created_at
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between f and t
  ),
  qs as (
    select q.* from public.quotes q where public.bogota_date(q.created_at) between f and t
  ),
  leads as (
    select l.*, extract(epoch from (l.contacted_at - l.created_at)) / 60.0 as minutes
      from public.booking_leads l
     where public.bogota_date(l.created_at) between f and t
  ),
  team as (
    select s.user_id as id, s.full_name as name from public.staff s where s.role in ('admin', 'advisor')
    union
    select distinct x.id, coalesce(st.full_name, 'Sin nombre') from (
      select advisor_id as id from sales where advisor_id is not null
      union select created_by from qs where created_by is not null
      union select contacted_by from leads where contacted_by is not null
    ) x left join public.staff st on st.user_id = x.id
  ),
  xs as (
    select c.id, c.created_at from public.campaigns c where c.filters ->> 'auto' = 'cross_sell' and public.bogota_date(c.created_at) between f and t
  ),
  xr as (
    select r.* from public.campaign_recipients r join xs on xs.id = r.campaign_id
  )
  select jsonb_build_object(
    'from', f, 'to', t,
    'prospects', (select jsonb_build_object(
        'created', count(*),
        'contacted', count(*) filter (where contacted),
        'quoted', count(*) filter (where quoted),
        'won', count(*) filter (where status = 'won'),
        'lost', count(*) filter (where status = 'lost'),
        'open', count(*) filter (where status = 'open'),
        'days_to_win', (select percentile_cont(0.5) within group (order by extract(epoch from (closed_at - created_at)) / 86400.0)
                          from pr2 where status = 'won' and closed_at is not null),
        'lost_reasons', coalesce((select jsonb_object_agg(coalesce(lost_reason, 'sin_motivo'), n) from (
                           select lost_reason, count(*) n from pr2 where status = 'lost' group by lost_reason) x), '{}'::jsonb)
      ) from pr2),
    'quotes', (select jsonb_build_object(
        'created', count(*),
        'sent', count(*) filter (where sent_at is not null),
        'viewed', count(*) filter (where first_viewed_at is not null),
        'sold', count(*) filter (where status = 'sold'),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'expired', count(*) filter (where status = 'open' and online_paid_cop is null and valid_until < public.bogota_date(now())),
        'open', count(*) filter (where status = 'open' and (valid_until >= public.bogota_date(now()) or online_paid_cop is not null)),
        'value_cop', coalesce(sum(total_cop), 0),
        'sold_cop', coalesce(sum(total_cop) filter (where status = 'sold'), 0)
      ) from qs),
    'by_advisor', coalesce((select jsonb_agg(a order by (a ->> 'sales_cop')::bigint desc, a ->> 'name') from (
        select jsonb_build_object(
          'advisor_id', tm.id,
          'name', tm.name,
          'sales', (select count(*) from sales s where s.advisor_id = tm.id),
          'sales_cop', (select coalesce(sum(s.net), 0) from sales s where s.advisor_id = tm.id),
          'quotes', (select count(*) from qs where qs.created_by = tm.id),
          'quotes_sent', (select count(*) from qs where qs.created_by = tm.id and qs.sent_at is not null),
          'quotes_sold', (select count(*) from qs where qs.created_by = tm.id and qs.status = 'sold'),
          'quoted_cop', (select coalesce(sum(qs.total_cop), 0) from qs where qs.created_by = tm.id),
          'quotes_sold_cop', (select coalesce(sum(qs.total_cop), 0) from qs where qs.created_by = tm.id and qs.status = 'sold'),
          'prospects_won', (select count(*) from pr2 join public.bookings b on b.id = pr2.booking_id where pr2.status = 'won' and b.advisor_id = tm.id),
          'leads_contacted', (select count(*) from leads where leads.contacted_by = tm.id),
          'response_minutes', (select percentile_cont(0.5) within group (order by leads.minutes) from leads where leads.contacted_by = tm.id and leads.minutes >= 0)
        ) as a
        from team tm
      ) z
      where (a ->> 'sales')::int + (a ->> 'quotes')::int + (a ->> 'prospects_won')::int + (a ->> 'leads_contacted')::int > 0), '[]'::jsonb),
    'web_sales', (select jsonb_build_object('sales', count(*), 'sales_cop', coalesce(sum(net), 0)) from sales where advisor_id is null),
    'leads', (select jsonb_build_object(
        'created', count(*),
        'contacted', count(*) filter (where contacted_at is not null),
        'paid', count(*) filter (where status = 'paid'),
        'response_minutes', percentile_cont(0.5) within group (order by minutes) filter (where minutes >= 0)
      ) from leads),
    'cross_sell', (select jsonb_build_object(
        'campaigns', (select count(*) from xs),
        'sent', count(*) filter (where xr.sent_at is not null),
        'delivered', count(*) filter (where xr.delivered_at is not null),
        'replied', count(*) filter (where xr.replied_at is not null),
        'sales', (select count(distinct b.id) from xr r2 join public.bookings b
                    on public.phone_key(b.holder_phone) = right(regexp_replace(r2.phone, '\D', '', 'g'), 10)
                   and b.created_at >= r2.sent_at and b.created_at < r2.sent_at + interval '30 days'
                   and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
                 where r2.sent_at is not null),
        'sales_cop', (select coalesce(sum(x.net), 0) from (
                        select distinct b.id, (b.total_cop - b.discount_cop) as net from xr r2 join public.bookings b
                          on public.phone_key(b.holder_phone) = right(regexp_replace(r2.phone, '\D', '', 'g'), 10)
                         and b.created_at >= r2.sent_at and b.created_at < r2.sent_at + interval '30 days'
                         and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
                       where r2.sent_at is not null) x)
      ) from xr)
  ) into res;
  return res;
end $$;
revoke all on function public.crm_funnel(date, date) from public, anon;
grant execute on function public.crm_funnel(date, date) to authenticated;
