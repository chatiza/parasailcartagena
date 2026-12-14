-- ============================================================================================================
-- Copiloto · Etapa 3: cambios en todo el panel (con confirmación) y tareas.
--
-- 1. Cambios en el panel: Copiloto ya no solo prepara seguimientos y cotizaciones. Ahora también prepara CUALQUIER cambio de una lista
--    cerrada de operaciones del panel: crear, cambiar y cancelar reservas, asistencia, abonos, novedades, cotizaciones, potenciales,
--    cupos, visitas, anuncios, metas, comisiones, proveedores, productos y ajustes. Es un solo tipo de acción nuevo: «platform_op».
--      · La acción guarda QUÉ operación del panel se hará y con qué datos (params = {op, args}).
--      · Nada se hace hasta que la persona toca «Confirmar» (igual que antes: una sola vez, solo quien la preparó, antes de 15 minutos).
--      · Al confirmar, el servidor la ejecuta con la MISMA función que usa el panel (la misma lista permitida, las mismas validaciones, la
--        misma sesión y los mismos efectos: hoja de Google, avisos por WhatsApp, Auditoría). La base vuelve a revisar el rol en cada función.
--      · Algunas operaciones no tienen un registro de destino (crear una venta, la meta del mes): por eso target_id ahora puede ir vacío.
--
-- 2. Tareas: pendientes sueltos que no son un seguimiento de potencial («llamar a Ana mañana para cobrar el saldo», «revisar el pago de
--    Marine Parasail el viernes»). Cada tarea es de una persona; el administrador puede asignarle tareas a otra persona del equipo comercial.
--    Pueden ir ligadas a una reserva o a un potencial (que esa persona pueda ver). Salen en «Hoy», en el resumen de Copiloto y en los
--    resúmenes de Telegram y WhatsApp.
--      craby_task_add(p_text, p_due, p_user, p_booking, p_prospect)   crear (el asesor, para sí mismo; el administrador, para cualquiera).
--      craby_task_done(p_id, p_done)                                    hecha o pendiente otra vez (quien la tiene, quien la creó o el administrador).
--      craby_task_delete(p_id)                                          borrarla (quien la creó o el administrador).
--      craby_tasks_list(p_scope, p_include_done)                        las mías ('mine') o las de todo el equipo ('team', administrador).
--
-- SOLO AGREGA (una tabla y funciones) y amplía dos reglas de craby_actions. Es idempotente.
-- ============================================================================================================

/* ---------------------------------------------- 1. Acciones: «platform_op» ---------------------------------------------- */

alter table public.craby_actions drop constraint if exists craby_actions_kind_check;
alter table public.craby_actions add constraint craby_actions_kind_check check (kind in (
  'prospect_followup', 'prospect_reminder', 'prospect_take', 'prospect_lost', 'prospect_assign', 'quote_reminder', 'quote_send',
  'prospect_template', 'platform_op'));
alter table public.craby_actions alter column target_id drop not null;
-- Un cambio del panel siempre dice qué operación es.
alter table public.craby_actions drop constraint if exists craby_actions_platform_op_check;
alter table public.craby_actions add constraint craby_actions_platform_op_check check (
  kind <> 'platform_op' or (params ? 'op' and jsonb_typeof(params -> 'op') = 'string' and (params ->> 'op') ~ '^[a-z_]{3,60}$'
                            and params ? 'args' and jsonb_typeof(params -> 'args') = 'object'));
-- Los de antes siempre tienen su registro de destino.
alter table public.craby_actions drop constraint if exists craby_actions_target_check;
alter table public.craby_actions add constraint craby_actions_target_check check (kind = 'platform_op' or target_id is not null);

