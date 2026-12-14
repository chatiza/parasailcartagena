-- ============================================================================================================
-- Eliminar reservas (solo administrador): canceladas, de prueba, etc.
--
-- Hasta ahora los pagos y las reservas no se borraban. Esta es la ÚNICA vía para hacerlo y es deliberada:
--  * solo el administrador, con motivo y escribiendo ELIMINAR;
--  * no toca reservas con comisión ya en una liquidación, ni de un mes con cierre aprobado (se omiten y se informa);
--  * borra la reserva, sus pagos, novedades y eventos de Bold; NO borra el historial de auditoría (que ya tiene los datos personales enmascarados);
--  * deja una constancia mínima SIN datos personales en `deleted_bookings` (qué fue, cuánto dinero tenía, quién y por qué).
-- ============================================================================================================

create table if not exists public.deleted_bookings (
  id uuid primary key,                 -- id que tenía la reserva
  deleted_at timestamptz not null default now(),
  deleted_by uuid not null,
  reason text not null,
  experience_id text,
  activity_date date,
  created_at_original timestamptz,
  booking_status text,
  online_status text,
  pax int,
  total_cop int,
  net_paid_cop int,
  had_money boolean not null default false,
  payments_n int not null default 0
);
alter table public.deleted_bookings enable row level security;
revoke all on public.deleted_bookings from anon, authenticated;
grant select on public.deleted_bookings to authenticated;
create policy deleted_bookings_admin_select on public.deleted_bookings for select to authenticated using (public.is_admin());
create trigger deleted_bookings_immutable before update or delete on public.deleted_bookings for each row execute function public.audit_log_immutable();
create trigger deleted_bookings_no_truncate before truncate on public.deleted_bookings for each statement execute function public.audit_log_immutable();

-- El borrado de pagos solo se permite dentro de admin_delete_bookings (que activa app.allow_delete y corre con los derechos
-- del propietario). Desde la API de usuarios (authenticated/anon/service_role) sigue prohibido.
create or replace function public.payments_guard() returns trigger language plpgsql set search_path = public as
$$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.allow_delete', true) = 'on' and current_user not in ('authenticated', 'anon', 'service_role', 'authenticator') then
      return old;
    end if;
    raise exception 'payments_immutable' using hint = 'Los pagos no se borran; corrige con un reembolso o ajuste.';
  end if;
  if old.status = 'approved' and (new.status is distinct from old.status or new.amount_cop is distinct from old.amount_cop
      or new.booking_id is distinct from old.booking_id or new.kind is distinct from old.kind
      or new.occurred_at is distinct from old.occurred_at or new.reference is distinct from old.reference
      or new.provider_txn_id is distinct from old.provider_txn_id or new.method is distinct from old.method) then
    raise exception 'payment_approved_immutable' using hint = 'Un pago aprobado no se edita.';
  end if;
  if old.status = 'pending_verification' and new.status in ('approved', 'rejected') and (new.verified_by is null and not public.is_system()) then
    raise exception 'payment_needs_verifier';
  end if;
  -- Un pago manual o reembolso dentro de un periodo cerrado exige corrección extraordinaria.
  if tg_op = 'UPDATE' and not public.is_system() and public.period_locked(public.bogota_date(old.occurred_at)) then
    raise exception 'period_closed';
  end if;
  return new;
end $$;

create or replace function public.admin_delete_bookings(p_ids uuid[], p_reason text, p_confirm text) returns json
language plpgsql security definer set search_path = public as
$$
declare
  b public.bookings; bid uuid; done uuid[] := '{}'; skipped jsonb := '[]'::jsonb;
  net int; pays int;
begin
  perform public.require_role('admin');
  if p_confirm is distinct from 'ELIMINAR' then raise exception 'confirmation_required'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'reason_required'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 or array_length(p_ids, 1) > 500 then raise exception 'invalid_data'; end if;
  perform set_config('app.allow_delete', 'on', true);
  perform public.set_reason('Eliminación: ' || btrim(p_reason));
  foreach bid in array p_ids loop
    begin
      select * into b from public.bookings where bookings.id = bid for update;
      if not found then raise exception 'not_found'; end if;
      if b.commission_status in ('in_settlement', 'paid') or b.settlement_id is not null then raise exception 'commission_locked'; end if;
      if public.period_locked(b.date) or exists (select 1 from public.month_closings c where c.period = date_trunc('month', b.date)::date and c.status = 'approved') then
        raise exception 'period_closed';
      end if;
      net := public.net_paid(bid);
      select count(*) into pays from public.payments where booking_id = bid;
      insert into public.deleted_bookings (id, deleted_by, reason, experience_id, activity_date, created_at_original, booking_status, online_status, pax, total_cop, net_paid_cop, had_money, payments_n)
      values (bid, auth.uid(), btrim(p_reason), b.experience_id, b.date, b.created_at, b.booking_status, b.status, b.adults + b.children, b.total_cop, net, net > 0, pays);
      delete from public.booking_changes where booking_id = bid;
      delete from public.payments where booking_id = bid;
      delete from public.booking_events where booking_id = bid;
      delete from public.bookings where bookings.id = bid;
      done := done || bid;
    exception when others then
      skipped := skipped || jsonb_build_object('id', bid, 'reason', sqlerrm);
    end;
  end loop;
  return json_build_object('deleted', to_json(done), 'skipped', skipped);
end $$;
revoke all on function public.admin_delete_bookings(uuid[], text, text) from public, anon;
grant execute on function public.admin_delete_bookings(uuid[], text, text) to authenticated, service_role;
