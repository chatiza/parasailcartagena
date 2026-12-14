-- ============================================================================================================
-- Recepción → Avisos WhatsApp: el ID de cada plantilla de Superchat se cambia desde el panel
--
-- Hasta ahora el ID de las tres plantillas de Recepción solo vivía en Vercel (SUPERCHAT_TPL_VISIT_ADVISOR, SUPERCHAT_TPL_VISIT_REGISTERED
-- y SUPERCHAT_TPL_VISIT_NOSHOW): cambiar una plantilla exigía entrar a Vercel y volver a desplegar. Ahora el administrador lo escribe
-- en el panel y vale al instante. Se guarda junto a los interruptores (`visit_message_settings`, una sola fila):
--   · advisor_template_id     → alerta al equipo cuando alguien registra una visita
--   · registered_template_id  → confirmación al visitante al registrarse (visita_registrada)
--   · no_show_template_id     → aviso al visitante de «No llegó» (visita_no_llego)
-- Vacío = se usa el de Vercel, como siempre: aplicar esto no cambia nada hasta que alguien escriba un ID.
-- Quién lo cambió y cuándo queda en Auditoría (el disparador de la tabla ya existe). Los permisos no cambian: solo el administrador.
-- SOLO AGREGA columnas. Es idempotente. Requiere la migración de mensajes al visitante (visit_message_settings).
-- ============================================================================================================

alter table public.visit_message_settings
  add column if not exists advisor_template_id text not null default '',
  add column if not exists registered_template_id text not null default '',
  add column if not exists no_show_template_id text not null default '';

comment on column public.visit_message_settings.advisor_template_id is 'ID en Superchat de la plantilla de la alerta al equipo (nueva visita). Vacío = SUPERCHAT_TPL_VISIT_ADVISOR.';
comment on column public.visit_message_settings.registered_template_id is 'ID en Superchat de la plantilla «visita_registrada» (al visitante). Vacío = SUPERCHAT_TPL_VISIT_REGISTERED.';
comment on column public.visit_message_settings.no_show_template_id is 'ID en Superchat de la plantilla «visita_no_llego» (al visitante). Vacío = SUPERCHAT_TPL_VISIT_NOSHOW.';

-- Un ID es una palabra corta (letras, números, guion y guion bajo): ni espacios ni un texto pegado por error.
alter table public.visit_message_settings drop constraint if exists visit_message_settings_template_ids_ok;
alter table public.visit_message_settings add constraint visit_message_settings_template_ids_ok check (
  advisor_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and registered_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and no_show_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
);
