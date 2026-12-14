-- Vista "reservas" con encabezados en español, con mayúscula inicial y ordenados por importancia.
-- Reemplaza la versión de 20261029010000 (una vista no puede renombrar sus columnas: se vuelve a crear).
-- Seguridad: security_invoker y sin acceso para anon/authenticated (una vista normal saltaría el RLS).
drop view if exists public.reservas;

create view public.reservas
with (security_invoker = true) as
select
  case b.status
    when 'paid' then 'Cupo reservado'
    when 'pending_payment' then 'Pendiente de pago'
    when 'payment_failed' then 'Pago rechazado'
    when 'expired' then 'Vencida'
    when 'refunded' then 'Reembolsada'
    else b.status
  end as "Estado",
  b.date as "Fecha de la actividad",
  case b.experience_id
    when 'parasail' then 'Parasail'
    else b.experience_id
  end as "Experiencia",
  case b.slot_id
    when 'morning' then 'Mañana'
    when 'afternoon' then 'Tarde'
    when 'sunset' then 'Atardecer'
    when 'night' then 'Noche'
    else b.slot_id
  end as "Horario",
  b.holder_name as "Cliente",
  b.holder_phone as "WhatsApp",
  (b.adults::text || case when b.adults = 1 then ' adulto' else ' adultos' end
    || case when b.children > 0
         then ' · ' || b.children::text || case when b.children = 1 then ' niño' else ' niños' end
         else '' end) as "Personas",
  b.total_cop as "Total",
  b.amount_due_cop as "Anticipo en línea",
  case when b.status = 'paid' then b.amount_due_cop else 0 end as "Pagado en línea",
  greatest(b.total_cop - b.amount_due_cop, 0) as "Saldo del contrato",
  b.holder_email as "Correo",
  b.lodging as "Alojamiento / recogida",
  (b.created_at at time zone 'America/Bogota') as "Creada el",
  (b.paid_at at time zone 'America/Bogota') as "Pagada el",
  b.bold_payment_id as "ID de pago (Bold)",
  b.id as "ID de reserva"
from public.bookings b
order by b.created_at desc;

revoke all on public.reservas from anon, authenticated;
grant select on public.reservas to service_role;
comment on view public.reservas is 'Reservas en español, ordenadas de la más reciente a la más antigua (solo lectura). El cobro del saldo se controla en la hoja de Google.';
