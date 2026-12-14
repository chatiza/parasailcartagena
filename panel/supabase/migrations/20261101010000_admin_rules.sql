-- ============================================================================================================
-- Dashboard administrativo · Parte 2: reglas en la base (estados, ledger automático, comisiones, auditoría, cierres).
-- Todo vive en triggers para que NINGUNA vía de escritura (webhook, cron, API del dashboard) pueda saltárselo.
-- ============================================================================================================

-- ---------- Cierres mensuales ----------
create table if not exists public.month_closings (
  id uuid primary key default gen_random_uuid(),
  period date not null check (period = date_trunc('month', period)::date), -- primer día del mes
  version int not null default 1,
  status text not null default 'approved' check (status in ('approved', 'superseded')),
  snapshot jsonb not null,           -- evidencia: totales y reservas incluidas al momento del cierre
  notes text,
  approved_by uuid not null,
  approved_at timestamptz not null default now(),
  unique (period, version)
);
create unique index if not exists month_closings_one_active on public.month_closings (period) where status = 'approved';

-- Corrección extraordinaria: el administrador la autoriza con motivo; dura 2 horas y deja rastro. El cierre original no se toca.
create table if not exists public.closing_overrides (
  id uuid primary key default gen_random_uuid(),
  period date not null check (period = date_trunc('month', period)::date),
  reason text not null check (length(btrim(reason)) >= 10),
  authorized_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours',
  closed_at timestamptz
);

create or replace function public.period_locked(p_date date) returns boolean
language sql stable security definer set search_path = public as
$$
  select p_date is not null
    and exists (select 1 from public.month_closings c where c.period = date_trunc('month', p_date)::date and c.status = 'approved')
    and not (public.is_admin() and exists (select 1 from public.closing_overrides o
                    where o.period = date_trunc('month', p_date)::date and o.closed_at is null and o.expires_at > now()))
$$;

create or replace function public.bogota_date(p timestamptz) returns date
language sql immutable as $$ select (p at time zone 'America/Bogota')::date $$;

-- ---------- Liquidaciones a proveedores ----------
create table if not exists public.provider_settlements (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id),
  period_from date not null,
  period_to date not null,
  status text not null default 'draft' check (status in ('draft', 'paid', 'void')),
  commission_total_cop int not null default 0,  -- suma de las comisiones congeladas de sus reservas
  adjustments_cop int not null default 0,       -- ajustes autorizados (+/-)
  total_cop int generated always as (commission_total_cop + adjustments_cop) stored,
  paid_at timestamptz,
  paid_by uuid,
  payment_method text,
  payment_reference text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint settlement_period check (period_to >= period_from)
);
create table if not exists public.settlement_adjustments (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.provider_settlements (id),
  amount_cop int not null check (amount_cop <> 0),
  reason text not null check (length(btrim(reason)) >= 5),
  approved_by uuid not null,
  created_at timestamptz not null default now()
);
alter table public.bookings add constraint bookings_settlement_fk foreign key (settlement_id) references public.provider_settlements (id);
create index if not exists bookings_settlement_idx on public.bookings (settlement_id) where settlement_id is not null;

-- ---------- Novedades ----------
create table if not exists public.booking_changes (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id),
  kind text not null check (kind in ('weather_reschedule', 'client_reschedule', 'provider_reschedule', 'client_cancel', 'provider_cancel',
                                     'no_show', 'experience_change', 'data_correction', 'admin_reschedule', 'other')),
  reason text not null check (length(btrim(reason)) >= 3),
  reported_by uuid not null,
  reported_role text not null,
  reported_at timestamptz not null default now(),
  original_date date,
  new_date date,
  new_experience_id text check (new_experience_id in ('parasail')),
  correction jsonb,                  -- solo datos no financieros: holder_name, holder_phone, holder_email, lodging, notes
  evidence text,
  approval_status text not null check (approval_status in ('pending', 'approved', 'rejected', 'not_required')),
  decided_by uuid,
  decided_at timestamptz,
  admin_comment text,
  applied_at timestamptz
);
create index if not exists booking_changes_booking_idx on public.booking_changes (booking_id, reported_at desc);
create index if not exists booking_changes_pending_idx on public.booking_changes (reported_at) where approval_status = 'pending';

-- ============================================================================================================
-- Triggers
-- ============================================================================================================

create or replace function public.touch_updated_at_generic() returns trigger language plpgsql as
$$ begin new.updated_at = now(); return new; end $$;
create trigger staff_touch before update on public.staff for each row execute function public.touch_updated_at_generic();
create trigger providers_touch before update on public.providers for each row execute function public.touch_updated_at_generic();
create trigger payments_touch before update on public.payments for each row execute function public.touch_updated_at_generic();

