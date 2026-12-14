-- ============================================================================================================
-- Recordatorio de CONFIRMACIÓN al cliente (plantilla `confirma_tu_reserva`, Marketing, con botones).
--
-- Desde la ficha de una cotización abierta y sin pagar, el asesor le recuerda al cliente que su reserva aún no está confirmada y que los
-- cupos se asignan en orden de confirmación, con el abono y el botón «Confirmar mi reserva» (enlace a su cotización, donde paga).
-- Envío manual (un botón del panel, con reconfirmación). Respeta la lista «no contactar» de Campañas.
--
--   · whatsapp_template_settings.confirm_customer_template_id   el ID de la plantilla (Comunicación → WhatsApp → Plantillas).
--   · quotes.confirm_reminded_at                                  la última vez que se le recordó (se muestra en la ficha).
--
-- SOLO AGREGA (columnas). Es idempotente.
-- ============================================================================================================

alter table public.whatsapp_template_settings add column if not exists confirm_customer_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_confirm_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_confirm_ok check (confirm_customer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

alter table public.quotes add column if not exists confirm_reminded_at timestamptz;
comment on column public.quotes.confirm_reminded_at is 'La última vez que se le recordó al cliente confirmar su reserva («confirma_tu_reserva», desde la ficha).';
