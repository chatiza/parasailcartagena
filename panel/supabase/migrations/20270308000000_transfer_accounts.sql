-- ============================================================================================================
-- Finanzas → Cuentas para recibir: las cuentas a las que transfiere el cliente se cambian desde el panel
--
-- Cuando el cliente toca «Transferencia» en la cotización, hoy le sale la plantilla de Superchat «01: Pago …» (texto + imagen) y después
-- «02: Pago mensaje». Cambiar la cuenta exigía editar esas plantillas en Superchat. Ahora el administrador agrega sus cuentas en el panel
-- (banco, tipo, número, llave, titular, documento, nota y la imagen del QR) y prende o apaga cada una:
--   · transfer_accounts           → una fila por cuenta. Al cliente le llegan las ACTIVAS, en su orden (position).
--   · transfer_message_settings   → una sola fila: el saludo que va antes de los datos y el mensaje de cierre.
-- Sin ninguna cuenta activa sale la plantilla de Superchat de siempre: aplicar esto no cambia nada hasta que alguien agregue una cuenta.
-- La imagen se guarda en el bucket público «product-photos» (como las fotos de los productos) y se sube a Superchat una vez
-- (superchat_file_id) para mandarla sin volver a subirla.
-- Quién cambió qué queda en Auditoría. Solo el administrador las lee y las cambia; la API las lee al enviar con la llave de servicio.
-- SOLO AGREGA dos tablas. Es idempotente. Requiere las migraciones del dashboard (is_admin, audit_row, touch_updated_at_generic).
-- ============================================================================================================

create table if not exists public.transfer_accounts (
  id uuid primary key default gen_random_uuid(),
  bank text not null,
  account_type text not null default '',
  number text not null default '',
  bre_key text not null default '',
  holder text not null default '',
  holder_id text not null default '',
  note text not null default '',
  image_path text,
  superchat_file_id text,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.transfer_accounts is 'Cuentas para recibir transferencias (Finanzas → Cuentas para recibir). Al cliente que toca «Transferencia» le llegan las activas.';

-- Topes y formatos: un nombre de banco de verdad, un número con dígitos (espacios y guiones), la imagen subida desde el panel y el archivo
-- de Superchat. Cada cuenta trae al menos número, llave o imagen: algo a dónde transferir.
alter table public.transfer_accounts drop constraint if exists transfer_accounts_ok;
alter table public.transfer_accounts add constraint transfer_accounts_ok check (
  char_length(btrim(bank)) between 1 and 60
  and char_length(account_type) <= 40
  and number ~ '^[0-9 -]{0,30}$'
  and char_length(bre_key) <= 60
  and char_length(holder) <= 80
  and char_length(holder_id) <= 40
  and char_length(note) <= 200
  and (image_path is null or image_path ~ '^/fotos/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.jpe?g$')
  and (superchat_file_id is null or superchat_file_id ~ '^fi_[A-Za-z0-9]{1,64}$')
  and position between 0 and 1000
  and (btrim(number) <> '' or btrim(bre_key) <> '' or image_path is not null)
);
create index if not exists transfer_accounts_order on public.transfer_accounts (position, created_at);

create table if not exists public.transfer_message_settings (
  singleton boolean primary key default true check (singleton),
  intro text not null default '¡Listo! Te dejo los datos 👇' check (char_length(intro) <= 500),
  closing text not null default '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.' check (char_length(closing) <= 500),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.transfer_message_settings is 'Saludo antes de los datos de las cuentas y mensaje de cierre (Finanzas → Cuentas para recibir).';
insert into public.transfer_message_settings (singleton) values (true) on conflict do nothing;

drop trigger if exists transfer_accounts_touch on public.transfer_accounts;
create trigger transfer_accounts_touch before update on public.transfer_accounts for each row execute function public.touch_updated_at_generic();
drop trigger if exists transfer_message_settings_touch on public.transfer_message_settings;
create trigger transfer_message_settings_touch before update on public.transfer_message_settings for each row execute function public.touch_updated_at_generic();

drop trigger if exists audit_transfer_accounts on public.transfer_accounts;
create trigger audit_transfer_accounts after insert or update or delete on public.transfer_accounts for each row execute function public.audit_row();
drop trigger if exists audit_transfer_message_settings on public.transfer_message_settings;
create trigger audit_transfer_message_settings after update on public.transfer_message_settings for each row execute function public.audit_row();

alter table public.transfer_accounts enable row level security;
alter table public.transfer_message_settings enable row level security;
revoke all on public.transfer_accounts, public.transfer_message_settings from anon, authenticated;
grant select, insert, update, delete on public.transfer_accounts to authenticated;
grant select, update on public.transfer_message_settings to authenticated;

drop policy if exists transfer_accounts_admin_select on public.transfer_accounts;
create policy transfer_accounts_admin_select on public.transfer_accounts for select to authenticated using (public.is_admin());
drop policy if exists transfer_accounts_admin_insert on public.transfer_accounts;
create policy transfer_accounts_admin_insert on public.transfer_accounts for insert to authenticated with check (public.is_admin());
drop policy if exists transfer_accounts_admin_update on public.transfer_accounts;
create policy transfer_accounts_admin_update on public.transfer_accounts for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists transfer_accounts_admin_delete on public.transfer_accounts;
create policy transfer_accounts_admin_delete on public.transfer_accounts for delete to authenticated using (public.is_admin());

drop policy if exists transfer_message_settings_admin_select on public.transfer_message_settings;
create policy transfer_message_settings_admin_select on public.transfer_message_settings for select to authenticated using (public.is_admin());
drop policy if exists transfer_message_settings_admin_update on public.transfer_message_settings;
create policy transfer_message_settings_admin_update on public.transfer_message_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
