-- ============================================================================================================
-- VENTAS PERDIDAS POR EL OPERADOR («el cierre estuvo bien; falló el operador»).
--
-- Pasa con el parasail (Marine Parasail) y con cualquier operador: el asesor cierra la venta, se la enviamos al operador, el operador no la
-- reporta a tiempo, se agotan los cupos y la venta se cae. Hasta hoy se cancelaba como cualquier otra y en el cierre del mes no se
-- distinguía de una venta mal cerrada.
--
--  · operator_losses: una fila por reserva marcada como «Perdida por el operador» (operador, asesor, valor, personas y fecha de la
--    venta quedan congelados al marcarla). Solo el administrador la lee; nadie escribe directo: solo las dos funciones de abajo.
--  · mark_operator_loss(reserva, operador, motivo): solo el administrador. Si la reserva sigue activa, la cancela con el motivo
--    «Perdida por el operador»; si ya estaba cancelada, solo la marca. Los pagos NO se tocan (un reembolso sigue siendo aparte).
--  · unmark_operator_loss(reserva, motivo): deshace la marca (no reactiva la reserva).
--  · Cierre del mes (month_report): totales operator_lost_n / operator_lost_cop / operator_lost_pax y el bloque operator_losses
--    (por operador, por asesor y la lista). Cuenta por la FECHA DE LA VENTA (creación de la reserva), igual que «Ventas del mes».
--  · Si el mes de la venta ya está cerrado, marcar o deshacer exige la corrección extraordinaria (period_closed), como todo lo demás.
--
-- SOLO AGREGA: no cambia reservas ni pagos existentes. Es idempotente.
-- ============================================================================================================

create table if not exists public.operator_losses (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings (id) on delete cascade,
  provider_id uuid references public.providers (id) on delete set null,
  provider_name text not null,
  advisor_id uuid,
  advisor_name text,
  sale_date date not null,
  value_cop int not null default 0,
  pax int not null default 0,
  reason text not null check (length(btrim(reason)) >= 5),
  was_cancelled boolean not null default false, -- la reserva ya estaba cancelada al marcarla
  marked_by uuid references auth.users (id) on delete set null,
  marked_at timestamptz not null default now()
);
create index if not exists operator_losses_sale_date_idx on public.operator_losses (sale_date);
comment on table public.operator_losses is 'Ventas que se cayeron porque el operador no las reportó a tiempo (sin cupo). El cierre del asesor estuvo bien. Solo se escribe con mark_operator_loss / unmark_operator_loss.';

alter table public.operator_losses enable row level security;
revoke all on public.operator_losses from anon, authenticated;
grant select on public.operator_losses to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'operator_losses' and policyname = 'operator_losses_admin_select') then
    create policy operator_losses_admin_select on public.operator_losses for select to authenticated using (public.app_role() = 'admin');
  end if;
end $$;

drop trigger if exists audit_operator_losses on public.operator_losses;
create trigger audit_operator_losses after insert or update or delete on public.operator_losses for each row execute function public.audit_row();

