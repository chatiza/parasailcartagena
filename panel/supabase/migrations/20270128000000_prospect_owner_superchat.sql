-- ============================================================================================================
-- El dueño del potencial = el asesor que tiene asignada la conversación en Superchat.
--
-- Superchat ya reparte las conversaciones entre los asesores. El panel lee a quién está asignada la conversación de WhatsApp del contacto
-- (en el canal de Parasail Cartagena) y pone a esa persona como dueña del potencial, cruzando por su CORREO (el mismo con que entra al panel).
-- Así «Hoy», Metas y el Embudo muestran a cada uno lo suyo sin tocar «Tomar».
--
--  · Cuándo: al llegar o cambiar el contacto (aviso de Superchat) y cada 5 minutos para los potenciales abiertos (la tarea de siempre).
--  · Solo cuando cambia EN SUPERCHAT: si alguien lo reasigna en el panel, se respeta hasta que en Superchat se asigne a otra persona
--    (prospects.sc_assignee guarda el último asignado que se leyó). La primera vez que se lee, manda Superchat.
--  · Sin asignar en Superchat, o con un correo que no es de nadie del equipo (administrador o asesor activo): no se le quita el dueño.
--  · Un potencial cerrado (vendido o perdido) no cambia de dueño.
--
--  prospect_owner_from_superchat(p_contact, p_email, p_ok)   lo aplica (solo el servidor).
--  prospects_owner_due(p_limit)                              cuáles revisar ahora (los abiertos que hace más tiempo no se revisan).
--
-- SOLO AGREGA (dos columnas, un índice y dos funciones). El cambio de dueño queda en Auditoría como siempre. Es idempotente.
-- ============================================================================================================

alter table public.prospects add column if not exists sc_assignee text check (sc_assignee is null or char_length(sc_assignee) <= 200);
alter table public.prospects add column if not exists sc_owner_checked_at timestamptz;
comment on column public.prospects.sc_assignee is 'Correo de quien tenía asignada la conversación en Superchat la última vez que se leyó (para aplicar solo los cambios).';
comment on column public.prospects.sc_owner_checked_at is 'Cuándo se revisó por última vez el asignado en Superchat.';
create index if not exists prospects_owner_check_idx on public.prospects (sc_owner_checked_at nulls first, created_at) where status = 'open';

create or replace function public.prospect_owner_from_superchat(p_contact text, p_email text, p_ok boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.prospects; e text := nullif(lower(btrim(coalesce(p_email, ''))), ''); uid uuid;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into p from public.prospects where superchat_contact_id = p_contact for update;
  if not found then return jsonb_build_object('action', 'ignored'); end if;
  update public.prospects set sc_owner_checked_at = now() where id = p.id;
  -- No se pudo leer Superchat (o el contacto no tiene conversación en el canal): solo queda revisado, sin cambios.
  if not coalesce(p_ok, false) then return jsonb_build_object('action', 'unknown'); end if;
  -- Solo los cambios de Superchat: lo que se reasignó en el panel se respeta hasta que en Superchat lo asignen a otra persona.
  if e is not distinct from p.sc_assignee then return jsonb_build_object('action', 'unchanged'); end if;
  update public.prospects set sc_assignee = e where id = p.id;
  if e is null then return jsonb_build_object('action', 'unassigned'); end if;
  select s.user_id into uid from public.staff s join auth.users u on u.id = s.user_id
   where lower(u.email) = e and s.active and s.role in ('admin', 'advisor')
   limit 1;
  if uid is null then return jsonb_build_object('action', 'no_staff'); end if;
  if p.status <> 'open' then return jsonb_build_object('action', 'closed'); end if;
  if p.owner_id is not distinct from uid then return jsonb_build_object('action', 'same'); end if;
  update public.prospects set owner_id = uid, owner_at = now() where id = p.id;
  return jsonb_build_object('action', 'assigned', 'owner_id', uid);
end $$;
revoke all on function public.prospect_owner_from_superchat(text, text, boolean) from public, anon, authenticated;
grant execute on function public.prospect_owner_from_superchat(text, text, boolean) to service_role;

create or replace function public.prospects_owner_due(p_limit int default 20) returns table (contact_id text)
language sql stable security definer set search_path = public as $$
  select p.superchat_contact_id
    from public.prospects p
   where public.is_system() and p.status = 'open'
     and (p.sc_owner_checked_at is null or p.sc_owner_checked_at < now() - interval '4 minutes')
   order by p.sc_owner_checked_at nulls first, p.created_at
   limit greatest(1, least(100, coalesce(p_limit, 20)))
$$;
revoke all on function public.prospects_owner_due(int) from public, anon, authenticated;
grant execute on function public.prospects_owner_due(int) to service_role;
