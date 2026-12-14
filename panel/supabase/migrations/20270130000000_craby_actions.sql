-- ============================================================================================================
-- Copiloto · Etapa 2: acciones con confirmación.
--
-- Copiloto ya no solo consulta: también PREPARA acciones (registrar un seguimiento, agendar el próximo o un recordatorio, tomar, asignar
-- o marcar perdido un potencial, el recordatorio de vencimiento de una cotización, enviar una cotización o una plantilla de WhatsApp).
-- Nada se hace hasta que el asesor toca «Confirmar». Cada acción queda aquí: quién, qué, cuándo y cómo salió.
--
--  · La acción la prepara Copiloto con la sesión de quien pregunta (craby_action_propose) y vence a los 15 minutos.
--  · Al confirmar, la base la marca «en curso» UNA sola vez (craby_action_claim): dos clics o dos pestañas no la ejecutan dos veces.
--  · El servidor la ejecuta con las MISMAS funciones del panel y la misma sesión (los permisos y la Auditoría de siempre) y anota el
--    resultado (craby_action_finish, solo el servidor). Copiloto nunca dice que algo se hizo: lo dice el panel con este resultado.
--  · Una igual que sigue pendiente no se duplica; hay un tope de 60 acciones por persona por hora.
--
--  craby_action_propose(p_kind, p_target, p_params, p_summary)   preparar (administrador y asesores).
--  craby_action_claim(p_id) / craby_action_cancel(p_id)           confirmar (tomarla) o cancelarla (solo quien la preparó).
--  craby_action_finish(p_id, p_ok, p_result, p_error)             el resultado (solo el servidor).
--  craby_actions_recent(p_limit)                                  las últimas y las cuentas del mes (administrador).
--
-- SOLO AGREGA (una tabla y funciones). Es idempotente.
-- ============================================================================================================

create table if not exists public.craby_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  kind text not null check (kind in ('prospect_followup', 'prospect_reminder', 'prospect_take', 'prospect_lost',
                                     'prospect_assign', 'quote_reminder', 'quote_send', 'prospect_template')),
  target_id uuid not null,
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object' and pg_column_size(params) <= 4000),
  summary text not null check (char_length(summary) between 1 and 600),
  status text not null default 'pending' check (status in ('pending', 'executing', 'done', 'failed', 'cancelled')),
  result jsonb check (result is null or pg_column_size(result) <= 4000),
  error text check (error is null or char_length(error) <= 80),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  decided_at timestamptz,
  finished_at timestamptz
);
comment on table public.craby_actions is 'Copiloto: las acciones que preparó (y si el asesor las confirmó, canceló o vencieron) con su resultado. Es el registro de lo que hizo la IA.';
create index if not exists craby_actions_user_idx on public.craby_actions (user_id, created_at desc);
create index if not exists craby_actions_created_idx on public.craby_actions (created_at desc);

alter table public.craby_actions enable row level security;
revoke all on public.craby_actions from anon, authenticated;
grant select on public.craby_actions to authenticated;
drop policy if exists craby_actions_read on public.craby_actions;
create policy craby_actions_read on public.craby_actions for select to authenticated using (public.is_admin() or user_id = auth.uid());

