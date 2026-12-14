-- ============================================================================================================
-- Comunicación → Campañas: buzón de Superchat para las conversaciones de las campañas («Parasail Cartagena Campañas»).
--
-- Cada mensaje de campaña que Superchat acepta mueve su conversación a este buzón y le agrega la etiqueta elegida (sin quitarle las que
-- tenga), así las respuestas de los clientes quedan juntas y separadas de las ventas web, la pauta y el club. Vacío = no se mueve ni se
-- etiqueta nada (como antes). Lo crea o elige el administrador en Campañas → Ajustes.
--
-- SOLO AGREGA columnas (vacías de entrada: nada cambia hasta que se elija un buzón o una etiqueta). Es idempotente.
-- Requiere 20261230000000_whatsapp_campaigns.sql.
-- ============================================================================================================

alter table public.campaign_settings add column if not exists inbox_id text not null default '';
alter table public.campaign_settings add column if not exists inbox_name text not null default '';
alter table public.campaign_settings add column if not exists label_id text not null default '';
alter table public.campaign_settings drop constraint if exists campaign_settings_inbox_ok;
alter table public.campaign_settings add constraint campaign_settings_inbox_ok
  check (inbox_id ~ '^(ib_[A-Za-z0-9]{1,64})?$' and char_length(inbox_name) <= 80 and label_id ~ '^(la_[A-Za-z0-9]{1,64})?$');
comment on column public.campaign_settings.inbox_id is 'Buzón de Superchat (ib_…) al que pasan las conversaciones de las campañas. Vacío = no se mueven.';
comment on column public.campaign_settings.label_id is 'Etiqueta de Superchat (la_…) que se agrega a las conversaciones de las campañas. Vacío = sin etiqueta.';
