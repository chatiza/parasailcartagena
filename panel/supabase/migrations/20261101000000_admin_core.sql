-- ============================================================================================================
-- Dashboard administrativo · Parte 1: núcleo de datos (roles, proveedores, ledger de pagos, auditoría).
--
-- SOLO AGREGA: no renombra ni elimina nada que use el código vivo (checkout, webhook, cron, hoja de Google).
-- `bookings.status` sigue siendo el estado del cobro en línea; el estado de reserva, la asistencia y el estado de pago
-- que ve el administrador se manejan por separado (ver docs/dashboard/).
-- Importes: pesos colombianos enteros (sin centavos) → integer/bigint, nunca coma flotante.
-- ============================================================================================================

-- ---------- Ayudantes de identidad (los usan las políticas RLS y las funciones) ----------
create table if not exists public.providers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) >= 2),
  contact_name text,
  phone text,
  email text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('admin', 'advisor', 'provider')),
  full_name text not null check (length(btrim(full_name)) >= 2),
  provider_id uuid references public.providers (id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_provider_role check ((role = 'provider') = (provider_id is not null))
);

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.staff where user_id = auth.uid() and active $$;

create or replace function public.app_provider_id() returns uuid
language sql stable security definer set search_path = public as
$$ select provider_id from public.staff where user_id = auth.uid() and active $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select role = 'admin' from public.staff where user_id = auth.uid() and active), false) $$;

-- Llamadas del servidor con la llave service_role (webhook de Bold, cron) o conexión directa: sin usuario ni rol de API.
create or replace function public.is_system() returns boolean
language sql stable as
$$ select coalesce(auth.role(), '') = 'service_role'
      or (auth.uid() is null and auth.role() is null and session_user not in ('authenticator', 'anon', 'authenticated', 'supabase_auth_admin')) $$;

revoke all on function public.app_role(), public.app_provider_id(), public.is_admin(), public.is_system() from public, anon;
grant execute on function public.app_role(), public.app_provider_id(), public.is_admin(), public.is_system() to authenticated, service_role;

-- ---------- Reglas de comisión por proveedor ----------
create table if not exists public.commission_rules (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id),
  experience_id text check (experience_id in ('parasail')), -- null = todas las experiencias
  kind text not null check (kind in ('percent_of_sale', 'fixed_per_pax', 'fixed_per_booking')),
  percent_bp int check (percent_bp between 0 and 10000),   -- puntos básicos: 1000 = 10 %
  amount_cop int check (amount_cop >= 0),
  valid_from date not null default current_date,
  valid_to date,
  active boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint commission_rule_value check (
    (kind = 'percent_of_sale' and percent_bp is not null and amount_cop is null)
    or (kind in ('fixed_per_pax', 'fixed_per_booking') and amount_cop is not null and percent_bp is null)
  ),
  constraint commission_rule_dates check (valid_to is null or valid_to >= valid_from)
);
comment on column public.commission_rules.kind is 'percent_of_sale = % sobre la venta neta; fixed_per_pax = valor por pasajero (con experience_id = tarifa acordada por experiencia); fixed_per_booking = valor por reserva';
create index if not exists commission_rules_lookup on public.commission_rules (provider_id, active, valid_from desc);

-- ---------- Ampliación de bookings (todo con valor por defecto: el código vivo no cambia) ----------
alter table public.bookings
  add column if not exists provider_id uuid references public.providers (id),
  add column if not exists advisor_id uuid references public.staff (user_id),
  add column if not exists booking_status text not null default 'pending_confirmation'
    check (booking_status in ('pending_confirmation', 'confirmed', 'reschedule_requested', 'rescheduled', 'cancelled', 'completed')),
  add column if not exists attendance_status text not null default 'pending'
    check (attendance_status in ('pending', 'attended', 'no_show', 'incident')),
  add column if not exists discount_cop int not null default 0 check (discount_cop >= 0),
  add column if not exists original_date date,
  add column if not exists reschedule_count int not null default 0,
  add column if not exists cancel_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists notes text,
  add column if not exists source text not null default 'web' check (source in ('web', 'manual', 'import')),
  add column if not exists commission_cop int check (commission_cop >= 0),
  add column if not exists commission_rule jsonb,
  add column if not exists commission_status text not null default 'none'
    check (commission_status in ('none', 'pending', 'in_settlement', 'paid', 'void')),
  add column if not exists settlement_id uuid,
  add constraint bookings_discount_le_total check (discount_cop <= total_cop);

