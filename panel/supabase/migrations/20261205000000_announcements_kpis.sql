-- ============================================================================================================
-- «Anuncios y KPIs»: anuncios internos para el equipo + meta mensual de ventas + indicadores del mes.
--
--  · announcements: anuncios que publica el administrador. Pueden fijarse arriba y tener un último día de vigencia; no se borran,
--    se archivan (queda la constancia en la auditoría).
--  · sales_goals: la meta de UN mes (en pesos de venta neta y/o en número de reservas). Una fila por mes. Sin meta = no se muestra barra.
--  · team_kpis(mes): lo vendido en el mes contra la meta, el ritmo que falta, el mismo punto del mes anterior, el desglose por asesor y la
--    serie diaria. «Venta» = misma definición del Resumen: reserva confirmada/reprogramada/finalizada, por FECHA DE CREACIÓN (hora de
--    Colombia), valor neto = total − descuento.
--
-- Seguridad: TODO es solo del administrador (los asesores, recepción y proveedores no leen ni escriben nada de esto). RLS activado en las
-- dos tablas y cada función exige el rol de administrador; se escribe solo mediante funciones (con auditoría). Ninguna función entrega
-- reservas, clientes ni teléfonos: solo totales.
--
-- SOLO AGREGA. Es idempotente (se puede aplicar dos veces).
-- ============================================================================================================

-- ---------- Anuncios ----------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 1000),
  pinned boolean not null default false,
  expires_on date,                 -- último día en que se muestra (inclusive, hora de Colombia); null = hasta archivarlo
  archived_at timestamptz,
  created_by uuid
);
comment on table public.announcements is 'Anuncios internos del administrador para el equipo (Anuncios y KPIs). No se borran: se archivan.';
create index if not exists announcements_active_idx on public.announcements (pinned desc, created_at desc) where archived_at is null;

drop trigger if exists announcements_touch on public.announcements;
create trigger announcements_touch before update on public.announcements for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_announcements on public.announcements;
create trigger audit_announcements after insert or update on public.announcements for each row execute function public.audit_row();

alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated;
grant select on public.announcements to authenticated;
drop policy if exists announcements_staff_select on public.announcements;
drop policy if exists announcements_admin_select on public.announcements;
create policy announcements_admin_select on public.announcements for select to authenticated
  using (public.app_role() = 'admin');

-- ---------- Meta mensual ----------
create table if not exists public.sales_goals (
  id uuid primary key default gen_random_uuid(),
  month date not null unique check (month = date_trunc('month', month)::date), -- siempre el día 1
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sales_cop int check (sales_cop is null or sales_cop between 1 and 2000000000),   -- meta de venta neta del mes, en pesos
  bookings int check (bookings is null or bookings between 1 and 100000),          -- meta de reservas del mes
  updated_by uuid,
  check (sales_cop is not null or bookings is not null)
);
comment on table public.sales_goals is 'Meta de un mes (venta neta y/o reservas). Sin fila = ese mes no tiene meta.';

drop trigger if exists sales_goals_touch on public.sales_goals;
create trigger sales_goals_touch before update on public.sales_goals for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_sales_goals on public.sales_goals;
create trigger audit_sales_goals after insert or update or delete on public.sales_goals for each row execute function public.audit_row();

alter table public.sales_goals enable row level security;
revoke all on public.sales_goals from anon, authenticated;
grant select on public.sales_goals to authenticated;
drop policy if exists sales_goals_staff_select on public.sales_goals;
drop policy if exists sales_goals_admin_select on public.sales_goals;
create policy sales_goals_admin_select on public.sales_goals for select to authenticated
  using (public.app_role() = 'admin');

-- ---------- Anuncios: leer ----------
-- Lo vigente (no archivado y sin vencer), con lo fijado primero; con p_all, también lo archivado y lo vencido. Solo el administrador.
create or replace function public.list_announcements(p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := public.bogota_date(now());
begin
  perform public.require_role('admin');
  return coalesce((
    select jsonb_agg(x order by x.pinned desc, x.created_at desc)
      from (
        select a.id, a.title, a.body, a.pinned, a.expires_on, a.created_at,
               coalesce(st.full_name, '') as author,
               (a.archived_at is not null) as archived,
               (a.expires_on is not null and a.expires_on < today) as expired
          from public.announcements a
          left join public.staff st on st.user_id = a.created_by
         where p_all or (a.archived_at is null and (a.expires_on is null or a.expires_on >= today))
         order by a.pinned desc, a.created_at desc
         limit case when p_all then 100 else 30 end
      ) x
  ), '[]'::jsonb);
end $$;
revoke all on function public.list_announcements(boolean) from public, anon;
grant execute on function public.list_announcements(boolean) to authenticated;

-- ---------- Anuncios: crear / editar / archivar (solo el administrador) ----------
create or replace function public.admin_save_announcement(p_id uuid, p_title text, p_body text, p_pinned boolean, p_expires date)
returns uuid language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_title, '')); b text := btrim(coalesce(p_body, '')); new_id uuid;
begin
  perform public.require_role('admin');
  if char_length(t) < 1 or char_length(t) > 120 then raise exception 'announcement_title_required'; end if;
  if char_length(b) > 1000 then raise exception 'invalid_data'; end if;
  if p_expires is not null and p_expires < public.bogota_date(now()) then raise exception 'invalid_date'; end if;
  if p_expires is not null and p_expires > public.bogota_date(now()) + 366 then raise exception 'invalid_date'; end if;
  if p_id is null then
    insert into public.announcements (title, body, pinned, expires_on, created_by)
    values (t, b, coalesce(p_pinned, false), p_expires, auth.uid()) returning id into new_id;
    return new_id;
  end if;
  update public.announcements set title = t, body = b, pinned = coalesce(p_pinned, false), expires_on = p_expires
   where id = p_id and archived_at is null;
  if not found then raise exception 'not_found'; end if;
  return p_id;
