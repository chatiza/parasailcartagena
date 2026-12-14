-- ============================================================================================================
-- Venta cruzada AUTOMÁTICA (parte B): Campañas → Automática.
--
-- Una vez al día, desde la hora elegida (Colombia), el servidor arma una campaña «Venta cruzada automática · <día>» con los clientes que:
--   · tuvieron una actividad comprada hace `days_after` días (1 = ayer),
--   · siguen en Cartagena y NO se van hoy (salida después de hoy; sin fecha de salida, si llegaron hace 5 días o menos),
--   · no tienen otra actividad comprada desde hoy,
--   · no recibieron ya este mensaje en este mismo viaje (auto_cross_sell_sent: uno por cliente y por viaje),
--   · y pasan las reglas de siempre de Campañas (no contactar, autorización, +1, descanso entre campañas, ya en cola, variables completas).
-- La campaña sale por la cola de siempre: interruptor general, horario, días, topes y ritmo de Campañas → Ajustes; sus resultados y las
-- «ventas después del envío» se ven en su detalle, como cualquier campaña.
--
--  · auto_cross_sell (una fila): encendida o no (APAGADA por defecto), plantilla, variables, hora, días después y autorización.
--  · auto_cross_sell_sent: a quién ya se le escribió en qué viaje (para no repetir).
--  · auto_cross_sell_candidates(p_days_after): quiénes cumplen hoy las condiciones de Cartagena y la compra (solo administrador o servidor).
--
-- SOLO AGREGA (dos tablas y una función). Solo el administrador ve y cambia los ajustes; el servidor escribe el registro. Es idempotente.
-- ============================================================================================================

create table if not exists public.auto_cross_sell (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  template_id text check (template_id is null or template_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  template_name text not null default '' check (char_length(template_name) <= 200),
  template_category text not null default '' check (char_length(template_category) <= 40),
  template_body text not null default '' check (char_length(template_body) <= 2000),
  mapping jsonb not null default '[]'::jsonb check (jsonb_typeof(mapping) = 'array'),
  send_hour smallint not null default 10 check (send_hour between 6 and 20),         -- desde esta hora (Colombia) se arma la del día
  days_after smallint not null default 1 check (days_after between 1 and 3),          -- 1 = al día siguiente de su actividad
  consent text not null default 'yes' check (consent in ('yes', 'yes_unknown')),      -- solo quien autorizó / también sin dato
  last_run_on date,                                                                   -- el día que ya se armó (una vez al día)
  last_result jsonb,                                                                  -- qué pasó la última vez (cuántos, por qué no)
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint auto_cross_sell_ready check (not enabled or template_id is not null)
);
comment on table public.auto_cross_sell is 'Venta cruzada automática (Campañas → Automática): una campaña al día con los clientes en Cartagena sin otra actividad. Apagada por defecto.';
insert into public.auto_cross_sell (singleton) values (true) on conflict (singleton) do nothing;

create table if not exists public.auto_cross_sell_sent (
  phone_key text not null check (phone_key ~ '^[0-9]{7,10}$'),
  trip_from date not null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (phone_key, trip_from)
);
comment on table public.auto_cross_sell_sent is 'A quién ya le escribió la venta cruzada automática y en qué viaje (uno por cliente y por viaje).';

drop trigger if exists auto_cross_sell_touch on public.auto_cross_sell;
create trigger auto_cross_sell_touch before update on public.auto_cross_sell for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_auto_cross_sell on public.auto_cross_sell;
create trigger audit_auto_cross_sell after update on public.auto_cross_sell for each row
  when (old.enabled is distinct from new.enabled or old.template_id is distinct from new.template_id or old.mapping is distinct from new.mapping
        or old.send_hour is distinct from new.send_hour or old.days_after is distinct from new.days_after or old.consent is distinct from new.consent)
  execute function public.audit_row();

-- ---------- RLS: solo el administrador (el servidor usa la llave de servicio) ----------
alter table public.auto_cross_sell enable row level security;
alter table public.auto_cross_sell_sent enable row level security;
revoke all on public.auto_cross_sell, public.auto_cross_sell_sent from anon, authenticated;
grant select, update on public.auto_cross_sell to authenticated;
grant select on public.auto_cross_sell_sent to authenticated;
grant all on public.auto_cross_sell, public.auto_cross_sell_sent to service_role;
drop policy if exists auto_cross_sell_admin on public.auto_cross_sell;
create policy auto_cross_sell_admin on public.auto_cross_sell for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists auto_cross_sell_sent_admin on public.auto_cross_sell_sent;
create policy auto_cross_sell_sent_admin on public.auto_cross_sell_sent for select to authenticated using (public.is_admin());

-- ---------- Quiénes cumplen hoy ----------
create or replace function public.auto_cross_sell_candidates(p_days_after int default 1)
returns table (phone text, phone_key text, trip_from date, name text)
language sql stable security definer set search_path = public as $$
  with t as (select public.bogota_date(now()) as today, greatest(1, least(3, coalesce(p_days_after, 1))) as d)
  select public.e164_phone(c.phone), c.phone_key, c.stay_from, c.name
    from public.customers c, t
   where (public.is_admin() or public.is_system())
     and public.e164_phone(c.phone) is not null
     and c.stay_from is not null and c.stay_from <= t.today
     -- Sigue en Cartagena y no se va hoy.
     and (c.stay_until > t.today or (c.stay_until is null and c.stay_from >= t.today - 5))
     -- Su actividad fue hace d días…
     and exists (select 1 from public.bookings b
                  where public.phone_key(b.holder_phone) = c.phone_key and b.date = t.today - t.d
                    and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))
     -- …y no tiene otra desde hoy.
     and not exists (select 1 from public.bookings b
                      where public.phone_key(b.holder_phone) = c.phone_key and b.date >= t.today
                        and b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed'))
     -- Una vez por viaje.
     and not exists (select 1 from public.auto_cross_sell_sent s where s.phone_key = c.phone_key and s.trip_from = c.stay_from)
   order by c.stay_from, c.phone_key
$$;
revoke all on function public.auto_cross_sell_candidates(int) from public, anon;
grant execute on function public.auto_cross_sell_candidates(int) to authenticated, service_role;
