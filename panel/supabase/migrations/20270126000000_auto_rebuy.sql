-- ============================================================================================================
-- PASO 9 del CRM · RECOMPRA AUTOMÁTICA (Campañas → Automática → Recompra).
--
-- Una vez al día, desde la hora elegida (Colombia), el servidor arma una campaña «Recompra automática · <día>» con los clientes que:
--   · viajaron hace un año y se acerca el aniversario de su viaje: su experiencia fue hace un año menos `lead_days` días (45 por defecto:
--     les llega con tiempo para planear la misma temporada). Si un día no se armó, se recupera en los 6 días siguientes;
--   · no volvieron después de ese viaje ni tienen algo comprado a futuro;
--   · no recibieron este mensaje en los últimos 300 días (uno al año);
--   · y pasan las reglas de siempre de Campañas (no contactar, autorización, descanso entre campañas, ya en cola, variables completas).
-- La plantilla puede usar, además de los datos del cliente, «Experiencia del viaje» (Parasail, Parasail…), «Mes del viaje» (diciembre) y
-- «Código de referido» (su código del Paso 8; si no tiene, se le crea al armar la campaña con el programa de referidos encendido).
-- La campaña sale por la cola de siempre y sus resultados y «ventas después del envío» se ven en su detalle, como cualquier campaña.
--
--  · auto_rebuy (una fila): encendida o no (APAGADA por defecto), plantilla, variables, hora, días antes del aniversario y autorización.
--  · auto_rebuy_sent: a quién ya se le escribió y cuándo (uno al año).
--  · auto_rebuy_candidates(p_lead_days): quiénes cumplen hoy (solo administrador o servidor).
--  · auto_rebuy_prepare_codes(p_lead_days): crea el código de referido de los que no tienen (solo el servidor, al armar la campaña).
--  · referral_codes.source admite 'rebuy' (códigos creados por la recompra).
--
-- SOLO AGREGA (dos tablas y dos funciones) y amplía una regla de referral_codes. Solo el administrador ve y cambia los ajustes; el servidor
-- escribe el registro. Es idempotente.
-- ============================================================================================================

create table if not exists public.auto_rebuy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  template_id text check (template_id is null or template_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  template_name text not null default '' check (char_length(template_name) <= 200),
  template_category text not null default '' check (char_length(template_category) <= 40),
  template_body text not null default '' check (char_length(template_body) <= 2000),
  mapping jsonb not null default '[]'::jsonb check (jsonb_typeof(mapping) = 'array'),
  send_hour smallint not null default 10 check (send_hour between 6 and 20),          -- desde esta hora (Colombia) se arma la del día
  lead_days smallint not null default 45 check (lead_days between 15 and 90),         -- cuántos días antes del aniversario del viaje
  consent text not null default 'yes' check (consent in ('yes', 'yes_unknown')),       -- solo quien autorizó / también sin dato
  last_run_on date,                                                                    -- el día que ya se armó (una vez al día)
  last_result jsonb,                                                                   -- qué pasó la última vez (cuántos, por qué no)
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint auto_rebuy_ready check (not enabled or template_id is not null)
);
comment on table public.auto_rebuy is 'Recompra automática (Campañas → Automática): una campaña al día con los clientes que viajaron hace un año. Apagada por defecto.';
insert into public.auto_rebuy (singleton) values (true) on conflict (singleton) do nothing;

create table if not exists public.auto_rebuy_sent (
  phone_key text not null check (phone_key ~ '^[0-9]{7,10}$'),
  sent_on date not null,
  trip_from date not null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (phone_key, sent_on)
);
comment on table public.auto_rebuy_sent is 'A quién le escribió la recompra automática, cuándo y por qué viaje (uno al año por cliente).';
create index if not exists auto_rebuy_sent_recent_idx on public.auto_rebuy_sent (phone_key, sent_on desc);

drop trigger if exists auto_rebuy_touch on public.auto_rebuy;
create trigger auto_rebuy_touch before update on public.auto_rebuy for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_auto_rebuy on public.auto_rebuy;
create trigger audit_auto_rebuy after update on public.auto_rebuy for each row
  when (old.enabled is distinct from new.enabled or old.template_id is distinct from new.template_id or old.mapping is distinct from new.mapping
        or old.send_hour is distinct from new.send_hour or old.lead_days is distinct from new.lead_days or old.consent is distinct from new.consent)
  execute function public.audit_row();

