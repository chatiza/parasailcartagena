-- ============================================================================================================
-- Anuncios · código por título: si el flujo de Superchat no escribe el código del anuncio, se deduce del TÍTULO del anuncio.
--
-- Los anuncios «Click-to-WhatsApp» le entregan a Superchat el título del anuncio por el que entró el cliente (atributo ID_ANUNCIO). En Meta cada
-- anuncio de venta (PC-AD…) tiene su propio título, así que el título identifica al anuncio. El servidor lee los anuncios de Meta (solo lectura)
-- y guarda aquí «título → código»; la sincronización de clientes lo usa cuando el cliente trae título pero no código.
--
--  · ads_title_codes: título normalizado (sin emojis ni tildes) → código del anuncio. `code` nulo = dos anuncios comparten ese título (no se deduce).
--    Solo el servidor escribe (llave de servicio); el administrador la puede leer.
--  · superchat_leads.code_inferred: el código de ese cliente se dedujo del título (no lo escribió el equipo ni el flujo). Si el equipo anota un
--    código después, manda el del equipo y esto vuelve a «false».
--  · ad_attribution_range(desde, hasta): igual que antes + leads.inferred (clientes del periodo con código deducido por el título). ad_attribution(mes)
--    delega en ella, así que también lo trae.
--
-- SOLO AGREGA (una tabla, una columna con valor por defecto y la función ad_attribution_range con una clave más). Es idempotente.
-- Antes hay que haber aplicado las migraciones de Anuncios (20261205…20261213).
-- ============================================================================================================

create table if not exists public.ads_title_codes (
  title_key text primary key check (char_length(title_key) between 8 and 200),
  title text not null check (char_length(title) between 1 and 200),
  code text check (code is null or code ~ '^PC-AD[0-9]{3}$'),
  updated_at timestamptz not null default now()
);
comment on table public.ads_title_codes is 'Título del anuncio (normalizado) → código PC-AD###, leído de Meta por el servidor. code nulo = título compartido por dos anuncios (no se deduce).';

alter table public.ads_title_codes enable row level security;
revoke all on public.ads_title_codes from anon, authenticated;
grant select on public.ads_title_codes to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ads_title_codes' and policyname = 'ads_title_codes_admin_select') then
    create policy ads_title_codes_admin_select on public.ads_title_codes for select to authenticated using (public.app_role() = 'admin');
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke delete, truncate on public.ads_title_codes from service_role;
    grant select, insert, update on public.ads_title_codes to service_role;
  end if;
end $$;

alter table public.superchat_leads add column if not exists code_inferred boolean not null default false;
comment on column public.superchat_leads.code_inferred is 'true: el código de anuncio se dedujo del título del anuncio (ads_title_codes); false: lo anotó el equipo o el flujo de Superchat.';