create or replace function public.craby_action_propose(p_kind text, p_target uuid, p_params jsonb, p_summary text, p_channel text default 'panel') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r text; me uuid := auth.uid(); s public.ai_settings; a public.craby_actions;
begin
  r := public.require_role('admin', 'advisor');
  select * into s from public.ai_settings where singleton;
  if not coalesce(s.enabled and s.copilot_enabled, false) then raise exception 'copilot_off'; end if;
  if p_kind is null or p_kind not in ('prospect_followup', 'prospect_reminder', 'prospect_take', 'prospect_lost',
                                      'prospect_assign', 'quote_reminder', 'quote_send', 'prospect_template', 'platform_op') then raise exception 'invalid_data'; end if;
  if p_channel is null or p_channel not in ('panel', 'telegram', 'whatsapp') then raise exception 'invalid_data'; end if;
  if (p_target is null and p_kind <> 'platform_op') or p_params is null or jsonb_typeof(p_params) <> 'object' or pg_column_size(p_params) > 4000
     or p_summary is null or char_length(btrim(p_summary)) < 1 or char_length(p_summary) > 600 then raise exception 'invalid_data'; end if;
  if p_kind = 'platform_op' and not (p_params ? 'op' and jsonb_typeof(p_params -> 'op') = 'string' and (p_params ->> 'op') ~ '^[a-z_]{3,60}$'
                                     and p_params ? 'args' and jsonb_typeof(p_params -> 'args') = 'object') then raise exception 'invalid_data'; end if;
  if p_kind = 'prospect_assign' and r <> 'admin' then raise exception 'forbidden'; end if;
  -- Una igual que sigue pendiente: la misma (dos respuestas no dejan dos botones que hacen lo mismo).
  select * into a from public.craby_actions
   where user_id = me and kind = p_kind and target_id is not distinct from p_target and params = p_params and status = 'pending' and expires_at > now()
   order by created_at desc limit 1;
  if found then return jsonb_build_object('id', a.id, 'expires_at', a.expires_at, 'reused', true); end if;
  if (select count(*) from public.craby_actions where user_id = me and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too_many_actions';
  end if;
  insert into public.craby_actions (user_id, kind, target_id, params, summary, channel)
  values (me, p_kind, p_target, p_params, btrim(p_summary), p_channel) returning * into a;
  return jsonb_build_object('id', a.id, 'expires_at', a.expires_at, 'reused', false);
end $$;
revoke all on function public.craby_action_propose(text, uuid, jsonb, text, text) from public, anon;
grant execute on function public.craby_action_propose(text, uuid, jsonb, text, text) to authenticated;

/* ---------------------------------------------- 2. Tareas ---------------------------------------------- */

create table if not exists public.craby_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.staff (user_id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 3 and 300),
  due_date date not null,
  booking_id uuid references public.bookings (id) on delete set null,
  prospect_id uuid references public.prospects (id) on delete set null,
  done_at timestamptz,
  done_by uuid,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
comment on table public.craby_tasks is 'Tareas del equipo comercial (las crea la persona, el administrador o Copiloto al confirmarlas): pendientes con fecha, opcionalmente ligados a una reserva o a un potencial.';
create index if not exists craby_tasks_user_idx on public.craby_tasks (user_id, due_date) where done_at is null;
create index if not exists craby_tasks_due_idx on public.craby_tasks (due_date) where done_at is null;

alter table public.craby_tasks enable row level security;
revoke all on public.craby_tasks from anon, authenticated;
grant select on public.craby_tasks to authenticated;
drop policy if exists craby_tasks_read on public.craby_tasks;
create policy craby_tasks_read on public.craby_tasks for select to authenticated
  using (public.is_admin() or user_id = auth.uid() or created_by = auth.uid());

-- Crear: el asesor, para sí mismo; el administrador, para cualquiera del equipo comercial (administrador o asesor activo).
create or replace function public.craby_task_add(p_text text, p_due date, p_user uuid default null, p_booking uuid default null, p_prospect uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare r text := public.require_role('admin', 'advisor'); me uuid := auth.uid(); who uuid := coalesce(p_user, auth.uid());
        today date := public.bogota_date(now()); txt text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')); id uuid;
begin
  if char_length(txt) < 3 or char_length(txt) > 300 then raise exception 'invalid_text'; end if;
  if p_due is null or p_due < today or p_due > today + 366 then raise exception 'invalid_date'; end if;
  if who <> me then
    if r <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
    if not exists (select 1 from public.staff where user_id = who and active and role in ('admin', 'advisor')) then raise exception 'user_not_found'; end if;
  end if;
  -- Lo que se liga tiene que estar a la vista de quien crea la tarea.
  if p_booking is not null then perform public.visible_booking(p_booking); end if;
  if p_prospect is not null and not exists (select 1 from public.prospects p where p.id = p_prospect and (r = 'admin' or p.owner_id = me)) then
    raise exception 'not_found';
  end if;
  if (select count(*) from public.craby_tasks where created_by = me and created_at > now() - interval '1 hour') >= 120 then raise exception 'too_many_actions'; end if;
  insert into public.craby_tasks (user_id, text, due_date, booking_id, prospect_id, created_by)
  values (who, txt, p_due, p_booking, p_prospect, me) returning craby_tasks.id into id;
  return id;
end $$;
revoke all on function public.craby_task_add(text, date, uuid, uuid, uuid) from public, anon;
grant execute on function public.craby_task_add(text, date, uuid, uuid, uuid) to authenticated;

-- Hecha (o pendiente otra vez): quien la tiene, quien la creó o el administrador.
create or replace function public.craby_task_done(p_id uuid, p_done boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare r text := public.require_role('admin', 'advisor'); me uuid := auth.uid(); t public.craby_tasks;
begin
  select * into t from public.craby_tasks where id = p_id for update;
  if not found or not (r = 'admin' or t.user_id = me or t.created_by = me) then raise exception 'not_found'; end if;
  if coalesce(p_done, true) then
    if t.done_at is not null then raise exception 'already_done'; end if;
    update public.craby_tasks set done_at = now(), done_by = me where id = p_id;
  else
    if t.done_at is null then raise exception 'not_done'; end if;
    update public.craby_tasks set done_at = null, done_by = null where id = p_id;
  end if;
end $$;
revoke all on function public.craby_task_done(uuid, boolean) from public, anon;
grant execute on function public.craby_task_done(uuid, boolean) to authenticated;

-- Borrar: quien la creó o el administrador (una tarea que te asignaron no la borras: la marcas hecha).
create or replace function public.craby_task_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r text := public.require_role('admin', 'advisor');
begin
  delete from public.craby_tasks where id = p_id and (r = 'admin' or created_by = auth.uid());
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.craby_task_delete(uuid) from public, anon;
grant execute on function public.craby_task_delete(uuid) to authenticated;

-- La lista: las mías ('mine', lo que tengo a cargo) o las de todo el equipo ('team', solo el administrador). Pendientes primero por fecha;
-- con p_include_done, también las hechas de los últimos 7 días. Cada una con su persona, quién la creó y lo que tiene ligado.
create or replace function public.craby_tasks_list(p_scope text default 'mine', p_include_done boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r text := public.require_role('admin', 'advisor'); me uuid := auth.uid(); today date := public.bogota_date(now());
begin
  if coalesce(p_scope, 'mine') not in ('mine', 'team') then raise exception 'invalid_data'; end if;
  if p_scope = 'team' and r <> 'admin' then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'today', today,
    'open', (select count(*) from public.craby_tasks t where t.done_at is null and (p_scope = 'team' or t.user_id = me)),
    'due', (select count(*) from public.craby_tasks t where t.done_at is null and t.due_date <= today and (p_scope = 'team' or t.user_id = me)),
    'late', (select count(*) from public.craby_tasks t where t.done_at is null and t.due_date < today and (p_scope = 'team' or t.user_id = me)),
    'rows', coalesce((select jsonb_agg(x.j order by x.done, x.due_date, x.created_at) from (
      select t.done_at is not null as done, t.due_date, t.created_at, jsonb_build_object(
        'id', t.id, 'text', t.text, 'due_date', t.due_date, 'done_at', t.done_at,
        'user_id', t.user_id, 'user_name', coalesce(su.full_name, 'Sin nombre'),
        'created_by', t.created_by, 'created_by_name', coalesce(sc.full_name, 'Sin nombre'),
        -- Lo ligado sale con su nombre solo si quien mira lo puede ver (una tarea asignada por el administrador no destapa nada).
        'booking_id', t.booking_id,
        'booking_label', case when b.id is not null and (r = 'admin' or public.advisor_can_see(b.advisor_id)) then b.holder_name || ' · ' || to_char(b.date, 'YYYY-MM-DD') end,
        'prospect_id', t.prospect_id,
        'prospect_label', case when p.id is not null and (r = 'admin' or p.owner_id = me) then p.holder_name end) as j
      from public.craby_tasks t
      left join public.staff su on su.user_id = t.user_id
      left join public.staff sc on sc.user_id = t.created_by
      left join public.bookings b on b.id = t.booking_id
      left join public.prospects p on p.id = t.prospect_id
      where (p_scope = 'team' or t.user_id = me)
        and (t.done_at is null or (coalesce(p_include_done, false) and t.done_at > now() - interval '7 days'))
      order by (t.done_at is not null), t.due_date, t.created_at
      limit 200) x), '[]'::jsonb));
end $$;
revoke all on function public.craby_tasks_list(text, boolean) from public, anon;
grant execute on function public.craby_tasks_list(text, boolean) to authenticated;
