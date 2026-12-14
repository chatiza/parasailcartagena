-- Reservas con pago en línea (Bold). Solo el servidor (service_role) accede: RLS activo y sin políticas.
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status text not null default 'pending_payment' check (status in ('pending_payment','paid','payment_failed','refunded')),
  experience_id text not null,
  date date not null,
  slot_id text not null,
  duration_id text not null,
  adults int not null check (adults >= 1),
  children int not null default 0 check (children >= 0),
  total_cop int not null check (total_cop > 0),
  amount_due_cop int not null check (amount_due_cop > 0),
  lang text not null default 'es',
  holder_name text not null,
  holder_email text not null,
  holder_phone text not null,
  lodging text not null,
  bold_link_id text,
  bold_payment_url text,
  bold_payment_id text,
  paid_at timestamptz
);
create index if not exists bookings_date_idx on public.bookings (date, experience_id) where status = 'paid';

create table if not exists public.booking_events (
  event_id text primary key, -- id del evento de Bold: garantiza idempotencia
  booking_id uuid references public.bookings (id),
  type text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists bookings_touch on public.bookings;
create trigger bookings_touch before update on public.bookings for each row execute function public.touch_updated_at();

alter table public.bookings enable row level security;
alter table public.booking_events enable row level security;