-- ---------- Atribución por anuncio de un periodo ----------
create or replace function public.ad_attribution_range(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m date;
  upto date;
  res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  m := p_from;
  upto := p_to;

  with sales as (
    select b.id, b.created_at, (b.total_cop - b.discount_cop) as net, (b.sale_channel = 'web') as is_web, b.sale_channel,
           b.holder_name, b.holder_phone, b.experience_id, nullif(btrim(coalesce(b.plan_name, '')), '') as plan_name,
           right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between m and upto
  ),
  matched as (
    select s.*,
           case when s.is_web then null else (select l.ad_code from public.superchat_leads l
             where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
             order by l.arrived_at limit 1) end as code
      from sales s
  ),
  why as (
    select x.*,
      case
        when x.is_web then 'web'
        when x.code is not null then 'ok'
        when length(x.p10) <> 10 then 'no_phone'
        when not exists (select 1 from public.superchat_leads l where l.phone10 = x.p10) then 'no_lead'
        when exists (select 1 from public.superchat_leads l where l.phone10 = x.p10 and l.ad_code is not null) then 'late'
        else 'no_code'
      end as reason
      from matched x
  ),
  sales_by_code as (select code, count(*) as n, sum(net) as rev from matched where code is not null group by code),
  leads_by_code as (
    select ad_code as code, count(*) as n from public.superchat_leads
     where ad_code is not null and public.bogota_date(arrived_at) between m and upto group by ad_code),
  codes as (select code from sales_by_code union select code from leads_by_code),
  untagged as (
    select ad_title as title, count(*) as n from public.superchat_leads
     where ad_title is not null and ad_code is null and public.bogota_date(arrived_at) between m and upto
     group by ad_title)
  select jsonb_build_object(
    'month', date_trunc('month', m)::date,
    'from', m,
    'to', upto,
    'sales', jsonb_build_object('count', (select count(*) from sales), 'revenue_cop', coalesce((select sum(net) from sales), 0)),
    'web', jsonb_build_object('count', (select count(*) from matched where is_web), 'revenue_cop', coalesce((select sum(net) from matched where is_web), 0)),
    'attributable', jsonb_build_object('count', (select count(*) from matched where not is_web), 'revenue_cop', coalesce((select sum(net) from matched where not is_web), 0)),
    'attributed', jsonb_build_object('count', (select count(*) from matched where code is not null), 'revenue_cop', coalesce((select sum(net) from matched where code is not null), 0)),
    'unattributed', jsonb_build_object(
      'no_phone', (select count(*) from why where reason = 'no_phone'),
      'no_lead', (select count(*) from why where reason = 'no_lead'),
      'no_code', (select count(*) from why where reason = 'no_code'),
      'late', (select count(*) from why where reason = 'late')),
    'unattributed_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'date', public.bogota_date(w.created_at), 'channel', w.sale_channel, 'net_cop', w.net,
               'name', w.holder_name, 'phone', w.holder_phone, 'product', coalesce(w.plan_name, w.experience_id), 'reason', w.reason)
             order by w.created_at desc, w.id)
        from (select * from why where reason not in ('web', 'ok') order by created_at desc, id limit 50) w), '[]'::jsonb),
    'leads', jsonb_build_object(
      'total', (select count(*) from public.superchat_leads where public.bogota_date(arrived_at) between m and upto),
      'with_code', coalesce((select sum(n) from leads_by_code), 0),
      'untagged', coalesce((select sum(n) from untagged), 0),
      -- Clientes de anuncios a los que el servidor les dedujo el código por el título del anuncio (el flujo de Superchat no lo escribió).
      'inferred', (select count(*) from public.superchat_leads where code_inferred and public.bogota_date(arrived_at) between m and upto)),
    'untagged_titles', coalesce((
      select jsonb_agg(jsonb_build_object('title', t.title, 'leads', t.n) order by t.n desc, t.title)
        from (select title, n from untagged order by n desc, title limit 10) t), '[]'::jsonb),
    'by_code', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'leads', coalesce(l.n, 0), 'sales', coalesce(sc.n, 0), 'revenue_cop', coalesce(sc.rev, 0)) order by c.code)
        from codes c left join leads_by_code l on l.code = c.code left join sales_by_code sc on sc.code = c.code), '[]'::jsonb),
    'sync', jsonb_build_object(
      'leads_total', (select count(*) from public.superchat_leads),
      'last_run_at', (select max(finished_at) from public.superchat_sync_runs),
      'last_ok_at', (select max(finished_at) from public.superchat_sync_runs where ok),
      'last_ok', (select ok from public.superchat_sync_runs order by id desc limit 1),
      'last_error', (select case when ok is false then left(detail->>'error', 200) end from public.superchat_sync_runs order by id desc limit 1),
      'caught_up', (select (detail->>'done')::boolean from public.superchat_sync_runs where ok order by id desc limit 1))
  ) into res;
  return res;
end $$;
revoke all on function public.ad_attribution_range(date, date) from public, anon;
grant execute on function public.ad_attribution_range(date, date) to authenticated;

notify pgrst, 'reload schema';
