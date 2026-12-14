-- ============================================================================================================
-- Enviar la cotización con PLANTILLA (`cotizacion_pdf`: el PDF como encabezado), para cuando el cliente no ha escrito en las últimas 24 h.
--
-- Sin plantilla, WhatsApp solo deja escribirle a quien escribió en las últimas 24 h; antes la ficha solo ofrecía reactivar el chat y
-- esperar a que respondiera. Ahora el asesor le manda la cotización de una vez: el PDF adjunto como encabezado, su nombre y el plan, y
-- el botón para ver la cotización en línea (donde paga).
--
--   · whatsapp_template_settings.quote_pdf_template_id   el ID de la plantilla (Comunicación → WhatsApp → Plantillas).
--
-- SOLO AGREGA (una columna). Es idempotente.
-- ============================================================================================================

alter table public.whatsapp_template_settings add column if not exists quote_pdf_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_quote_pdf_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_quote_pdf_ok check (quote_pdf_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');
