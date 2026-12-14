-- ============================================================================================================
-- Accesos nuevos: el ASESOR es vendedor (solo lo suyo) y el PROVEEDOR es la operación (todas las reservas).
--
-- ASESOR (vendedor) · ve y maneja SOLO lo que es suyo:
--  · Reservas: las que vendió él (bookings.advisor_id = él). Ya no las del administrador ni las de otro asesor.
--  · Potenciales: los que tiene asignados (prospects.owner_id = él). Los que no tienen dueño los ve y asigna el administrador.
--  · Cotizaciones: las que creó él (quotes.created_by = él), con sus productos y su envío.
--  · Clientes: los que tienen una venta, cotización o potencial suyo; y en la ficha, solo lo suyo.
--  · «Hoy»: solo lo suyo (sin los potenciales sin dueño ni las reservas web sin pagar).
--  · «Sin pagar» (reservas web sin pagar): solo el administrador.
--  · Candados: aunque llame a una función directamente, no puede tocar un potencial ni una cotización de otra persona
--    (prospect_not_yours / quote_not_yours).
--
-- PROVEEDOR (operación) · ve TODAS las reservas confirmadas con toda su información (cliente, celular, hospedaje, hotel, valores,
-- pagos, saldo y quién vendió), todas las novedades, y puede marcar asistencia, reportar novedades y registrar abonos (quedan por
-- verificar). Nada comercial: ni potenciales, ni cotizaciones, ni clientes.
--
-- El administrador no cambia. Recepción, Disponibilidad y Conductor no cambian.
-- Copiloto y Telegram usan la sesión de cada persona: quedan con estas mismas reglas sin tocar nada más.
-- Idempotente. No borra ni cambia datos.
-- ============================================================================================================

-- ---------- Reservas ----------

-- El asesor: solo las que vendió él.
create or replace function public.advisor_can_see(p_advisor uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select p_advisor is not null and p_advisor = auth.uid() $$;
revoke all on function public.advisor_can_see(uuid) from public, anon;
grant execute on function public.advisor_can_see(uuid) to authenticated, service_role;

-- Lista y resumen de la operación: el proveedor ve todas, con toda la información. Mismas columnas, en el mismo orden.
create or replace view public.ops_bookings as
select
  b.id, b.date, b.slot_id, b.experience_id, b.adults, b.children, (b.adults + b.children) as pax,
  b.booking_status, b.attendance_status,
  b.holder_name,
  case when public.app_role() in ('admin', 'advisor', 'provider') then b.holder_phone end as holder_phone,
  case when public.app_role() in ('admin', 'advisor', 'provider') then b.lodging end as lodging,
  case when public.app_role() in ('admin', 'advisor', 'provider') then pr.name end as provider_name,
  case when public.app_role() in ('admin', 'advisor', 'provider') and (f.received_cop - f.refunded_cop) > 0
       then greatest(b.total_cop - b.discount_cop - (f.received_cop - f.refunded_cop), 0) end as balance_due_cop,
  b.notes, b.original_date, b.reschedule_count,
  (select count(*) from public.booking_changes c where c.booking_id = b.id and c.approval_status = 'pending')::int as pending_changes,
  case when public.app_role() in ('admin', 'advisor', 'provider') then b.total_cop - b.discount_cop end as payable_cop,
  case when public.app_role() in ('admin', 'advisor', 'provider') then greatest(f.received_cop - f.refunded_cop, 0) end as paid_cop,
  case when public.app_role() in ('admin', 'advisor', 'provider') then
    case
      when f.refunded_cop > 0 and f.received_cop - f.refunded_cop <= 0 then 'refunded'
      when f.refunded_cop > 0 then 'partial_refund'
      when f.unverified_n > 0 and f.received_cop - f.refunded_cop < b.total_cop - b.discount_cop then 'in_verification'
      when f.received_cop - f.refunded_cop > 0 and f.received_cop - f.refunded_cop >= b.total_cop - b.discount_cop then 'paid'
      when f.received_cop - f.refunded_cop > 0 then 'partial'
      else 'pending' end
  end as payment_status,
  b.created_at,
  case when public.app_role() in ('admin', 'advisor', 'provider') then st.full_name end as advisor_name,
  b.sale_channel, b.plan_name,
  case when public.app_role() in ('admin', 'advisor', 'provider') then b.hotel_name end as hotel_name,
  b.check_out, b.start_time,
  b.infants
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() in ('admin', 'provider')
       or (public.app_role() = 'advisor' and public.advisor_can_see(b.advisor_id)));

