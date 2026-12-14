-- Estado "expired": reserva que nunca se pagó y cuyo link de Bold ya venció (la marca una tarea diaria).
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings
  add constraint bookings_status_check
  check (status in ('pending_payment','paid','payment_failed','refunded','expired'));
