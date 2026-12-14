-- ============================================================================================================
-- CRM · Paso 7: METAS Y COMISIONES POR ASESOR.
--
--  · Meta mensual de venta por asesor (advisor_goals). El avance, la proyección a fin de mes y el puesto en el equipo salen de sus ventas
--    con la MISMA regla del Resumen: reservas confirmadas, reprogramadas o realizadas, por fecha de venta, a valor neto (total − descuento).
--  · Comisión: un porcentaje sobre el neto de cada venta. El más específico manda: asesor + producto › producto › asesor › el general
--    (commission_settings.default_percent; 0 = sin comisión). Lo de la web (sin asesor) no lleva comisión.
--  · Cierre del mes (commission_closings): el administrador cierra un mes ya terminado y queda la foto (ventas, comisión y el detalle de
--    cada venta) aunque después se anule algo. Luego marca cada pago. Se puede reabrir si aún no se pagó nada.
--
--  team_month(p_month, p_user)   el tablero. Administrador: todo el equipo, los ajustes y el detalle de quien elija. Asesor: lo suyo, su
--                                puesto y el tamaño del equipo (nunca las cifras de los demás).
--  save_advisor_goals / save_commission_rates / close_commissions / reopen_commissions / mark_commission_paid   solo el administrador.
--
-- SOLO AGREGA tablas y funciones. Sin porcentajes configurados, todas las comisiones salen en 0. Es idempotente.
-- ============================================================================================================

-- ---------- Metas ----------
create table if not exists public.advisor_goals (
  month date not null check (month = date_trunc('month', month)::date),
  advisor_id uuid not null references public.staff (user_id) on delete cascade,
  goal_cop bigint not null check (goal_cop between 1 and 2000000000),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (month, advisor_id)
);
comment on table public.advisor_goals is 'Meta mensual de venta neta de cada asesor (Resumen → Metas).';
alter table public.advisor_goals enable row level security;
drop policy if exists advisor_goals_read on public.advisor_goals;
create policy advisor_goals_read on public.advisor_goals for select to authenticated using (public.is_admin() or advisor_id = auth.uid());