comment on column public.bookings.booking_status is 'Estado comercial de la reserva (separado del cobro y de la asistencia)';
comment on column public.bookings.attendance_status is 'Asistencia del cliente; nunca cambia el estado financiero';
comment on column public.bookings.commission_rule is 'Regla comercial aplicada al calcular la comisión (copia histórica: un cambio de tarifa no altera liquidaciones antiguas)';
create index if not exists bookings_date_status_idx on public.bookings (date, booking_status);
create index if not exists bookings_created_idx on public.bookings (created_at desc);
create index if not exists bookings_provider_idx on public.bookings (provider_id, date) where provider_id is not null;

-- ---------- Ledger de pagos ----------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id),
  kind text not null check (kind in ('online', 'manual', 'refund')),
  status text not null check (status in ('initiated', 'approved', 'rejected', 'pending_verification', 'expired')),
  amount_cop int not null check (amount_cop > 0),
  method text,                       -- bold, efectivo, transferencia, nequi, datáfono, otro
  provider_txn_id text,              -- id de la transacción en Bold
  reference text,                    -- comprobante / referencia que dio quien reportó
  occurred_at timestamptz not null default now(),
  reported_by uuid,                  -- quién lo reportó (null = el sistema)
  verified_by uuid,                  -- quién lo verificó
  verified_at timestamptz,
  verification_result text,          -- webhook_bold_firmado | manual_aprobado | manual_rechazado | monto_distinto …
  error text,
  note text,
  source text not null default 'system' check (source in ('system', 'staff', 'sheet_import', 'webhook')),
  source_key text unique,            -- idempotencia de importaciones / eventos (p. ej. sheet:<id>:saldo, bold:<evento>)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists payments_one_online on public.payments (booking_id) where kind = 'online';
create unique index if not exists payments_one_system_refund on public.payments (booking_id) where kind = 'refund' and source = 'system';
create index if not exists payments_booking_idx on public.payments (booking_id);
create index if not exists payments_occurred_idx on public.payments (occurred_at desc);
create index if not exists payments_status_idx on public.payments (status) where status = 'pending_verification';
comment on table public.payments is 'Ledger de pagos. El saldo de cada reserva sale de aquí. Las filas aprobadas no se editan ni se borran: un error se corrige con un reembolso o ajuste.';

-- ---------- Auditoría (solo se inserta; nadie edita ni borra) ----------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_role text not null,
  action text not null,              -- insert | update | delete | rpc
  table_name text not null,
  record_id text,
  old_values jsonb,
  new_values jsonb,
  reason text,
  approval_status text,
  approved_by uuid
);
create index if not exists audit_log_record_idx on public.audit_log (table_name, record_id, at desc);
create index if not exists audit_log_at_idx on public.audit_log (at desc);

-- ---------- Bitácora de integraciones (Sheets, Bold, importaciones…) ----------
create table if not exists public.integration_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null,              -- sheets | bold | import | email | whatsapp
  level text not null default 'error' check (level in ('info', 'warning', 'error')),
  message text not null,
  booking_id uuid,
  detail jsonb,
  resolved_at timestamptz,
  resolved_by uuid
);
create index if not exists integration_log_open_idx on public.integration_log (at desc) where resolved_at is null;

-- ---------- Retroalimentación de datos existentes (única vez; sin triggers todavía) ----------
update public.bookings set
  booking_status = case status when 'paid' then 'confirmed' when 'refunded' then 'cancelled' when 'expired' then 'cancelled' else 'pending_confirmation' end,
  cancel_reason = case status when 'refunded' then 'auto: reembolsada en Bold' when 'expired' then 'auto: link de pago vencido' else cancel_reason end,
  cancelled_at = case when status in ('refunded', 'expired') then updated_at end
where booking_status = 'pending_confirmation' and status in ('paid', 'refunded', 'expired');

insert into public.payments (booking_id, kind, status, amount_cop, method, provider_txn_id, occurred_at, verification_result, source)
select b.id, 'online',
  case b.status when 'paid' then 'approved' when 'refunded' then 'approved' when 'payment_failed' then 'rejected' when 'expired' then 'expired' else 'initiated' end,
  b.amount_due_cop, 'bold', b.bold_payment_id,
  coalesce(b.paid_at, b.created_at),
  case when b.status in ('paid', 'refunded') then 'webhook_bold_firmado' end, 'system'
from public.bookings b
on conflict do nothing;

insert into public.payments (booking_id, kind, status, amount_cop, method, occurred_at, verification_result, source, note)
select b.id, 'refund', 'approved', b.amount_due_cop, 'bold', b.updated_at, 'webhook_bold_firmado', 'system', 'Anulación aprobada en Bold (migración)'
from public.bookings b where b.status = 'refunded'
on conflict do nothing;