-- Abrir una reserva y actuar sobre ella (asistencia, novedades, abonos): la misma regla.
create or replace function public.visible_booking(p_id uuid) returns public.bookings
language plpgsql stable security definer set search_path = public as
$$
declare b public.bookings; r text := public.require_role('admin', 'advisor', 'provider');
begin
  select * into b from public.bookings where id = p_id;
  if not found then raise exception 'not_found'; end if;
  if r = 'advisor' and not public.advisor_can_see(b.advisor_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if r <> 'admin' and b.booking_status not in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') then raise exception 'forbidden' using errcode = '42501'; end if;
  return b;
end $$;
revoke all on function public.visible_booking(uuid) from public, anon, authenticated;

-- Abonos de las reservas visibles: también el proveedor.
create or replace view public.ops_payments as
select p.id, p.booking_id, p.kind, p.status, p.amount_cop, p.method, p.occurred_at
from public.payments p
join public.ops_bookings ob on ob.id = p.booking_id
where public.app_role() in ('admin', 'advisor', 'provider') and p.status in ('approved', 'pending_verification');
revoke all on public.ops_payments from public, anon, authenticated;
grant select on public.ops_payments to authenticated;

-- Resumen de la operación: el proveedor también ve lo que falta por cobrar.
create or replace function public.ops_summary() returns json
language plpgsql stable security definer set search_path = public as
$$
declare t date := public.bogota_date(now()); r text := public.require_role('admin', 'advisor', 'provider'); money boolean;
begin
  money := r in ('admin', 'advisor', 'provider');
  return (
    select json_build_object(
      'today_n', count(*) filter (where date = t),
      'today_pax', coalesce(sum(pax) filter (where date = t), 0),
      'next7_n', count(*) filter (where date > t and date <= t + 7),
      'next7_pax', coalesce(sum(pax) filter (where date > t and date <= t + 7), 0),
      'attendance_pending_past', count(*) filter (where date < t and attendance_status = 'pending'),
      'with_pending_changes', count(*) filter (where pending_changes > 0),
      'to_collect_n', case when money then count(*) filter (where balance_due_cop > 0) end,
      'to_collect_cop', case when money then coalesce(sum(balance_due_cop), 0) end,
      'today_to_collect_cop', case when money then coalesce(sum(balance_due_cop) filter (where date = t), 0) end,
      'today', (select coalesce(json_agg(x order by x.slot_id, x.start_time), '[]') from (
          select id, holder_name, holder_phone, experience_id, plan_name, hotel_name, slot_id, start_time, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date = t order by slot_id, start_time limit 30) x),
      'upcoming', (select coalesce(json_agg(x order by x.date, x.slot_id, x.start_time), '[]') from (
          select id, holder_name, holder_phone, experience_id, plan_name, hotel_name, slot_id, start_time, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where date > t and date <= t + 7 order by date, slot_id, start_time limit 40) x),
      'to_collect', case when money then (select coalesce(json_agg(x order by x.date), '[]') from (
          select id, holder_name, holder_phone, experience_id, plan_name, hotel_name, slot_id, start_time, date, pax, attendance_status, provider_name, payment_status, payable_cop, paid_cop, balance_due_cop
            from public.ops_bookings where balance_due_cop > 0 order by date limit 25) x) end)
    from public.ops_bookings);
end $$;
revoke all on function public.ops_summary() from public, anon;
grant execute on function public.ops_summary() to authenticated;

-- Novedades: el administrador y el proveedor ven todas; el asesor, las que reportó y las de sus ventas. Mismas columnas.
create or replace view public.my_changes as
select c.id, c.booking_id, c.kind, c.reason, c.reported_at, c.original_date, c.new_date, c.new_experience_id, c.evidence,
       c.approval_status, c.decided_at, c.admin_comment, c.applied_at,
       b.holder_name, b.experience_id, b.date as booking_date,
       case when public.app_role() in ('admin', 'provider') then rs.full_name end as reported_by_name,
       c.original_slot_id, c.new_slot_id, c.original_start_time, c.new_start_time
from public.booking_changes c
join public.bookings b on b.id = c.booking_id
left join public.staff rs on rs.user_id = c.reported_by
where public.app_role() is not null
  and (public.app_role() in ('admin', 'provider')
       or (public.app_role() = 'advisor' and (c.reported_by = auth.uid() or b.advisor_id = auth.uid())));
revoke all on public.my_changes from public, anon, authenticated;
grant select on public.my_changes to authenticated;

-- Abonos: también el proveedor (quedan por verificar, como siempre).
create or replace function public.report_manual_payment(p_booking uuid, p_amount int, p_method text, p_occurred timestamptz default now(),
                                                         p_reference text default null, p_note text default null, p_received_by text default 'us')
returns uuid language plpgsql security definer set search_path = public as
$$
declare b public.bookings; id uuid; payable int; pending int; recv text := lower(coalesce(p_received_by, 'us'));
begin
  perform public.require_role('admin', 'advisor', 'provider');
  b := public.visible_booking(p_booking);
  perform 1 from public.bookings bk where bk.id = p_booking for update;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if b.booking_status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if recv not in ('us', 'provider') then raise exception 'invalid_received_by'; end if;
  if recv = 'provider' and b.provider_id is null then raise exception 'provider_required'; end if;
  if lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  payable := b.total_cop - b.discount_cop;
  select coalesce(sum(amount_cop), 0) into pending from public.payments where booking_id = p_booking and status = 'pending_verification';
  if public.net_paid(p_booking) + pending + p_amount > payable then raise exception 'amount_exceeds_balance'; end if;
  if p_occurred > now() + interval '5 minutes' then raise exception 'future_date'; end if;
  insert into public.payments (booking_id, kind, status, amount_cop, method, reference, note, occurred_at, reported_by, source, received_by)
  values (p_booking, 'manual', 'pending_verification', p_amount, lower(p_method), nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_note, '')), ''),
          coalesce(p_occurred, now()), auth.uid(), 'staff', recv) returning payments.id into id;
  return id;