-- Comisión de una reserva según la regla vigente a la fecha de la actividad. Devuelve null si no hay regla.
create or replace function public.commission_for(p_provider uuid, p_experience text, p_date date, p_adults int, p_children int, p_net_sale int)
returns jsonb language plpgsql stable set search_path = public as
$$
declare r public.commission_rules; amount int;
begin
  select * into r from public.commission_rules x
   where x.active and x.provider_id = p_provider
     and (x.experience_id is null or x.experience_id = p_experience)
     and x.valid_from <= p_date and (x.valid_to is null or x.valid_to >= p_date)
   order by (x.experience_id is not null) desc, x.valid_from desc, x.created_at desc limit 1;
  if not found then return null; end if;
  -- bigint y tope: ninguna regla puede desbordar un entero (un pago de Bold nunca debe fallar por la comisión)
  amount := least(2000000000, case r.kind
    when 'percent_of_sale' then round(p_net_sale::numeric * r.percent_bp / 10000)
    when 'fixed_per_pax' then r.amount_cop::numeric * (p_adults + p_children)
    else r.amount_cop end)::int;   -- redondeo al peso, regla documentada
  return jsonb_build_object('rule_id', r.id, 'kind', r.kind, 'percent_bp', r.percent_bp, 'amount_cop', r.amount_cop,
                            'experience_id', r.experience_id, 'net_sale_cop', p_net_sale, 'commission_cop', amount, 'frozen_at', now());
end $$;

-- Las reglas de comisión son versiones: la tarifa, el tipo y el proveedor no se editan; se crea una regla nueva y se desactiva la anterior.
create or replace function public.commission_rules_guard() returns trigger language plpgsql as
$$
begin
  if new.provider_id is distinct from old.provider_id or new.experience_id is distinct from old.experience_id or new.kind is distinct from old.kind
     or new.percent_bp is distinct from old.percent_bp or new.amount_cop is distinct from old.amount_cop or new.valid_from is distinct from old.valid_from then
    raise exception 'commission_rule_immutable' using hint = 'Crea una regla nueva con su fecha de vigencia y desactiva la anterior.';
  end if;
  return new;
end $$;
create trigger commission_rules_guard_t before update on public.commission_rules for each row execute function public.commission_rules_guard();

-- Estados y comisión de la reserva (BEFORE INSERT/UPDATE).
create or replace function public.bookings_state_sync() returns trigger language plpgsql set search_path = public as
$$
declare c jsonb; active boolean; money_changed boolean;
begin
  if tg_op = 'UPDATE' then
    -- Cierre del pago en línea → estado comercial
    if new.status is distinct from old.status then
      if new.status = 'paid' and (new.booking_status = 'pending_confirmation'
         or (new.booking_status = 'cancelled' and coalesce(new.cancel_reason, '') like 'auto:%')) then
        new.booking_status := 'confirmed'; new.cancel_reason := null; new.cancelled_at := null;
      elsif new.status = 'refunded' and new.booking_status <> 'cancelled' then
        new.booking_status := 'cancelled'; new.cancel_reason := coalesce(new.cancel_reason, 'auto: reembolsada en Bold');
      elsif new.status = 'expired' and new.booking_status = 'pending_confirmation' then
        new.booking_status := 'cancelled'; new.cancel_reason := 'auto: link de pago vencido';
      end if;
    end if;
    -- Reprogramación: se conserva la fecha original y se cuenta el cambio
    if new.date is distinct from old.date then
      new.original_date := coalesce(old.original_date, old.date);
      new.reschedule_count := old.reschedule_count + 1;
      if new.booking_status in ('confirmed', 'reschedule_requested') then new.booking_status := 'rescheduled'; end if;
    end if;
    if new.booking_status = 'cancelled' and old.booking_status <> 'cancelled' then
      new.cancelled_at := now();
      new.cancel_reason := coalesce(nullif(btrim(new.cancel_reason), ''), 'sin motivo registrado');
    end if;
    money_changed := new.provider_id is distinct from old.provider_id or new.total_cop is distinct from old.total_cop
      or new.discount_cop is distinct from old.discount_cop or new.adults is distinct from old.adults
      or new.children is distinct from old.children or new.experience_id is distinct from old.experience_id; -- la fecha no recalcula: reprogramar no cambia la comisión
    if money_changed and old.commission_status in ('in_settlement', 'paid') then
      raise exception 'commission_locked' using hint = 'La comisión ya está en una liquidación; anula la liquidación o registra un ajuste.';
    end if;
  else
    money_changed := true;
    if new.booking_status = 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now()); end if;
  end if;

  -- Comisión: se congela al confirmarse con proveedor; se recalcula solo mientras esté pendiente y la reserva cambie.
  active := new.booking_status in ('confirmed', 'rescheduled', 'completed');
  if new.booking_status = 'cancelled' then
    if new.commission_status = 'pending' then new.commission_status := 'void'; end if;
  elsif new.provider_id is null then
    if new.commission_status in ('pending', 'void') then
      new.commission_status := 'none'; new.commission_cop := null; new.commission_rule := null;
    end if;
  elsif active and (new.commission_status in ('none', 'void')
        or (new.commission_status = 'pending' and money_changed and coalesce(new.commission_rule->>'kind', '') <> 'manual_override')) then
    begin
      c := public.commission_for(new.provider_id, new.experience_id, new.date, new.adults, new.children, new.total_cop - new.discount_cop);
    exception when others then
      raise warning 'comisión no calculada para %: %', new.id, sqlerrm;
      c := null;
      if new.commission_status in ('none', 'void') then new.commission_status := 'none'; end if;
    end;
    if c is null then
      -- Sin regla vigente: si ya había una comisión congelada del mismo proveedor se conserva (no se borra por un cambio de fecha).
      if tg_op = 'UPDATE' and new.commission_status = 'pending' and new.provider_id is not distinct from old.provider_id then
        null;
      else
        new.commission_status := 'none'; new.commission_cop := null; new.commission_rule := null;
      end if;
    else
      new.commission_status := 'pending'; new.commission_cop := (c->>'commission_cop')::int; new.commission_rule := c;
    end if;
  end if;
  return new;
