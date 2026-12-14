-- ============================================================================================================
-- Anuncios · atribución por anuncio: de qué anuncio de Meta vino cada venta.
--
-- Los anuncios de Parasail Cartagena son «Click-to-WhatsApp»: el cliente escribe por WhatsApp (Superchat) y, cuando el equipo identifica el anuncio, lo
-- anota en el contacto (atributo «Origen del Lead» o «ID_ANUNCIO», con códigos como AD112 → PC-AD112). Para saber qué anuncio trajo cada venta
-- se enlaza el CELULAR del cliente en Superchat con el CELULAR de la reserva (últimos 10 dígitos).
--
--  · superchat_leads: un cliente que escribió a la línea de Parasail Cartagena (uno por contacto de Superchat). Guarda SOLO lo necesario para enlazar y
--    contar: últimos 10 dígitos del celular, cuándo escribió por primera vez, el origen tal como lo anotó el equipo y su código de anuncio.
--    NO guarda nombre, mensajes, correo ni etiquetas. Lo llena el servidor (api/leads-sync, solo lectura de Superchat); nadie más escribe.
--  · superchat_sync_state / superchat_sync_runs: dónde va la sincronización (cursor) y el registro de cada corrida.
--  · ad_attribution(mes): por código de anuncio, cuántos clientes llegaron y cuántas ventas (y cuánto dinero) del mes se enlazan con él, más la
--    cobertura (qué parte de las ventas tiene anuncio de origen) y el estado de la sincronización. Solo el administrador.
--
-- Regla de atribución: el primer cliente de Superchat con ese celular y con un código de anuncio, que escribió ANTES de crearse la venta (el
-- anuncio por el que ENTRÓ el cliente se lleva todo lo que paga, también una compra posterior por la web). «Venta» = la misma regla del Resumen
-- (reserva confirmada, reprogramada, con reprogramación solicitada o finalizada; por fecha de creación en hora de Colombia; valor neto).
--
-- SOLO AGREGA. Es idempotente (se puede aplicar dos veces).
-- ============================================================================================================

create table if not exists public.superchat_leads (
  contact_id text primary key check (contact_id ~ '^ct_[A-Za-z0-9]{1,64}$'),
  conversation_id text not null check (conversation_id ~ '^cv_[A-Za-z0-9]{1,64}$'),
  channel_id text not null check (channel_id ~ '^mc_[A-Za-z0-9]{1,64}$'),
  phone10 text check (phone10 is null or phone10 ~ '^[0-9]{10}$'),            -- últimos 10 dígitos del celular (sin indicativo ni formato)
  arrived_at timestamptz not null,                                             -- primer mensaje del cliente a la línea de Parasail Cartagena
  origin text not null default 'Otro' check (char_length(origin) <= 200),      -- «Origen del Lead» como lo anotó el equipo (o Web / Otro)
  ad_code text check (ad_code is null or ad_code ~ '^PC-(AD[0-9]{3}|TR[0-9]{2})$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz                                                      -- última vez que se releyó el contacto (el origen se anota tarde)
);
comment on table public.superchat_leads is 'Clientes que escribieron a la línea de WhatsApp de Parasail Cartagena (solo celular, llegada y código de anuncio; sin nombre ni mensajes). Los llena api/leads-sync.';
create index if not exists superchat_leads_phone_idx on public.superchat_leads (phone10) where phone10 is not null;
create index if not exists superchat_leads_arrived_idx on public.superchat_leads (arrived_at);
create index if not exists superchat_leads_review_idx on public.superchat_leads (reviewed_at nulls first, arrived_at);

drop trigger if exists superchat_leads_touch on public.superchat_leads;
create trigger superchat_leads_touch before update on public.superchat_leads for each row execute function public.touch_updated_at_generic();

alter table public.superchat_leads enable row level security;
revoke all on public.superchat_leads from anon, authenticated;
grant select on public.superchat_leads to authenticated;
drop policy if exists superchat_leads_admin_select on public.superchat_leads;
create policy superchat_leads_admin_select on public.superchat_leads for select to authenticated
  using (public.app_role() = 'admin');

-- Cursor de la sincronización (solo el servidor: RLS activado y sin políticas).
create table if not exists public.superchat_sync_state (
  key text primary key check (char_length(key) <= 60),
  value text not null check (char_length(value) <= 200),
  updated_at timestamptz not null default now()
);
alter table public.superchat_sync_state enable row level security;
revoke all on public.superchat_sync_state from anon, authenticated;

-- Registro de corridas: quién corrió, cuánto trajo y si falló (sin datos de clientes).
create table if not exists public.superchat_sync_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  detail jsonb
);
create index if not exists superchat_sync_runs_started_idx on public.superchat_sync_runs (id desc);
alter table public.superchat_sync_runs enable row level security;
revoke all on public.superchat_sync_runs from anon, authenticated;
grant select on public.superchat_sync_runs to authenticated;
drop policy if exists superchat_sync_runs_admin_select on public.superchat_sync_runs;
create policy superchat_sync_runs_admin_select on public.superchat_sync_runs for select to authenticated
  using (public.app_role() = 'admin');

-- ---------- Atribución del mes ----------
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
    select b.id, b.created_at, (b.total_cop - b.discount_cop) as net,
           right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) as p10
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between m and upto
  ),
  matched as (
    select s.id, s.net,
           (select l.ad_code from public.superchat_leads l
             where length(s.p10) = 10 and l.phone10 = s.p10 and l.ad_code is not null and l.arrived_at <= s.created_at
             order by l.arrived_at limit 1) as code
      from sales s
  ),
  sales_by_code as (select code, count(*) as n, sum(net) as rev from matched where code is not null group by code),
  leads_by_code as (
    select ad_code as code, count(*) as n from public.superchat_leads
     where ad_code is not null and public.bogota_date(arrived_at) between m and upto group by ad_code),
  codes as (select code from sales_by_code union select code from leads_by_code)
  select jsonb_build_object(
    'month', m,
    'from', m,
    'to', upto,
    'sales', jsonb_build_object('count', (select count(*) from sales), 'revenue_cop', coalesce((select sum(net) from sales), 0)),
    'attributed', jsonb_build_object('count', (select count(*) from matched where code is not null), 'revenue_cop', coalesce((select sum(net) from matched where code is not null), 0)),
    'leads', jsonb_build_object(
      'total', (select count(*) from public.superchat_leads where public.bogota_date(arrived_at) between m and upto),
      'with_code', coalesce((select sum(n) from leads_by_code), 0)),
    'by_code', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'leads', coalesce(l.n, 0), 'sales', coalesce(sc.n, 0), 'revenue_cop', coalesce(sc.rev, 0)) order by c.code)
        from codes c left join leads_by_code l on l.code = c.code left join sales_by_code sc on sc.code = c.code), '[]'::jsonb),
    'sync', jsonb_build_object(
      'leads_total', (select count(*) from public.superchat_leads),
      'last_run_at', (select max(finished_at) from public.superchat_sync_runs),
      'last_ok_at', (select max(finished_at) from public.superchat_sync_runs where ok),
      'last_ok', (select ok from public.superchat_sync_runs order by id desc limit 1),
      'last_error', (select case when ok is false then left(detail->>'error', 200) end from public.superchat_sync_runs order by id desc limit 1))
  ) into res;
  return res;
end $$;
revoke all on function public.ad_attribution(date) from public, anon;
grant execute on function public.ad_attribution(date) to authenticated;
