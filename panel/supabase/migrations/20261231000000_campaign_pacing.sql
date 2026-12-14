-- ============================================================================================================
-- Comunicación → Campañas: cómo se reparten los mensajes de CADA campaña (para que no salgan todos de una).
--
--  · pace_mode = 'fast'    → lo más rápido posible (el ritmo máximo de Ajustes, uno a uno dentro de cada minuto).
--  · pace_mode = 'spread'  → repartidos en `pace_minutes` minutos: salen unos ceil(total / pace_minutes) por minuto.
--  · pace_mode = 'batches' → por tandas: `batch_size` mensajes y luego esperar `batch_every` minutos (`batch_left` y
--                            `next_batch_at` llevan la tanda en curso).
--  · start_at              → desde cuándo puede salir (ahora, o una fecha y hora programadas).
-- Siempre manda además lo de Ajustes: interruptor, horario, días, topes diario y mensual y el ritmo máximo por minuto.
--
-- SOLO AGREGA columnas (con valores de partida que dejan las campañas existentes como estaban: «lo más rápido posible»,
-- desde ya) y una función. Es idempotente. Requiere 20261230000000_whatsapp_campaigns.sql.
-- ============================================================================================================

alter table public.campaigns add column if not exists pace_mode text not null default 'fast';
alter table public.campaigns add column if not exists pace_minutes integer;
alter table public.campaigns add column if not exists batch_size integer;
alter table public.campaigns add column if not exists batch_every integer;
alter table public.campaigns add column if not exists start_at timestamptz not null default now();
alter table public.campaigns add column if not exists batch_left integer not null default 0;
alter table public.campaigns add column if not exists next_batch_at timestamptz;

alter table public.campaigns drop constraint if exists campaigns_pace_ok;
alter table public.campaigns add constraint campaigns_pace_ok check (
  pace_mode in ('fast', 'spread', 'batches')
  and (pace_minutes is null or pace_minutes between 5 and 43200)          -- de 5 minutos a 30 días
  and (batch_size is null or batch_size between 1 and 5000)
  and (batch_every is null or batch_every between 1 and 1440)            -- hasta un día entre tandas
  and batch_left >= 0
  and (pace_mode <> 'spread' or pace_minutes is not null)
  and (pace_mode <> 'batches' or (batch_size is not null and batch_every is not null))
);
comment on column public.campaigns.pace_mode is 'Cómo se reparten los mensajes: fast (lo más rápido posible) · spread (en pace_minutes minutos) · batches (batch_size cada batch_every minutos)';
comment on column public.campaigns.start_at is 'Desde cuándo puede salir la campaña (programada). Antes de esta hora no se envía nada.';

-- Toma hasta `p_limit` pendientes de UNA campaña (la que el servidor decidió que le toca según su ritmo). Mismas reglas que
-- campaign_claim: lo «enviando» de más de 10 minutos pasa a «unknown», quien se dio de baja se cancela, y FOR UPDATE SKIP LOCKED.
create or replace function public.campaign_claim_for(p_campaign uuid, p_limit int)
returns table (id uuid, campaign_id uuid, phone text, variables text[], attempts smallint, contact_id uuid, template_id text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;

  update public.campaign_recipients r
     set status = 'unknown', claimed_at = null,
         error_type = 'interrupted', error_detail = 'El envío se cortó antes de saber si Superchat lo aceptó. Revísalo antes de reintentar.'
   where r.campaign_id = p_campaign and r.status = 'sending' and r.claimed_at < now() - interval '10 minutes';

  update public.campaign_recipients r
     set status = 'cancelled', error_type = 'opted_out', error_detail = 'Pidió no recibir más mensajes antes de que saliera.'
   where r.campaign_id = p_campaign and r.status = 'pending'
     and exists (select 1 from public.campaign_optouts o where o.phone = r.phone);

  return query
  with picked as (
    select r.id
      from public.campaign_recipients r
      join public.campaigns c on c.id = r.campaign_id
     where r.campaign_id = p_campaign and r.status = 'pending' and (r.next_attempt_at is null or r.next_attempt_at <= now())
       and c.status = 'sending' and c.start_at <= now()
     order by r.created_at, r.id
     limit greatest(least(coalesce(p_limit, 0), 200), 0)
     for update of r skip locked
  )
  update public.campaign_recipients r
     set status = 'sending', claimed_at = now()
    from picked, public.campaigns c
   where r.id = picked.id and c.id = r.campaign_id
  returning r.id, r.campaign_id, r.phone, r.variables, r.attempts, r.contact_id, c.template_id;
end $$;
revoke all on function public.campaign_claim_for(uuid, int) from public, anon, authenticated;
grant execute on function public.campaign_claim_for(uuid, int) to service_role;