end $$;
create trigger bookings_state_sync_t before insert or update on public.bookings for each row execute function public.bookings_state_sync();

-- Un solo registro del ledger por cada cambio del cobro en línea (así el webhook/cron/checkout actuales no se modifican).
create or replace function public.bookings_ledger() returns trigger language plpgsql security definer set search_path = public as
$$
declare remaining int;
begin
  if tg_op = 'INSERT' then
    insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, source)
    values (new.id, 'online', 'initiated', new.amount_due_cop, 'bold', new.created_at, 'system') on conflict do nothing;
  elsif new.status is distinct from old.status then
    if new.status = 'paid' then
      update public.payments set status = 'approved', provider_txn_id = coalesce(new.bold_payment_id, provider_txn_id),
        occurred_at = coalesce(new.paid_at, now()), amount_cop = new.amount_due_cop, verification_result = 'webhook_bold_firmado', error = null
       where booking_id = new.id and kind = 'online';
      if not found then
        insert into public.payments (booking_id, kind, status, amount_cop, method, provider_txn_id, occurred_at, verification_result, source)
        values (new.id, 'online', 'approved', new.amount_due_cop, 'bold', new.bold_payment_id, coalesce(new.paid_at, now()), 'webhook_bold_firmado', 'system');
      end if;
    elsif new.status = 'payment_failed' then
      update public.payments set status = 'rejected', provider_txn_id = coalesce(new.bold_payment_id, provider_txn_id), error = 'Pago rechazado por Bold'
       where booking_id = new.id and kind = 'online' and status in ('initiated', 'expired');
    elsif new.status = 'expired' then
      update public.payments set status = 'expired' where booking_id = new.id and kind = 'online' and status = 'initiated';
    elsif new.status = 'refunded' then
      -- Si el administrador ya registró reembolsos, solo se anota el resto: el neto nunca queda negativo.
      remaining := public.net_paid(new.id);
      if remaining > 0 then
        insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, verification_result, source, note)
        values (new.id, 'refund', 'approved', least(new.amount_due_cop, remaining), 'bold', now(), 'webhook_bold_firmado', 'system', 'Anulación aprobada en Bold')
        on conflict do nothing;
      end if;
    end if;
  end if;
  return null;
end $$;
create trigger bookings_ledger_t after insert or update of status on public.bookings for each row execute function public.bookings_ledger();

-- El ledger no se reescribe.
create or replace function public.payments_guard() returns trigger language plpgsql set search_path = public as
$$
begin
  if tg_op = 'DELETE' then raise exception 'payments_immutable' using hint = 'Los pagos no se borran; corrige con un reembolso o ajuste.'; end if;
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
create trigger payments_guard_t before update or delete on public.payments for each row execute function public.payments_guard();

