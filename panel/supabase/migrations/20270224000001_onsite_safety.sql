-- ============================================================================================================
-- «Todo en la actividad» con seguridad (fase 2 de las formas de pago, 20270223000000_quote_pay_plans.sql):
--
--  1. LÍMITES POR PRODUCTO (Productos → editar): si el producto permite «Todo en la actividad» y hasta cuántas personas.
--       product_onsite_rules(product_id, allowed, max_pax)      sin fila = se permite, sin tope (como hoy).
--       admin_set_product_onsite(producto, permite, tope)        solo el administrador.
--  2. HISTORIAL DE «NO LLEGÓ»: un cliente con una reserva marcada «No llegó» (attendance_status = 'no_show') en los últimos 12 meses no
--     puede reservar sin pagar: se le pide abono.
--       onsite_check(celular, productos)   para el cotizador: ¿se permite? y por qué no (no llegó / producto / personas).
--     set_quote_pay_plan lo vuelve a revisar al guardar. El ADMINISTRADOR puede saltarse los límites (decide él).
--  3. RECONFIRMACIÓN EL DÍA ANTERIOR: el recordatorio `recordatorio_reserva_manana` trae los botones «Sí, ahí estaré» y «Necesito
--     cambiar la fecha». La respuesta queda en la reserva y, si no responde en 90 minutos, se le avisa al asesor (una sola vez).
--       bookings.day_before_reply / day_before_replied_at / day_before_unanswered_at
--       record_day_before_reply(celular, respuesta)   (servidor) el cliente tocó un botón.
--       claim_day_before_unanswered(límite)            (servidor) reservas recordadas que no respondieron: una sola vez.
--
-- SOLO AGREGA (una tabla, columnas y funciones) y reemplaza set_quote_pay_plan con lo mismo de antes más la revisión. Es idempotente y va
-- dentro de una transacción. Requiere aplicar-formas-de-pago.sql. Si se publica el código antes, nada se rompe: sin límites ni historial.
-- ============================================================================================================
begin;

