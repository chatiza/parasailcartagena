-- ============================================================================================================
-- Cotizaciones: el envío por WhatsApp en 4 pasos, con registro de cada paso (sin mensajes repetidos)
--
-- «Guardar y enviar» / «Enviar cotización» mandan 4 mensajes, en este orden y uno a la vez:
--   1) presentación con el enlace · 2) el PDF · 3) «¿reservas por la web o te ayudo por aquí?» · 4) el abono para asegurar.
-- Superchat no evita duplicados (no tiene llave de idempotencia), así que cada envío («corrida») queda aquí, paso por paso:
--   · quote_wa_sends: una fila por corrida (su id lo pone el panel). `steps` = {"1": {"id": <mensaje de Superchat>, "at", "ok_at",
--     "confirmed"}, …}. Un paso con `ok_at` ya salió: reintentar NUNCA lo repite. Un paso con `id` y sin `ok_at` ya lo aceptó Superchat:
--     se revisa su estado en vez de reenviarlo. Si un paso falla queda `failed_step` / `failed_reason` y se puede retomar desde ahí.
--   · quote_wa_step(...): la ÚNICA puerta para escribirla (solo el servidor). Bloquea la cotización mientras decide, así dos clics, dos
--     pestañas o dos asesores no mandan lo mismo dos veces.
--   · Solo al terminar el paso 4 la cotización queda «enviada» (sent_at, wa_sent_at, wa_sends), como antes; un envío a medias no cuenta.
--   · Tabla aparte (no columnas de quotes) para no llenar Auditoría: cada cambio de quotes queda en audit_log.
--
-- Solo agrega una tabla y una función. Idempotente y en una transacción.
-- ORDEN: aplicar ANTES de publicar el sitio nuevo (el panel nuevo la usa para enviar).
-- ============================================================================================================
begin;

create table if not exists public.quote_wa_sends (
  id uuid primary key,
  quote_id uuid not null references public.quotes(id) on delete cascade,
  started_by uuid,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  steps jsonb not null default '{}'::jsonb,
  claim_step int,
  claim_at timestamptz,
  failed_step int,
  failed_reason text,
  failed_at timestamptz,
  done_at timestamptz
);
create index if not exists quote_wa_sends_quote_idx on public.quote_wa_sends (quote_id, started_at desc);

-- La ve el mismo equipo que ve las cotizaciones (administrador y asesores); nadie la escribe directo, solo quote_wa_step.
alter table public.quote_wa_sends enable row level security;
revoke all on public.quote_wa_sends from public, anon, authenticated;
grant select on public.quote_wa_sends to authenticated;
grant all on public.quote_wa_sends to service_role;
drop policy if exists quote_wa_sends_staff_select on public.quote_wa_sends;
create policy quote_wa_sends_staff_select on public.quote_wa_sends for select to authenticated using (public.app_role() in ('admin', 'advisor'));

