-- Marca cuándo se avisó (WhatsApp, plantillas de Superchat) de una reserva que quedó sin pagar,
-- para avisar una sola vez aunque la tarea corra cada 5 minutos.
alter table public.bookings add column if not exists abandoned_notified_at timestamptz;
comment on column public.bookings.abandoned_notified_at is 'Cuándo se avisó por WhatsApp (cliente y asesor) que la reserva quedó sin pagar';
