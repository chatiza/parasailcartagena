-- ============================================================================================================
-- Potenciales de Superchat · versión 2: ficha editable, recontacto según la fecha de LLEGADA y envío de plantillas desde el panel.
--
--  · La «Fecha» del contacto en Superchat es el día en que el cliente LLEGA a Cartagena. El servidor calcula el mejor día para volver a
--    escribirle (calendario de Colombia: festivos, domingos y temporada alta; ver src/lib/recontact.ts) y lo manda en p_suggested.
--    Se usa al crear el potencial, al reabrirlo y cuando en Superchat cambia la fecha de llegada (salvo que llegue una «Fecha de
--    seguimiento» nueva de Superchat, que siempre manda).
--  · sc_snapshot: lo último que se leyó de Superchat. Un aviso nuevo solo cambia los campos que de verdad cambiaron EN SUPERCHAT: lo que el
--    asesor corrigió en el panel se respeta hasta que alguien vuelva a cambiar ese mismo dato en Superchat.
--  · wa_handle_id: id del «handle» de WhatsApp del contacto en Superchat (ch_…), para enviarle una plantilla cuando no se ve su número.
--  · update_prospect: editar la ficha (administrador y asesores). Todo queda en Auditoría.
--  · prospect_template_sent: el servidor registra que se envió una plantilla desde el panel (cuenta como seguimiento).
--
-- SOLO AGREGA columnas y funciones; reemplaza upsert_superchat_prospect (nueva firma con 2 parámetros opcionales) y el disparador de
-- auditoría. Es idempotente.
-- ============================================================================================================

alter table public.prospects add column if not exists sc_snapshot jsonb;
alter table public.prospects add column if not exists wa_handle_id text;
alter table public.prospects add column if not exists last_template_name text;
alter table public.prospects add column if not exists last_template_at timestamptz;
do $$ begin
  alter table public.prospects add constraint prospects_wa_handle_chk check (wa_handle_id is null or wa_handle_id ~ '^ch_[A-Za-z0-9]{1,64}$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.prospects add constraint prospects_last_template_chk check (last_template_name is null or char_length(last_template_name) <= 120);
exception when duplicate_object then null; end $$;
comment on column public.prospects.sc_snapshot is 'Últimos valores leídos de Superchat: un aviso solo cambia lo que cambió en Superchat (las ediciones del panel se respetan).';
comment on column public.prospects.wa_handle_id is 'Id del handle de WhatsApp del contacto en Superchat (ch_…): destino de las plantillas si no hay número.';

-- La auditoría registra también los cambios de la ficha.
drop trigger if exists audit_prospects on public.prospects;
create trigger audit_prospects after update on public.prospects for each row
  when (old.status is distinct from new.status or old.followup_date is distinct from new.followup_date or old.note is distinct from new.note
        or old.auto_remind is distinct from new.auto_remind or old.holder_name is distinct from new.holder_name
        or old.holder_phone is distinct from new.holder_phone or old.wa_username is distinct from new.wa_username or old.plan is distinct from new.plan
        or old.plan_date is distinct from new.plan_date or old.pax is distinct from new.pax or old.notes is distinct from new.notes
        or old.last_template_at is distinct from new.last_template_at)
  execute function public.audit_row();

-- ---------- Desde Superchat (solo el servidor) ----------
drop function if exists public.upsert_superchat_prospect(text, text, text, text, text, date, int, date, text);
create or replace function public.upsert_superchat_prospect(
  p_contact text, p_name text, p_phone text, p_wa_user text, p_plan text, p_plan_date date, p_pax int, p_followup date, p_notes text,
  p_suggested date default null, p_handle text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  p public.prospects;
  s jsonb;
  today date := public.bogota_date(now());
  v_name text := left(coalesce(btrim(p_name), ''), 120);
  v_phone text := left(coalesce(p_phone, ''), 20);
  v_wa text := nullif(left(btrim(coalesce(p_wa_user, '')), 100), '');
  v_plan text := left(coalesce(btrim(p_plan), ''), 200);
  v_pax int := case when p_pax between 1 and 999 then p_pax end;
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 1000), '');
  v_handle text := case when p_handle ~ '^ch_[A-Za-z0-9]{1,64}$' then p_handle end;
  v_suggested date := case when p_suggested is null or p_suggested < today then null else p_suggested end;
  snap jsonb;
  ch_name boolean; ch_phone boolean; ch_wa boolean; ch_plan boolean; ch_date boolean; ch_pax boolean; ch_notes boolean;
  next_date date; act text;