-- Altas en el ledger: un reembolso nunca supera lo recibido y nadie (salvo el sistema) escribe en un mes cerrado.
create or replace function public.payments_insert_guard() returns trigger language plpgsql set search_path = public as
$$
begin
  if new.kind = 'refund' and new.status = 'approved' and new.amount_cop > public.net_paid(new.booking_id) then
    raise exception 'refund_exceeds_paid';
  end if;
  if not public.is_system() and public.period_locked(public.bogota_date(new.occurred_at)) then
    raise exception 'period_closed' using hint = 'El mes está cerrado. El administrador debe autorizar una corrección extraordinaria.';
  end if;
  return new;
end $$;
create trigger payments_insert_guard_t before insert on public.payments for each row execute function public.payments_insert_guard();

-- Cierre del periodo: bloquea cambios ordinarios a reservas cuya fecha de actividad cae en un mes cerrado.
create or replace function public.bookings_period_guard() returns trigger language plpgsql set search_path = public as
$$
begin
  if public.is_system() then return new; end if;
  if tg_op = 'INSERT' then
    if public.period_locked(new.date) then raise exception 'period_closed'; end if;
    return new;
  end if;
  if (new.date is distinct from old.date or new.experience_id is distinct from old.experience_id or new.adults is distinct from old.adults
      or new.children is distinct from old.children or new.total_cop is distinct from old.total_cop
      or new.discount_cop is distinct from old.discount_cop or new.booking_status is distinct from old.booking_status
      or new.attendance_status is distinct from old.attendance_status or new.provider_id is distinct from old.provider_id
      or new.commission_cop is distinct from old.commission_cop or new.commission_rule is distinct from old.commission_rule)
     and (public.period_locked(old.date) or public.period_locked(new.date)) then
    raise exception 'period_closed' using hint = 'El mes está cerrado. El administrador debe autorizar una corrección extraordinaria.';
  end if;
  return new;
end $$;
create trigger bookings_period_guard_t before insert or update on public.bookings for each row execute function public.bookings_period_guard();

-- ---------- Auditoría automática ----------
create or replace function public.audit_row() returns trigger language plpgsql security definer set search_path = public as
$$
declare
  o jsonb := '{}'; n jsonb := '{}'; k text; jo jsonb; jn jsonb; rec text;
  noise text[] := array['updated_at', 'attribution', 'client_hash', 'abandoned_notified_at'];
  pii text[] := array['holder_name', 'holder_email', 'holder_phone', 'lodging', 'correction', 'notes', 'note', 'reference', 'evidence'];
begin
  if tg_op = 'INSERT' then jn := to_jsonb(new); jo := null;
  elsif tg_op = 'DELETE' then jo := to_jsonb(old); jn := null;
  else jo := to_jsonb(old); jn := to_jsonb(new); end if;

  if tg_op = 'UPDATE' then
    for k in select key from jsonb_each(jn) loop
      if k = any(noise) then continue; end if;
      if jn->k is distinct from jo->k then o := o || jsonb_build_object(k, jo->k); n := n || jsonb_build_object(k, jn->k); end if;
    end loop;
    if n = '{}'::jsonb then return null; end if; -- solo cambió ruido técnico
  else
    o := coalesce(jo, '{}'); n := coalesce(jn, '{}');
    for k in select unnest(noise) loop o := o - k; n := n - k; end loop;
  end if;
  -- Datos personales y texto libre de notas/comprobantes: se registra que cambiaron, no su valor. (Los motivos sí se conservan: son la trazabilidad.)
  for k in select unnest(pii) loop
    if o ? k then o := o || jsonb_build_object(k, '[dato personal]'); end if;
    if n ? k then n := n || jsonb_build_object(k, '[dato personal]'); end if;
  end loop;
  rec := coalesce(coalesce(jn, jo)->>'id', coalesce(jn, jo)->>'user_id');
  insert into public.audit_log (actor_id, actor_role, action, table_name, record_id, old_values, new_values, reason)
  values (auth.uid(), coalesce(public.app_role(), case when public.is_system() then 'system' else 'desconocido' end), lower(tg_op), tg_table_name,
          rec, nullif(o, '{}'::jsonb), nullif(n, '{}'::jsonb), nullif(current_setting('app.reason', true), ''));
  return null;
end $$;