end $$;
revoke all on function public.report_manual_payment(uuid, int, text, timestamptz, text, text, text) from public, anon;
grant execute on function public.report_manual_payment(uuid, int, text, timestamptz, text, text, text) to authenticated;

-- ---------- Potenciales: el asesor, solo los suyos ----------

drop policy if exists prospects_staff_select on public.prospects;
create policy prospects_staff_select on public.prospects for select to authenticated
  using (public.is_admin() or (public.app_role() = 'advisor' and owner_id = auth.uid()));

-- Candado: un asesor no puede tocar (ni tomar) un potencial que no tiene asignado, aunque llame a la función directamente.
-- Lo que hace el sistema por su cuenta dentro de otro disparador (p. ej. cerrar el potencial cuando ese celular compra) sigue funcionando:
-- solo se frena lo que el asesor hace directamente (pg_trigger_depth() = 1).
create or replace function public.prospect_owner_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() = 1 and public.app_role() = 'advisor' and old.owner_id is distinct from auth.uid() then raise exception 'prospect_not_yours'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.prospect_owner_guard() from public, anon, authenticated;
drop trigger if exists prospects_owner_guard on public.prospects;
create trigger prospects_owner_guard before update or delete on public.prospects for each row execute function public.prospect_owner_guard();

-- ---------- Cotizaciones: el asesor, solo las que creó ----------

