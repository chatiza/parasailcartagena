-- ============================================================================================================
-- Anuncios · Leads y Funnel: qué clientes entran, de dónde y en qué etapa están.
--
--  · superchat_leads.stage: la ETAPA del funnel que dan las etiquetas de la conversación del cliente en Superchat (frios, en_proceso, calientes,
--    rechazada, basura u otros). Solo se guarda la etapa, NUNCA las etiquetas. La llena la sincronización (api/leads-sync); un cliente aún sin
--    leer queda en null y cuenta como «otros». «Cierre» no se guarda: lo define una venta del cliente (se calcula aquí).
--  · ads_leads(desde, hasta): para el administrador, los clientes que llegaron en el periodo: total y con código de anuncio, por día, por origen
--    (código de anuncio, Web u Otro), por etapa, origen × etapa, cuántas ventas del periodo vienen de clientes de este periodo o de antes, y los
--    20 más recientes (solo los últimos 4 dígitos del celular). No lleva nombres ni mensajes.
--
-- Regla de «cierre»: un cliente está en cierre si tiene una venta (reserva confirmada, reprogramada, con reprogramación solicitada o finalizada)
-- de su mismo celular creada después de que escribió. Solo agrega una columna y una función. Es idempotente.
-- Antes hay que haber aplicado las migraciones de Anuncios (20261205…20261211).
-- ============================================================================================================

alter table public.superchat_leads add column if not exists stage text
  check (stage is null or stage in ('frios', 'en_proceso', 'calientes', 'rechazada', 'basura', 'otros'));
comment on column public.superchat_leads.stage is 'Etapa del funnel según las etiquetas de la conversación en Superchat (solo la etapa; las etiquetas no se guardan). null = aún sin leer.';

create or replace function public.ads_leads(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  with sold as (
    select right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10, b.created_at
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
  ),
  l as (
    select x.contact_id, x.arrived_at, public.bogota_date(x.arrived_at) as day, x.ad_code, x.stage, x.phone10,
           case when x.ad_code is not null then x.ad_code when x.origin = 'Web' then 'Web' else 'Otro' end as org,
           (x.phone10 is not null and exists (select 1 from sold s where s.p10 = x.phone10 and s.created_at >= x.arrived_at)) as bought
      from public.superchat_leads x
     where public.bogota_date(x.arrived_at) between p_from and p_to
  ),
  e as (select l.*, case when bought then 'cierre' else coalesce(stage, 'otros') end as st from l),
  closed as (
    select (select min(l2.arrived_at) from public.superchat_leads l2
             where length(r.p10) = 10 and l2.phone10 = r.p10 and l2.arrived_at <= r.created_at) as arrived
      from (select right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10, s.created_at
              from public.ads_sales_base(p_from, p_to) s join public.bookings b on b.id = s.id) r
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total', (select count(*) from e),
    'with_code', (select count(*) from e where ad_code is not null),
    'stage_known', (select count(stage) from e),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'leads', d.n, 'with_code', d.c) order by d.day)
        from (select day, count(*) as n, count(ad_code) as c from e group by day) d), '[]'::jsonb),
    'by_origin', coalesce((
      select jsonb_agg(jsonb_build_object('origin', o.org, 'leads', o.n) order by o.n desc, o.org)
        from (select org, count(*) as n from e group by org) o), '[]'::jsonb),
    'by_stage', (
      select jsonb_agg(jsonb_build_object('stage', v.k, 'leads', coalesce(s.n, 0)) order by v.ord)
        from (values ('frios', 1), ('en_proceso', 2), ('calientes', 3), ('cierre', 4), ('rechazada', 5), ('basura', 6), ('otros', 7)) v(k, ord)
        left join (select st, count(*) as n from e group by st) s on s.st = v.k),
    'by_origin_stage', coalesce((
      select jsonb_agg(jsonb_build_object('origin', t.org, 'stage', t.st, 'leads', t.n) order by t.org, t.st)
        from (select org, st, count(*) as n from e group by org, st) t), '[]'::jsonb),
    'closed', jsonb_build_object(
      'sales', (select count(*) from closed),
      'from_period_leads', (select count(*) from closed where arrived is not null and public.bogota_date(arrived) >= p_from),
      'from_earlier_leads', (select count(*) from closed where arrived is not null and public.bogota_date(arrived) < p_from),
      'without_lead', (select count(*) from closed where arrived is null)),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('arrived_at', r.arrived_at, 'origin', r.org, 'stage', r.st, 'phone_tail', right(coalesce(r.phone10, ''), 4)) order by r.arrived_at desc, r.contact_id)
        from (select * from e order by arrived_at desc, contact_id limit 20) r), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_leads(date, date) from public, anon;
grant execute on function public.ads_leads(date, date) to authenticated;

notify pgrst, 'reload schema';