begin
  if p_contact is null or p_contact !~ '^ct_[A-Za-z0-9]{1,64}$' then raise exception 'invalid_data'; end if;
  snap := jsonb_build_object('name', v_name, 'phone', v_phone, 'wa_user', v_wa, 'plan', v_plan, 'plan_date', p_plan_date, 'pax', v_pax, 'notes', v_notes);

  select * into p from public.prospects where superchat_contact_id = p_contact for update;
  if not found then
    insert into public.prospects (superchat_contact_id, holder_name, holder_phone, wa_username, plan, plan_date, pax, notes, followup_date, sc_followup, sc_snapshot, wa_handle_id)
    values (p_contact, v_name, v_phone, v_wa, v_plan, p_plan_date, v_pax, v_notes,
            case when p_followup is null then coalesce(v_suggested, public.prospect_default_followup(p_plan_date)) else greatest(p_followup, today) end,
            p_followup, snap, v_handle)
    returning * into p;
    return json_build_object('id', p.id, 'action', 'created');
  end if;

  -- ¿Qué cambió EN SUPERCHAT desde el último aviso? (filas antiguas sin snapshot: se compara con la fila, como antes).
  s := p.sc_snapshot;
  ch_name := case when s is null then p.holder_name is distinct from v_name else s -> 'name' is distinct from snap -> 'name' end;
  ch_phone := case when s is null then p.holder_phone is distinct from v_phone else s -> 'phone' is distinct from snap -> 'phone' end;
  ch_wa := case when s is null then p.wa_username is distinct from v_wa else s -> 'wa_user' is distinct from snap -> 'wa_user' end;
  ch_plan := case when s is null then p.plan is distinct from v_plan else s -> 'plan' is distinct from snap -> 'plan' end;
  ch_date := case when s is null then p.plan_date is distinct from p_plan_date else s -> 'plan_date' is distinct from snap -> 'plan_date' end;
  ch_pax := case when s is null then p.pax is distinct from v_pax else s -> 'pax' is distinct from snap -> 'pax' end;
  ch_notes := case when s is null then p.notes is distinct from v_notes else s -> 'notes' is distinct from snap -> 'notes' end;

  next_date := p.followup_date;
  act := 'updated';
  if p_followup is not null and p_followup is distinct from p.sc_followup then
    -- Una «Fecha de seguimiento» NUEVA en Superchat manda.
    next_date := greatest(p_followup, today);
  elsif ch_date and p.status = 'open' and v_suggested is not null then
    -- Cambió la fecha de llegada: el recontacto se vuelve a calcular.
    next_date := v_suggested;
  end if;
  -- Otra experiencia u otra fecha de alguien ya cerrado = interés nuevo: se reabre.
  if (ch_plan or ch_date) and p.status <> 'open' then
    act := 'reopened';
    if next_date is not distinct from p.followup_date then next_date := coalesce(v_suggested, public.prospect_default_followup(p_plan_date)); end if;
  end if;

  update public.prospects
     set holder_name = case when ch_name then v_name else holder_name end,
         holder_phone = case when ch_phone then v_phone else holder_phone end,
         wa_username = case when ch_wa then v_wa else wa_username end,
         plan = case when ch_plan then v_plan else plan end,
         plan_date = case when ch_date then p_plan_date else plan_date end,
         pax = case when ch_pax then v_pax else pax end,
         notes = case when ch_notes then v_notes else notes end,
         wa_handle_id = coalesce(v_handle, wa_handle_id),
         sc_snapshot = snap,
         sc_followup = p_followup,
         followup_date = next_date,
         status = case when act = 'reopened' then 'open' else status end,
         closed_at = case when act = 'reopened' then null else closed_at end,
         booking_id = case when act = 'reopened' then null else booking_id end
   where id = p.id;
  return json_build_object('id', p.id, 'action', act);
end $$;
revoke all on function public.upsert_superchat_prospect(text, text, text, text, text, date, int, date, text, date, text) from public, anon, authenticated;
grant execute on function public.upsert_superchat_prospect(text, text, text, text, text, date, int, date, text, date, text) to service_role;

