-- ============================================================================================================
-- Catálogo de productos para las ventas manuales + fecha de la venta y horario de la actividad.
--  · sale_products: nombre, precio por persona, duración y horarios fijos de cada producto. Lo administra el administrador;
--    el asesor solo lo lee. El producto Parasail se siembra al final (20270309000000_parasail_seed.sql).
--  · bookings.start_time (hora de la actividad), bookings.product_id (producto vendido).
--  · create_manual_sale: ahora recibe el producto (o un plan escrito), el horario y la fecha de la venta (por defecto hoy;
--    una fecha pasada se guarda como fecha de creación de la reserva, salvo que el mes esté cerrado).
-- ============================================================================================================

create table if not exists public.sale_products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 120),
  price_cop int not null check (price_cop >= 0),
  duration_min int check (duration_min is null or duration_min between 1 and 1440),
  times text[] not null default '{}',
  experience_id text check (experience_id in ('parasail')),
  active boolean not null default true,
  sort int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists sale_products_name_uq on public.sale_products (lower(btrim(name)));
alter table public.sale_products enable row level security;
revoke all on public.sale_products from anon, authenticated;
grant select on public.sale_products to authenticated;
drop policy if exists sale_products_staff_select on public.sale_products;
create policy sale_products_staff_select on public.sale_products for select to authenticated using (public.app_role() in ('admin', 'advisor'));
drop trigger if exists audit_sale_products on public.sale_products;
create trigger audit_sale_products after insert or update or delete on public.sale_products for each row execute function public.audit_row();


alter table public.bookings
  add column if not exists start_time text check (start_time is null or start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column if not exists product_id uuid references public.sale_products (id) on delete set null;

create or replace function public.admin_save_product(p_id uuid, p_name text, p_price int, p_duration int, p_times text[], p_experience text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as
$$
declare rid uuid; t text; clean text[] := '{}';
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_name, ''))) < 2 or length(btrim(p_name)) > 120 then raise exception 'invalid_name'; end if;
  if p_price is null or p_price < 0 or p_price > 500000000 then raise exception 'invalid_total'; end if;
  if p_duration is not null and p_duration not between 1 and 1440 then raise exception 'invalid_duration'; end if;
  if p_experience is not null and p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  foreach t in array coalesce(p_times, '{}') loop
    if t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
    if not (t = any(clean)) then clean := clean || t; end if;
  end loop;
  select array_agg(x order by x) into clean from unnest(clean) x;
  if exists (select 1 from public.sale_products where lower(btrim(name)) = lower(btrim(p_name)) and id is distinct from p_id) then raise exception 'product_exists'; end if;
  if p_id is null then
    insert into public.sale_products (name, price_cop, duration_min, times, experience_id, active)
    values (btrim(p_name), p_price, p_duration, coalesce(clean, '{}'), p_experience, coalesce(p_active, true)) returning sale_products.id into rid;
  else
    update public.sale_products set name = btrim(p_name), price_cop = p_price, duration_min = p_duration, times = coalesce(clean, '{}'),
      experience_id = p_experience, active = coalesce(p_active, true), updated_at = now() where id = p_id returning sale_products.id into rid;
    if rid is null then raise exception 'not_found'; end if;
  end if;
  return rid;
end $$;
revoke all on function public.admin_save_product(uuid, text, int, int, text[], text, boolean) from public, anon;
grant execute on function public.admin_save_product(uuid, text, int, int, text[], text, boolean) to authenticated;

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
  b.sale_channel, b.plan_name, b.hotel_name, b.check_out, b.start_time, b.product_id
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
  b.check_out, b.start_time
from public.bookings b
join public.booking_finance_def f on f.booking_id = b.id
left join public.providers pr on pr.id = b.provider_id
left join public.staff st on st.user_id = b.advisor_id
where public.app_role() is not null
  and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  and (public.app_role() = 'admin'
       or (public.app_role() = 'advisor' and (b.advisor_id = auth.uid() or b.advisor_id is null))
       or (public.app_role() = 'provider' and b.provider_id = public.app_provider_id()));

drop function if exists public.create_manual_sale(text, text, text, text, text, date, date, text, text, int, int, int, text, text);