-- ---------- RLS: solo el administrador (el servidor usa la llave de servicio) ----------
alter table public.auto_rebuy enable row level security;
alter table public.auto_rebuy_sent enable row level security;
revoke all on public.auto_rebuy, public.auto_rebuy_sent from anon, authenticated;
grant select, update on public.auto_rebuy to authenticated;
grant select on public.auto_rebuy_sent to authenticated;
grant all on public.auto_rebuy, public.auto_rebuy_sent to service_role;
drop policy if exists auto_rebuy_admin on public.auto_rebuy;
create policy auto_rebuy_admin on public.auto_rebuy for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists auto_rebuy_sent_admin on public.auto_rebuy_sent;
create policy auto_rebuy_sent_admin on public.auto_rebuy_sent for select to authenticated using (public.is_admin());

-- Los códigos de referido que crea la recompra quedan marcados como tales.
alter table public.referral_codes drop constraint if exists referral_codes_source_check;
alter table public.referral_codes add constraint referral_codes_source_check check (source in ('review', 'staff', 'rebuy'));

-- ---------- Quiénes cumplen hoy ----------
-- El viaje: las reservas vendidas (que no fueron «no asistió») con fecha en la ventana de hoy: un año antes de hoy + lead_days (y los 6
-- días anteriores, por si un día no se armó). Su «Experiencia del viaje» son los planes de esa semana del viaje.
create or replace function public.auto_rebuy_candidates(p_lead_days int default 45)
returns table (phone text, phone_key text, trip_from date, name text, plan text, trip_month text, referral_code text)
language sql stable security definer set search_path = public as $$
  with t as (
    select public.bogota_date(now()) as today,
           (public.bogota_date(now()) + greatest(15, least(90, coalesce(p_lead_days, 45))) - interval '1 year')::date as hi
  ),
  trips as (
    select public.phone_key(b.holder_phone) as k, min(b.date) as trip_from
      from public.bookings b, t
     where b.date between t.hi - 6 and t.hi
       and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')
       and b.attendance_status <> 'no_show'
       and public.phone_key(b.holder_phone) is not null
     group by 1
  )
  select public.e164_phone(c.phone), c.phone_key, tr.trip_from, c.name,
         (select string_agg(distinct public.booking_plan_label(b.plan_name, b.experience_id), ', ')
            from public.bookings b
           where public.phone_key(b.holder_phone) = c.phone_key and b.date between tr.trip_from and tr.trip_from + 10
             and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed')),
         (array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'])[extract(month from tr.trip_from)::int],
         (select rc.code from public.referral_codes rc where rc.phone_key = c.phone_key and rc.active)
    from trips tr join public.customers c on c.phone_key = tr.k, t
   where (public.is_admin() or public.is_system())
     and public.e164_phone(c.phone) is not null
     -- No volvió después de ese viaje ni tiene algo comprado a futuro.
     and not exists (select 1 from public.bookings b
                      where public.phone_key(b.holder_phone) = c.phone_key and b.date > tr.trip_from + 10
                        and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))
     -- Uno al año.
     and not exists (select 1 from public.auto_rebuy_sent s where s.phone_key = c.phone_key and s.sent_on > t.today - 300)
   order by tr.trip_from, c.phone_key
$$;
revoke all on function public.auto_rebuy_candidates(int) from public, anon;
grant execute on function public.auto_rebuy_candidates(int) to authenticated, service_role;

-- ---------- Al armar la campaña: el código de referido de quien no tiene (con el programa de referidos encendido) ----------
create or replace function public.auto_rebuy_prepare_codes(p_lead_days int default 45) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; x record;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not coalesce((select enabled from public.referral_settings where singleton), false) then return 0; end if;
  for x in select * from public.auto_rebuy_candidates(p_lead_days) where referral_code is null loop
    begin
      perform public.referral_code_for(x.phone, x.name, 'rebuy', null);
      n := n + 1;
    exception when others then
      raise warning 'recompra: no se pudo crear el código de referido de %: %', x.phone_key, sqlerrm;
    end;
  end loop;
  return n;
end $$;
revoke all on function public.auto_rebuy_prepare_codes(int) from public, anon, authenticated;
grant execute on function public.auto_rebuy_prepare_codes(int) to service_role;