-- ---------- Editar la ficha (administrador y asesores) ----------
-- p_patch: solo las claves que cambian. Campos: holder_name, holder_phone, wa_username, plan, plan_date, pax, notes, note, followup_date.
create or replace function public.update_prospect(p_id uuid, p_patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  p public.prospects;
  k text;
  today date := public.bogota_date(now());
  v_name text; v_phone text; v_wa text; v_plan text; v_date date; v_pax int; v_notes text; v_note text; v_follow date; digits text;
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'invalid_data'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('holder_name', 'holder_phone', 'wa_username', 'plan', 'plan_date', 'pax', 'notes', 'note', 'followup_date') then
      raise exception 'field_not_allowed: %', k;
    end if;
  end loop;
  select * into p from public.prospects where id = p_id for update;
  if not found then raise exception 'not_found'; end if;

  v_name := case when p_patch ? 'holder_name' then btrim(coalesce(p_patch ->> 'holder_name', '')) else p.holder_name end;
  if v_name = '' or char_length(v_name) > 120 then raise exception 'invalid_name'; end if;

  v_phone := p.holder_phone;
  if p_patch ? 'holder_phone' then
    digits := regexp_replace(coalesce(p_patch ->> 'holder_phone', ''), '\D', '', 'g');
    if digits = '' then v_phone := '';
    elsif digits ~ '^3[0-9]{9}$' then v_phone := '+57' || digits;  -- celular colombiano sin indicativo
    elsif char_length(digits) between 8 and 15 and digits !~ '^0' then v_phone := '+' || digits;
    else raise exception 'invalid_phone';
    end if;
  end if;

  v_wa := case when p_patch ? 'wa_username' then nullif(btrim(coalesce(p_patch ->> 'wa_username', '')), '') else p.wa_username end;
  if char_length(v_wa) > 100 then raise exception 'invalid_data'; end if;
  v_plan := case when p_patch ? 'plan' then btrim(coalesce(p_patch ->> 'plan', '')) else p.plan end;
  if char_length(v_plan) > 200 then raise exception 'invalid_data'; end if;
  v_date := case when p_patch ? 'plan_date' then nullif(p_patch ->> 'plan_date', '')::date else p.plan_date end;
  if v_date is not null and (v_date < date '2020-01-01' or v_date > today + 1100) then raise exception 'invalid_date'; end if;
  v_pax := case when p_patch ? 'pax' then nullif(p_patch ->> 'pax', '')::int else p.pax end;
  if v_pax is not null and (v_pax < 1 or v_pax > 999) then raise exception 'invalid_data'; end if;
  v_notes := case when p_patch ? 'notes' then nullif(btrim(coalesce(p_patch ->> 'notes', '')), '') else p.notes end;
  if char_length(v_notes) > 1000 then raise exception 'invalid_data'; end if;
  v_note := case when p_patch ? 'note' then nullif(btrim(coalesce(p_patch ->> 'note', '')), '') else p.note end;
  if char_length(v_note) > 500 then raise exception 'invalid_data'; end if;

  v_follow := p.followup_date;
  if p_patch ? 'followup_date' then
    v_follow := nullif(p_patch ->> 'followup_date', '')::date;
    if v_follow is null or v_follow < today or v_follow > today + 366 then raise exception 'invalid_date'; end if;
  end if;
  -- El recontacto es ANTES de la llegada (si la llegada aún no pasó).
  if p.status = 'open' and v_date is not null and v_date >= today and v_follow > v_date then raise exception 'date_after_trip'; end if;

  update public.prospects
     set holder_name = v_name, holder_phone = v_phone, wa_username = v_wa, plan = v_plan, plan_date = v_date, pax = v_pax,
         notes = v_notes, note = v_note, followup_date = v_follow
   where id = p_id;
end $$;
revoke all on function public.update_prospect(uuid, jsonb) from public, anon;
grant execute on function public.update_prospect(uuid, jsonb) to authenticated;

-- ---------- Plantilla enviada desde el panel ----------
-- La llama el servidor (con la sesión del asesor) DESPUÉS de que Superchat aceptó el mensaje. Cuenta como seguimiento; si el recordatorio
-- automático era para hoy (o atrasado) se apaga, para que no salga otra plantilla el mismo día.
create or replace function public.prospect_template_sent(p_id uuid, p_template text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  update public.prospects
     set followups = followups + 1,
         last_contact_at = now(),
         last_contact_by = auth.uid(),
         last_template_name = left(coalesce(nullif(btrim(p_template), ''), 'plantilla'), 120),
         last_template_at = now(),
         auto_remind = case when followup_date <= public.bogota_date(now()) then false else auto_remind end
   where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.prospect_template_sent(uuid, text) from public, anon;
grant execute on function public.prospect_template_sent(uuid, text) to authenticated;
