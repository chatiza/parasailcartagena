-- Huella anónima del visitante (SHA-256 de la IP con sal) para limitar abusos del botón de pago.
-- No se guarda la IP real. Nullable: las reservas anteriores quedan sin huella.
alter table public.bookings add column if not exists client_hash text;
create index if not exists bookings_client_hash_idx on public.bookings (client_hash, created_at desc);
comment on column public.bookings.client_hash is 'Huella anónima del visitante (SHA-256 de la IP con sal) para limitar intentos por IP';
