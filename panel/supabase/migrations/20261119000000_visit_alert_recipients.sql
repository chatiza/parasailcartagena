-- ============================================================================================================
-- Módulo Recepción (visitas al club) · quién recibe por WhatsApp la alerta de «nueva visita» (la que sale cuando alguien llena
-- el formulario /club). Los administra el administrador desde Recepción → «Avisos WhatsApp».
--
-- Es un módulo APARTE del de ventas (whatsapp_recipients): tablas y lista propias, así un número puede estar en uno, en otro o en
-- ambos, y pausarlo en uno no lo pausa en el otro.
--
--  · visit_alert_recipients: un renglón por número (formato internacional, +57…). Se puede pausar sin borrarlo.
--  · visit_alert_settings: una sola fila. `managed = false` (por defecto) → la alerta sigue saliendo a los números de la variable
--    VISITS_ALERT_WHATSAPP de Vercel, exactamente como hasta ahora. En cuanto el administrador agrega, edita o quita un número en
--    el panel, `managed` pasa a true y esta lista es la única fuente (la variable se ignora). Nada deja de enviarse al desplegar.
--
-- SOLO AGREGA: no toca visitas, reservas ni nada que use el código vivo. Es idempotente (se puede aplicar dos veces).
-- Seguridad: RLS activado; solo el administrador lee y escribe desde el panel. El servidor (service_role) lee la lista para enviar.
-- Requiere las migraciones del dashboard (is_admin, audit_row, touch_updated_at_generic) y las de visitas (club_visits).
-- ============================================================================================================

create table if not exists public.visit_alert_recipients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),      -- E.164: «+» y 8 a 15 dígitos
  active boolean not null default true,                              -- false = pausado (no recibe nada, pero sigue en la lista)
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.visit_alert_recipients is 'Números que reciben por WhatsApp la alerta de nueva visita al club (formulario /club). Se administran en Recepción → Avisos WhatsApp; ver visit_alert_settings.';
create unique index if not exists visit_alert_recipients_phone_key on public.visit_alert_recipients (phone);

create table if not exists public.visit_alert_settings (
  singleton boolean primary key default true check (singleton),      -- fuerza una sola fila
  managed boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on column public.visit_alert_settings.managed is 'false = se usa la variable VISITS_ALERT_WHATSAPP (como antes); true = manda la lista de visit_alert_recipients';
insert into public.visit_alert_settings (singleton) values (true) on conflict do nothing;

-- ---------- Triggers ----------
drop trigger if exists visit_alert_recipients_touch on public.visit_alert_recipients;
create trigger visit_alert_recipients_touch before update on public.visit_alert_recipients for each row execute function public.touch_updated_at_generic();
drop trigger if exists visit_alert_settings_touch on public.visit_alert_settings;
create trigger visit_alert_settings_touch before update on public.visit_alert_settings for each row execute function public.touch_updated_at_generic();

-- Quién agregó, pausó o quitó un número queda en Auditoría (el administrador la consulta en el panel).
drop trigger if exists audit_visit_alert_recipients on public.visit_alert_recipients;
create trigger audit_visit_alert_recipients after insert or update or delete on public.visit_alert_recipients for each row execute function public.audit_row();
drop trigger if exists audit_visit_alert_settings on public.visit_alert_settings;
create trigger audit_visit_alert_settings after update on public.visit_alert_settings for each row execute function public.audit_row();

-- ---------- RLS: solo el administrador ----------
alter table public.visit_alert_recipients enable row level security;
alter table public.visit_alert_settings enable row level security;
revoke all on public.visit_alert_recipients, public.visit_alert_settings from anon, authenticated;
grant select, insert, update, delete on public.visit_alert_recipients to authenticated;
grant select, update on public.visit_alert_settings to authenticated;

drop policy if exists visit_alert_recipients_admin_select on public.visit_alert_recipients;
create policy visit_alert_recipients_admin_select on public.visit_alert_recipients for select to authenticated using (public.is_admin());
drop policy if exists visit_alert_recipients_admin_insert on public.visit_alert_recipients;
create policy visit_alert_recipients_admin_insert on public.visit_alert_recipients for insert to authenticated with check (public.is_admin());
drop policy if exists visit_alert_recipients_admin_update on public.visit_alert_recipients;
create policy visit_alert_recipients_admin_update on public.visit_alert_recipients for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists visit_alert_recipients_admin_delete on public.visit_alert_recipients;
create policy visit_alert_recipients_admin_delete on public.visit_alert_recipients for delete to authenticated using (public.is_admin());

drop policy if exists visit_alert_settings_admin_select on public.visit_alert_settings;
create policy visit_alert_settings_admin_select on public.visit_alert_settings for select to authenticated using (public.is_admin());
drop policy if exists visit_alert_settings_admin_update on public.visit_alert_settings;
create policy visit_alert_settings_admin_update on public.visit_alert_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
