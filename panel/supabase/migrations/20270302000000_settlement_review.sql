-- ============================================================================================================
-- REVISAR Y LIQUIDAR por actividad (Proveedores → Liquidaciones → «Revisar y liquidar»).
--
-- Caso: cerrar con Marine Parasail el Parasail de noviembre, solo las reservas que asistieron. Hasta hoy «Nueva liquidación» juntaba TODO lo
-- por liquidar del proveedor en el rango: también el Parasail (también es de Marine Parasail) y las reservas sin asistencia marcada o que no
-- asistieron. Y no había dónde revisar los pagos de cada reserva antes de liquidar.
--
--  · settlement_review(proveedor, desde, hasta, experiencia, solo_asistieron): solo lectura. Las reservas que entrarían en la
--    liquidación, una por una, con sus pagos (quién recibió, cuánto, medio, si falta verificar), lo pagado, el saldo, lo que ya cobró
--    el proveedor (o el dueño, el dueño del parasail) y si ya se revisó. También las que quedan por fuera y por qué (aún no es el día, sin
--    asistencia marcada, no asistió, sin valor neto, ya liquidadas, otras experiencias).
--  · booking_payment_reviews + set_payment_review(reserva, sí/no, nota): la marca «Revisada» de cada reserva (quién y cuándo). Así el
--    trabajo queda guardado aunque se cierre el panel. No toca la reserva ni sus pagos.
--  · create_settlement(proveedor, desde, hasta, notas, experiencia, solo_asistieron): los dos filtros nuevos son opcionales (sin ellos
--    hace lo mismo de siempre) y quedan guardados en la liquidación (provider_settlements.experience_id / only_attended).
--
-- Los dos últimos argumentos de create_settlement son nuevos: se borra la versión de 4 argumentos y queda una sola (con los mismos
-- valores por defecto, las llamadas de antes siguen funcionando igual). El cuerpo es el vigente (20261111000000 + lo cobrado por el dueño,
-- 20270212000000, + el dinero del proveedor recibido por traslados, 20270223000000) con el filtro agregado.
--
-- SOLO AGREGA: dos columnas, una tabla y funciones. No cambia ni borra datos. Requiere 20270223000000_transfer_provider_money.sql.
-- Idempotente y en una transacción.
-- ============================================================================================================
begin;

do $$ begin
  if to_regprocedure('public.provider_transfer_net(uuid)') is null then
    raise exception 'Primero aplica docs/dashboard/aplicar-trasladar-dinero-proveedor.sql (migración 20270223000000).';
  end if;
end $$;

-- ---------- 1. Los filtros quedan guardados en la liquidación ----------
alter table public.provider_settlements add column if not exists experience_id text;
alter table public.provider_settlements add column if not exists only_attended boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'provider_settlements_experience_check') then
    alter table public.provider_settlements add constraint provider_settlements_experience_check check (experience_id is null or experience_id in ('parasail'));
  end if;
end $$;
comment on column public.provider_settlements.experience_id is 'Si se liquidó una sola actividad (parasail, parasail, parasail). Vacío = todas.';
comment on column public.provider_settlements.only_attended is 'Si solo entraron las reservas marcadas «Asistió».';

-- ---------- 2. La marca «Revisada» de cada reserva ----------
create table if not exists public.booking_payment_reviews (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  reviewed_by uuid references public.staff (user_id) on delete set null,
  reviewed_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 500)
);
comment on table public.booking_payment_reviews is 'Reservas cuyos pagos ya se revisaron para liquidar al proveedor (Proveedores → Revisar y liquidar). No toca la reserva ni sus pagos.';
alter table public.booking_payment_reviews enable row level security;
revoke all on public.booking_payment_reviews from anon, authenticated;