drop policy if exists quotes_staff_select on public.quotes;
create policy quotes_staff_select on public.quotes for select to authenticated
  using (public.is_admin() or (public.app_role() = 'advisor' and created_by = auth.uid()));
drop policy if exists quote_items_staff_select on public.quote_items;
create policy quote_items_staff_select on public.quote_items for select to authenticated
  using (public.is_admin() or (public.app_role() = 'advisor' and exists (select 1 from public.quotes q where q.id = quote_id and q.created_by = auth.uid())));
drop policy if exists quote_wa_sends_staff_select on public.quote_wa_sends;
create policy quote_wa_sends_staff_select on public.quote_wa_sends for select to authenticated
  using (public.is_admin() or (public.app_role() = 'advisor' and exists (select 1 from public.quotes q where q.id = quote_id and q.created_by = auth.uid())));

-- Candado: un asesor no puede tocar una cotización de otra persona, ni colgarle una suya a un potencial ajeno.
create or replace function public.quote_owner_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 or public.app_role() is distinct from 'advisor' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op in ('UPDATE', 'DELETE') and old.created_by is distinct from auth.uid() then raise exception 'quote_not_yours'; end if;
  if tg_op in ('INSERT', 'UPDATE') and new.prospect_id is not null and (tg_op = 'INSERT' or new.prospect_id is distinct from old.prospect_id)
     and not exists (select 1 from public.prospects p where p.id = new.prospect_id and p.owner_id = auth.uid()) then
    raise exception 'prospect_not_yours';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.quote_owner_guard() from public, anon, authenticated;
drop trigger if exists quotes_owner_guard on public.quotes;
create trigger quotes_owner_guard before insert or update or delete on public.quotes for each row execute function public.quote_owner_guard();

-- Los productos de una cotización de otra persona tampoco (si la cotización ya no existe es porque se está borrando la suya).
create or replace function public.quote_item_owner_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() = 1 and public.app_role() = 'advisor'
     and exists (select 1 from public.quotes q where q.id = case when tg_op = 'DELETE' then old.quote_id else new.quote_id end and q.created_by is distinct from auth.uid()) then
    raise exception 'quote_not_yours';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.quote_item_owner_guard() from public, anon, authenticated;
drop trigger if exists quote_items_owner_guard on public.quote_items;
create trigger quote_items_owner_guard before insert or update or delete on public.quote_items for each row execute function public.quote_item_owner_guard();

-- ---------- «Sin pagar» (reservas web sin pagar): solo el administrador ----------

drop policy if exists booking_leads_staff_select on public.booking_leads;
create policy booking_leads_staff_select on public.booking_leads for select to authenticated using (public.is_admin());

