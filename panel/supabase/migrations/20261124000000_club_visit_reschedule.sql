-- ============================================================================================================
-- Visitas al club: cambiar el DÍA y la HORA de una visita (si el visitante quiere venir otro día u otra hora)
--
-- Hasta ahora una visita registrada no podía cambiar de fecha ni de hora: había que cancelarla y pedir que se registrara otra vez.
-- reschedule_club_visit (administrador y Recepción) cambia la fecha y/o la hora de llegada de la MISMA visita:
--   · Respeta los mismos límites del registro público: no se acepta una fecha pasada, un día cerrado (día de la semana o cierre puntual)
--     ni una hora fuera del horario del club. Sin horarios configurados no hay restricción (igual que el formulario).
--   · Se puede reprogramar una visita «Confirmada», una de quien «No llegó» o una «Cancelada» (queda «Confirmada» con la fecha nueva).
--     Una visita que ya «Llegó» no se reprograma.
--   · Se conserva la fecha y la hora originales (la primera vez), se cuenta cuántas veces se cambió y queda en el historial de la visita
--     quién lo hizo, cuándo, de qué a qué y el motivo (opcional).
--   · NO envía mensajes: el aviso al visitante lo hace una persona con el botón de WhatsApp de la ficha.
--
-- SOLO AGREGA tres columnas y una función, y reemplaza la vista del panel con las columnas nuevas AL FINAL. No toca visitas existentes.
-- Es idempotente (se puede aplicar dos veces). Va dentro de una transacción: si algo falla, no se aplica nada.
-- Requiere las migraciones de visitas (club_visits, club_hours, club_closures).
-- ============================================================================================================
begin;

alter table public.club_visits
  add column if not exists reschedule_count int not null default 0 check (reschedule_count >= 0),
  add column if not exists original_visit_date date,
  add column if not exists original_arrival_time time;

create or replace function public.reschedule_club_visit(p_id uuid, p_date date, p_time text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  today date := public.bogota_date(now());
  v public.club_visits;
  t time;
  h public.club_hours;
  reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
  note text;
begin
  perform public.require_role('admin', 'reception');
  select * into v from public.club_visits where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if v.status = 'arrived' then raise exception 'visit_cannot_reschedule'; end if;

  -- Mismas reglas del registro público (hora de Colombia).
  if p_date is null or p_date < today or p_date > today + 730 then raise exception 'visit_invalid_date'; end if;
  if p_time is null or btrim(p_time) !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then raise exception 'visit_invalid_time'; end if;
  t := left(btrim(p_time), 5)::time;
  if p_date = v.visit_date and t = v.arrival_time then raise exception 'visit_nothing_to_change'; end if;
  if exists (select 1 from public.club_closures c where p_date between c.date_from and c.date_to) then raise exception 'visit_day_closed'; end if;
  select * into h from public.club_hours where weekday = extract(dow from p_date)::int;
  if found then
    if not h.is_open then raise exception 'visit_day_closed'; end if;
    if h.opens_at is not null and not (t >= h.opens_at and t < h.closes_at) then raise exception 'visit_outside_hours'; end if;
  end if;

  update public.club_visits set
    visit_date = p_date,
    arrival_time = t,
    original_visit_date = coalesce(original_visit_date, v.visit_date),
    original_arrival_time = coalesce(original_arrival_time, v.arrival_time),
    reschedule_count = reschedule_count + 1,
    -- Vuelve a «Confirmada» (si estaba como «No llegó» o «Cancelada», la nueva fecha la reactiva) y se limpian las marcas de ese estado.
    status = 'confirmed',
    status_reason = reason,
    arrived_at = null, arrived_by = null,
    cancelled_at = null, cancelled_by = null, cancellation_reason = null
  where id = p_id;

  note := format('Reprogramada: %s %s → %s %s', to_char(v.visit_date, 'DD/MM/YYYY'), to_char(v.arrival_time, 'HH24:MI'), to_char(p_date, 'DD/MM/YYYY'), to_char(t, 'HH24:MI'));
  insert into public.visit_status_history (visit_id, old_status, new_status, changed_by, reason)
  values (p_id, v.status, 'confirmed', auth.uid(), concat_ws(' · ', note, reason));

  return jsonb_build_object('id', p_id, 'status', 'confirmed', 'visit_date', p_date, 'arrival_time', to_char(t, 'HH24:MI'), 'reschedule_count', v.reschedule_count + 1);
end $$;

-- ---------- Vista del panel: las columnas nuevas van AL FINAL (así se puede reemplazar sin tocar lo existente) ----------
create or replace view public.club_visits_panel as
select v.id, v.full_name, v.phone, v.phone_digits, v.visit_date, v.arrival_time, v.visitor_count, v.interests, v.notes, v.source,
       v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content, v.status, v.status_reason,
       v.arrived_at, v.arrived_by, v.cancelled_at, v.cancelled_by, v.cancellation_reason,
       v.consent_at, v.consent_version, v.created_by, v.created_at, v.updated_at,
       case when v.visit_date >= public.bogota_date(now()) then (v.visit_date - public.bogota_date(now()))
            else 100000 + (public.bogota_date(now()) - v.visit_date) end as rank_key,
       v.reschedule_count, v.original_visit_date, v.original_arrival_time
from public.club_visits v
where public.app_role() in ('admin', 'reception');
revoke all on public.club_visits_panel from public, anon, authenticated;
grant select on public.club_visits_panel to authenticated;

revoke all on function public.reschedule_club_visit(uuid, date, text, text) from public, anon;
grant execute on function public.reschedule_club_visit(uuid, date, text, text) to authenticated, service_role;

commit;
