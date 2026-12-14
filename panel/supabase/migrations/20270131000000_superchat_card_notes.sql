-- ============================================================================================================
-- Ficha del cliente en Superchat: de campos del contacto a NOTA EN LA CONVERSACIÓN.
--
-- Escribir en los campos del contacto no sirvió: Superchat reemplaza la lista completa de datos del contacto en cada actualización y solo
-- acepta reenviar teléfonos y correos (no el usuario de WhatsApp), así que rechazó todo (no se escribió ni se borró nada). Además, el campo
-- se ve muy pequeño en Superchat.
--
-- Ahora el panel deja una NOTA INTERNA en la conversación de WhatsApp del cliente (en el canal de Parasail Cartagena): se lee completa dentro del
-- chat, solo la ve el equipo y no toca los datos del contacto. Hay una sola por cliente: cuando su resumen cambia, se crea la nueva y se
-- borra la anterior (así queda cerca de los últimos mensajes).
--
--  · sc_cards guarda la conversación y la nota de cada cliente (conversation_id, note_id).
--  · El resumen es de varias líneas y ya no cambia con cada vez que el cliente abre su cotización (menos notas repetidas).
--  · Al aplicar este SQL la ficha queda APAGADA y sin el registro de los intentos anteriores: pruébala con un cliente y enciéndela.
--  · sc_card_clear_attrs() olvida los dos campos viejos (el servidor los borra de Superchat con el botón «Quitar los campos viejos»).
--
-- Es idempotente.
-- ============================================================================================================

alter table public.sc_cards add column if not exists conversation_id text check (conversation_id is null or conversation_id ~ '^[A-Za-z0-9_]{3,80}$');
alter table public.sc_cards add column if not exists note_id text check (note_id is null or note_id ~ '^[A-Za-z0-9_]{3,80}$');
comment on column public.sc_cards.conversation_id is 'Conversación de WhatsApp de Parasail Cartagena en Superchat donde está la nota.';
comment on column public.sc_cards.note_id is 'La nota con la ficha (se reemplaza cuando el resumen cambia).';

-- Empezar de cero: los intentos con campos fallaron todos (Superchat los rechazó) y la ficha queda apagada hasta probarla.
delete from public.sc_cards where note_id is null;
update public.sc_card_settings set enabled = false, paused_reason = null, paused_at = null where singleton and (enabled or paused_reason is not null);

-- Ya no se usan (eran para escribir los campos del contacto).
drop function if exists public.sc_card_set_attrs(text, text);
drop function if exists public.sc_card_pause(text);

/**
 * El resumen de un cliente (una línea por dato), o null si no está en el directorio de clientes: compras, próximo viaje con su saldo,
 * estadía, potencial con su asesor, la cotización abierta y el código de referido. Solo datos que cambian cuando pasa algo de verdad.
 */
