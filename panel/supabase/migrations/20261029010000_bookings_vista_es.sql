-- Vista en español para leer las reservas en Supabase (Table Editor → "reservas") y para consultas.
-- La tabla `bookings` conserva sus columnas en inglés porque el código de pagos las usa por nombre.
--
-- Seguridad: la vista usa security_invoker (respeta el RLS de quien consulta) y se retira el acceso a anon y
-- authenticated; solo el servidor (service_role) y el panel de Supabase la leen. Sin esto una vista saltaría el RLS.
create or replace view public.reservas
with (security_invoker = true) as
select
  case status
    when 'paid' then 'Cupo reservado'
    when 'pending_payment' then 'Pendiente de pago'
    when 'payment_failed' then 'Pago rechazado'
    when 'expired' then 'Vencida'
    when 'refunded' then 'Reembolsada'
    else status
  end as estado,
  date as fecha_actividad,
  case experience_id
    when 'parasail' then 'Parasail'
    else experience_id
  end as experiencia,
  case slot_id
    when 'morning' then 'Mañana'
    when 'afternoon' then 'Tarde'
    when 'sunset' then 'Atardecer'
    when 'night' then 'Noche'
    else slot_id
  end as horario,
  holder_name as cliente,
  holder_phone as whatsapp,
  holder_email as correo,
  lodging as alojamiento_recogida,
  adults as adultos,
  children as ninos,
  total_cop as total,
  amount_due_cop as anticipo_en_linea,
  greatest(total_cop - amount_due_cop, 0) as saldo_del_contrato,
  case when status = 'paid' then amount_due_cop else 0 end as pagado_en_linea,
  (created_at at time zone 'America/Bogota') as creada_el,
  (paid_at at time zone 'America/Bogota') as pagada_el,
  bold_payment_id as id_pago_bold,
  id as id_reserva
from public.bookings;

revoke all on public.reservas from anon, authenticated;
grant select on public.reservas to service_role;

comment on view public.reservas is 'Reservas en español (solo lectura). Fuente: tabla bookings. El control del cobro del saldo se lleva en la hoja de Google.';

-- Descripciones en español de la tabla y sus columnas (se ven en el panel de Supabase).
comment on table public.bookings is 'Reservas con pago en línea (Bold). Columnas en inglés porque las usa el código; para leerlas en español use la vista "reservas".';
comment on column public.bookings.status is 'Estado: pending_payment = pendiente de pago, paid = cupo reservado, payment_failed = pago rechazado, expired = vencida, refunded = reembolsada';
comment on column public.bookings.experience_id is 'Experiencia: parasail (Marine Parasail)';
comment on column public.bookings.date is 'Fecha de la actividad';
comment on column public.bookings.slot_id is 'Horario: morning = mañana, afternoon = tarde, sunset = atardecer, night = noche';
comment on column public.bookings.duration_id is 'Duración elegida (código interno)';
comment on column public.bookings.adults is 'Número de adultos';
comment on column public.bookings.children is 'Número de niños';
comment on column public.bookings.total_cop is 'Total de la reserva en pesos (COP)';
comment on column public.bookings.amount_due_cop is 'Monto que se cobra en línea (el anticipo, 20 % por defecto) en pesos';
comment on column public.bookings.lang is 'Idioma del cliente (es / en)';
comment on column public.bookings.holder_name is 'Nombre del titular de la reserva';
comment on column public.bookings.holder_email is 'Correo del titular';
comment on column public.bookings.holder_phone is 'WhatsApp del titular, con indicativo';
comment on column public.bookings.lodging is 'Alojamiento o lugar de recogida';
comment on column public.bookings.bold_link_id is 'Identificador del link de pago en Bold';
comment on column public.bookings.bold_payment_url is 'URL del checkout de Bold';
comment on column public.bookings.bold_payment_id is 'Identificador del pago en Bold (llega con el webhook)';
comment on column public.bookings.paid_at is 'Fecha y hora en que se aprobó el pago';
comment on column public.bookings.created_at is 'Fecha y hora de creación de la reserva';
comment on column public.bookings.updated_at is 'Última modificación';