-- ---------- 1. Límites por producto ----------
create table if not exists public.product_onsite_rules (
  product_id uuid primary key references public.sale_products (id) on delete cascade,
  allowed boolean not null default true,
  max_pax int check (max_pax is null or max_pax between 1 and 200),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.product_onsite_rules is '«Todo en la actividad» por producto: si se permite y hasta cuántas personas (adultos + niños). Sin fila = se permite, sin tope.';
alter table public.product_onsite_rules enable row level security;
revoke all on public.product_onsite_rules from anon, authenticated;
grant select on public.product_onsite_rules to authenticated;
drop policy if exists product_onsite_rules_staff_select on public.product_onsite_rules;
create policy product_onsite_rules_staff_select on public.product_onsite_rules for select to authenticated using (public.app_role() in ('admin', 'advisor'));
drop trigger if exists audit_product_onsite_rules on public.product_onsite_rules;
create trigger audit_product_onsite_rules after insert or update or delete on public.product_onsite_rules for each row execute function public.audit_row();

create or replace function public.admin_set_product_onsite(p_id uuid, p_allowed boolean, p_max_pax int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if not exists (select 1 from public.sale_products where id = p_id) then raise exception 'not_found'; end if;
  if p_max_pax is not null and (p_max_pax < 1 or p_max_pax > 200) then raise exception 'invalid_data'; end if;
  if coalesce(p_allowed, true) and p_max_pax is null then
    delete from public.product_onsite_rules where product_id = p_id;
  else
    insert into public.product_onsite_rules (product_id, allowed, max_pax, updated_by) values (p_id, coalesce(p_allowed, true), p_max_pax, auth.uid())
    on conflict (product_id) do update set allowed = excluded.allowed, max_pax = excluded.max_pax, updated_at = now(), updated_by = auth.uid();
  end if;
end $$;
revoke all on function public.admin_set_product_onsite(uuid, boolean, int) from public, anon;
grant execute on function public.admin_set_product_onsite(uuid, boolean, int) to authenticated;

-- ---------- 2. ¿Se permite «Todo en la actividad»? ----------
-- items: [{product_id, name, adults, children}]. Devuelve {ok, no_shows, last_no_show, blocked: [{name, reason, max_pax}]}.
-- Los «No llegó» se cuentan por los últimos 10 dígitos del celular (en cualquier formato), de los últimos 12 meses.
create or replace function public.onsite_check_core(p_phone text, p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); n int := 0; last date; it jsonb; r public.product_onsite_rules;
        pid uuid; pax int; blocked jsonb := '[]'::jsonb; nm text;
begin
  if length(d) = 10 then
    select count(*), max(b.date) into n, last from public.bookings b
     where b.attendance_status = 'no_show' and b.date >= public.bogota_date(now()) - 365
       and right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) = d;
  end if;
  if p_items is not null and jsonb_typeof(p_items) = 'array' then
    for it in select value from jsonb_array_elements(p_items) limit 20 loop
      begin
        pid := nullif(it->>'product_id', '')::uuid;
        pax := greatest(coalesce((it->>'adults')::int, 0), 0) + greatest(coalesce((it->>'children')::int, 0), 0);
      exception when others then continue;
      end;
      if pid is null then continue; end if;
      select * into r from public.product_onsite_rules where product_id = pid;
      if not found then continue; end if;
      nm := left(coalesce(nullif(btrim(it->>'name'), ''), (select name from public.sale_products where id = pid), 'Producto'), 120);
      if not r.allowed then
        blocked := blocked || jsonb_build_object('name', nm, 'reason', 'not_allowed');
      elsif r.max_pax is not null and pax > r.max_pax then
        blocked := blocked || jsonb_build_object('name', nm, 'reason', 'max_pax', 'max_pax', r.max_pax);
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', n = 0 and jsonb_array_length(blocked) = 0, 'no_shows', n, 'last_no_show', last, 'blocked', blocked);
end $$;
revoke all on function public.onsite_check_core(text, jsonb) from public, anon, authenticated;

-- Para el cotizador (asesor y administrador): solo dice cuántos «No llegó» y cuándo, nunca de qué reserva ni de quién era.
create or replace function public.onsite_check(p_phone text, p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  return public.onsite_check_core(p_phone, p_items);
end $$;
revoke all on function public.onsite_check(text, jsonb) from public, anon;
grant execute on function public.onsite_check(text, jsonb) to authenticated;

-- set_quote_pay_plan: lo mismo de antes y, en 'onsite', la revisión (el administrador se la puede saltar).
create or replace function public.set_quote_pay_plan(p_quote uuid, p_plan text) returns void
language plpgsql security definer set search_path = public as $$
declare q public.quotes; r text; chk jsonb;
begin
  r := public.require_role('admin', 'advisor');
  select * into q from public.quotes where id = p_quote for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'open' then raise exception 'quote_closed'; end if;
  if coalesce(p_plan, '') not in ('deposit', 'commission', 'onsite') then raise exception 'invalid_pay_plan'; end if;
  if p_plan = 'onsite' and q.online_paid_cop is not null then raise exception 'already_paid_online'; end if;
  if p_plan = 'onsite' and r <> 'admin' then
    chk := public.onsite_check_core(q.phone, (select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'name', i.name, 'adults', i.adults, 'children', i.children))
                                                from public.quote_items i where i.quote_id = q.id));
    if (chk->>'no_shows')::int > 0 then raise exception 'onsite_no_show'; end if;
    if not (chk->>'ok')::boolean then raise exception 'onsite_not_allowed'; end if;
  end if;
  update public.quotes
     set pay_plan = p_plan,
         deposit_cop = case when p_plan = 'onsite' then 0 else deposit_cop end,
         bold_link_id = case when p_plan = 'onsite' then null else bold_link_id end,
         bold_link_url = case when p_plan = 'onsite' then null else bold_link_url end,
         bold_link_amount = case when p_plan = 'onsite' then null else bold_link_amount end,
         bold_link_at = case when p_plan = 'onsite' then null else bold_link_at end
   where id = q.id;
