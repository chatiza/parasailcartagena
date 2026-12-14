-- ============================================================================================================
-- Clientes potenciales desde Superchat (agenda de seguimientos).
--
-- Cuando un cliente escribe por WhatsApp y dice que le interesa un plan para cierta fecha, el asesor lo guarda en Superchat
-- llenando los ATRIBUTOS del contacto: «Potencial» = SI (el disparador), «Selección de experiencia», «Fecha» y «Pasajeros».
-- Al guardar, Superchat avisa a /api/superchat-webhook (eventos contact_created / contact_updated), el servidor vuelve a leer el
-- contacto en Superchat (nunca confía en lo que trae el aviso) y lo guarda aquí. Nombre, apellido, teléfono y usuario de WhatsApp
-- salen del mismo contacto. El panel lo muestra en Reservas → Potenciales como una agenda:
-- atrasados, hoy, mañana y los próximos días.
--
--  · prospects: una fila por contacto de Superchat (superchat_contact_id único): si el contacto se vuelve a editar, se actualiza.
--  · Estados: open (en seguimiento) · won (compró) · lost (no compró / no interesa).
--  · followup_date: cuándo hay que volver a escribirle. Si en Superchat no se puso «Fecha de seguimiento», es mañana (o el mismo día
--    del plan si es antes). El asesor la mueve desde el panel al registrar cada seguimiento.
--  · Si en Superchat cambian el plan o la fecha de un potencial ya cerrado (vendido o perdido), vuelve a abrirse: es un interés nuevo.
--  · Si se paga una reserva (web o venta manual) con el mismo celular, el potencial pasa solo a «won».
--  · Seguridad: RLS activado. Solo el administrador y los asesores leen; solo ellos registran seguimientos y cambian el estado, y solo
--    mediante funciones. El servidor escribe con la llave de servicio (upsert_superchat_prospect, solo service_role).
--
-- SOLO AGREGA. Es idempotente (se puede aplicar dos veces).
-- ============================================================================================================

create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  superchat_contact_id text not null unique check (superchat_contact_id ~ '^ct_[A-Za-z0-9]{1,64}$'),
  status text not null default 'open' check (status in ('open', 'won', 'lost')),
  holder_name text not null default '' check (char_length(holder_name) <= 120),
  holder_phone text not null default '' check (char_length(holder_phone) <= 20),
  wa_username text check (wa_username is null or char_length(wa_username) <= 100), -- usuario de WhatsApp (si no se ve el número)
  plan text not null default '' check (char_length(plan) <= 200),            -- «Selección de experiencia» (Superchat)
  plan_date date,                                                           -- «Fecha»: cuándo quiere ir el cliente (Superchat)
  pax int check (pax is null or pax between 1 and 999),                     -- «Pasajeros» (Superchat)
  notes text check (notes is null or char_length(notes) <= 1000),           -- «Nota de seguimiento» (Superchat)
  followup_date date not null,                                              -- próximo seguimiento (agenda)
  sc_followup date,                                                         -- último valor de «Fecha de seguimiento» visto en Superchat
  note text check (note is null or char_length(note) <= 500),               -- nota del equipo en el panel
  followups int not null default 0,                                         -- seguimientos registrados en el panel
  last_contact_at timestamptz,
  last_contact_by uuid,
  closed_at timestamptz,
  booking_id uuid references public.bookings (id) on delete set null
);
comment on table public.prospects is 'Clientes potenciales que el equipo guarda en Superchat con atributos (plan y fecha). Los llena api/superchat-webhook.ts; el equipo les da seguimiento en el panel (Reservas → Potenciales).';
create index if not exists prospects_agenda_idx on public.prospects (status, followup_date);
create index if not exists prospects_phone_idx on public.prospects (right(regexp_replace(holder_phone, '\D', '', 'g'), 10));

drop trigger if exists prospects_touch on public.prospects;
create trigger prospects_touch before update on public.prospects for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_prospects on public.prospects;
create trigger audit_prospects after update on public.prospects for each row
  when (old.status is distinct from new.status or old.followup_date is distinct from new.followup_date or old.note is distinct from new.note)
  execute function public.audit_row();

alter table public.prospects enable row level security;
revoke all on public.prospects from anon, authenticated;
grant select on public.prospects to authenticated;
drop policy if exists prospects_staff_select on public.prospects;
create policy prospects_staff_select on public.prospects for select to authenticated
  using (public.app_role() in ('admin', 'advisor'));

-- ---------- Desde Superchat (solo el servidor) ----------
-- Seguimiento por defecto: mañana; si el plan es antes (hoy), ese día. Nunca en el pasado.
create or replace function public.prospect_default_followup(p_plan_date date) returns date
language sql stable as $$
  select least(public.bogota_date(now()) + 1, greatest(public.bogota_date(now()), coalesce(p_plan_date, public.bogota_date(now()) + 1)))
$$;

