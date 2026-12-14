-- ============================================================================================================
-- Mensajes de WhatsApp AL VISITANTE del club (los envía la API; no son las alertas al equipo):
--   · registered → plantilla `visita_registrada`: confirmación apenas la persona se registra en el formulario /club.
--   · no_show    → plantilla `visita_no_llego`: cuando Recepción marca la visita como «No llegó».
--
-- visit_customer_messages guarda UN renglón por visita y tipo (unique visit_id + kind), con su estado, intentos, id del mensaje y
-- error: así cada mensaje sale UNA sola vez aunque la tarea de reintento y el formulario coincidan, y los fallos se reintentan solos
-- (máx. 5 intentos). Mientras el ID de la plantilla no esté configurado en Vercel queda «sin configurar» y sale cuando se configure.
--
-- INTERRUPTORES (visit_message_settings): el administrador enciende o apaga cada mensaje desde Recepción → Avisos WhatsApp, sin tocar Vercel ni
-- redesplegar. Son DOS, independientes (`visita_no_llego` es de categoría Marketing: más cara y con un consentimiento más exigente), y vienen
-- APAGADOS: mientras no se enciendan no se envía ni se intenta nada. Si un mensaje le toca a una visita con el interruptor apagado, queda como
-- «disabled» (Desactivado) y NO se envía después aunque alguien lo encienda: una confirmación «recibimos tu registro» días tarde no tiene sentido.
--
-- club_visit_messages(p_id): lo que muestra la ficha de la visita (teléfono recortado a los últimos 4 dígitos). Solo administrador
-- y Recepción. La tabla en sí no la lee nadie desde el panel: RLS activado y sin políticas; la usa la API con la llave de servicio.
-- SOLO AGREGA: no toca visitas, alertas ni reservas. Es idempotente (se puede aplicar dos veces).
-- Requiere las migraciones de visitas (club_visits) y del dashboard (require_role, touch_updated_at_generic).
-- ============================================================================================================

create table if not exists public.visit_customer_messages (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.club_visits (id) on delete cascade,   -- al borrar la visita se borran sus mensajes
  kind text not null check (kind in ('registered', 'no_show')),
  recipient text not null default '',                                             -- WhatsApp del visitante (E.164)
  status text not null check (status in ('pending', 'sending', 'sent', 'failed', 'not_configured', 'skipped', 'disabled')),
  attempts int not null default 0,
  provider_message_id text,
  error_message text,
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (visit_id, kind)
);
-- Si la tabla ya existía de una versión anterior de este archivo, se actualiza la lista de estados permitidos (agrega «disabled»).
alter table public.visit_customer_messages drop constraint if exists visit_customer_messages_status_check;
alter table public.visit_customer_messages add constraint visit_customer_messages_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'not_configured', 'skipped', 'disabled'));
comment on table public.visit_customer_messages is 'WhatsApp al visitante del club: confirmación de registro (registered) y aviso de «No llegó» (no_show). Uno por visita y tipo.';
create index if not exists visit_customer_messages_open_idx on public.visit_customer_messages (created_at) where status in ('pending', 'sending', 'failed', 'not_configured');

drop trigger if exists visit_customer_messages_touch on public.visit_customer_messages;
create trigger visit_customer_messages_touch before update on public.visit_customer_messages for each row execute function public.touch_updated_at_generic();

-- RLS activado y sin políticas: nadie la lee ni la escribe desde el panel; solo la API con la llave de servicio.
alter table public.visit_customer_messages enable row level security;
revoke all on public.visit_customer_messages from anon, authenticated;

-- ---------- Interruptores: una sola fila, ambos APAGADOS por defecto ----------
create table if not exists public.visit_message_settings (
  singleton boolean primary key default true check (singleton),          -- fuerza una sola fila
  registered_enabled boolean not null default false,                      -- «Confirmación al registrarse» (visita_registrada)
  no_show_enabled boolean not null default false,                         -- «No llegó» (visita_no_llego, categoría Marketing)
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.visit_message_settings is 'Interruptores de los mensajes de WhatsApp al visitante del club. Apagados por defecto; los cambia el administrador en Recepción → Avisos WhatsApp.';
insert into public.visit_message_settings (singleton) values (true) on conflict do nothing;

drop trigger if exists visit_message_settings_touch on public.visit_message_settings;
create trigger visit_message_settings_touch before update on public.visit_message_settings for each row execute function public.touch_updated_at_generic();
-- Quién encendió o apagó cada mensaje, y cuándo, queda en Auditoría.
drop trigger if exists audit_visit_message_settings on public.visit_message_settings;
create trigger audit_visit_message_settings after update on public.visit_message_settings for each row execute function public.audit_row();

-- RLS: solo el administrador lee y cambia los interruptores; la API los lee al enviar con la llave de servicio.
alter table public.visit_message_settings enable row level security;
revoke all on public.visit_message_settings from anon, authenticated;
grant select, update on public.visit_message_settings to authenticated;
drop policy if exists visit_message_settings_admin_select on public.visit_message_settings;
create policy visit_message_settings_admin_select on public.visit_message_settings for select to authenticated using (public.is_admin());
drop policy if exists visit_message_settings_admin_update on public.visit_message_settings;
create policy visit_message_settings_admin_update on public.visit_message_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Ficha de la visita: los mensajes al visitante (sin su número completo).
create or replace function public.club_visit_messages(p_id uuid) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin', 'reception');
  if not exists (select 1 from public.club_visits where id = p_id) then raise exception 'not_found'; end if;
  return (select coalesce(json_agg(json_build_object('id', m.id, 'kind', m.kind,
                       'recipient', case when m.recipient = '' then '' else '…' || right(m.recipient, 4) end,
                       'status', m.status, 'attempts', m.attempts, 'error_message', m.error_message, 'sent_at', m.sent_at, 'created_at', m.created_at)
                       order by m.created_at, m.id), '[]'::json)
            from public.visit_customer_messages m where m.visit_id = p_id);
end $$;
revoke all on function public.club_visit_messages(uuid) from public, anon;
grant execute on function public.club_visit_messages(uuid) to authenticated, service_role;
