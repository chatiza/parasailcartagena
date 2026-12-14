-- ============================================================================================================
-- Potenciales de Superchat · «Recordar el día…» con envío automático de la plantilla.
--
-- El potencial llega el mismo día que el cliente escribe, pero casi siempre viaja semanas después. El asesor elige EL DÍA en que quiere
-- escribirle (un día antes del viaje) y, si lo desea, el sistema envía solo la plantilla de WhatsApp ese día (y avisa al asesor).
--
--  · auto_remind: si es true, ese día el servidor envía la plantilla al cliente (una sola vez por fecha).
--  · reminder_sent_at: cuándo se envió. Se borra solo cuando cambia la fecha del seguimiento (disparador), así un cambio de fecha vuelve
--    a programar el envío.
--  · set_prospect_reminder: elige el día (hoy o después, y NO después del viaje si el cliente dijo su fecha) y si se envía sola la plantilla.
--  · «Ya le escribí» (prospect_followup) agenda un seguimiento MANUAL: apaga el envío automático, para que nunca salga una plantilla
--    no pedida.
--
-- SOLO AGREGA columnas y funciones (y reemplaza prospect_followup y el disparador de auditoría). Es idempotente.
-- ============================================================================================================

alter table public.prospects add column if not exists auto_remind boolean not null default false;
alter table public.prospects add column if not exists reminder_sent_at timestamptz;
comment on column public.prospects.auto_remind is 'true = el día de followup_date el servidor envía la plantilla de recordatorio por WhatsApp al cliente.';
comment on column public.prospects.reminder_sent_at is 'Cuándo se envió el recordatorio automático de la fecha actual; se borra al cambiar followup_date.';
create index if not exists prospects_reminder_idx on public.prospects (followup_date) where status = 'open' and auto_remind and reminder_sent_at is null;

-- Cambiar la fecha del seguimiento vuelve a dejar pendiente el envío.
create or replace function public.prospect_reminder_reset() returns trigger language plpgsql as $$
begin
  if new.followup_date is distinct from old.followup_date then new.reminder_sent_at := null; end if;
  return new;
end $$;
drop trigger if exists prospects_reminder_reset on public.prospects;
create trigger prospects_reminder_reset before update on public.prospects for each row execute function public.prospect_reminder_reset();

-- La auditoría también registra cuándo se programa o se apaga el envío automático.
drop trigger if exists audit_prospects on public.prospects;
create trigger audit_prospects after update on public.prospects for each row
  when (old.status is distinct from new.status or old.followup_date is distinct from new.followup_date or old.note is distinct from new.note or old.auto_remind is distinct from new.auto_remind)
  execute function public.audit_row();

-- ---------- Elegir el día del recordatorio ----------
create or replace function public.set_prospect_reminder(p_id uuid, p_date date, p_auto boolean) returns void
language plpgsql security definer set search_path = public as $$
declare trip date;
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  if p_date is null or p_date < public.bogota_date(now()) or p_date > public.bogota_date(now()) + 366 then raise exception 'invalid_date'; end if;
  select plan_date into trip from public.prospects where id = p_id and status = 'open';
  if not found then raise exception 'not_found'; end if;
  -- El recordatorio es ANTES del viaje: si el cliente dijo su fecha, no puede ser después.
  if trip is not null and p_date > trip then raise exception 'date_after_trip'; end if;
  update public.prospects
     set followup_date = p_date,
         auto_remind = coalesce(p_auto, false),
         -- Cambiar la fecha ya reinicia el envío (disparador); cambiar solo el interruptor también.
         reminder_sent_at = case when auto_remind is distinct from coalesce(p_auto, false) then null else reminder_sent_at end
   where id = p_id;
end $$;
revoke all on function public.set_prospect_reminder(uuid, date, boolean) from public, anon;
grant execute on function public.set_prospect_reminder(uuid, date, boolean) to authenticated;

-- «Ya le escribí»: agenda el próximo seguimiento a mano y apaga el envío automático.
create or replace function public.prospect_followup(p_id uuid, p_next date, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  if p_next is null or p_next < public.bogota_date(now()) or p_next > public.bogota_date(now()) + 366 then raise exception 'invalid_date'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'invalid_data'; end if;
  update public.prospects
     set followup_date = p_next,
         auto_remind = false,
         followups = followups + 1,
         last_contact_at = now(),
         last_contact_by = auth.uid(),
         note = case when p_note is null then note else nullif(btrim(p_note), '') end
   where id = p_id and status = 'open';
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.prospect_followup(uuid, date, text) from public, anon;
grant execute on function public.prospect_followup(uuid, date, text) to authenticated;