create or replace function public.upsert_superchat_prospect(
  p_contact text, p_name text, p_phone text, p_wa_user text, p_plan text, p_plan_date date, p_pax int, p_followup date, p_notes text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  p public.prospects; changed boolean; next_date date; act text;
begin
  if p_contact is null or p_contact !~ '^ct_[A-Za-z0-9]{1,64}$' then raise exception 'invalid_data'; end if;
  select * into p from public.prospects where superchat_contact_id = p_contact for update;
  if not found then
    insert into public.prospects (superchat_contact_id, holder_name, holder_phone, wa_username, plan, plan_date, pax, notes, followup_date, sc_followup)
    values (p_contact, left(coalesce(btrim(p_name), ''), 120), left(coalesce(p_phone, ''), 20), nullif(left(btrim(coalesce(p_wa_user, '')), 100), ''),
            left(coalesce(btrim(p_plan), ''), 200), p_plan_date, case when p_pax between 1 and 999 then p_pax end,
            nullif(left(btrim(coalesce(p_notes, '')), 1000), ''),
            -- (greatest() ignora los NULL: por eso el «sin fecha de seguimiento» se decide aparte)
            case when p_followup is null then public.prospect_default_followup(p_plan_date) else greatest(p_followup, public.bogota_date(now())) end, p_followup)
    returning * into p;
    return json_build_object('id', p.id, 'action', 'created');
  end if;

  -- Otra experiencia u otra fecha = interés nuevo (los pasajeros solo se actualizan).
  changed := p.plan is distinct from left(coalesce(btrim(p_plan), ''), 200) or p.plan_date is distinct from p_plan_date;
  next_date := p.followup_date;
  act := 'updated';
  -- Una «Fecha de seguimiento» NUEVA en Superchat manda (si es la misma de antes, se respeta lo que el asesor movió en el panel).
  if p_followup is not null and p_followup is distinct from p.sc_followup then next_date := greatest(p_followup, public.bogota_date(now())); end if;
  -- Interés nuevo de alguien ya cerrado: se reabre.
  if changed and p.status <> 'open' then
    act := 'reopened';
    if next_date is not distinct from p.followup_date then next_date := public.prospect_default_followup(p_plan_date); end if;
  end if;

  update public.prospects
     set holder_name = left(coalesce(btrim(p_name), ''), 120),
         holder_phone = left(coalesce(p_phone, ''), 20),
         wa_username = nullif(left(btrim(coalesce(p_wa_user, '')), 100), ''),
         plan = left(coalesce(btrim(p_plan), ''), 200),
         plan_date = p_plan_date,
         pax = case when p_pax between 1 and 999 then p_pax end,
         notes = nullif(left(btrim(coalesce(p_notes, '')), 1000), ''),
         sc_followup = p_followup,
         followup_date = next_date,
         status = case when act = 'reopened' then 'open' else status end,
         closed_at = case when act = 'reopened' then null else closed_at end,
         booking_id = case when act = 'reopened' then null else booking_id end
   where id = p.id;
  return json_build_object('id', p.id, 'action', act);
end $$;
revoke all on function public.upsert_superchat_prospect(text, text, text, text, text, date, int, date, text) from public, anon, authenticated;
grant execute on function public.upsert_superchat_prospect(text, text, text, text, text, date, int, date, text) to service_role;

-- ---------- Seguimiento desde el panel (administrador y asesores) ----------
-- «Le escribí»: registra el seguimiento y agenda el próximo (obligatorio mientras siga abierto).
create or replace function public.prospect_followup(p_id uuid, p_next date, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  if p_next is null or p_next < public.bogota_date(now()) or p_next > public.bogota_date(now()) + 366 then raise exception 'invalid_date'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'invalid_data'; end if;
  update public.prospects
     set followup_date = p_next,
         followups = followups + 1,
         last_contact_at = now(),
         last_contact_by = auth.uid(),
         note = case when p_note is null then note else nullif(btrim(p_note), '') end
   where id = p_id and status = 'open';
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.prospect_followup(uuid, date, text) from public, anon;
grant execute on function public.prospect_followup(uuid, date, text) to authenticated;

-- Vendido / perdido / reabrir.
create or replace function public.set_prospect_status(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  if p_status not in ('open', 'won', 'lost') then raise exception 'invalid_status'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'invalid_data'; end if;
  update public.prospects
     set status = p_status,
         closed_at = case when p_status = 'open' then null else now() end,
         followup_date = case when p_status = 'open' then greatest(followup_date, public.bogota_date(now())) else followup_date end,
         note = case when p_note is null then note else nullif(btrim(p_note), '') end
   where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.set_prospect_status(uuid, text, text) from public, anon;
grant execute on function public.set_prospect_status(uuid, text, text) to authenticated;

-- ---------- Si compra, sale solo de la agenda ----------
-- Una reserva pagada (web) o una venta manual (nace pagada) con el mismo celular (últimos 10 dígitos) cierra el potencial como «won».
-- Nunca debe impedir una reserva: cualquier fallo aquí se ignora.
create or replace function public.link_prospects_to_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare d text;
begin
  begin
    if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
      d := right(regexp_replace(coalesce(new.holder_phone, ''), '\D', '', 'g'), 10);
      if length(d) >= 7 then
        update public.prospects
           set status = 'won', closed_at = now(), booking_id = new.id
         where status = 'open'
           and right(regexp_replace(holder_phone, '\D', '', 'g'), 10) = d;
      end if;
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists bookings_link_prospects on public.bookings;
create trigger bookings_link_prospects after insert or update of status on public.bookings for each row execute function public.link_prospects_to_booking();
