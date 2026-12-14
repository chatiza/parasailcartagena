-- ============================================================================================================
-- Clientes que dejaron sus datos y NO llegaron a pagar («reservas abandonadas»).
--
-- Hasta hoy la reserva solo se guardaba al pulsar «Pagar y reservar». Quien llenaba sus datos, veía el resumen y cerraba la web no
-- dejaba rastro. Ahora, cuando el cliente acepta los términos y pasa al resumen, la web envía su solicitud a /api/lead y queda aquí.
--
--  · booking_leads: una fila por intento (id generado por la web, así reenviar la misma solicitud la actualiza en vez de duplicarla).
--  · Estados: open (sin seguimiento) → contacted (un asesor ya le escribió) · discarded (no interesa) · checkout (pulsó pagar: desde ahí
--    manda el flujo de pago de siempre) · paid (terminó pagando). checkout y paid los pone un disparador en `bookings`: si alguien con
--    el mismo celular o correo crea o paga una reserva, deja de ser un pendiente de seguimiento.
--  · Seguridad: RLS activado. Solo el administrador y los asesores leen; solo ellos cambian el estado, y solo mediante set_lead_status.
--    La web escribe con la llave de servicio (api/lead.ts).
--
-- SOLO AGREGA. Es idempotente (se puede aplicar dos veces).
-- ============================================================================================================

create table if not exists public.booking_leads (
  id uuid primary key,                                               -- lo genera la web (una por solicitud en curso)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'contacted', 'discarded', 'checkout', 'paid')),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 3),
  summary text not null default '',                                  -- «Parasail · vie 30 oct · 2 adultos» (para listar y para el mensaje)
  activity_date date,                                                -- fecha de la primera actividad (para ordenar y no insistir tarde)
  total_cop int not null default 0 check (total_cop >= 0),
  lang text not null default 'es',
  holder_name text not null,
  holder_email text not null,
  holder_phone text not null,
  lodging text not null default '',
  attribution jsonb,
  client_hash text,
  booking_id uuid references public.bookings (id) on delete set null,
  reminded_at timestamptz,                                           -- cuándo se avisó (cliente y asesor); una sola vez
  contacted_at timestamptz,
  contacted_by uuid,
  note text check (note is null or char_length(note) <= 500)
);
comment on table public.booking_leads is 'Solicitudes de reserva que llegaron al resumen y no al pago. Las llena api/lead.ts; el equipo les da seguimiento en el panel.';
create index if not exists booking_leads_status_idx on public.booking_leads (status, created_at desc);
create index if not exists booking_leads_phone_idx on public.booking_leads (holder_phone);
create index if not exists booking_leads_email_idx on public.booking_leads (lower(holder_email));
create index if not exists booking_leads_hash_idx on public.booking_leads (client_hash, created_at desc);

drop trigger if exists booking_leads_touch on public.booking_leads;
create trigger booking_leads_touch before update on public.booking_leads for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_booking_leads on public.booking_leads;
create trigger audit_booking_leads after update on public.booking_leads for each row
  when (old.status is distinct from new.status or old.note is distinct from new.note)
  execute function public.audit_row();

alter table public.booking_leads enable row level security;
revoke all on public.booking_leads from anon, authenticated;
grant select on public.booking_leads to authenticated;
drop policy if exists booking_leads_staff_select on public.booking_leads;
create policy booking_leads_staff_select on public.booking_leads for select to authenticated
  using (public.app_role() in ('admin', 'advisor'));

-- ---------- Seguimiento desde el panel ----------
create or replace function public.set_lead_status(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() not in ('admin', 'advisor') then raise exception 'forbidden'; end if;
  if p_status not in ('open', 'contacted', 'discarded') then raise exception 'invalid_status'; end if;
  update public.booking_leads
     set status = p_status,
         note = case when p_note is null then note else nullif(btrim(p_note), '') end,
         contacted_at = case when p_status = 'contacted' then now() else contacted_at end,
         contacted_by = case when p_status = 'contacted' then auth.uid() else contacted_by end
   where id = p_id and status in ('open', 'contacted', 'discarded');
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.set_lead_status(uuid, text, text) from public, anon;
grant execute on function public.set_lead_status(uuid, text, text) to authenticated;

-- ---------- Si el cliente avanza, deja de ser un pendiente ----------
-- Al crearse una reserva con el mismo celular o correo (en los 2 días siguientes) el intento pasa a «checkout»; al pagarse, a «paid».
-- Nunca debe impedir una reserva: cualquier fallo aquí se ignora.
create or replace function public.link_leads_to_booking() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' then
      update public.booking_leads
         set status = 'checkout', booking_id = new.id
       where status in ('open', 'contacted')
         and created_at > now() - interval '2 days'
         and (holder_phone = new.holder_phone or lower(holder_email) = lower(new.holder_email));
    elsif new.status = 'paid' and old.status is distinct from 'paid' then
      update public.booking_leads
         set status = 'paid', booking_id = coalesce(booking_id, new.id)
       where status in ('open', 'contacted', 'checkout')
         and created_at > now() - interval '3 days'
         and (booking_id = new.id or holder_phone = new.holder_phone or lower(holder_email) = lower(new.holder_email));
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
drop trigger if exists bookings_link_leads on public.bookings;
create trigger bookings_link_leads after insert or update of status on public.bookings for each row execute function public.link_leads_to_booking();
