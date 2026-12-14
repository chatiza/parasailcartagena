-- Origen de cada reserva (anuncio, campaña, UTM) para medir qué anuncios venden.
-- `attribution` también guarda ip y user-agent del visitante, solo para enviar la compra a Meta (API de Conversiones).
alter table public.bookings add column if not exists attribution jsonb;
comment on column public.bookings.attribution is 'UTM, fbclid/gclid, fbp/fbc, ga_client_id, ip y user-agent del visitante al reservar';

-- Vista "reservas": mismas columnas de antes + origen del anuncio al final.
drop view if exists public.ventas_por_anuncio;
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
  b.id as "ID de reserva",
  coalesce(b.attribution->>'utm_source', case when b.attribution->>'fbclid' is not null then 'facebook'
    when b.attribution->>'gclid' is not null then 'google' else 'directo' end) as "Fuente",
  b.attribution->>'utm_medium' as "Medio",
  b.attribution->>'utm_campaign' as "Campaña",
  b.attribution->>'utm_content' as "Anuncio",
  b.attribution->>'utm_term' as "Conjunto de anuncios"
from public.bookings b
order by b.created_at desc;

revoke all on public.reservas from anon, authenticated;
grant select on public.reservas to service_role;
comment on view public.reservas is 'Reservas en español, de la más reciente a la más antigua (solo lectura). El cobro del saldo se controla en la hoja de Google.';

-- Ventas por anuncio: cuántas reservas se crearon, cuántas se pagaron y cuánto vale lo vendido.
create view public.ventas_por_anuncio
with (security_invoker = true) as
select
  "Fuente", "Campaña", "Anuncio",
  count(*) as "Reservas creadas",
  count(*) filter (where "Estado" in ('Cupo reservado', 'Reembolsada')) as "Pagadas",
  coalesce(sum("Total") filter (where "Estado" = 'Cupo reservado'), 0) as "Venta total",
  coalesce(sum("Pagado en línea"), 0) as "Anticipos cobrados"
from public.reservas
group by "Fuente", "Campaña", "Anuncio"
order by "Venta total" desc;

revoke all on public.ventas_por_anuncio from anon, authenticated;
grant select on public.ventas_por_anuncio to service_role;