create or replace function public.create_manual_sale(
  p_channel text, p_first_name text, p_last_name text, p_phone text, p_product uuid, p_plan text, p_date date, p_start_time text,
  p_sale_date date, p_hotel text, p_pax int, p_total int, p_deposit int, p_method text, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as
$$
declare r text; id uuid; exp text; phone text; plan text; hotel text; advisor uuid; admin boolean; prod public.sale_products; today date; sold date; made timestamptz; tm text;
begin
  r := public.require_role('admin', 'advisor');
  admin := r = 'admin';
  today := public.bogota_date(now());
  if p_channel not in ('whatsapp', 'call') then raise exception 'invalid_channel'; end if;
  if length(btrim(coalesce(p_first_name, ''))) < 1 or length(btrim(coalesce(p_last_name, ''))) < 1
     or length(btrim(p_first_name)) > 60 or length(btrim(p_last_name)) > 60 then raise exception 'invalid_name'; end if;
  phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(regexp_replace(phone, '\D', '', 'g')) not between 7 and 15 then raise exception 'invalid_phone'; end if;
  if p_date is null then raise exception 'invalid_date'; end if;
  if p_product is not null then
    select * into prod from public.sale_products sp where sp.id = p_product and sp.active;
    if not found then raise exception 'product_not_found'; end if;
    plan := prod.name;
    exp := coalesce(prod.experience_id, 'otro');
  else
    plan := btrim(coalesce(p_plan, ''));
    if length(plan) < 2 or length(plan) > 120 then raise exception 'plan_required'; end if;
    exp := case lower(plan) when 'parasail' then 'parasail' else 'otro' end;
  end if;
  tm := nullif(btrim(coalesce(p_start_time, '')), '');
  if tm is not null and tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_time'; end if;
  sold := coalesce(p_sale_date, today);
  if sold > today then raise exception 'future_date'; end if;
  if sold < today and public.period_locked(sold) then raise exception 'period_closed'; end if;
  made := case when sold = today then now() else ((sold::text || ' 12:00:00-05')::timestamptz) end;
  hotel := nullif(btrim(coalesce(p_hotel, '')), '');
  if hotel is not null and length(hotel) > 120 then raise exception 'hotel_required'; end if;
  if p_pax is null or p_pax not between 1 and 200 then raise exception 'invalid_pax'; end if;
  if p_total is null or p_total <= 0 or p_total > 500000000 then raise exception 'invalid_total'; end if;
  if p_deposit is null or p_deposit < 0 then raise exception 'invalid_amount'; end if;
  if p_deposit > p_total then raise exception 'amount_exceeds_balance'; end if;
  if p_deposit > 0 and lower(coalesce(p_method, '')) not in ('efectivo', 'transferencia', 'nequi', 'datafono', 'otro') then raise exception 'invalid_method'; end if;
  select user_id into advisor from public.staff where user_id = auth.uid();
  insert into public.bookings (created_at, status, experience_id, date, slot_id, duration_id, adults, children, total_cop, amount_due_cop,
      lang, holder_name, holder_email, holder_phone, lodging, source, booking_status, advisor_id, notes,
      sale_channel, plan_name, start_time, product_id)
  values (made, 'paid', exp, p_date, 'manual', 'manual', p_pax, 0, p_total, p_deposit,
      'es', btrim(p_first_name) || ' ' || btrim(p_last_name), '', phone, coalesce(hotel, ''), 'manual', 'confirmed', advisor,
      nullif(btrim(coalesce(p_notes, '')), ''), p_channel, plan, tm, p_product)
  returning bookings.id into id;
  if p_deposit > 0 then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, reported_by, verified_by, verified_at, verification_result, source, note)
    values (id, 'manual', case when admin then 'approved' else 'pending_verification' end, p_deposit, lower(p_method), made, auth.uid(),
            case when admin then auth.uid() end, case when admin then now() end, case when admin then 'manual_aprobado' end, 'staff', 'Abono de la venta manual');
  end if;
  return id;
end $$;

revoke all on function public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, text, text) from public, anon;
grant execute on function public.create_manual_sale(text, text, text, text, uuid, text, date, text, date, text, int, int, int, text, text) to authenticated;
