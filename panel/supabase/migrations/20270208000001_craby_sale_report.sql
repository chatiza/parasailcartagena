-- ============================================================================================================
-- Copiloto te manda el reporte de cada venta: al registrarse una venta (Nueva venta, cotización convertida o pagada por enlace, venta web
-- pagada), Copiloto le manda por Telegram (y por WhatsApp si la ventana de 24 horas está abierta) el mismo reporte del botón «Copiar reporte
-- para el grupo», listo para pegar en el grupo del proveedor.
--
--  · A quién: a quien vendió (asesor de la reserva) y a los administradores. Solo a quien tenga Copiloto vinculado y no lo haya apagado.
--  · Una sola vez por venta (craby_sale_report_claim, por la compra: group_id o la reserva sola), aunque lleguen varios avisos.
--  · Cada quien lo apaga en «Mi Telegram» / «Mi WhatsApp» (notify_sales).
--
-- SOLO AGREGA (una tabla, dos columnas y funciones). Es idempotente.
-- ============================================================================================================

alter table public.telegram_links add column if not exists notify_sales boolean not null default true;
alter table public.craby_wa_links add column if not exists notify_sales boolean not null default true;

create table if not exists public.craby_sale_reports (
  sale_key uuid primary key,
  at timestamptz not null default now()
);
comment on table public.craby_sale_reports is 'Copiloto: ventas cuyo reporte para el grupo ya se mandó (una sola vez por compra).';
alter table public.craby_sale_reports enable row level security;
revoke all on public.craby_sale_reports from anon, authenticated;

-- Apartar el reporte de una venta antes de mandarlo (solo el servidor): true solo la primera vez.
create or replace function public.craby_sale_report_claim(p_key uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key is null then raise exception 'invalid_data'; end if;
  insert into public.craby_sale_reports (sale_key) values (p_key) on conflict do nothing;
  get diagnostics n = row_count;
  if random() < 0.02 then delete from public.craby_sale_reports where at < now() - interval '90 days'; end if;
  return n = 1;
end $$;
revoke all on function public.craby_sale_report_claim(uuid) from public, anon, authenticated;
grant execute on function public.craby_sale_report_claim(uuid) to service_role;

/**
 * A quién mandarle el reporte (solo el servidor): quien vendió (p_seller) y los administradores activos, cada uno UNA vez, con su chat de
 * Telegram y su WhatsApp de Copiloto si están vinculados, encendidos y con el reporte de ventas prendido. Con su correo, para armar el
 * reporte CON SUS PERMISOS.
 */
create or replace function public.craby_sale_report_recipients(p_seller uuid)
returns table (user_id uuid, email text, name text, role text, tg_chat bigint, wa_id text, wa_window boolean)
language plpgsql stable security definer set search_path = public as $$
declare tg_on boolean := coalesce((select enabled from public.telegram_settings where singleton), false);
        wa_on boolean := coalesce((select enabled from public.craby_wa_settings where singleton), false);
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select st.user_id, u.email::text, st.full_name, st.role,
         case when tg_on and tl.active and tl.notify_sales then tl.chat_id end,
         case when wa_on and wl.active and wl.notify_sales then wl.wa_id end,
         coalesce(wa_on and wl.active and wl.notify_sales and wl.last_seen_at > now() - interval '23 hours 50 minutes', false)
    from public.staff st
    join auth.users u on u.id = st.user_id
    left join public.telegram_links tl on tl.user_id = st.user_id
    left join public.craby_wa_links wl on wl.user_id = st.user_id
   where st.active and st.role in ('admin', 'advisor')
     and (st.role = 'admin' or st.user_id = p_seller)
     and ((tg_on and tl.active and tl.notify_sales) or (wa_on and wl.active and wl.notify_sales));
end $$;
revoke all on function public.craby_sale_report_recipients(uuid) from public, anon, authenticated;
grant execute on function public.craby_sale_report_recipients(uuid) to service_role;

-- Cada quien prende o apaga el reporte de sus ventas (Telegram y WhatsApp por separado).
create or replace function public.telegram_set_my_sales(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if p_on is null then raise exception 'invalid_data'; end if;
  update public.telegram_links set notify_sales = p_on where user_id = auth.uid() and active;
  if not found then raise exception 'not_linked'; end if;
end $$;
revoke all on function public.telegram_set_my_sales(boolean) from public, anon;
grant execute on function public.telegram_set_my_sales(boolean) to authenticated;

create or replace function public.craby_wa_set_my_sales(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if p_on is null then raise exception 'invalid_data'; end if;
  update public.craby_wa_links set notify_sales = p_on where user_id = auth.uid() and active;
  if not found then raise exception 'not_linked'; end if;
end $$;
revoke all on function public.craby_wa_set_my_sales(boolean) from public, anon;
grant execute on function public.craby_wa_set_my_sales(boolean) to authenticated;

-- «Mi Telegram» y «Mi WhatsApp» dicen si el reporte de ventas está prendido.
create or replace function public.telegram_my_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.telegram_settings; l public.telegram_links;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.telegram_settings where singleton;
  select * into l from public.telegram_links where user_id = auth.uid() and active;
  return jsonb_build_object('enabled', coalesce(s.enabled, false), 'bot_username', s.bot_username, 'linked', l.user_id is not null,
    'tg_name', l.tg_name, 'linked_at', l.linked_at, 'notify_morning', coalesce(l.notify_morning, true), 'notify_evening', coalesce(l.notify_evening, true),
    'notify_sales', coalesce(l.notify_sales, true),
    'morning_at', to_char(s.morning_at, 'HH24:MI'), 'evening_at', to_char(s.evening_at, 'HH24:MI'), 'morning_on', s.morning_on, 'evening_on', s.evening_on);
end $$;

create or replace function public.craby_wa_my_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.craby_wa_settings; l public.craby_wa_links;
begin
  perform public.require_role('admin', 'advisor');
  select * into s from public.craby_wa_settings where singleton;
  select * into l from public.craby_wa_links where user_id = auth.uid() and active;
  return jsonb_build_object('enabled', coalesce(s.enabled, false), 'display_phone', s.display_phone, 'phone_digits', s.phone_digits,
    'linked', l.user_id is not null, 'wa_id', l.wa_id, 'linked_at', l.linked_at,
    'notify_morning', coalesce(l.notify_morning, true), 'notify_evening', coalesce(l.notify_evening, true), 'notify_sales', coalesce(l.notify_sales, true),
    'morning_at', to_char(s.morning_at, 'HH24:MI'), 'evening_at', to_char(s.evening_at, 'HH24:MI'), 'morning_on', s.morning_on, 'evening_on', s.evening_on);
end $$;
