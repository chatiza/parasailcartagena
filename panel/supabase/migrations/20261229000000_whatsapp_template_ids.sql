-- ============================================================================================================
-- Comunicación → WhatsApp → Plantillas: el ID de las plantillas de ventas se cambia desde el panel
--
-- Hasta ahora el ID de estas seis plantillas de Superchat solo vivía en Vercel: cambiar una exigía entrar a Vercel y volver a desplegar.
-- Ahora el administrador lo escribe en el panel y vale al instante (como ya pasa con las tres de Recepción):
--   · paid_advisor_template_id      → aviso al equipo de venta pagada        (Vercel: SUPERCHAT_TPL_PAID_ADVISOR)
--   · pending_advisor_template_id   → aviso al equipo de pago pendiente      (Vercel: SUPERCHAT_TPL_PENDING_ADVISOR)
--   · paid_customer_template_id     → confirmación de pago al cliente        (Vercel: SUPERCHAT_TPL_PAID_CUSTOMER)
--   · pending_customer_template_id  → aviso de pago pendiente al cliente     (Vercel: SUPERCHAT_TPL_PENDING_CUSTOMER)
--   · lead_customer_template_id     → recordatorio al cliente que no pagó    (Vercel: SUPERCHAT_TPL_LEAD_CUSTOMER)
--   · prospect_reminder_template_id → recordatorio a un cliente potencial    (Vercel: SUPERCHAT_TPL_PROSPECT_REMINDER)
-- Vacío = se usa el de Vercel, como siempre: aplicar esto no cambia nada hasta que alguien escriba un ID.
-- Una sola fila. Quién cambió qué queda en Auditoría. Solo el administrador la lee y la cambia; la API la lee al enviar con la llave de
-- servicio. SOLO AGREGA una tabla. Es idempotente. Requiere las migraciones del dashboard (is_admin, audit_row, touch_updated_at_generic).
-- ============================================================================================================

create table if not exists public.whatsapp_template_settings (
  singleton boolean primary key default true check (singleton),
  paid_advisor_template_id text not null default '',
  pending_advisor_template_id text not null default '',
  paid_customer_template_id text not null default '',
  pending_customer_template_id text not null default '',
  lead_customer_template_id text not null default '',
  prospect_reminder_template_id text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.whatsapp_template_settings is 'ID en Superchat de las plantillas de ventas y recordatorios, escritos en Comunicación → WhatsApp → Plantillas. Vacío = la variable de Vercel.';
insert into public.whatsapp_template_settings (singleton) values (true) on conflict do nothing;

-- Un ID es una palabra corta (letras, números, guion y guion bajo): ni espacios ni un texto pegado por error.
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_ids_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_ids_ok check (
  paid_advisor_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and pending_advisor_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and paid_customer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and pending_customer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and lead_customer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
  and prospect_reminder_template_id ~ '^([A-Za-z0-9_-]{3,80})?$'
);

drop trigger if exists whatsapp_template_settings_touch on public.whatsapp_template_settings;
create trigger whatsapp_template_settings_touch before update on public.whatsapp_template_settings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_whatsapp_template_settings on public.whatsapp_template_settings;
create trigger audit_whatsapp_template_settings after update on public.whatsapp_template_settings for each row execute function public.audit_row();

alter table public.whatsapp_template_settings enable row level security;
revoke all on public.whatsapp_template_settings from anon, authenticated;
grant select, update on public.whatsapp_template_settings to authenticated;
drop policy if exists whatsapp_template_settings_admin_select on public.whatsapp_template_settings;
create policy whatsapp_template_settings_admin_select on public.whatsapp_template_settings for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_template_settings_admin_update on public.whatsapp_template_settings;
create policy whatsapp_template_settings_admin_update on public.whatsapp_template_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