-- ---------- Comisiones ----------
create table if not exists public.commission_settings (
  singleton boolean primary key default true check (singleton),
  default_percent numeric(5, 2) not null default 0 check (default_percent between 0 and 50),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.commission_settings (singleton) values (true) on conflict do nothing;
alter table public.commission_settings enable row level security;
drop policy if exists commission_settings_admin on public.commission_settings;
create policy commission_settings_admin on public.commission_settings for select to authenticated using (public.is_admin());

create table if not exists public.commission_rates (
  id uuid primary key default gen_random_uuid(),
  advisor_id uuid references public.staff (user_id) on delete cascade,
  product_id uuid references public.sale_products (id) on delete cascade,
  percent numeric(5, 2) not null check (percent between 0 and 50),
  check (advisor_id is not null or product_id is not null)
);
comment on table public.commission_rates is 'Porcentaje de comisión por producto, por asesor o por asesor y producto (el más específico manda).';
create unique index if not exists commission_rates_key on public.commission_rates
  (coalesce(advisor_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.commission_rates enable row level security;
drop policy if exists commission_rates_admin on public.commission_rates;
create policy commission_rates_admin on public.commission_rates for select to authenticated using (public.is_admin());

create table if not exists public.commission_closings (
  month date not null check (month = date_trunc('month', month)::date),
  advisor_id uuid not null,                    -- sin llave foránea: la foto del mes se conserva aunque la persona ya no esté
  advisor_name text not null default '',
  goal_cop bigint,
  sales_count int not null default 0,
  sales_cop bigint not null default 0,
  commission_cop bigint not null default 0,
  detail jsonb not null default '[]'::jsonb,   -- cada venta: reserva, fecha, cliente, plan, neto, % y comisión
  closed_at timestamptz not null default now(),
  closed_by uuid,
  paid_at timestamptz,
  paid_by uuid,
  primary key (month, advisor_id)
);
comment on table public.commission_closings is 'Cierre de comisiones del mes por asesor: la foto de sus ventas y su comisión, y cuándo se le pagó.';
alter table public.commission_closings enable row level security;
drop policy if exists commission_closings_read on public.commission_closings;
create policy commission_closings_read on public.commission_closings for select to authenticated using (public.is_admin() or advisor_id = auth.uid());

-- El porcentaje de una venta: asesor + producto › producto › asesor › el general.
create or replace function public.commission_percent(p_advisor uuid, p_product uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select percent from public.commission_rates where advisor_id = p_advisor and product_id = p_product),
    (select percent from public.commission_rates where advisor_id is null and product_id = p_product),
    (select percent from public.commission_rates where advisor_id = p_advisor and product_id is null),
    (select default_percent from public.commission_settings where singleton),
    0)
$$;
revoke all on function public.commission_percent(uuid, uuid) from public, anon, authenticated;

-- Las ventas del mes de cada asesor, con su comisión (en vivo). Uso interno.
create or replace function public.advisor_month_sales(p_month date)
returns table (advisor_id uuid, booking_id uuid, sold_at timestamptz, holder_name text, plan text, date date, net bigint, percent numeric, commission bigint)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date as f)
  select b.advisor_id, b.id, b.created_at, b.holder_name, public.booking_plan_label(b.plan_name, b.experience_id), b.date,
         (b.total_cop - b.discount_cop)::bigint, x.pct, round((b.total_cop - b.discount_cop) * x.pct / 100)::bigint
    from public.bookings b, m, lateral (select public.commission_percent(b.advisor_id, b.product_id) as pct) x
   where b.advisor_id is not null
     and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
     and public.bogota_date(b.created_at) >= m.f and public.bogota_date(b.created_at) < (m.f + interval '1 month')::date
$$;
revoke all on function public.advisor_month_sales(date) from public, anon, authenticated;

-- ---------- El tablero ----------
create or replace function public.team_month(p_month date default null, p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r text; me uuid := auth.uid(); today date := public.bogota_date(now());
        m date := date_trunc('month', coalesce(p_month, public.bogota_date(now())))::date;
        last_day date; days_total int; days_elapsed int; closed boolean; who uuid; res jsonb; rows jsonb; mine jsonb;
begin
  r := public.require_role('admin', 'advisor');
  if m < date '2020-01-01' or m > today + 400 then raise exception 'invalid_date'; end if;
  last_day := (m + interval '1 month - 1 day')::date;
  days_total := extract(day from last_day)::int;
  days_elapsed := case when today < m then 0 when today > last_day then days_total else extract(day from today)::int end;
  closed := exists (select 1 from public.commission_closings c where c.month = m);
  who := case when r = 'admin' then p_user else me end;

  -- Una fila por persona del equipo con meta, ventas o cierre en el mes (o activa en el equipo comercial).
  with live as (
    select s.advisor_id, count(*)::int as n, coalesce(sum(s.net), 0)::bigint as cop, coalesce(sum(s.commission), 0)::bigint as com
      from public.advisor_month_sales(m) s group by s.advisor_id
  ),
  people as (
    select st.user_id as id, st.full_name as name from public.staff st where st.active and st.role in ('admin', 'advisor')
    union select g.advisor_id, coalesce(st.full_name, 'Sin nombre') from public.advisor_goals g left join public.staff st on st.user_id = g.advisor_id where g.month = m
    union select l.advisor_id, coalesce(st.full_name, 'Sin nombre') from live l left join public.staff st on st.user_id = l.advisor_id
    union select c.advisor_id, c.advisor_name from public.commission_closings c where c.month = m
  ),
  t as (
    select p.id, p.name, g.goal_cop,
           case when closed then coalesce(c.sales_count, 0) else coalesce(l.n, 0) end as sales_count,
           case when closed then coalesce(c.sales_cop, 0) else coalesce(l.cop, 0) end as sales_cop,
           case when closed then coalesce(c.commission_cop, 0) else coalesce(l.com, 0) end as commission_cop,
           c.paid_at
      from (select distinct on (id) id, name from people order by id, name) p
      left join public.advisor_goals g on g.month = m and g.advisor_id = p.id
      left join live l on l.advisor_id = p.id
      left join public.commission_closings c on c.month = m and c.advisor_id = p.id
  ),
  ranked as (
    select t.*, rank() over (order by t.sales_cop desc) as rank,
           case when days_elapsed > 0 and days_elapsed < days_total then round(t.sales_cop::numeric / days_elapsed * days_total)::bigint else t.sales_cop end as projection_cop
      from t where t.goal_cop is not null or t.sales_count > 0 or t.paid_at is not null or exists (select 1 from public.staff s where s.user_id = t.id and s.active and s.role = 'advisor')
  )
  select coalesce(jsonb_agg(jsonb_build_object('advisor_id', id, 'name', name, 'goal_cop', goal_cop, 'sales_count', sales_count, 'sales_cop', sales_cop,
           'commission_cop', commission_cop, 'projection_cop', projection_cop, 'rank', rank, 'paid_at', paid_at) order by rank, name), '[]'::jsonb)
    into rows from ranked;

  select x into mine from jsonb_array_elements(rows) x where (x ->> 'advisor_id')::uuid = who;

  res := jsonb_build_object(
    'month', m, 'closed', closed, 'days_elapsed', days_elapsed, 'days_total', days_total,
    'can_close', r = 'admin' and not closed and last_day < today,
    'team_size', jsonb_array_length(rows),
    'me', mine,
    -- Las ventas de la persona elegida (el asesor: las suyas), con la comisión de cada una.
    'sales', case when who is null then '[]'::jsonb
                  when closed then coalesce((select c.detail from public.commission_closings c where c.month = m and c.advisor_id = who), '[]'::jsonb)
                  else coalesce((select jsonb_agg(jsonb_build_object('booking_id', s.booking_id, 'sold_at', s.sold_at, 'holder_name', s.holder_name, 'plan', s.plan,
                                   'date', s.date, 'net', s.net, 'percent', s.percent, 'commission', s.commission) order by s.sold_at desc)
                                   from public.advisor_month_sales(m) s where s.advisor_id = who), '[]'::jsonb) end);
  if r = 'admin' then
    res := res || jsonb_build_object(
      'team', rows,
      'settings', jsonb_build_object(
        'default_percent', (select default_percent from public.commission_settings where singleton),
        'rates', coalesce((select jsonb_agg(jsonb_build_object('advisor_id', cr.advisor_id, 'advisor_name', st.full_name, 'product_id', cr.product_id,
                                   'product_name', sp.name, 'percent', cr.percent) order by st.full_name nulls first, sp.name nulls first)
                             from public.commission_rates cr left join public.staff st on st.user_id = cr.advisor_id
                             left join public.sale_products sp on sp.id = cr.product_id), '[]'::jsonb)));
  end if;
  return res;
end $$;
revoke all on function public.team_month(date, uuid) from public, anon;
grant execute on function public.team_month(date, uuid) to authenticated;

-- ---------- Guardar (administrador) ----------
-- p_goals: [{ advisor_id, goal_cop }] (goal_cop vacío o 0 = sin meta).
create or replace function public.save_advisor_goals(p_month date, p_goals jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; g jsonb; v bigint; aid uuid; n int := 0;
begin
  perform public.require_role('admin');
  if p_month is null or jsonb_typeof(p_goals) <> 'array' or jsonb_array_length(p_goals) > 100 then raise exception 'invalid_data'; end if;
  for g in select * from jsonb_array_elements(p_goals) loop
    if coalesce(g ->> 'advisor_id', '') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'invalid_data'; end if;
    aid := (g ->> 'advisor_id')::uuid;
    if not exists (select 1 from public.staff s where s.user_id = aid and s.role in ('admin', 'advisor')) then raise exception 'invalid_owner'; end if;
    if coalesce(g ->> 'goal_cop', '') !~ '^[0-9]{0,10}$' then raise exception 'invalid_amount'; end if;
    v := nullif(g ->> 'goal_cop', '')::bigint;
    if coalesce(v, 0) = 0 then
      delete from public.advisor_goals where month = m and advisor_id = aid;
    else
      if v > 2000000000 then raise exception 'invalid_amount'; end if;
      insert into public.advisor_goals (month, advisor_id, goal_cop, updated_by) values (m, aid, v, auth.uid())
      on conflict (month, advisor_id) do update set goal_cop = excluded.goal_cop, updated_by = excluded.updated_by, updated_at = now();
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.save_advisor_goals(date, jsonb) from public, anon;
grant execute on function public.save_advisor_goals(date, jsonb) to authenticated;

-- p_rates: [{ advisor_id?, product_id?, percent }] reemplaza todas las reglas.
create or replace function public.save_commission_rates(p_default numeric, p_rates jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb; aid uuid; pid uuid; pct numeric;
begin
  perform public.require_role('admin');
  if p_default is null or p_default < 0 or p_default > 50 then raise exception 'invalid_percent'; end if;
  if jsonb_typeof(p_rates) <> 'array' or jsonb_array_length(p_rates) > 200 then raise exception 'invalid_data'; end if;
  update public.commission_settings set default_percent = round(p_default, 2), updated_by = auth.uid(), updated_at = now() where singleton;
  delete from public.commission_rates where true;
  for x in select * from jsonb_array_elements(p_rates) loop
    aid := case when coalesce(x ->> 'advisor_id', '') = '' then null else (x ->> 'advisor_id')::uuid end;
    pid := case when coalesce(x ->> 'product_id', '') = '' then null else (x ->> 'product_id')::uuid end;
    if aid is null and pid is null then raise exception 'invalid_data'; end if;
    if coalesce(x ->> 'percent', '') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' then raise exception 'invalid_percent'; end if;
    pct := (x ->> 'percent')::numeric;
    if pct > 50 then raise exception 'invalid_percent'; end if;
    if aid is not null and not exists (select 1 from public.staff s where s.user_id = aid and s.role in ('admin', 'advisor')) then raise exception 'invalid_owner'; end if;
    if pid is not null and not exists (select 1 from public.sale_products sp where sp.id = pid) then raise exception 'product_not_found'; end if;
    insert into public.commission_rates (advisor_id, product_id, percent) values (aid, pid, pct);
  end loop;
exception when unique_violation then raise exception 'duplicate_rate';
end $$;
revoke all on function public.save_commission_rates(numeric, jsonb) from public, anon;
grant execute on function public.save_commission_rates(numeric, jsonb) to authenticated;

-- ---------- Cierre y pago (administrador) ----------
create or replace function public.close_commissions(p_month date) returns int
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; n int;
begin
  perform public.require_role('admin');
  if p_month is null or (m + interval '1 month')::date > public.bogota_date(now()) then raise exception 'month_not_over'; end if;
  if exists (select 1 from public.commission_closings where month = m) then raise exception 'commissions_closed'; end if;
  insert into public.commission_closings (month, advisor_id, advisor_name, goal_cop, sales_count, sales_cop, commission_cop, detail, closed_by)
  select m, a.id, coalesce(st.full_name, 'Sin nombre'), g.goal_cop, coalesce(s.n, 0), coalesce(s.cop, 0), coalesce(s.com, 0), coalesce(s.detail, '[]'::jsonb), auth.uid()
    from (select advisor_id as id from public.advisor_month_sales(m) union select advisor_id from public.advisor_goals where month = m) a
    left join public.staff st on st.user_id = a.id
    left join public.advisor_goals g on g.month = m and g.advisor_id = a.id
    left join (select x.advisor_id, count(*)::int n, sum(x.net)::bigint cop, sum(x.commission)::bigint com,
                      jsonb_agg(jsonb_build_object('booking_id', x.booking_id, 'sold_at', x.sold_at, 'holder_name', x.holder_name, 'plan', x.plan,
                                'date', x.date, 'net', x.net, 'percent', x.percent, 'commission', x.commission) order by x.sold_at desc) detail
                 from public.advisor_month_sales(m) x group by x.advisor_id) s on s.advisor_id = a.id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'nothing_to_close'; end if;
  return n;
end $$;
revoke all on function public.close_commissions(date) from public, anon;
grant execute on function public.close_commissions(date) to authenticated;

create or replace function public.reopen_commissions(p_month date) returns void
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date;
begin
  perform public.require_role('admin');
  if exists (select 1 from public.commission_closings where month = m and paid_at is not null) then raise exception 'commissions_paid'; end if;
  delete from public.commission_closings where month = m;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.reopen_commissions(date) from public, anon;
grant execute on function public.reopen_commissions(date) to authenticated;

create or replace function public.mark_commission_paid(p_month date, p_advisor uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  update public.commission_closings
     set paid_at = case when coalesce(p_paid, false) then now() end, paid_by = case when coalesce(p_paid, false) then auth.uid() end
   where month = date_trunc('month', p_month)::date and advisor_id = p_advisor;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.mark_commission_paid(date, uuid, boolean) from public, anon;
grant execute on function public.mark_commission_paid(date, uuid, boolean) to authenticated;

-- Auditoría: quién cambió metas, porcentajes, cierres y pagos.
drop trigger if exists audit_advisor_goals on public.advisor_goals;
create trigger audit_advisor_goals after insert or update or delete on public.advisor_goals for each row execute function public.audit_row();
drop trigger if exists audit_commission_settings on public.commission_settings;
create trigger audit_commission_settings after update on public.commission_settings for each row execute function public.audit_row();
drop trigger if exists audit_commission_closings on public.commission_closings;
-- Del cierre se audita el pago y la reapertura (la foto de las ventas no se copia a la auditoría: trae nombres de clientes).
create trigger audit_commission_closings after update or delete on public.commission_closings for each row execute function public.audit_row();