create or replace function public.set_payment_review(p_booking uuid, p_on boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare r public.booking_payment_reviews;
begin
  perform public.require_role('admin');
  if not exists (select 1 from public.bookings where id = p_booking) then raise exception 'not_found'; end if;
  if not coalesce(p_on, false) then
    delete from public.booking_payment_reviews where booking_id = p_booking;
    return jsonb_build_object('booking_id', p_booking, 'reviewed', false);
  end if;
  insert into public.booking_payment_reviews (booking_id, reviewed_by, reviewed_at, note)
  values (p_booking, auth.uid(), now(), nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (booking_id) do update set reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at, note = excluded.note
  returning * into r;
  return jsonb_build_object('booking_id', p_booking, 'reviewed', true, 'reviewed_at', r.reviewed_at, 'note', r.note);
end $$;
revoke all on function public.set_payment_review(uuid, boolean, text) from public, anon;
grant execute on function public.set_payment_review(uuid, boolean, text) to authenticated;

-- ---------- 3. La revisión: qué entra en la liquidación, con sus pagos, y qué queda por fuera ----------
-- Entra (igual que en create_settlement): del proveedor, valor neto por liquidar (commission_status 'pending'), sin liquidación,
-- actividad en el rango y ya realizada (hasta hoy); con los filtros, de esa experiencia y marcada «Asistió».
create or replace function public.settlement_review(p_provider uuid, p_from date, p_to date, p_experience text default null, p_only_attended boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as
$$
declare today date := public.bogota_date(now()); exp text := nullif(btrim(coalesce(p_experience, '')), ''); only_att boolean := coalesce(p_only_attended, false);
  res jsonb;
begin
  perform public.require_role('admin');
  if exp is not null and exp not in ('parasail') then raise exception 'invalid_experience'; end if;
  if p_provider is null or p_from is null or p_to is null or p_to < p_from then raise exception 'invalid_data'; end if;

  with base as (
    select b.*,
      case
        when b.commission_status in ('in_settlement', 'paid') or b.settlement_id is not null then 'already_settled'
        when b.commission_status <> 'pending' then 'no_net'
        when b.date > today then 'future'
        when only_att and b.attendance_status <> 'attended' then
          case b.attendance_status when 'no_show' then 'no_show' when 'incident' then 'incident' else 'attendance_pending' end
        else 'in' end as bucket
      from public.bookings b
     where b.provider_id = p_provider and b.date between p_from and p_to
       -- Lo por liquidar (lo mismo que reclama create_settlement) y, para saber qué queda por fuera, las demás ventas vigentes.
       and (b.commission_status = 'pending' or b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))
       and (exp is null or b.experience_id = exp)),
  pays as (
    select p.booking_id,
      jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'status', p.status, 'amount_cop', p.amount_cop, 'method', p.method,
        'received_by', p.received_by, 'occurred_at', p.occurred_at, 'reference', p.reference, 'note', p.note,
        'reported_by_name', (select s.full_name from public.staff s where s.user_id = p.reported_by)) order by p.occurred_at) as list,
      coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by in ('provider', 'owner')), 0) as prov_cop,
      coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'owner'), 0) as owner_cop,
      count(*) filter (where p.status = 'pending_verification') as unverified_n
      from public.payments p
     where p.booking_id in (select id from base) and p.status in ('approved', 'pending_verification')
     group by p.booking_id),
  inside as (
    select b.id, b.date, b.experience_id, b.plan_name, b.holder_name, b.holder_phone, (b.adults + b.children) as pax, b.attendance_status,
      b.booking_status, b.fulfillment, (b.total_cop - b.discount_cop) as payable_cop, b.commission_cop,
      public.net_paid(b.id) as net_paid_cop,
      greatest(b.total_cop - b.discount_cop - public.net_paid(b.id), 0) as balance_cop,
      coalesce(py.prov_cop, 0) + public.provider_transfer_net(b.id) as provider_collected_cop,
      coalesce(py.owner_cop, 0) as owner_cop,
      (select coalesce(sum(case when t.to_booking_id = b.id then t.amount_cop else -t.amount_cop end), 0) from public.balance_transfers t
        where t.voided_at is null and (t.to_booking_id = b.id or t.from_booking_id = b.id))::int as transfer_net_cop,
      coalesce(py.unverified_n, 0) as unverified_n,
      coalesce(py.list, '[]'::jsonb) as payments,
      r.reviewed_at, r.note as review_note, (select s.full_name from public.staff s where s.user_id = r.reviewed_by) as reviewed_by_name,
      st.full_name as advisor_name
      from base b
      left join pays py on py.booking_id = b.id
      left join public.booking_payment_reviews r on r.booking_id = b.id
      left join public.staff st on st.user_id = b.advisor_id
     where b.bucket = 'in'),
  outside as (
    select b.bucket, b.id, b.date, b.experience_id, b.plan_name, b.holder_name, b.holder_phone, (b.adults + b.children) as pax, b.attendance_status
      from base b where b.bucket <> 'in')
  select jsonb_build_object(
    'provider_id', p_provider, 'provider_name', (select name from public.providers where id = p_provider),
    'from', p_from, 'to', p_to, 'experience_id', exp, 'only_attended', only_att,
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.date, x.holder_name) from inside x), '[]'::jsonb),
    'totals', (select jsonb_build_object(
        'n', count(*), 'pax', coalesce(sum(pax), 0), 'commission_cop', coalesce(sum(commission_cop), 0),
        'collected_cop', coalesce(sum(provider_collected_cop), 0),
        'net_cop', coalesce(sum(commission_cop), 0) - coalesce(sum(provider_collected_cop), 0),
        'reviewed_n', count(*) filter (where reviewed_at is not null), 'unverified_n', coalesce(sum(unverified_n), 0),
        'balance_cop', coalesce(sum(balance_cop), 0), 'with_balance_n', count(*) filter (where balance_cop > 0)) from inside),
    'left_out', coalesce((select jsonb_object_agg(bucket, n) from (select bucket, count(*) as n from outside group by bucket) c), '{}'::jsonb),
    -- Las que no entran por la asistencia (para marcarla) y las sin valor neto (para fijarlo), con nombre.
    'left_out_rows', coalesce((select jsonb_agg(to_jsonb(o) order by o.date, o.holder_name) from outside o
                               where o.bucket in ('attendance_pending', 'no_show', 'incident', 'no_net')), '[]'::jsonb),
    -- Con una experiencia elegida: lo por liquidar de ese proveedor en el rango que es de otras experiencias (no entra).
    'other_experiences_n', case when exp is null then 0 else (select count(*) from public.bookings b
        where b.provider_id = p_provider and b.date between p_from and p_to and b.experience_id <> exp
          and b.commission_status = 'pending' and b.settlement_id is null) end
  ) into res;
  return res;
