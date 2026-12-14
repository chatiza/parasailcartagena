-- ============================================================================================================
-- Avisos WhatsApp · Reportes a la medida (PDF de ventas por WhatsApp, uno por «receta»).
--
-- El reporte diario de Anuncios es UNO y es interno (trae orígenes, ROAS y leads). Estos son los demás: el administrador arma los que
-- quiera, cada uno con su nombre, sus productos, lo que lleva, cuándo sale y a quién. El caso de partida: mandarle al operador del
-- parasail SOLO lo que Parasail Cartagena le vendió de parasail, sin decir de dónde salieron las ventas.
--
--  · custom_reports: una fila por reporte. Productos (vacío = todos; 'otro' = lo que no es parasail, parasail ni parasail), bloques,
--    qué valores muestra ('none' = ninguno · 'sale' = precio de venta · 'payout' = lo que le corresponde al proveedor), hora y días de
--    envío (hora de Colombia), plantilla de Superchat, encendido, enlace en vivo y el resultado del último envío.
--  · custom_report_recipients: los contactos de CADA reporte (un número puede estar en varios). Se pausan sin borrarlos.
--  · custom_report_data(reporte, día): lo que lleva el PDF. Lee la receta de la tabla (quien llama no puede pedir más de lo que el
--    reporte tiene configurado). La llaman el servidor (tarea programada y enlace en vivo, llave service_role) y el administrador
--    (vista previa). NUNCA devuelve nombres, celulares, correos, hoteles ni de dónde salió una venta.
--
-- «Venta» = la misma regla del resto del panel (ads_sales_base): reserva confirmada, reprogramada, con reprogramación pedida o
-- finalizada, por FECHA DE VENTA (hora de Colombia). Las ventas son las de Parasail Cartagena (web y manuales). Lo que registran los aliados en
-- Disponibilidad son cupos sin precio: nunca se suman a las ventas; solo aparecen, si el reporte lo pide, como cupos de una salida.
--
-- SOLO AGREGA: no toca reservas, pagos ni nada que use el código vivo. Es idempotente (se puede aplicar dos veces).
-- Seguridad: RLS activado; solo el administrador lee y escribe desde el panel. El servidor (service_role) lee para enviar.
-- Requiere: Anuncios (ads_sales_base, 20261211), avisos (touch_updated_at_generic, audit_row) e inventario (inventory_turn, 20261208).
-- ============================================================================================================