-- ---------- Marcar ----------
create or replace function public.mark_operator_loss(p_booking uuid, p_provider uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare b public.admin_bookings; prov public.providers; why text := btrim(coalesce(p_reason, ''));
begin
  perform public.require_role('admin');
  if length(why) < 5 then raise exception 'reason_required'; end if;
  select * into b from public.admin_bookings where id = p_booking;
  if not found then raise exception 'not_found'; end if;
  if public.period_locked(public.bogota_date(b.created_at)) then
    raise exception 'period_closed' using hint = 'El mes de la venta está cerrado. El administrador debe autorizar una corrección extraordinaria.';
  end if;
  if exists (select 1 from public.operator_losses where booking_id = p_booking) then raise exception 'already_marked'; end if;
  -- El operador: el que se elija o, si no, el proveedor de la reserva. Sin operador no se puede saber a quién atribuirlo.
  select * into prov from public.providers where id = coalesce(p_provider, b.provider_id);
  if not found then raise exception 'provider_required'; end if;

  perform public.set_reason('Perdida por el operador (' || prov.name || '): ' || why);
  insert into public.operator_losses (booking_id, provider_id, provider_name, advisor_id, advisor_name, sale_date, value_cop, pax, reason, was_cancelled, marked_by)
  values (b.id, prov.id, prov.name, b.advisor_id, b.advisor_name, public.bogota_date(b.created_at), coalesce(b.payable_cop, 0), coalesce(b.pax, 0), why,
          b.booking_status = 'cancelled', auth.uid());

  if b.booking_status <> 'cancelled' then
    if b.commission_status = 'in_settlement' then raise exception 'commission_locked'; end if;
    update public.bookings set booking_status = 'cancelled', cancel_reason = 'Perdida por el operador (' || prov.name || '): ' || why where id = p_booking;
  end if;
end $$;
revoke all on function public.mark_operator_loss(uuid, uuid, text) from public, anon;
grant execute on function public.mark_operator_loss(uuid, uuid, text) to authenticated;

-- ---------- Deshacer (no reactiva la reserva) ----------
create or replace function public.unmark_operator_loss(p_booking uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as
$$
declare l public.operator_losses;
begin
  perform public.require_role('admin');
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  select * into l from public.operator_losses where booking_id = p_booking;
  if not found then raise exception 'not_found'; end if;
  if public.period_locked(l.sale_date) then
    raise exception 'period_closed' using hint = 'El mes de la venta está cerrado. El administrador debe autorizar una corrección extraordinaria.';
  end if;
  perform public.set_reason(btrim(p_reason));
  delete from public.operator_losses where booking_id = p_booking;
end $$;
revoke all on function public.unmark_operator_loss(uuid, text) from public, anon;
grant execute on function public.unmark_operator_loss(uuid, text) to authenticated;

-- ---------- El bloque del cierre del mes ----------
create or replace function public.operator_losses_month(p_period date) returns jsonb
language sql stable security definer set search_path = public as
$$
  with l as (
    select o.*, b.holder_name, b.experience_id, b.date as activity_date, b.net_paid_cop
      from public.operator_losses o join public.admin_bookings b on b.id = o.booking_id
     where o.sale_date >= date_trunc('month', p_period)::date and o.sale_date < (date_trunc('month', p_period) + interval '1 month')::date
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'operator_lost_n', (select count(*) from l),
      'operator_lost_cop', (select coalesce(sum(value_cop), 0) from l),
      'operator_lost_pax', (select coalesce(sum(pax), 0) from l)),
    'by_provider', (select coalesce(jsonb_agg(r order by r.value_cop desc), '[]') from (
        select provider_name, count(*) as n, sum(pax) as pax, sum(value_cop) as value_cop from l group by provider_name) r),
    'by_advisor', (select coalesce(jsonb_agg(r order by r.value_cop desc), '[]') from (
        select coalesce(advisor_name, 'Sin asesor (web)') as advisor_name, count(*) as n, sum(value_cop) as value_cop from l group by advisor_name) r),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('booking_id', booking_id, 'holder_name', holder_name, 'experience', experience_id,
                'activity_date', activity_date, 'sale_date', sale_date, 'provider_name', provider_name, 'advisor_name', advisor_name,
                'value_cop', value_cop, 'pax', pax, 'net_paid_cop', net_paid_cop, 'reason', reason, 'marked_at', marked_at) order by sale_date, marked_at), '[]') from l))
$$;
revoke all on function public.operator_losses_month(date) from public, anon, authenticated;

-- month_report: se toma la versión vigente y se cambia SOLO su final (mismo resultado + las claves nuevas).
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise notice 'Parche de %: la función no existe en esta base (se omite)', p_name; return; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $$;

select pg_temp.patch_fn('month_report', $q$  return res;$q$,
  $q$  -- Ventas perdidas por el operador (por fecha de la venta): el cierre del asesor estuvo bien.
  res := jsonb_set(res, '{totals}', (res->'totals') || (public.operator_losses_month(s)->'totals'))
         || jsonb_build_object('operator_losses', public.operator_losses_month(s) - 'totals');
  return res;$q$);