end $$;
revoke all on function public.settlement_review(uuid, date, date, text, boolean) from public, anon;
grant execute on function public.settlement_review(uuid, date, date, text, boolean) to authenticated;

-- ---------- 4. Crear la liquidación con los filtros ----------
drop function if exists public.create_settlement(uuid, date, date, text);
create or replace function public.create_settlement(p_provider uuid, p_from date, p_to date, p_notes text default null,
  p_experience text default null, p_only_attended boolean default false) returns uuid
language plpgsql security definer set search_path = public as
$$
declare sid uuid; total bigint; n int; coll bigint; exp text := nullif(btrim(coalesce(p_experience, '')), ''); only_att boolean := coalesce(p_only_attended, false);
begin
  perform public.require_role('admin');
  if exp is not null and exp not in ('parasail') then raise exception 'invalid_experience'; end if;
  insert into public.provider_settlements (provider_id, period_from, period_to, commission_total_cop, notes, created_by, experience_id, only_attended)
  values (p_provider, p_from, p_to, 0, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid(), exp, only_att) returning provider_settlements.id into sid;
  -- Se reclaman las reservas y el total se calcula de lo REALMENTE reclamado (una segunda sesión concurrente reclama 0 y falla).
  with claimed as (
    update public.bookings set settlement_id = sid, commission_status = 'in_settlement'
     where provider_id = p_provider and commission_status = 'pending' and settlement_id is null
       and date between p_from and p_to and date <= public.bogota_date(now())
       and (exp is null or experience_id = exp)
       and (not only_att or attendance_status = 'attended')
     returning commission_cop)
  select coalesce(sum(commission_cop), 0), count(*) into total, n from claimed;
  if n = 0 then raise exception 'nothing_to_settle'; end if;
  -- Lo que el proveedor (o el dueño, el dueño del parasail) ya cobró a los clientes de estas reservas se descuenta, y también el dinero del
  -- proveedor que llegó por traslados: el neto es lo que realmente se le paga (o nos debe).
  select coalesce(sum(pay.amount_cop), 0) into coll
    from public.payments pay join public.bookings bk on bk.id = pay.booking_id
   where bk.settlement_id = sid and pay.status = 'approved' and pay.kind in ('online', 'manual') and pay.received_by in ('provider', 'owner');
  coll := coll + (select coalesce(sum(public.provider_transfer_net(bk.id)), 0) from public.bookings bk where bk.settlement_id = sid);
  update public.provider_settlements set commission_total_cop = total, collected_cop = coll where id = sid;
  return sid;
end $$;
revoke all on function public.create_settlement(uuid, date, date, text, text, boolean) from public, anon;
grant execute on function public.create_settlement(uuid, date, date, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
