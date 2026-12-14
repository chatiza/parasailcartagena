-- ============================================================================================================
-- Estatus: el avance de cada negocio en el proceso de venta (Ventas → Estatus), en tablero y en calendario.
--
-- No guarda nada nuevo: el estado sale de lo que ya existe, así nunca se desactualiza ni hay que moverlo a mano.
--  · Cotizada      = potencial abierto (se le cotizó en el chat) que todavía no tiene cotización formal (PDF).
--  · Preconfirmada = cotización formal abierta, sin pago. También una reserva con un pago por verificar (transferencia subida).
--  · Confirmada    = venta con su reserva (confirmada o reprogramada) que aún no se realiza. Se distingue cómo pagó (`pay`):
--                    'paid' pago completo · 'deposit' abonó (cuánto y cuánto falta) · 'onsite' paga al guía o en destino (no nos ha
--                    pagado nada) · 'verifying' pago por verificar.
--  · Reconfirmada  = el cliente asistió (asistencia marcada o reserva realizada).
--  · Cancelada     = cotización anulada, reserva cancelada, potencial perdido o el cliente no asistió.
--
-- status_board(p_month, p_basis): las tarjetas de un mes. p_basis = 'trip' (fecha del viaje; sin fecha, la de registro) o 'sale' (cuándo
-- se gestionó: se cotizó, se vendió, o se canceló/perdió), para revisar los cierres de meses anteriores.
-- Una tarjeta por negocio: las reservas de una misma cotización (o del mismo grupo) van juntas, sumadas.
-- Cartera: el administrador ve todo; el asesor, solo lo suyo (potenciales a su cargo, sus cotizaciones y sus ventas).
--
-- SOLO AGREGA una función de lectura. Idempotente.
-- ============================================================================================================

create or replace function public.status_board(p_month date, p_basis text default 'trip') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r text; me uuid := auth.uid();
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month')::date;
  today date := public.bogota_date(now());
  res jsonb;
