-- ============================================================================================================
-- Anuncios · qué ventas quedaron sin anuncio y qué anuncios llegan sin código en el flujo de Superchat.
--
-- Dos cosas, solo para el administrador:
--   1. «Ver cuáles»: ad_attribution() ahora también devuelve la lista (las 50 más recientes) de las ventas por WhatsApp y llamada que NO tienen
--      anuncio de origen, cada una con su causa (no_lead / no_code / late / no_phone). Así se buscan en Superchat en vez de adivinar.
--   2. Título del anuncio: el flujo de Superchat recibe el TÍTULO del anuncio en «ID_ANUNCIO» y lo traduce a un código en «Origen del Lead».
--      Si a un anuncio le falta su rama en el flujo, sus clientes quedan sin código. superchat_leads guarda ahora ese título (ad_title, máx. 200
--      caracteres; no es un dato personal) y ad_attribution() lista los títulos que traen clientes del mes SIN código (untagged_titles).
--
-- Solo agrega una columna y reemplaza la función (create or replace; misma firma, el resultado solo AGREGA campos). Es idempotente.
-- Antes hay que haber aplicado 20261206000000 (crea superchat_leads) y 20261207000000 (versión anterior de la función).
-- ============================================================================================================

alter table public.superchat_leads add column if not exists ad_title text check (ad_title is null or char_length(ad_title) <= 200);
comment on column public.superchat_leads.ad_title is 'Título del anuncio por el que entró el cliente (atributo ID_ANUNCIO de Superchat). Sin código en ad_code = al flujo le falta la rama de ese anuncio.';

create or replace function public.ad_attribution(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.bogota_date(now());
  this_month date := date_trunc('month', today)::date;
  m date;
  upto date;
  res jsonb;
begin
  perform public.require_role('admin');
  m := date_trunc('month', coalesce(p_month, today))::date;
  if m > this_month or m < (this_month - interval '24 months')::date then raise exception 'invalid_date'; end if;
  upto := least(today, (m + interval '1 month')::date - 1);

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
    'month', m,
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
    -- Las 50 ventas por WhatsApp o llamada más recientes que no tienen anuncio de origen, con su causa.
    'unattributed_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'date', public.bogota_date(w.created_at), 'channel', w.sale_channel, 'net_cop', w.net,
               'name', w.holder_name, 'phone', w.holder_phone, 'product', coalesce(w.plan_name, w.experience_id), 'reason', w.reason)
             order by w.created_at desc, w.id)
        from (select * from why where reason not in ('web', 'ok') order by created_at desc, id limit 50) w), '[]'::jsonb),
    'leads', jsonb_build_object(
      'total', (select count(*) from public.superchat_leads where public.bogota_date(arrived_at) between m and upto),
      'with_code', coalesce((select sum(n) from leads_by_code), 0),
      -- Clientes del mes que entraron por un anuncio (traen título) y todavía no tienen código.
      'untagged', coalesce((select sum(n) from untagged), 0)),
    -- Los 10 títulos de anuncio con más clientes sin código: a esos les falta (o no coincide) la rama en el flujo de Superchat.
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
revoke all on function public.ad_attribution(date) from public, anon;
grant execute on function public.ad_attribution(date) to authenticated;

-- Que la API (PostgREST) vea de inmediato la columna y la función nuevas.
notify pgrst, 'reload schema';
