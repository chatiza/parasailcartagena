-- ============================================================================================================
-- Aviso al cliente de RESERVA CANCELADA (plantilla `reserva_cancelada`, sin botones).
--
-- Al anular una reserva o una cotización que el cliente no pagó, el panel puede avisarle por WhatsApp con lo que reservó («tu reserva de
-- Parasail para el sáb 28 nov · 2 personas fue cancelada por falta de pago»). Cierra la conversación de forma corporativa.
--
--   · whatsapp_template_settings.cancel_customer_template_id   el ID de la plantilla (Comunicación → WhatsApp → Plantillas).
--   · bookings.cancel_notified_at / quotes.cancel_notified_at  cuándo se le avisó: una sola vez.
--   · claim_booking_cancel_notice(p_id, p_release) / claim_quote_cancel_notice(p_id, p_release)
--       el servidor la reclama antes de enviar (solo si está anulada, sin pagos y sin aviso previo) y la suelta si el envío falla.
--
-- SOLO AGREGA (columnas y funciones). Es idempotente.
-- ============================================================================================================

alter table public.whatsapp_template_settings add column if not exists cancel_customer_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_cancel_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_cancel_ok check (cancel_customer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

alter table public.bookings add column if not exists cancel_notified_at timestamptz;
alter table public.quotes add column if not exists cancel_notified_at timestamptz;
comment on column public.bookings.cancel_notified_at is 'Cuándo se le avisó al cliente por WhatsApp que su reserva fue cancelada («reserva_cancelada»). Una sola vez.';
comment on column public.quotes.cancel_notified_at is 'Cuándo se le avisó al cliente por WhatsApp que su reserva (cotización) fue cancelada («reserva_cancelada»). Una sola vez.';

-- Reserva: anulada, sin pagos aprobados (si pagó algo, «por falta de pago» no es verdad) y sin aviso previo. p_release: soltarla (falló el envío).
create or replace function public.claim_booking_cancel_notice(p_id uuid, p_release boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_release then
    update public.bookings set cancel_notified_at = null where id = p_id;
    return jsonb_build_object('ok', true);
  end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if b.booking_status <> 'cancelled' then return jsonb_build_object('error', 'not_cancelled'); end if;
  if b.cancel_notified_at is not null then return jsonb_build_object('error', 'already_sent'); end if;
  if public.net_paid(b.id) > 0 then return jsonb_build_object('error', 'paid'); end if;
  update public.bookings set cancel_notified_at = now() where id = b.id;
  return jsonb_build_object('ok', true, 'holder_name', b.holder_name, 'holder_phone', b.holder_phone, 'plan_name', b.plan_name,
    'experience_id', b.experience_id, 'date', b.date, 'adults', b.adults, 'children', b.children);
end $$;
revoke all on function public.claim_booking_cancel_notice(uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_booking_cancel_notice(uuid, boolean) to service_role;

-- Cotización: anulada, sin pago en línea y sin aviso previo.
create or replace function public.claim_quote_cancel_notice(p_id uuid, p_release boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_release then
    update public.quotes set cancel_notified_at = null where id = p_id;
    return jsonb_build_object('ok', true);
  end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if q.status <> 'cancelled' then return jsonb_build_object('error', 'not_cancelled'); end if;
  if q.cancel_notified_at is not null then return jsonb_build_object('error', 'already_sent'); end if;
  if q.online_paid_cop is not null then return jsonb_build_object('error', 'paid'); end if;
  update public.quotes set cancel_notified_at = now() where id = q.id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.claim_quote_cancel_notice(uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_quote_cancel_notice(uuid, boolean) to service_role;