begin
  r := public.require_role('admin', 'advisor');
  if p_month is null or p_basis is null or p_basis not in ('trip', 'sale') then raise exception 'invalid_data'; end if;

  with
  -- ---------- Reservas: cada una con su etapa, luego agrupadas por negocio ----------
  bk as (
    select b.id, b.created_at, b.date, b.holder_name, b.holder_phone, b.booking_status, b.attendance_status, b.advisor_id,
           coalesce(nullif(b.plan_name, ''), b.experience_id) as plan, b.cancelled_at, b.cancel_reason,
           (b.total_cop - b.discount_cop) as payable, (f.received_cop - f.refunded_cop) as paid, f.unverified_n,
           coalesce((select qi.quote_id from public.quote_items qi where qi.booking_id = b.id limit 1), b.group_id, b.id) as deal,
           (select qi.quote_id from public.quote_items qi where qi.booking_id = b.id limit 1) as quote_id,
           case
             when b.booking_status = 'cancelled' then 'cancelled'
             when b.attendance_status = 'no_show' then 'cancelled'
             when b.attendance_status = 'attended' or b.booking_status = 'completed' then 'reconfirmed'
             when b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested') then 'confirmed'
             when f.unverified_n > 0 or (f.received_cop - f.refunded_cop) > 0 then 'preconfirmed'
           end as stage
      from public.bookings b
      join public.booking_finance f on f.booking_id = b.id
     where (r = 'admin' or b.advisor_id = me)
       and (b.date >= m0 - 62 and b.date < m1 + 62 or b.created_at >= m0 - 62)
  ),
  deals as (
    select bk.deal, bk.stage,
           (array_agg(bk.id order by bk.date, bk.created_at))[1] as open_id,
           (array_agg(bk.holder_name order by bk.date, bk.created_at))[1] as name,
           (array_agg(bk.holder_phone order by bk.date, bk.created_at))[1] as phone,
           (array_agg(bk.advisor_id order by bk.date, bk.created_at))[1] as owner_id,
           max(bk.quote_id::text)::uuid as quote_id,
           min(bk.date) as trip_date, max(bk.date) as trip_end,
           public.bogota_date(min(bk.created_at)) as created_date,
           public.bogota_date(max(bk.cancelled_at)) as closed_date,
           count(*) as n, sum(bk.payable) as amount, sum(greatest(bk.paid, 0)) as paid, sum(bk.unverified_n) as unverified,
           bool_or(bk.attendance_status = 'no_show') as no_show,
           string_agg(distinct bk.plan, ' · ') as plans,
           max(bk.cancel_reason) as reason
      from bk where bk.stage is not null
     group by bk.deal, bk.stage
  ),
  deal_cards as (
    select jsonb_build_object(
             'key', 'b:' || d.deal || ':' || d.stage, 'kind', 'booking', 'id', d.open_id, 'quote_id', d.quote_id,
             'number', (select q.number from public.quotes q where q.id = d.quote_id),
             'stage', d.stage, 'name', d.name, 'phone', d.phone, 'owner_id', d.owner_id, 'owner_name', s.full_name,
             'trip_date', d.trip_date, 'trip_end', d.trip_end, 'created_date', d.created_date,
             'event_date', case when d.stage = 'cancelled' then coalesce(d.closed_date, d.created_date) else d.created_date end,
             'amount_cop', d.amount, 'paid_cop', d.paid, 'balance_cop', greatest(d.amount - d.paid, 0), 'bookings', d.n, 'plans', d.plans,
             'pay', case when d.unverified > 0 then 'verifying' when d.paid >= d.amount and d.amount > 0 then 'paid' when d.paid > 0 then 'deposit' else 'onsite' end,
             'tag', case when d.stage = 'cancelled' and d.no_show then 'no_show' when d.stage = 'cancelled' then 'booking_cancelled' end,
             'reason', d.reason) as j,
           d.stage, d.trip_date, d.created_date, case when d.stage = 'cancelled' then coalesce(d.closed_date, d.created_date) else d.created_date end as event_date
      from deals d left join public.staff s on s.user_id = d.owner_id
  ),
  -- ---------- Cotizaciones formales (las que ya tienen reservas van como reserva) ----------
  qs as (
    select q.*, (select min(qi.date) from public.quote_items qi where qi.quote_id = q.id) as trip_date,
           (select max(qi.date) from public.quote_items qi where qi.quote_id = q.id) as trip_end,
           (select string_agg(qi.name, ' · ' order by qi.position) from public.quote_items qi where qi.quote_id = q.id) as plans
      from public.quotes q
     where (r = 'admin' or q.created_by = me)
       and q.status in ('open', 'cancelled')
       and not exists (select 1 from public.quote_items qi where qi.quote_id = q.id and qi.booking_id is not null)
       and q.created_at >= m0 - 400
  ),
  quote_cards as (
    select jsonb_build_object(
             'key', 'q:' || q.id, 'kind', 'quote', 'id', q.id, 'quote_id', q.id, 'number', q.number,
             'stage', st.stage, 'name', btrim(q.first_name || ' ' || coalesce(q.last_name, '')), 'phone', q.phone,
             'owner_id', q.created_by, 'owner_name', s.full_name,
             'trip_date', q.trip_date, 'trip_end', q.trip_end, 'created_date', public.bogota_date(q.created_at),
             'event_date', st.event_date,
             'amount_cop', q.total_cop, 'paid_cop', coalesce(q.online_paid_cop, 0), 'balance_cop', greatest(q.total_cop - coalesce(q.online_paid_cop, 0), 0),
             'bookings', 0, 'plans', q.plans, 'valid_until', q.valid_until, 'views', q.views, 'sent', q.sent_at is not null or q.wa_sent_at is not null,
             'pay', case when coalesce(q.online_paid_cop, 0) >= q.total_cop and q.total_cop > 0 then 'paid' when coalesce(q.online_paid_cop, 0) > 0 then 'deposit' else 'unpaid' end,
             'tag', case when q.status = 'cancelled' then 'quote_cancelled'
                         when q.online_paid_cop is null and q.valid_until < today then 'expired' end,
             'reason', q.cancel_reason) as j,
           st.stage, q.trip_date, public.bogota_date(q.created_at) as created_date, st.event_date
      from qs q
      left join public.staff s on s.user_id = q.created_by
      cross join lateral (select
          case when q.status = 'cancelled' then 'cancelled' when coalesce(q.online_paid_cop, 0) > 0 then 'confirmed' else 'preconfirmed' end as stage,
          case when q.status = 'cancelled' then public.bogota_date(coalesce(q.cancelled_at, q.created_at)) else public.bogota_date(q.created_at) end as event_date) st
  ),
  -- ---------- Potenciales: cotizados en el chat, sin cotización formal; y los perdidos ----------
  pr as (
    select p.* from public.prospects p
     where (r = 'admin' or p.owner_id = me)
       and p.status in ('open', 'lost')
       and not exists (select 1 from public.quotes q where q.status <> 'cancelled'
                         and (q.prospect_id = p.id
                              or (public.phone_key(p.holder_phone) is not null and public.phone_key(q.phone) = public.phone_key(p.holder_phone)
                                  and q.created_at >= p.created_at - interval '1 day')))
       and p.created_at >= m0 - 400
  ),
  prospect_cards as (
    select jsonb_build_object(
             'key', 'p:' || p.id, 'kind', 'prospect', 'id', p.id, 'quote_id', null, 'number', null,
             'stage', case when p.status = 'lost' then 'cancelled' else 'quoted' end,
             'name', coalesce(nullif(btrim(p.holder_name), ''), p.wa_username, 'Sin nombre'), 'phone', p.holder_phone,
             'owner_id', p.owner_id, 'owner_name', s.full_name,
             'trip_date', p.plan_date, 'trip_end', p.plan_date, 'created_date', public.bogota_date(p.created_at),
             'event_date', case when p.status = 'lost' then public.bogota_date(coalesce(p.closed_at, p.created_at)) else public.bogota_date(p.created_at) end,
             'amount_cop', 0, 'paid_cop', 0, 'balance_cop', 0, 'bookings', 0, 'plans', nullif(p.plan, ''), 'pax', p.pax,
             'followup_date', p.followup_date, 'note', p.note,
             'pay', 'unpaid', 'tag', case when p.status = 'lost' then 'prospect_lost' end, 'reason', p.lost_reason) as j,
           case when p.status = 'lost' then 'cancelled' else 'quoted' end as stage, p.plan_date as trip_date, public.bogota_date(p.created_at) as created_date,
           case when p.status = 'lost' then public.bogota_date(coalesce(p.closed_at, p.created_at)) else public.bogota_date(p.created_at) end as event_date
      from pr p left join public.staff s on s.user_id = p.owner_id
  ),
  allc as (
    select * from deal_cards union all select * from quote_cards union all select * from prospect_cards
  )
  select jsonb_build_object(
    'month', m0, 'basis', p_basis, 'today', today,
    'cards', coalesce(jsonb_agg(a.j order by coalesce(a.trip_date, a.created_date), a.created_date), '[]'::jsonb)
  ) into res
  from allc a
  where case when p_basis = 'trip' then coalesce(a.trip_date, a.created_date) else a.event_date end >= m0
    and case when p_basis = 'trip' then coalesce(a.trip_date, a.created_date) else a.event_date end < m1;
  return res;
end $$;
revoke all on function public.status_board(date, text) from public, anon;
grant execute on function public.status_board(date, text) to authenticated;
comment on function public.status_board(date, text) is 'Ventas → Estatus: tarjetas del mes por etapa (cotizada, preconfirmada, confirmada, reconfirmada, cancelada), derivadas de potenciales, cotizaciones y reservas.';
