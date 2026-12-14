-- ============================================================================================================
-- Avisos de venta por WhatsApp: quién los recibe. Los administra el administrador desde el panel → «Avisos WhatsApp».
--
--  · whatsapp_recipients: un renglón por número (formato internacional, +57…). Cada número elige si recibe el aviso de
--    «venta pagada» y/o el de «pago pendiente», y se puede pausar sin borrarlo.
--  · whatsapp_report_settings: una sola fila. `managed = false` (por defecto) → los avisos siguen saliendo a los números de la
--    variable ADVISOR_WHATSAPP de Vercel, exactamente como hasta ahora. En cuanto el administrador agrega, edita o quita un número
--    en el panel, `managed` pasa a true y esta lista es la única fuente (la variable se ignora). Así nada deja de enviarse al desplegar.
--
-- SOLO AGREGA: no toca reservas, pagos ni nada que use el código vivo. Es idempotente (se puede aplicar dos veces).
-- Seguridad: RLS activado; solo el administrador lee y escribe desde el panel. El servidor (service_role) lee la lista para enviar.
-- ============================================================================================================

create table if not exists public.whatsapp_recipients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),      -- E.164: «+» y 8 a 15 dígitos
  notify_paid boolean not null default true,                         -- aviso «✅ Venta pagada»
  notify_pending boolean not null default true,                      -- aviso «⏳ Pago pendiente»
  active boolean not null default true,                              -- false = pausado (no recibe nada, pero sigue en la lista)
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.whatsapp_recipients is 'Números que reciben por WhatsApp el aviso de cada venta (pagada / pago pendiente). Se administran en el panel; ver whatsapp_report_settings.';
create unique index if not exists whatsapp_recipients_phone_key on public.whatsapp_recipients (phone);

create table if not exists public.whatsapp_report_settings (
  singleton boolean primary key default true check (singleton),      -- fuerza una sola fila
  managed boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on column public.whatsapp_report_settings.managed is 'false = se usa la variable ADVISOR_WHATSAPP (como antes); true = manda la lista de whatsapp_recipients';
insert into public.whatsapp_report_settings (singleton) values (true) on conflict do nothing;

-- ---------- Triggers ----------
drop trigger if exists whatsapp_recipients_touch on public.whatsapp_recipients;
create trigger whatsapp_recipients_touch before update on public.whatsapp_recipients for each row execute function public.touch_updated_at_generic();
drop trigger if exists whatsapp_report_settings_touch on public.whatsapp_report_settings;
create trigger whatsapp_report_settings_touch before update on public.whatsapp_report_settings for each row execute function public.touch_updated_at_generic();

-- Quién agregó, pausó o quitó un número queda en Auditoría (el administrador la consulta en el panel).
drop trigger if exists audit_whatsapp_recipients on public.whatsapp_recipients;
create trigger audit_whatsapp_recipients after insert or update or delete on public.whatsapp_recipients for each row execute function public.audit_row();
drop trigger if exists audit_whatsapp_report_settings on public.whatsapp_report_settings;
create trigger audit_whatsapp_report_settings after update on public.whatsapp_report_settings for each row execute function public.audit_row();

-- ---------- RLS: solo el administrador ----------
alter table public.whatsapp_recipients enable row level security;
alter table public.whatsapp_report_settings enable row level security;
revoke all on public.whatsapp_recipients, public.whatsapp_report_settings from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_recipients to authenticated;
grant select, update on public.whatsapp_report_settings to authenticated;

drop policy if exists whatsapp_recipients_admin_select on public.whatsapp_recipients;
create policy whatsapp_recipients_admin_select on public.whatsapp_recipients for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_recipients_admin_insert on public.whatsapp_recipients;
create policy whatsapp_recipients_admin_insert on public.whatsapp_recipients for insert to authenticated with check (public.is_admin());
drop policy if exists whatsapp_recipients_admin_update on public.whatsapp_recipients;
create policy whatsapp_recipients_admin_update on public.whatsapp_recipients for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists whatsapp_recipients_admin_delete on public.whatsapp_recipients;
create policy whatsapp_recipients_admin_delete on public.whatsapp_recipients for delete to authenticated using (public.is_admin());

drop policy if exists whatsapp_report_settings_admin_select on public.whatsapp_report_settings;
create policy whatsapp_report_settings_admin_select on public.whatsapp_report_settings for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_report_settings_admin_update on public.whatsapp_report_settings;
create policy whatsapp_report_settings_admin_update on public.whatsapp_report_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