create or replace function public.sc_card_text(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c public.customers; today date := public.bogota_date(now());
  buys int; spent numeric; nb record; pr record; q record; code text; parts text[] := '{}';
begin
  select * into c from public.customers where phone_key = p_key;
  if not found then return null; end if;

  select count(*)::int, coalesce(sum(b.total_cop - b.discount_cop), 0) into buys, spent
    from public.bookings b
   where public.phone_key(b.holder_phone) = p_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed');
  parts := parts || case when buys > 0 then format('Cliente: %s %s (%s)', buys, case when buys = 1 then 'compra' else 'compras' end, public.sc_card_money(spent))
                         else 'Sin compras todavía' end;

  select b.date, b.start_time, coalesce(nullif(btrim(b.plan_name), ''), b.experience_id) as plan, b.adults + b.children as pax,
         greatest(b.total_cop - b.discount_cop - greatest(f.received_cop - f.refunded_cop, 0), 0) as balance
    into nb
    from public.bookings b join public.booking_finance_def f on f.booking_id = b.id
   where public.phone_key(b.holder_phone) = p_key and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested') and b.date >= today
   order by b.date, b.start_time nulls last, b.created_at
   limit 1;
  if nb.date is not null then
    parts := parts || format('Próximo: %s, %s%s, %s %s, %s', left(nb.plan, 60), public.sc_card_day(nb.date),
                             case when nb.start_time is not null then ' ' || left(nb.start_time::text, 5) else '' end,
                             nb.pax, case when nb.pax = 1 then 'persona' else 'personas' end,
                             case when nb.balance > 0 then 'saldo ' || public.sc_card_money(nb.balance) else 'pagado' end);
  end if;

  if c.stay_from is not null and coalesce(c.stay_until, c.stay_from) >= today then
    parts := parts || case when c.stay_until is not null then format('En Cartagena: %s al %s', public.sc_card_day(c.stay_from), public.sc_card_day(c.stay_until))
                           else format('Llega: %s', public.sc_card_day(c.stay_from)) end;
  end if;

  select p.plan, p.plan_date, s.full_name as owner into pr
    from public.prospects p left join public.staff s on s.user_id = p.owner_id
   where public.phone_key(p.holder_phone) = p_key and p.status = 'open'
   order by p.created_at desc limit 1;
  if found then
    parts := parts || ('Potencial abierto' || coalesce(': ' || left(nullif(btrim(pr.plan), ''), 60), '')
                       || coalesce(', llega ' || public.sc_card_day(pr.plan_date), '') || coalesce(' (' || pr.owner || ')', ''));
  end if;

  select qq.number, qq.total_cop, qq.views, qq.online_paid_cop into q
    from public.quotes qq
   where public.phone_key(qq.phone) = p_key and qq.status = 'open' and qq.valid_until >= today
   order by qq.created_at desc limit 1;
  if found then
    parts := parts || format('Cotización COT-%s: %s, %s', lpad(q.number::text, 4, '0'), public.sc_card_money(q.total_cop),
                             case when q.online_paid_cop is not null then 'pagó en línea'
                                  when coalesce(q.views, 0) = 0 then 'el cliente no la ha abierto' else 'el cliente ya la abrió' end);
  end if;

  select r.code into code from public.referral_codes r where r.phone_key = p_key and r.active;
  if code is not null then parts := parts || ('Código de referido: ' || code); end if;

  return jsonb_build_object('text', left('• ' || array_to_string(parts, E'\n• '), 1500), 'customer_id', c.id, 'name', c.name, 'phone', c.phone);
end $$;
revoke all on function public.sc_card_text(text) from public, anon, authenticated;

-- Cuáles escribir ahora (solo el servidor), ahora con la conversación y la nota anteriores.
drop function if exists public.sc_cards_due(int);
create function public.sc_cards_due(p_limit int default 10)
returns table (phone_key text, phone text, name text, customer_id uuid, contact_id text, conversation_id text, note_id text, card text, card_hash text)
language plpgsql stable security definer set search_path = public as $$
declare today date := public.bogota_date(now());
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with cand as (
    select c.phone_key as k from public.customers c
     where c.last_seen_at >= now() - interval '60 days' or coalesce(c.stay_until, c.stay_from) >= today
    union
    select public.phone_key(b.holder_phone) from public.bookings b
     where b.date >= today and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested')
    union
    select public.phone_key(p.holder_phone) from public.prospects p where p.status = 'open'
  ),
  x as (select cand.k, public.sc_card_text(cand.k) as j from cand where cand.k is not null)
  select x.k, x.j ->> 'phone', x.j ->> 'name', (x.j ->> 'customer_id')::uuid,
         coalesce(s.contact_id, (select p.superchat_contact_id from public.prospects p
                                  where public.phone_key(p.holder_phone) = x.k order by p.created_at desc limit 1)),
         s.conversation_id, s.note_id,
         x.j ->> 'text', md5(x.j ->> 'text')
    from x left join public.sc_cards s on s.phone_key = x.k
   where x.j is not null
     and (s.phone_key is null
          or (s.status = 'ok' and s.card_hash is distinct from md5(x.j ->> 'text'))
          or (s.status = 'error' and s.tried_at < now() - interval '30 minutes')
          or (s.status = 'no_contact' and (s.card_hash is distinct from md5(x.j ->> 'text') or s.tried_at < now() - interval '1 day')))
   order by s.tried_at nulls first, x.k
   limit greatest(1, least(50, coalesce(p_limit, 10)));
end $$;
revoke all on function public.sc_cards_due(int) from public, anon, authenticated;
grant execute on function public.sc_cards_due(int) to service_role;

-- Cómo salió (solo el servidor): con la conversación y la nota nueva. Un error no borra lo que había.
drop function if exists public.sc_card_done(text, text, text, text, text);
create or replace function public.sc_card_done(p_key text, p_contact text, p_hash text, p_status text, p_error text default null,
                                               p_conversation text default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('ok', 'no_contact', 'error') then raise exception 'invalid_data'; end if;
  insert into public.sc_cards (phone_key, contact_id, card_hash, synced_at, tried_at, status, error, conversation_id, note_id)
  values (p_key, p_contact, p_hash, case when p_status = 'ok' then now() end, now(), p_status, left(p_error, 80), p_conversation,
          case when p_status = 'ok' then p_note end)
  on conflict (phone_key) do update
    set contact_id = coalesce(excluded.contact_id, public.sc_cards.contact_id),
        card_hash = excluded.card_hash,
        synced_at = coalesce(excluded.synced_at, public.sc_cards.synced_at),
        conversation_id = coalesce(excluded.conversation_id, public.sc_cards.conversation_id),
        note_id = case when p_status = 'ok' then excluded.note_id else public.sc_cards.note_id end,
        tried_at = now(), status = excluded.status, error = excluded.error;
end $$;
revoke all on function public.sc_card_done(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.sc_card_done(text, text, text, text, text, text, text) to service_role;

-- Encender o apagar: ya no hay que «conectar» nada antes.
create or replace function public.save_sc_card_settings(p_enabled boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_enabled is null then raise exception 'invalid_data'; end if;
  update public.sc_card_settings
     set enabled = p_enabled, updated_by = auth.uid(),
         paused_reason = case when p_enabled then null else paused_reason end, paused_at = case when p_enabled then null else paused_at end
   where singleton;
end $$;
revoke all on function public.save_sc_card_settings(boolean) from public, anon;
grant execute on function public.save_sc_card_settings(boolean) to authenticated;

-- Olvidar los dos campos viejos del contacto (después de que el servidor los borra de Superchat).
create or replace function public.sc_card_clear_attrs() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  update public.sc_card_settings set summary_attr = null, link_attr = null, updated_by = auth.uid() where singleton;
end $$;
revoke all on function public.sc_card_clear_attrs() from public, anon;
grant execute on function public.sc_card_clear_attrs() to authenticated;

create or replace function public.sc_card_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.sc_card_settings;
begin
  perform public.require_role('admin');
  select * into s from public.sc_card_settings where singleton;
  return jsonb_build_object(
    'enabled', s.enabled, 'old_fields', s.summary_attr is not null or s.link_attr is not null,
    'paused_reason', s.paused_reason, 'paused_at', s.paused_at, 'updated_at', s.updated_at,
    'counts', (select jsonb_build_object('ok', count(*) filter (where status = 'ok'), 'no_contact', count(*) filter (where status = 'no_contact'),
                                         'error', count(*) filter (where status = 'error'), 'last_synced_at', max(synced_at))
                 from public.sc_cards));
end $$;
revoke all on function public.sc_card_summary() from public, anon;
grant execute on function public.sc_card_summary() to authenticated;

create or replace function public.sc_card_preview(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k text := public.phone_key(p_phone); j jsonb; c public.sc_cards;
begin
  perform public.require_role('admin');
  if k is null then raise exception 'invalid_phone'; end if;
  j := public.sc_card_text(k);
  if j is null then raise exception 'not_found'; end if;
  select * into c from public.sc_cards where phone_key = k;
  return j || jsonb_build_object('phone_key', k, 'hash', md5(j ->> 'text'),
    'contact_id', coalesce(c.contact_id, (select p.superchat_contact_id from public.prospects p where public.phone_key(p.holder_phone) = k order by p.created_at desc limit 1)),
    'conversation_id', c.conversation_id, 'note_id', c.note_id, 'status', c.status, 'synced_at', c.synced_at, 'error', c.error);
end $$;
revoke all on function public.sc_card_preview(text) from public, anon;
grant execute on function public.sc_card_preview(text) to authenticated;