end $$;
revoke all on function public.set_quote_pay_plan(uuid, text) from public, anon;
grant execute on function public.set_quote_pay_plan(uuid, text) to authenticated;

-- ---------- 3. Reconfirmación el día anterior ----------
alter table public.bookings add column if not exists day_before_reply text;
alter table public.bookings add column if not exists day_before_replied_at timestamptz;
alter table public.bookings add column if not exists day_before_unanswered_at timestamptz;
do $$ begin
  alter table public.bookings add constraint bookings_day_before_reply_check check (day_before_reply is null or day_before_reply in ('yes', 'change'));
exception when duplicate_object then null; end $$;
comment on column public.bookings.day_before_reply is 'Respuesta al recordatorio del día anterior: yes («Sí, ahí estaré») · change («Necesito cambiar la fecha»).';
comment on column public.bookings.day_before_unanswered_at is 'Cuándo se le avisó al asesor que el cliente no respondió el recordatorio del día anterior (una sola vez).';

-- El cliente tocó un botón del recordatorio: queda en sus reservas recordadas de hoy y mañana que aún no tienen respuesta. Devuelve esas
-- reservas (vacío si no hay ninguna: el mensaje no era para esto).
create or replace function public.record_day_before_reply(p_phone text, p_reply text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); res jsonb; today date := public.bogota_date(now());
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(d) <> 10 or coalesce(p_reply, '') not in ('yes', 'change') then return '[]'::jsonb; end if;
  with u as (
    update public.bookings b set day_before_reply = p_reply, day_before_replied_at = now()
     where b.day_before_reminded_at is not null and b.day_before_reply is null
       and b.date between today and today + 1
       and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested')
       and right(regexp_replace(coalesce(b.holder_phone, ''), '\D', '', 'g'), 10) = d
    returning b.id, b.holder_name, b.holder_phone, b.plan_name, b.experience_id, b.slot_id, b.start_time, b.date, b.advisor_id,
              b.total_cop - coalesce(b.discount_cop, 0) as total)
  select coalesce(jsonb_agg(to_jsonb(u) order by u.date, u.start_time), '[]'::jsonb) into res from u;
  return res;
end $$;
revoke all on function public.record_day_before_reply(text, text) from public, anon, authenticated;
grant execute on function public.record_day_before_reply(text, text) to service_role;

-- Recordadas hace más de 90 minutos, sin respuesta, sin ningún pago y con la actividad de hoy en adelante: una sola vez por reserva.
create or replace function public.claim_day_before_unanswered(p_limit int default 40) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  with c as (
    select b.id from public.bookings b
     where b.day_before_reminded_at is not null and b.day_before_reminded_at < now() - interval '90 minutes'
       and b.day_before_reply is null and b.day_before_unanswered_at is null
       and b.date >= public.bogota_date(now())
       and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested')
       and public.net_paid(b.id) = 0
     order by b.date, b.start_time
     limit greatest(1, least(coalesce(p_limit, 40), 200))
     for update skip locked),
  u as (
    update public.bookings b set day_before_unanswered_at = now() from c where b.id = c.id
    returning b.id, b.holder_name, b.holder_phone, b.plan_name, b.experience_id, b.slot_id, b.start_time, b.date, b.advisor_id,
              b.total_cop - coalesce(b.discount_cop, 0) as total)
  select coalesce(jsonb_agg(to_jsonb(u) order by u.date, u.start_time), '[]'::jsonb) into res from u;
  return res;
end $$;
revoke all on function public.claim_day_before_unanswered(int) from public, anon, authenticated;
grant execute on function public.claim_day_before_unanswered(int) to service_role;

commit;