create or replace function public.craby_action_propose(p_kind text, p_target uuid, p_params jsonb, p_summary text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text; me uuid := auth.uid(); s public.ai_settings; a public.craby_actions;
begin
  r := public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  if not coalesce(s.enabled and s.copilot_enabled, false) then raise exception 'copilot_off'; end if;
  if p_kind is null or p_kind not in ('prospect_followup', 'prospect_reminder', 'prospect_take', 'prospect_lost',
                                      'prospect_assign', 'quote_reminder', 'quote_send', 'prospect_template') then raise exception 'invalid_data'; end if;
  if p_target is null or p_params is null or jsonb_typeof(p_params) <> 'object' or pg_column_size(p_params) > 4000
     or p_summary is null or char_length(btrim(p_summary)) < 1 or char_length(p_summary) > 600 then raise exception 'invalid_data'; end if;
  -- Reasignar un potencial es del administrador (como en el panel).
  if p_kind = 'prospect_assign' and r <> 'admin' then raise exception 'forbidden'; end if;
  -- Una igual que sigue pendiente: la misma (dos respuestas no dejan dos botones que hacen lo mismo).
  select * into a from public.craby_actions
   where user_id = me and kind = p_kind and target_id = p_target and params = p_params and status = 'pending' and expires_at > now()
   order by created_at desc limit 1;
  if found then return jsonb_build_object('id', a.id, 'expires_at', a.expires_at, 'reused', true); end if;
  if (select count(*) from public.craby_actions where user_id = me and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too_many_actions';
  end if;
  insert into public.craby_actions (user_id, kind, target_id, params, summary)
  values (me, p_kind, p_target, p_params, btrim(p_summary)) returning * into a;
  return jsonb_build_object('id', a.id, 'expires_at', a.expires_at, 'reused', false);
end $$;
revoke all on function public.craby_action_propose(text, uuid, jsonb, text) from public, anon;
grant execute on function public.craby_action_propose(text, uuid, jsonb, text) to authenticated;

-- Confirmar: la toma UNA sola vez (de pendiente a «en curso»). Devuelve qué hay que hacer.
create or replace function public.craby_action_claim(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.craby_actions;
begin
  perform public.require_role('admin', 'advisor');
  select * into a from public.craby_actions where id = p_id and user_id = auth.uid() for update;
  if not found then raise exception 'not_found'; end if;
  if a.status <> 'pending' then raise exception 'action_used'; end if;
  if a.expires_at <= now() then raise exception 'action_expired'; end if;
  update public.craby_actions set status = 'executing', decided_at = now() where id = a.id;
  return jsonb_build_object('id', a.id, 'kind', a.kind, 'target_id', a.target_id, 'params', a.params, 'summary', a.summary);
end $$;
revoke all on function public.craby_action_claim(uuid) from public, anon;
grant execute on function public.craby_action_claim(uuid) to authenticated;

create or replace function public.craby_action_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  update public.craby_actions set status = 'cancelled', decided_at = now()
   where id = p_id and user_id = auth.uid() and status = 'pending';
  if not found then
    if not exists (select 1 from public.craby_actions where id = p_id and user_id = auth.uid()) then raise exception 'not_found'; end if;
    raise exception 'action_used';
  end if;
end $$;
revoke all on function public.craby_action_cancel(uuid) from public, anon;
grant execute on function public.craby_action_cancel(uuid) to authenticated;

-- El resultado: solo el servidor (después de ejecutarla con las funciones del panel).
create or replace function public.craby_action_finish(p_id uuid, p_ok boolean, p_result jsonb default null, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.craby_actions
     set status = case when p_ok then 'done' else 'failed' end, finished_at = now(),
         result = case when p_result is null or pg_column_size(p_result) > 4000 then null else p_result end,
         error = case when p_ok then null else left(coalesce(p_error, 'error'), 80) end
   where id = p_id and status = 'executing';
end $$;
revoke all on function public.craby_action_finish(uuid, boolean, jsonb, text) from public, anon, authenticated;
grant execute on function public.craby_action_finish(uuid, boolean, jsonb, text) to service_role;

-- Las últimas acciones (con quién las preparó) y las cuentas del mes, para Ajustes → Asistente IA.
create or replace function public.craby_actions_recent(p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', public.bogota_date(now()))::date;
begin
  perform public.require_role('admin');
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
                 'done', count(*) filter (where x.st = 'done'), 'failed', count(*) filter (where x.st = 'failed'),
                 'cancelled', count(*) filter (where x.st = 'cancelled'), 'expired', count(*) filter (where x.st = 'expired'),
                 'pending', count(*) filter (where x.st in ('pending', 'executing')))
                 from (select case when a.status = 'pending' and a.expires_at <= now() then 'expired' else a.status end as st
                         from public.craby_actions a where public.bogota_date(a.created_at) >= m) x),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
               'id', a.id, 'kind', a.kind, 'summary', a.summary, 'error', a.error, 'created_at', a.created_at, 'finished_at', a.finished_at,
               'user', coalesce(st.full_name, 'Sin nombre'),
               'status', case when a.status = 'pending' and a.expires_at <= now() then 'expired'
                              when a.status = 'executing' and a.decided_at < now() - interval '3 minutes' then 'unknown'
                              else a.status end) order by a.created_at desc)
                       from (select * from public.craby_actions order by created_at desc limit greatest(1, least(100, coalesce(p_limit, 30)))) a
                       left join public.staff st on st.user_id = a.user_id), '[]'::jsonb));
end $$;
revoke all on function public.craby_actions_recent(int) from public, anon;
grant execute on function public.craby_actions_recent(int) to authenticated;
