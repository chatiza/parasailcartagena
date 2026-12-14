-- ============================================================================================================
-- Venta rápida SIN ABONO (el cliente le paga al guía el día de la experiencia): mensajes propios.
--
-- Antes una venta sin abono le mandaba al cliente la confirmación de venta pagada («Pagaste hoy $0…»). Ahora:
--   1. Al registrarla → plantilla `reserva_pago_en_sitio` al cliente (paga con el guía, confirma tu asistencia) y al equipo el aviso de
--      pago pendiente («Venta rápida sin abono · paga al guía»), no el de venta pagada.
--   2. El día anterior (desde las 6 p. m.) → plantilla `recordatorio_reserva_manana`, solo a las reservas que siguen sin ningún pago.
--   3. Cuando se concreta (un pago aprobado deja el saldo en $0) → plantilla `pago_recibido` al cliente y «venta pagada» al equipo: la venta
--      queda cerrada. Vale para cualquier reserva que se termine de pagar con un pago registrado (no solo las sin abono).
--
-- Cada mensaje sale una sola vez por reserva (marcas en `bookings`). Los ID de las tres plantillas se escriben en Comunicación → WhatsApp →
-- Plantillas (o en Vercel); mientras estén vacíos, ese mensaje no sale (una venta sin abono ya no recibe «Pagaste hoy $0»).
--
--   claim_payment_received(p_payment)            el servidor, al aprobarse un pago: ¿cerró la venta? (y la marca)
--   claim_day_before_reminders(p_date, p_limit)   el servidor, en la tarea de cada 5 min: las de mañana sin ningún pago (y las marca)
--
-- SOLO AGREGA (columnas y funciones). Es idempotente.
-- ============================================================================================================

/* ---------------------------------------------- Plantillas (panel) ---------------------------------------------- */

alter table public.whatsapp_template_settings add column if not exists onsite_customer_template_id text not null default '';
alter table public.whatsapp_template_settings add column if not exists payment_received_template_id text not null default '';
alter table public.whatsapp_template_settings add column if not exists day_before_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_onsite_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_onsite_ok check (
  onsite_customer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and payment_received_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and day_before_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

/* ---------------------------------------------- Una sola vez por reserva ---------------------------------------------- */

alter table public.bookings add column if not exists payment_received_notified_at timestamptz;
alter table public.bookings add column if not exists day_before_reminded_at timestamptz;
comment on column public.bookings.payment_received_notified_at is 'Cuándo se le avisó al cliente que su reserva quedó pagada («pago_recibido»). Una sola vez.';
comment on column public.bookings.day_before_reminded_at is 'Cuándo se le recordó al cliente su reserva sin pago del día siguiente («recordatorio_reserva_manana»). Una sola vez.';

-- Un pago aprobado: ¿dejó la reserva pagada? Si sí, la marca y devuelve lo necesario para los mensajes (una sola vez). Solo el servidor.
-- Solo pagos registrados por el equipo (no el pago en línea, que ya tiene su confirmación) y de reservas recientes (de hace 3 días en
-- adelante): un pago viejo aprobado hoy no le escribe al cliente de algo que pasó hace semanas.
create or replace function public.claim_payment_received(p_payment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.payments; b public.bookings;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into p from public.payments where id = p_payment;
  if not found or p.status <> 'approved' or p.kind <> 'manual' then return null; end if;
  select * into b from public.bookings where id = p.booking_id for update;
  if not found or b.booking_status = 'cancelled' or b.payment_received_notified_at is not null then return null; end if;
  if b.date < public.bogota_date(now()) - 3 then return null; end if;
  if b.total_cop - coalesce(b.discount_cop, 0) - public.net_paid(b.id) > 0 then return null; end if;
  update public.bookings set payment_received_notified_at = now() where id = b.id;
  return jsonb_build_object(
    'booking_id', b.id, 'holder_name', b.holder_name, 'holder_phone', b.holder_phone, 'plan_name', b.plan_name, 'experience_id', b.experience_id,
    'date', b.date, 'amount', p.amount_cop, 'received_by', p.received_by, 'total', b.total_cop - coalesce(b.discount_cop, 0), 'source', b.source);
end $$;
revoke all on function public.claim_payment_received(uuid) from public, anon, authenticated;
grant execute on function public.claim_payment_received(uuid) to service_role;

-- Las reservas de `p_date` (mañana) que siguen SIN NINGÚN pago (ni aprobado ni por verificar) y con algo por pagar: se marcan y se
-- devuelven para el recordatorio. No las vendidas hace menos de 2 horas (acaban de recibir su confirmación). Solo el servidor.
create or replace function public.claim_day_before_reminders(p_date date, p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  with c as (
    select b.id from public.bookings b
     where b.date = p_date and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested')
       and b.day_before_reminded_at is null and b.created_at < now() - interval '2 hours'
       and b.total_cop - coalesce(b.discount_cop, 0) > 0
       and public.net_paid(b.id) = 0
       and not exists (select 1 from public.payments x where x.booking_id = b.id and x.status = 'pending_verification')
     order by b.created_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update skip locked),
  u as (
    update public.bookings b set day_before_reminded_at = now() from c where b.id = c.id
    returning b.id, b.holder_name, b.holder_phone, b.plan_name, b.experience_id, b.slot_id, b.start_time, b.date, b.adults, b.children,
              b.total_cop - coalesce(b.discount_cop, 0) as total)
  select coalesce(jsonb_agg(to_jsonb(u) order by u.holder_phone), '[]'::jsonb) into res from u;
  return res;
end $$;
revoke all on function public.claim_day_before_reminders(date, int) from public, anon, authenticated;
grant execute on function public.claim_day_before_reminders(date, int) to service_role;