end $$;
revoke all on function public.admin_save_announcement(uuid, text, text, boolean, date) from public, anon;
grant execute on function public.admin_save_announcement(uuid, text, text, boolean, date) to authenticated;

create or replace function public.admin_archive_announcement(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  update public.announcements set archived_at = coalesce(archived_at, now()) where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.admin_archive_announcement(uuid) from public, anon;
grant execute on function public.admin_archive_announcement(uuid) to authenticated;

-- ---------- Meta del mes (solo el administrador) ----------
-- Un valor NULL (o 0) quita esa meta; si quedan las dos vacías se borra la fila. Meses de hace 24 a 12 meses adelante.
create or replace function public.admin_save_goal(p_month date, p_sales int, p_bookings int) returns void
language plpgsql security definer set search_path = public as $$
declare m date; s int := nullif(p_sales, 0); k int := nullif(p_bookings, 0); this_month date := date_trunc('month', public.bogota_date(now()))::date;
begin
  perform public.require_role('admin');
  if p_month is null then raise exception 'invalid_date'; end if;
  m := date_trunc('month', p_month)::date;
  if m < (this_month - interval '24 months')::date or m > (this_month + interval '12 months')::date then raise exception 'invalid_date'; end if;
  if s is not null and s not between 1 and 2000000000 then raise exception 'invalid_amount'; end if;
  if k is not null and k not between 1 and 100000 then raise exception 'invalid_data'; end if;
  if s is null and k is null then
    delete from public.sales_goals where month = m;
    return;
  end if;
  insert into public.sales_goals (month, sales_cop, bookings, updated_by) values (m, s, k, auth.uid())
  on conflict (month) do update set sales_cop = excluded.sales_cop, bookings = excluded.bookings, updated_by = excluded.updated_by;
end $$;
revoke all on function public.admin_save_goal(date, int, int) from public, anon;
grant execute on function public.admin_save_goal(date, int, int) to authenticated;

-- ---------- Indicadores del mes ----------
create or replace function public.team_kpis(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.bogota_date(now());
  this_month date := date_trunc('month', today)::date;
  m date;
  next_m date;
  cur boolean;
  upto date;            -- último día que cuenta (hoy si es el mes en curso; si no, el último del mes)
  pm date;              -- primer día del mes anterior
  pm_upto date;         -- el MISMO punto del mes anterior (mismo número de día, sin pasarse de su último día)
  g public.sales_goals;
  res jsonb;
begin
  perform public.require_role('admin');
  m := date_trunc('month', coalesce(p_month, today))::date;
  if m < (this_month - interval '24 months')::date or m > (this_month + interval '12 months')::date then raise exception 'invalid_date'; end if;
  next_m := (m + interval '1 month')::date;
  cur := m = this_month;
  upto := case when cur then today when m > this_month then m - 1 else next_m - 1 end;
  pm := (m - interval '1 month')::date;
  pm_upto := least(pm + greatest(upto - m, -1), m - 1);
  select * into g from public.sales_goals where month = m;

  with s as (
    select public.bogota_date(b.created_at) as d, (b.total_cop - b.discount_cop) as net, (b.adults + b.children) as pax, b.advisor_id
      from public.bookings b
     where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and public.bogota_date(b.created_at) between pm and greatest(upto, pm)
  ),
  cur_s as (select * from s where d between m and upto),
  prev_s as (select * from s where d between pm and pm_upto)
  select jsonb_build_object(
    'month', m,
    'today', today,
    'is_current', cur,
    'is_future', m > this_month,
    'days_in_month', (next_m - m),
    'days_elapsed', greatest(least(upto - m + 1, next_m - m), 0),
    'days_left', case when cur then (next_m - today) when m > this_month then (next_m - m) else 0 end,
    'goal', case when g.id is null then null else jsonb_build_object('sales_cop', g.sales_cop, 'bookings', g.bookings) end,
    'team', jsonb_build_object(
      'sales_cop', coalesce((select sum(net) from cur_s), 0),
      'bookings', (select count(*) from cur_s),
      'passengers', coalesce((select sum(pax) from cur_s), 0)),
    'previous', jsonb_build_object(
      'sales_cop', coalesce((select sum(net) from prev_s), 0),
      'bookings', (select count(*) from prev_s),
      'until', pm_upto),
    'by_advisor', coalesce((
        select jsonb_agg(jsonb_build_object('name', x.name, 'sales_cop', x.sales_cop, 'bookings', x.bookings) order by x.sales_cop desc, x.name)
          from (select coalesce(st.full_name, 'Web (sin asesor)') as name, sum(c.net) as sales_cop, count(*) as bookings
                  from cur_s c left join public.staff st on st.user_id = c.advisor_id
                 group by c.advisor_id, st.full_name) x), '[]'::jsonb),
    'daily', coalesce((
      -- Un día por fila (por número de día, no por fechas: así la zona horaria de la sesión no puede correr un día).
      select jsonb_agg(jsonb_build_object('day', m + i, 'sales_cop', coalesce(t.net, 0), 'bookings', coalesce(t.n, 0)) order by i)
        from generate_series(0, greatest(upto - m, -1)) as i
        left join (select d, sum(net) as net, count(*) as n from cur_s group by d) t on t.d = m + i
    ), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.team_kpis(date) from public, anon;
grant execute on function public.team_kpis(date) to authenticated;