create or replace function public.set_lead_status(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_status not in ('open', 'contacted', 'discarded') then raise exception 'invalid_status'; end if;
  update public.booking_leads
     set status = p_status,
         note = case when p_note is null then note else nullif(btrim(p_note), '') end,
         contacted_at = case when p_status = 'contacted' then now() else contacted_at end,
         contacted_by = case when p_status = 'contacted' then auth.uid() else contacted_by end
   where id = p_id and status in ('open', 'contacted', 'discarded');
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.set_lead_status(uuid, text, text) from public, anon;
grant execute on function public.set_lead_status(uuid, text, text) to authenticated;

-- ---------- Clientes: el asesor, solo los suyos y solo lo suyo de cada uno ----------

-- ¿Este celular es de un cliente de quien pregunta? (una venta, una cotización o un potencial suyo)
create or replace function public.advisor_owns_phone(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_key is not null and (
    exists (select 1 from public.bookings b where b.advisor_id = auth.uid() and public.phone_key(b.holder_phone) = p_key)
    or exists (select 1 from public.quotes q where q.created_by = auth.uid() and public.phone_key(q.phone) = p_key)
    or exists (select 1 from public.prospects p where p.owner_id = auth.uid() and public.phone_key(p.holder_phone) = p_key))
$$;
revoke all on function public.advisor_owns_phone(text) from public, anon;
grant execute on function public.advisor_owns_phone(text) to authenticated;

drop policy if exists customers_staff_select on public.customers;
create policy customers_staff_select on public.customers for select to authenticated
  using (public.is_admin() or (public.app_role() = 'advisor' and public.advisor_owns_phone(phone_key)));

-- Mismas columnas, en el mismo orden. Para el asesor, las cifras cuentan solo sus ventas, cotizaciones y potenciales.
create or replace view public.customers_panel as
select
  c.id, c.name, c.phone, c.phone_key, c.email, c.hotel, c.search, c.first_seen_at, c.last_seen_at,
  coalesce(s.purchases, 0) as purchases,
  s.spent_cop,
  s.last_purchase_date,
  (select b.plan_name from public.bookings b
    where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
      and (t.admin or b.advisor_id = auth.uid())
    order by b.date desc, b.created_at desc limit 1) as last_plan_name,
  (select b.experience_id from public.bookings b
    where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
      and (t.admin or b.advisor_id = auth.uid())
    order by b.date desc, b.created_at desc limit 1) as last_experience_id,
  coalesce(q.open_quotes, 0)::int as open_quotes,
  (select count(*) from public.prospects p where public.phone_key(p.holder_phone) = c.phone_key and p.status = 'open'
      and (t.admin or p.owner_id = auth.uid()))::int as open_prospects,
  c.stay_from,
  c.stay_until,
  coalesce(s.upcoming, 0) as upcoming_purchases,
  coalesce(q.expired_quotes, 0)::int as expired_quotes,
  array_remove(array[
    case when t.in_island then 'en_isla' end,
    case when t.in_island and coalesce(s.upcoming, 0) = 0 then 'en_isla_sin_plan' end,
    case when c.stay_from > t.today and c.stay_from <= t.today + 7 and coalesce(s.upcoming, 0) = 0 then 'llegan_sin_comprar' end,
    case when coalesce(q.expired_quotes, 0) > 0 then 'cotizacion_vencida' end,
    case when s.last_purchase_date <= t.today - 90 and coalesce(s.upcoming, 0) = 0 then 'recompra' end,
    case when coalesce(s.purchases, 0) = 0 then 'sin_compra' end
  ], null) as segments
from public.customers c
cross join lateral (
  select public.bogota_date(now()) as today,
         (c.stay_from <= public.bogota_date(now())
          and (c.stay_until >= public.bogota_date(now()) or (c.stay_until is null and c.stay_from >= public.bogota_date(now()) - 5))) as in_island,
         coalesce(public.app_role() = 'admin', false) as admin
) t
left join lateral (
  select count(*)::int as purchases, sum(b.total_cop - b.discount_cop)::bigint as spent_cop, max(b.date) as last_purchase_date,
         (count(*) filter (where b.date >= t.today))::int as upcoming
  from public.bookings b
  where public.phone_key(b.holder_phone) = c.phone_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
    and (t.admin or b.advisor_id = auth.uid())
) s on true
left join lateral (
  select count(*) filter (where qq.valid_until >= t.today) as open_quotes, count(*) filter (where qq.valid_until < t.today) as expired_quotes
  from public.quotes qq where public.phone_key(qq.phone) = c.phone_key and qq.status = 'open' and qq.online_paid_cop is null
    and (t.admin or qq.created_by = auth.uid())
) q on true
where public.app_role() = 'admin' or (public.app_role() = 'advisor' and public.advisor_owns_phone(c.phone_key));
revoke all on public.customers_panel from anon, authenticated;
grant select on public.customers_panel to authenticated;

-- Historial del cliente: para el asesor, solo sus ventas, sus cotizaciones y sus potenciales (las reservas web sin pagar, solo el
-- administrador).
create or replace function public.customer_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.customers_panel; r text := public.require_role('admin', 'advisor'); me uuid := auth.uid();
begin
  select * into c from public.customers_panel where id = p_id;
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object(
    'customer', to_jsonb(c) - 'search',
    'bookings', coalesce((select jsonb_agg(x order by x.date desc, x.created_at desc) from (
        select b.id, b.created_at, b.date, b.start_time, b.experience_id, b.plan_name, b.adults, b.children, b.infants, b.booking_status, b.status,
               b.sale_channel, (b.total_cop - b.discount_cop) as payable_cop,
               b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') as is_sale
        from public.bookings b where public.phone_key(b.holder_phone) = c.phone_key and (r = 'admin' or b.advisor_id = me)
        order by b.date desc, b.created_at desc limit 100) x), '[]'::jsonb),
    'quotes', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select q.id, q.number, q.status, q.total_cop, q.created_at, q.sent_at, q.first_viewed_at, q.views, q.valid_until, q.online_paid_cop
        from public.quotes q where public.phone_key(q.phone) = c.phone_key and (r = 'admin' or q.created_by = me)
        order by q.created_at desc limit 50) x), '[]'::jsonb),
    'prospects', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select p.id, p.status, p.plan, p.plan_date, p.pax, p.followup_date, p.created_at, p.closed_at
        from public.prospects p where public.phone_key(p.holder_phone) = c.phone_key and (r = 'admin' or p.owner_id = me)
        order by p.created_at desc limit 50) x), '[]'::jsonb),
    'leads', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select l.id, l.status, l.summary, l.activity_date, l.total_cop, l.created_at
        from public.booking_leads l where r = 'admin' and public.phone_key(l.holder_phone) = c.phone_key
        order by l.created_at desc limit 50) x), '[]'::jsonb)
  );