create trigger audit_bookings after insert or update or delete on public.bookings for each row execute function public.audit_row();
create trigger audit_payments after insert or update or delete on public.payments for each row execute function public.audit_row();
create trigger audit_commission_rules after insert or update or delete on public.commission_rules for each row execute function public.audit_row();
create trigger audit_providers after insert or update or delete on public.providers for each row execute function public.audit_row();
create trigger audit_staff after insert or update or delete on public.staff for each row execute function public.audit_row();
create trigger audit_settlements after insert or update or delete on public.provider_settlements for each row execute function public.audit_row();
create trigger audit_settlement_adjustments after insert or update or delete on public.settlement_adjustments for each row execute function public.audit_row();
create trigger audit_changes after insert or update or delete on public.booking_changes for each row execute function public.audit_row();
create trigger audit_closings after insert or update or delete on public.month_closings for each row execute function public.audit_row();
create trigger audit_overrides after insert or update or delete on public.closing_overrides for each row execute function public.audit_row();

create or replace function public.audit_log_immutable() returns trigger language plpgsql as
$$ begin raise exception 'audit_log_immutable'; end $$;
create trigger audit_log_no_change before update or delete on public.audit_log for each row execute function public.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log for each statement execute function public.audit_log_immutable();
create trigger payments_no_truncate before truncate on public.payments for each statement execute function public.audit_log_immutable();
create trigger month_closings_no_truncate before truncate on public.month_closings for each statement execute function public.audit_log_immutable();
create trigger settlements_no_truncate before truncate on public.provider_settlements for each statement execute function public.audit_log_immutable();
-- Ni siquiera la llave de servicio borra el ledger, los cierres ni la auditoría (el código vivo nunca lo hace).
revoke delete, truncate on public.payments, public.month_closings, public.audit_log from service_role;
create trigger month_closings_no_delete before delete on public.month_closings for each row execute function public.audit_log_immutable();

-- ============================================================================================================
-- RLS: el administrador lee/escribe lo que le corresponde; asesores y proveedores NO tienen acceso directo a tablas.
-- (service_role ignora RLS: lo usan solo el webhook y el cron.)
-- ============================================================================================================
alter table public.providers enable row level security;
alter table public.staff enable row level security;
alter table public.commission_rules enable row level security;
alter table public.payments enable row level security;
alter table public.audit_log enable row level security;
alter table public.integration_log enable row level security;
alter table public.month_closings enable row level security;
alter table public.closing_overrides enable row level security;
alter table public.provider_settlements enable row level security;
alter table public.settlement_adjustments enable row level security;
alter table public.booking_changes enable row level security;

revoke all on public.bookings, public.booking_events, public.providers, public.staff, public.commission_rules, public.payments, public.audit_log,
  public.integration_log, public.month_closings, public.closing_overrides, public.provider_settlements, public.settlement_adjustments,
  public.booking_changes from anon, authenticated;

-- Lectura para administradores
grant select on public.bookings, public.providers, public.staff, public.commission_rules, public.payments, public.audit_log,
  public.integration_log, public.month_closings, public.closing_overrides, public.provider_settlements, public.settlement_adjustments,
  public.booking_changes to authenticated;
create policy bookings_admin_select on public.bookings for select to authenticated using (public.is_admin());
create policy providers_admin_select on public.providers for select to authenticated using (public.is_admin());
create policy staff_select on public.staff for select to authenticated using (public.is_admin() or user_id = auth.uid());
create policy rules_admin_select on public.commission_rules for select to authenticated using (public.is_admin());
create policy payments_admin_select on public.payments for select to authenticated using (public.is_admin());
create policy audit_admin_select on public.audit_log for select to authenticated using (public.is_admin());
create policy integration_admin_select on public.integration_log for select to authenticated using (public.is_admin());
create policy closings_admin_select on public.month_closings for select to authenticated using (public.is_admin());
create policy overrides_admin_select on public.closing_overrides for select to authenticated using (public.is_admin());
create policy settlements_admin_select on public.provider_settlements for select to authenticated using (public.is_admin());
create policy adjustments_admin_select on public.settlement_adjustments for select to authenticated using (public.is_admin());
create policy changes_admin_select on public.booking_changes for select to authenticated using (public.is_admin());

-- Escritura directa (solo administrador). Las reservas y los pagos se escriben únicamente con las funciones de la Parte 3.
grant insert, update on public.providers, public.commission_rules to authenticated;
grant update on public.staff to authenticated;
create policy providers_admin_write on public.providers for insert to authenticated with check (public.is_admin());
create policy providers_admin_update on public.providers for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy rules_admin_write on public.commission_rules for insert to authenticated with check (public.is_admin());
create policy rules_admin_update on public.commission_rules for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy staff_admin_update on public.staff for update to authenticated using (public.is_admin()) with check (public.is_admin());
-- integration_log: el administrador marca como resuelto
grant update (resolved_at, resolved_by) on public.integration_log to authenticated;
create policy integration_admin_resolve on public.integration_log for update to authenticated using (public.is_admin()) with check (public.is_admin());