-- p_event:
--   begin       ¿se puede mandar el paso p_step de la corrida p_run? → {action: send | check | done, message_id} o {error}
--               (paso 1 con una corrida nueva la crea; un paso ya salido responde done; uno aceptado y sin confirmar, check)
--   accepted    Superchat aceptó el mensaje (p_message_id): se guarda ANTES de esperar su estado, para no reenviarlo si algo se corta
--   ok          WhatsApp lo confirmó (sent/received/read) · unconfirmed: Superchat lo procesó pero WhatsApp aún no confirma
--   failed      no salió (p_reason): el paso queda pendiente para reintentarlo
create or replace function public.quote_wa_step(p_quote uuid, p_run uuid, p_step int, p_event text, p_by uuid default null,
                                                p_message_id text default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare r public.quote_wa_sends; st jsonb; k int; t timestamptz := now();
begin
  if p_step is null or p_step not between 1 and 4 or p_event is null or p_event not in ('begin', 'accepted', 'ok', 'unconfirmed', 'failed') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Una decisión a la vez por cotización.
  perform 1 from public.quotes where id = p_quote for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  select * into r from public.quote_wa_sends where id = p_run;
  if found and r.quote_id <> p_quote then return jsonb_build_object('error', 'send_not_found'); end if;

  if p_event = 'begin' then
    if r.id is null then
      if p_step <> 1 then return jsonb_build_object('error', 'send_not_found'); end if;
      -- Otro envío de esta misma cotización va en curso (lo dejó de mover hace menos de 2 minutos y no terminó ni falló).
      if exists (select 1 from public.quote_wa_sends s where s.quote_id = p_quote and s.done_at is null and s.failed_at is null
                   and s.updated_at > t - interval '2 minutes') then
        return jsonb_build_object('error', 'send_in_progress');
      end if;
      -- Uno completo hace menos de 1 minuto: un doble clic no la manda otra vez.
      if exists (select 1 from public.quote_wa_sends s where s.quote_id = p_quote and s.done_at > t - interval '1 minute') then
        return jsonb_build_object('error', 'quote_just_sent');
      end if;
      insert into public.quote_wa_sends (id, quote_id, started_by, started_at, updated_at, claim_step, claim_at)
      values (p_run, p_quote, p_by, t, t, 1, t);
      return jsonb_build_object('action', 'send');
    end if;
    -- Una corrida más nueva de esta cotización reemplazó a esta (p. ej. «Guardar y enviar» después de editarla).
    if exists (select 1 from public.quote_wa_sends s where s.quote_id = p_quote and s.id <> r.id and s.started_at > r.started_at) then
      return jsonb_build_object('error', 'send_replaced');
    end if;
    st := r.steps -> p_step::text;
    if st ->> 'ok_at' is not null then return jsonb_build_object('action', 'done', 'message_id', st ->> 'id'); end if;
    for k in 1 .. p_step - 1 loop
      if r.steps -> k::text ->> 'ok_at' is null then return jsonb_build_object('error', 'send_out_of_order'); end if;
    end loop;
    if st ->> 'id' is not null then
      update public.quote_wa_sends set claim_step = p_step, claim_at = t, updated_at = t where id = r.id;
      return jsonb_build_object('action', 'check', 'message_id', st ->> 'id');
    end if;
    -- Ese mismo paso lo está mandando otra petición ahora mismo.
    if r.claim_step = p_step and r.claim_at > t - interval '90 seconds' then return jsonb_build_object('error', 'send_in_progress'); end if;
    update public.quote_wa_sends set claim_step = p_step, claim_at = t, failed_step = null, failed_reason = null, failed_at = null, updated_at = t
    where id = r.id;
    return jsonb_build_object('action', 'send');
  end if;

  if r.id is null then return jsonb_build_object('error', 'send_not_found'); end if;

  if p_event = 'accepted' then
    if nullif(btrim(coalesce(p_message_id, '')), '') is null then raise exception 'invalid_input' using errcode = '22023'; end if;
    update public.quote_wa_sends set steps = jsonb_set(steps, array[p_step::text], jsonb_build_object('id', left(p_message_id, 120), 'at', t)), updated_at = t
    where id = r.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_event in ('ok', 'unconfirmed') then
    st := coalesce(r.steps -> p_step::text, '{}'::jsonb) || jsonb_build_object('ok_at', t, 'confirmed', p_event = 'ok');
    update public.quote_wa_sends
       set steps = jsonb_set(steps, array[p_step::text], st), claim_step = null, claim_at = null, updated_at = t,
           done_at = case when p_step = 4 then t else done_at end
     where id = r.id;
    -- Los 4 salieron: ahora sí la cotización queda enviada (una sola vez por corrida).
    if p_step = 4 and r.done_at is null then
      update public.quotes set sent_at = coalesce(sent_at, t), wa_sent_at = t, wa_sends = wa_sends + 1 where id = p_quote;
    end if;
    return jsonb_build_object('ok', true, 'done', p_step = 4);
  end if;

  -- failed: el paso queda pendiente (sin su mensaje) para reintentarlo; la corrida dice dónde y por qué se detuvo.
  update public.quote_wa_sends
     set steps = steps - p_step::text, claim_step = null, claim_at = null, failed_step = p_step,
         failed_reason = left(coalesce(nullif(btrim(p_reason), ''), 'unknown'), 120), failed_at = t, updated_at = t
   where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.quote_wa_step(uuid, uuid, int, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.quote_wa_step(uuid, uuid, int, text, uuid, text, text) to service_role;

commit;
