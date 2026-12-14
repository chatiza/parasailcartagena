-- ============================================================================================================
-- Anuncios · Reporte diario por WhatsApp (plantilla de Superchat con un PDF adjunto) y la regla de decisión de Atribución.
--
--  · ads_report_recipients: quién recibe el reporte. Lista NUEVA, independiente de los avisos de venta y de visitas. Se administra
--    en el panel → Anuncios → «Reporte diario»; cada número se puede pausar sin borrarlo.
--  · ads_report_settings: una sola fila. Encendido/apagado, hora de envío (hora de Colombia), plantilla de Superchat, la regla de
--    decisión de Atribución (escalar / optimizar / gasto y días mínimos) y el resultado del último envío.
--  · ads_daily_report_data(día): lo que lleva el PDF — caja (ventas) del día y del mes frente a la meta y al mes pasado, ventas por
--    día, ranking por origen, ventas por experiencia, y leads por día y por etapa. La llaman el servidor (tarea programada, llave service_role) y el administrador
--    (vista previa). Nunca devuelve nombres ni celulares.
--
-- SOLO AGREGA: no toca reservas, pagos ni nada que use el código vivo. Es idempotente (se puede aplicar dos veces).
-- Seguridad: RLS activado; solo el administrador lee y escribe desde el panel. El servidor (service_role) lee para enviar.
-- Requiere las migraciones de Anuncios (ads_sales_base, 20261211) y de avisos (touch_updated_at_generic, audit_row).
-- ============================================================================================================

create table if not exists public.ads_report_recipients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.ads_report_recipients is 'Números que reciben el reporte diario de Anuncios (PDF por WhatsApp). Se administran en el panel.';
create unique index if not exists ads_report_recipients_phone_key on public.ads_report_recipients (phone);

create table if not exists public.ads_report_settings (
  singleton boolean primary key default true check (singleton),
  -- La lista es nueva: siempre se administra en el panel (no hay variable de Vercel de antes).
  managed boolean not null default true,
  enabled boolean not null default false,
  send_hour smallint not null default 7 check (send_hour between 0 and 23),
  template_id text not null default '' check (template_id ~ '^([A-Za-z0-9_-]{3,80})?$'),
  rule_scale numeric(6,2) not null default 8 check (rule_scale > 0),
  rule_optimize numeric(6,2) not null default 4 check (rule_optimize > 0),
  rule_min_spend integer not null default 80000 check (rule_min_spend >= 0),
  rule_min_days smallint not null default 3 check (rule_min_days between 0 and 60),
  last_sent_on date,
  last_result jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint ads_report_rules_order check (rule_scale > rule_optimize)
);
comment on table public.ads_report_settings is 'Reporte diario de Anuncios (encendido, hora, plantilla, último envío) y regla de decisión de Atribución.';
insert into public.ads_report_settings (singleton) values (true) on conflict do nothing;

-- ---------- Triggers ----------
drop trigger if exists ads_report_recipients_touch on public.ads_report_recipients;
create trigger ads_report_recipients_touch before update on public.ads_report_recipients for each row execute function public.touch_updated_at_generic();
drop trigger if exists ads_report_settings_touch on public.ads_report_settings;
create trigger ads_report_settings_touch before update on public.ads_report_settings for each row execute function public.touch_updated_at_generic();

drop trigger if exists audit_ads_report_recipients on public.ads_report_recipients;
create trigger audit_ads_report_recipients after insert or update or delete on public.ads_report_recipients for each row execute function public.audit_row();
drop trigger if exists audit_ads_report_settings on public.ads_report_settings;
create trigger audit_ads_report_settings after update on public.ads_report_settings for each row execute function public.audit_row();

-- ---------- RLS: solo el administrador ----------
alter table public.ads_report_recipients enable row level security;
alter table public.ads_report_settings enable row level security;
revoke all on public.ads_report_recipients, public.ads_report_settings from anon, authenticated;
grant select, insert, update, delete on public.ads_report_recipients to authenticated;
grant select, update on public.ads_report_settings to authenticated;

drop policy if exists ads_report_recipients_admin_select on public.ads_report_recipients;
create policy ads_report_recipients_admin_select on public.ads_report_recipients for select to authenticated using (public.is_admin());
drop policy if exists ads_report_recipients_admin_insert on public.ads_report_recipients;
create policy ads_report_recipients_admin_insert on public.ads_report_recipients for insert to authenticated with check (public.is_admin());
drop policy if exists ads_report_recipients_admin_update on public.ads_report_recipients;
create policy ads_report_recipients_admin_update on public.ads_report_recipients for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists ads_report_recipients_admin_delete on public.ads_report_recipients;
create policy ads_report_recipients_admin_delete on public.ads_report_recipients for delete to authenticated using (public.is_admin());