create table if not exists public.custom_reports (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  products text[] not null default '{}' check (products <@ array['parasail', 'otro']),
  blocks text[] not null default array['yesterday', 'month', 'by_day', 'upcoming']
    check (blocks <@ array['yesterday', 'month', 'by_day', 'by_product', 'upcoming', 'occupancy'] and cardinality(blocks) >= 1),
  money text not null default 'none' check (money in ('none', 'sale', 'payout')),
  enabled boolean not null default false,
  send_hour smallint not null default 7 check (send_hour between 0 and 23),
  -- Días en que sale: 1 = lunes … 7 = domingo (ISO).
  weekdays smallint[] not null default '{1,2,3,4,5,6,7}' check (weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality(weekdays) >= 1),
  -- Vacía mientras la plantilla no esté creada y aprobada: el reporte se puede armar y ver, pero no sale.
  template_id text not null default '' check (template_id = '' or template_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  -- El PDF trae un botón a la página privada del contacto con estos mismos datos en vivo.
  live_link boolean not null default false,
  last_sent_on date,
  last_result jsonb,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.custom_reports is 'Reportes a la medida por WhatsApp (PDF de ventas): productos, bloques, valores, horario, plantilla y último envío. Se administran en el panel.';
comment on column public.custom_reports.money is 'none = sin valores · sale = precio de venta neto · payout = lo que le corresponde al proveedor (bookings.commission_cop)';

create table if not exists public.custom_report_recipients (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.custom_reports (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  active boolean not null default true,
  -- Sube en 1 para invalidar el enlace en vivo de este contacto (el siguiente PDF trae el nuevo).
  link_version integer not null default 1 check (link_version >= 1),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.custom_report_recipients is 'Contactos de cada reporte a la medida. Un número puede estar en varios reportes; pausarlo en uno no lo pausa en otro.';
create unique index if not exists custom_report_recipients_key on public.custom_report_recipients (report_id, phone);

-- ---------- Triggers ----------
drop trigger if exists custom_reports_touch on public.custom_reports;
create trigger custom_reports_touch before update on public.custom_reports for each row execute function public.touch_updated_at_generic();
drop trigger if exists custom_report_recipients_touch on public.custom_report_recipients;
create trigger custom_report_recipients_touch before update on public.custom_report_recipients for each row execute function public.touch_updated_at_generic();

drop trigger if exists audit_custom_reports on public.custom_reports;
create trigger audit_custom_reports after insert or update or delete on public.custom_reports for each row execute function public.audit_row();
drop trigger if exists audit_custom_report_recipients on public.custom_report_recipients;
create trigger audit_custom_report_recipients after insert or update or delete on public.custom_report_recipients for each row execute function public.audit_row();

-- ---------- RLS: solo el administrador ----------
alter table public.custom_reports enable row level security;
alter table public.custom_report_recipients enable row level security;
revoke all on public.custom_reports, public.custom_report_recipients from anon, authenticated;
grant select, insert, update, delete on public.custom_reports, public.custom_report_recipients to authenticated;

drop policy if exists custom_reports_admin_select on public.custom_reports;
create policy custom_reports_admin_select on public.custom_reports for select to authenticated using (public.is_admin());
drop policy if exists custom_reports_admin_insert on public.custom_reports;
create policy custom_reports_admin_insert on public.custom_reports for insert to authenticated with check (public.is_admin());
drop policy if exists custom_reports_admin_update on public.custom_reports;
create policy custom_reports_admin_update on public.custom_reports for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists custom_reports_admin_delete on public.custom_reports;
create policy custom_reports_admin_delete on public.custom_reports for delete to authenticated using (public.is_admin());

drop policy if exists custom_report_recipients_admin_select on public.custom_report_recipients;
create policy custom_report_recipients_admin_select on public.custom_report_recipients for select to authenticated using (public.is_admin());
drop policy if exists custom_report_recipients_admin_insert on public.custom_report_recipients;
create policy custom_report_recipients_admin_insert on public.custom_report_recipients for insert to authenticated with check (public.is_admin());
drop policy if exists custom_report_recipients_admin_update on public.custom_report_recipients;
create policy custom_report_recipients_admin_update on public.custom_report_recipients for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists custom_report_recipients_admin_delete on public.custom_report_recipients;
create policy custom_report_recipients_admin_delete on public.custom_report_recipients for delete to authenticated using (public.is_admin());

-- ---------- Datos de un reporte en un día ----------
-- `p_day` es el día del que se informa (el envío de la mañana manda el de AYER). Las «próximas salidas» van del día siguiente a
-- `p_day` (o sea, hoy) a 7 días después, por fecha de la actividad.
drop function if exists public.custom_report_data(uuid, date);
create or replace function public.custom_report_data(p_report uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r public.custom_reports%rowtype;
  today date := public.bogota_date(now());
  m date;
  pm date;
  pm_end date;
  pm_same date;
  dim int;
  every boolean;
  occ boolean;
  res jsonb;
begin
  if not (public.is_system() or public.is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.custom_reports where id = p_report;
  if not found then raise exception 'not_found'; end if;
  if p_day is null or p_day > today or p_day < today - 400 then raise exception 'invalid_date'; end if;
  m := date_trunc('month', p_day)::date;
  pm := (m - interval '1 month')::date;
  pm_end := m - 1;
  pm_same := least(pm + (p_day - m), pm_end);
  dim := extract(day from (m + interval '1 month' - interval '1 day'))::int;
  every := cardinality(r.products) = 0;
  occ := 'occupancy' = any(r.blocks);

  with sales as (
    select s.day,
           case when s.experience_id in ('parasail') then s.experience_id else 'otro' end as product,
           (s.adults + s.children + s.infants)::bigint as people,
           -- El valor solo existe si el reporte lo pide: con 'none' ni siquiera sale de la base.
           case r.money when 'sale' then s.net when 'payout' then b.commission_cop::bigint end as value,
           (r.money = 'payout' and b.commission_cop is null) as missing
      from public.ads_sales_base(pm, p_day) s join public.bookings b on b.id = s.id
  ),
  sel as (select x.* from sales x where every or x.product = any(r.products)),
  cur as (select x.* from sel x where x.day >= m),
  prv as (select x.* from sel x where x.day between pm and pm_same),
  -- Próximas salidas: lo vendido por Parasail Cartagena (por fecha de la actividad) y, si el reporte lo pide, los cupos que registraron los aliados.
  up_b as (
    select b.date,
           case when b.experience_id in ('parasail') then b.experience_id else 'otro' end as product,
           public.inventory_turn(b.experience_id, b.slot_id, b.start_time) as turn,
           count(*) as sales,
           sum(b.adults + b.children + coalesce(b.infants, 0)) as people,
           sum(b.adults + b.children) as seats
      from public.bookings b
     where b.date between p_day + 1 and p_day + 7
       and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
     group by 1, 2, 3
  ),
  up_m as (
    select v.activity_date as date, v.experience_id as product, v.turn, sum(v.units) as units
      from public.inventory_movements v
     where occ and v.activity_date between p_day + 1 and p_day + 7
     group by 1, 2, 3
    having sum(v.units) <> 0
  ),
  up as (
    select coalesce(a.date, c.date) as date, coalesce(a.product, c.product) as product, coalesce(a.turn, c.turn) as turn,
           coalesce(a.sales, 0) as sales, coalesce(a.people, 0) as people, coalesce(a.seats, 0) as seats, coalesce(c.units, 0) as partner
      from up_b a full join up_m c on c.date = a.date and c.product = a.product and c.turn is not distinct from a.turn
  ),
  ups as (
    select u.*, case when occ and u.product <> 'otro' and u.turn is not null then public.inventory_capacity(u.product, u.date, u.turn) end as capacity
      from up u where every or u.product = any(r.products)
  )
  select jsonb_build_object(
    'report', jsonb_build_object('id', r.id, 'name', r.name, 'products', to_jsonb(r.products), 'blocks', to_jsonb(r.blocks), 'money', r.money, 'live_link', r.live_link),
    'day', p_day,
    'month_from', m,
    'days_in_month', dim,
    'day_n', (p_day - m) + 1,
    'yesterday', (select jsonb_build_object('sales', count(*), 'people', coalesce(sum(people), 0), 'value', case when r.money = 'none' then null else coalesce(sum(value), 0) end) from cur where day = p_day),
    'month', (select jsonb_build_object('sales', count(*), 'people', coalesce(sum(people), 0), 'value', case when r.money = 'none' then null else coalesce(sum(value), 0) end) from cur),
    'prev', (select jsonb_build_object('month_from', pm, 'until', pm_same, 'sales', count(*), 'people', coalesce(sum(people), 0), 'value', case when r.money = 'none' then null else coalesce(sum(value), 0) end) from prv),
    'by_day', (select jsonb_agg(jsonb_build_object(
                 'day', d::date,
                 'sales', (select count(*) from cur c where c.day = d::date),
                 'people', (select coalesce(sum(c.people), 0) from cur c where c.day = d::date),
                 'value', case when r.money = 'none' then null else (select coalesce(sum(c.value), 0) from cur c where c.day = d::date) end) order by d)
                 from generate_series(m, p_day, interval '1 day') d),
    'by_product', coalesce((select jsonb_agg(jsonb_build_object('product', t.product, 'sales', t.n, 'people', t.people, 'value', case when r.money = 'none' then null else t.value end) order by t.people desc, t.product)
                     from (select product, count(*) as n, coalesce(sum(people), 0) as people, coalesce(sum(value), 0) as value from cur group by product) t), '[]'::jsonb),
    'upcoming', coalesce((select jsonb_agg(jsonb_build_object(
                   'date', u.date, 'turn', u.turn, 'product', u.product, 'sales', u.sales, 'people', u.people,
                   'partner_units', case when occ then u.partner end,
                   'capacity', u.capacity,
                   'free', case when u.capacity is not null then greatest(u.capacity - u.seats - u.partner, 0) end)
                 order by u.date, u.turn nulls last, u.product) from ups u), '[]'::jsonb),
    -- Ventas del mes sin valor a liquidar (falta la tarifa del proveedor): el panel lo avisa; en el PDF cuentan como $0.
    'value_missing', (select count(*) from cur where missing)
  ) into res;
  return res;
end $$;
revoke all on function public.custom_report_data(uuid, date) from public, anon;
grant execute on function public.custom_report_data(uuid, date) to authenticated, service_role;