end $$;
revoke all on function public.customer_detail(uuid) from public, anon;
grant execute on function public.customer_detail(uuid) to authenticated;

-- Estadía en Cartagena: el asesor, solo de sus clientes.
create or replace function public.set_customer_stay(p_phone text, p_from date default null, p_until date default null) returns void
language plpgsql security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); c public.customers; today date := public.bogota_date(now()); f date; u date; r text;
begin
  r := public.require_role('admin', 'advisor');
  if k is null then raise exception 'invalid_phone'; end if;
  if r = 'advisor' and not public.advisor_owns_phone(k) then raise exception 'not_found'; end if;
  if p_from is null and p_until is null then raise exception 'invalid_data'; end if;
  if (p_from is not null and (p_from < today - 400 or p_from > today + 730)) or (p_until is not null and (p_until < today - 400 or p_until > today + 730)) then
    raise exception 'invalid_date';
  end if;
  select * into c from public.customers where phone_key = k for update;
  if not found then raise exception 'not_found'; end if;
  f := coalesce(p_from, c.stay_from);
  u := coalesce(p_until, c.stay_until);
  if p_from is null and c.stay_from is not null and p_until > coalesce(c.stay_until, c.stay_from + 15) + 15 then f := null; end if;
  if f is not null and u is not null and u < f then raise exception 'stay_before_arrival'; end if;
  update public.customers set stay_from = f, stay_until = u, stay_at = now() where id = c.id;
end $$;
revoke all on function public.set_customer_stay(text, date, date) from public, anon;
grant execute on function public.set_customer_stay(text, date, date) to authenticated;

-- ---------- «Hoy»: el asesor, solo lo suyo ----------