drop policy if exists ads_report_settings_admin_select on public.ads_report_settings;
create policy ads_report_settings_admin_select on public.ads_report_settings for select to authenticated using (public.is_admin());
drop policy if exists ads_report_settings_admin_update on public.ads_report_settings;
create policy ads_report_settings_admin_update on public.ads_report_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- Datos del reporte de un día ----------
-- «Caja» = lo vendido (reservas confirmadas, valor neto) por fecha de venta, como el resto de «Anuncios».
-- Lead «cualificado» = en proceso, caliente o cierre (cierre = ya compró). Sin nombres ni celulares.
drop function if exists public.ads_daily_report_data(date);
create or replace function public.ads_daily_report_data(p_day date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m date;
  pm date;
  pm_end date;
  pm_same date;
  dim int;
  res jsonb;
begin
  if not (public.is_system() or public.is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_day is null or p_day > public.bogota_date(now()) or p_day < public.bogota_date(now()) - 400 then raise exception 'invalid_date'; end if;
  m := date_trunc('month', p_day)::date;
  pm := (m - interval '1 month')::date;
  pm_end := m - 1;
  pm_same := least(pm + (p_day - m), pm_end);
  dim := extract(day from (m + interval '1 month' - interval '1 day'))::int;

  with sold as (
    select right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10, b.created_at
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  ),
  sales as (
    select s.id, s.day, s.net, s.code, s.experience_id, (s.adults + s.children + s.infants) as people,
           case when s.code is not null then s.code when s.is_web then 'Web' when s.channel = 'call' then 'Llamada' else 'WhatsApp' end as org,
           (select min(l.arrived_at) from public.superchat_leads l
             where length(right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10)) = 10
               and l.phone10 = right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) and l.arrived_at <= s.created_at) as lead_at
      from public.ads_sales_base(m, p_day) s join public.bookings b on b.id = s.id
  ),
  psales as (select s.day, s.net from public.ads_sales_base(pm, pm_end) s),
  leads as (
    select public.bogota_date(x.arrived_at) as day, x.ad_code,
           case when x.ad_code is not null then x.ad_code when x.origin = 'Web' then 'Web' else 'WhatsApp' end as org,
           case when x.phone10 is not null and exists (select 1 from sold d where d.p10 = x.phone10 and d.created_at >= x.arrived_at) then 'cierre'
                else coalesce(x.stage, 'otros') end as st
      from public.superchat_leads x
     where public.bogota_date(x.arrived_at) between m and p_day
  ),
  q as (select l.*, (l.st in ('en_proceso', 'calientes', 'cierre')) as qualified from leads l),
  origins as (
    select o.org,
           (select count(*) from q where q.org = o.org) as leads,
           (select count(*) from q where q.org = o.org and q.qualified) as qualified,
           (select count(*) from sales s where s.org = o.org) as sales,
           (select coalesce(sum(s.net), 0) from sales s where s.org = o.org) as revenue
      from (select org from q union select org from sales) o
  )
  select jsonb_build_object(
    'day', p_day,
    'month_from', m,
    'days_in_month', dim,
    'day_n', (p_day - m) + 1,
    'goal_cop', (select g.sales_cop from public.sales_goals g where g.month = m limit 1),
    'sales', jsonb_build_object(
      'month_count', (select count(*) from sales),
      'month_revenue', (select coalesce(sum(net), 0) from sales),
      'month_people', (select coalesce(sum(people), 0) from sales),
      'day_count', (select count(*) from sales where day = p_day),
      'day_revenue', (select coalesce(sum(net), 0) from sales where day = p_day),
      'from_month_leads', (select count(*) from sales where lead_at is not null and public.bogota_date(lead_at) >= m),
      'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'sales', (select count(*) from sales s where s.day = d::date), 'revenue', (select coalesce(sum(s.net), 0) from sales s where s.day = d::date)) order by d)
                   from generate_series(m, p_day, interval '1 day') d)),
    'prev', jsonb_build_object(
      'month_from', pm,
      'days', (pm_end - pm) + 1,
      'revenue_same_day', (select coalesce(sum(net), 0) from psales where day <= pm_same),
      'revenue_total', (select coalesce(sum(net), 0) from psales),
      'leads_total', (select count(*) from public.superchat_leads x where public.bogota_date(x.arrived_at) between pm and pm_end),
      'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'revenue', (select coalesce(sum(s.net), 0) from psales s where s.day = d::date)) order by d)
                   from generate_series(pm, pm_end, interval '1 day') d)),
    'leads', jsonb_build_object(
      'month', (select count(*) from q),
      'day', (select count(*) from q where day = p_day),
      'qualified_month', (select count(*) from q where qualified),
      'qualified_day', (select count(*) from q where qualified and day = p_day),
      'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'leads', (select count(*) from q where q.day = d::date)) order by d)
                   from generate_series(m, p_day, interval '1 day') d),
      'stages', (select jsonb_agg(jsonb_build_object('stage', v.k, 'month', (select count(*) from q where q.st = v.k), 'day', (select count(*) from q where q.st = v.k and q.day = p_day)) order by v.ord)
                   from (values ('frios', 1), ('en_proceso', 2), ('calientes', 3), ('cierre', 4), ('basura', 5), ('rechazada', 6), ('otros', 7)) v(k, ord))),
    'ranking', coalesce((select jsonb_agg(jsonb_build_object('origin', o.org, 'leads', o.leads, 'qualified', o.qualified, 'sales', o.sales, 'revenue', o.revenue) order by o.revenue desc, o.leads desc, o.org)
                           from origins o), '[]'::jsonb),
    'by_experience', coalesce((select jsonb_agg(jsonb_build_object('experience', x.experience_id, 'sales', x.n, 'revenue', x.rev, 'people', x.people) order by x.rev desc, x.experience_id)
                                 from (select experience_id, count(*) as n, sum(net) as rev, sum(people) as people from sales group by experience_id) x), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_daily_report_data(date) from public, anon;
grant execute on function public.ads_daily_report_data(date) to authenticated, service_role;

notify pgrst, 'reload schema';