create or replace function public.crm_today(p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r text; who uuid; today date := public.bogota_date(now()); res jsonb;
begin
  r := public.require_role('admin', 'advisor');
  who := case when r = 'admin' then p_user else auth.uid() end;

  with
  pq as (  -- cotizaciones abiertas sin pagar, vigentes, de quien corresponde
    select q.*, s.full_name as owner_name,
           coalesce(q.last_viewed_at >= now() - interval '24 hours', false) as hot
      from public.quotes q left join public.staff s on s.user_id = q.created_by
     where q.status = 'open' and q.online_paid_cop is null and q.valid_until >= today
       and (who is null or q.created_by = who)
  ),
  qj as (
    select pq.*, jsonb_build_object(
             'id', pq.id, 'number', pq.number, 'first_name', pq.first_name, 'last_name', pq.last_name, 'phone', pq.phone, 'wa_username', pq.wa_username,
             'total_cop', pq.total_cop, 'valid_until', pq.valid_until, 'sent_at', pq.sent_at, 'first_viewed_at', pq.first_viewed_at,
             'last_viewed_at', pq.last_viewed_at, 'views', pq.views, 'remind_expiry', pq.remind_expiry, 'expiry_reminded_at', pq.expiry_reminded_at,
             'created_by', pq.created_by, 'owner_name', pq.owner_name, 'prospect_id', pq.prospect_id,
             'items', public.quote_items_brief(pq.id)) as j
      from pq
  ),
  pr as (  -- potenciales abiertos: los suyos para hoy o atrasados; los que nadie ha tomado, solo para el administrador
    select p.*, s.full_name as owner_name
      from public.prospects p left join public.staff s on s.user_id = p.owner_id
     where p.status = 'open'
       and ((p.owner_id is not null and p.followup_date <= today and (who is null or p.owner_id = who)) or (p.owner_id is null and r = 'admin'))
  ),
  pj as (
    select pr.*, (to_jsonb(pr) - 'sc_snapshot') || jsonb_build_object('quotes', coalesce((
             select jsonb_agg(jsonb_build_object('id', q.id, 'number', q.number, 'status', q.status, 'created_at', q.created_at, 'sent_at', q.sent_at,
                      'first_viewed_at', q.first_viewed_at, 'views', q.views, 'valid_until', q.valid_until, 'online_paid_cop', q.online_paid_cop))
               from public.quotes q where q.prospect_id = pr.id and (r = 'admin' or q.created_by = auth.uid())), '[]'::jsonb)) as j
      from pr
  ),
  ld as (  -- «Sin pagar» de la web de los últimos 3 días (solo el administrador)
    select l.* from public.booking_leads l
     where r = 'admin' and l.status = 'open' and l.created_at >= now() - interval '3 days' and (l.activity_date is null or l.activity_date >= today)
  ),
  hot as (select j from qj where hot order by last_viewed_at desc limit 50),
  expiring as (select j from qj where not hot and valid_until <= today + 1 order by valid_until, created_at limit 50),
  due as (select j from pj where owner_id is not null order by followup_date, created_at limit 100),
  fresh as (select j from pj where owner_id is null order by created_at desc limit 50),
  leads as (select jsonb_build_object('id', id, 'created_at', created_at, 'holder_name', holder_name, 'holder_phone', holder_phone,
                                      'summary', summary, 'total_cop', total_cop, 'activity_date', activity_date) as j
              from ld order by created_at desc limit 50)
  select jsonb_build_object(
    'user', who,
    'today', today,
    'whatsapp', (select s.whatsapp from public.staff s where s.user_id = auth.uid()),
    'hot', coalesce((select jsonb_agg(j) from hot), '[]'::jsonb),
    'expiring', coalesce((select jsonb_agg(j) from expiring), '[]'::jsonb),
    'due', coalesce((select jsonb_agg(j) from due), '[]'::jsonb),
    'fresh', coalesce((select jsonb_agg(j) from fresh), '[]'::jsonb),
    'leads', coalesce((select jsonb_agg(j) from leads), '[]'::jsonb),
    'counts', jsonb_build_object(
      'hot', (select count(*) from qj where hot),
      'expiring', (select count(*) from qj where not hot and valid_until <= today + 1),
      'due', (select count(*) from pr where owner_id is not null),
      'late', (select count(*) from pr where owner_id is not null and followup_date < today),
      'fresh', (select count(*) from pr where owner_id is null),
      'leads', (select count(*) from ld))
  ) into res;
  res := jsonb_set(res, '{counts,total}', to_jsonb(
    (res #>> '{counts,hot}')::int + (res #>> '{counts,expiring}')::int + (res #>> '{counts,due}')::int + (res #>> '{counts,fresh}')::int + (res #>> '{counts,leads}')::int));
  return res;
end $$;
revoke all on function public.crm_today(uuid) from public, anon;
grant execute on function public.crm_today(uuid) to authenticated;
