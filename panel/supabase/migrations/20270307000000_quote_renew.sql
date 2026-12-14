-- ============================================================================================================
-- RENOVAR UNA COTIZACIÓN VENCIDA · SIN CREAR OTRA, Y QUE EL CLIENTE PUEDA PEDIRLO DESDE SU ENLACE.
--
-- Pedido de Jaider (2026-12-09): «ahora me toca crear nueva cotización para que se renueve». El link de Bold/Wompi se crea de nuevo en cada
-- «Pagar»: lo que vence es la COTIZACIÓN (valid_until; 3 días por defecto). Vencida, el cliente no puede pagar y el asesor tenía que entrar
-- a Editar o hacer otra.
--
--  · renew_quote(p_id, p_until): el asesor (o el administrador) le da una vigencia nueva desde la ficha, con un toque. Mismo código, mismo
--    enlace, mismos productos y precios. La misma regla de vigencia que save_quote (de hoy a un año). No se renueva si la fecha de un
--    producto ya pasó: eso se cambia en Editar.
--    Cierra el pedido del cliente, si lo había. El recordatorio de vencimiento se vuelve a programar solo (quotes_expiry_reset).
--  · request_quote_renewal(p_id): el cliente, en su enlace vencido, toca «Pedir que me la renueven». Solo el servidor la llama. Un pedido por
--    día: si lo repite antes, no se le vuelve a avisar al asesor.
--  · claim_quote_renew_requests(): los pedidos que aún no se le avisaron al asesor (los toma la tarea de cada 5 minutos y el propio pedido,
--    de 7 a. m. a 10 p. m.): al WhatsApp del asesor que la hizo, como el aviso «abrió tu cotización».
--
-- Agrega dos columnas a quotes y tres funciones. Es idempotente.
-- ============================================================================================================

alter table public.quotes add column if not exists renew_requested_at timestamptz;
alter table public.quotes add column if not exists renew_alerted_at timestamptz;
comment on column public.quotes.renew_requested_at is
  'El cliente pidió renovarla desde su enlace vencido (request_quote_renewal). Se borra al renovarla (renew_quote).';
comment on column public.quotes.renew_alerted_at is
  'Cuándo se le avisó al asesor del pedido de renovación (claim_quote_renew_requests).';

-- ---------- Renovar (asesor o administrador) ----------
-- Devuelve la vigencia que quedó. El dueño lo valida quotes_owner_guard
-- (un asesor solo renueva las suyas: quote_not_yours).
create or replace function public.renew_quote(p_id uuid, p_until date) returns date
language plpgsql security definer set search_path = public as $$
declare q public.quotes; today date := public.bogota_date(now());
begin
  perform public.require_role('admin', 'advisor');
  if p_id is null or p_until is null then raise exception 'invalid_data'; end if;
  select * into q from public.quotes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'open' then raise exception 'quote_closed'; end if;
  if q.online_paid_cop is not null then raise exception 'quote_paid_online'; end if;
  if p_until < today or p_until > today + 365 then raise exception 'invalid_valid_until'; end if;
  -- Un producto con la fecha ya pasada: no se renueva tal cual, se edita.
  if exists (select 1 from public.quote_items i where i.quote_id = p_id and i.date < today) then raise exception 'quote_date_passed'; end if;
  update public.quotes set valid_until = p_until, renew_requested_at = null, renew_alerted_at = null where id = p_id;
  return p_until;
end $$;
revoke all on function public.renew_quote(uuid, date) from public, anon;
grant execute on function public.renew_quote(uuid, date) to authenticated, service_role;

-- ---------- El cliente pide renovarla (solo el servidor) ----------
-- requested | already_requested (ya lo pidió en las últimas 24 h) | not_expired (sigue vigente) | quote_closed | not_found
create or replace function public.request_quote_renewal(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare q public.quotes; today date := public.bogota_date(now());
begin
  select * into q from public.quotes where id = p_id for update;
  if not found then return 'not_found'; end if;
  if q.status <> 'open' or q.online_paid_cop is not null then return 'quote_closed'; end if;
  if q.valid_until >= today then return 'not_expired'; end if;
  if q.renew_requested_at > now() - interval '24 hours' then return 'already_requested'; end if;
  update public.quotes set renew_requested_at = now(), renew_alerted_at = null where id = p_id;
  return 'requested';
end $$;
revoke all on function public.request_quote_renewal(uuid) from public, anon, authenticated;
grant execute on function public.request_quote_renewal(uuid) to service_role;

-- ---------- Avisos al asesor (solo el servidor) ----------
-- Los pedidos de los últimos 3 días que siguen vencidos y sin avisar. Lo mismo que claim_hot_quotes + cuándo lo pidió.
create or replace function public.claim_quote_renew_requests() returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  with c as (
    update public.quotes q
       set renew_alerted_at = now()
     where q.renew_requested_at is not null and q.renew_alerted_at is null and q.renew_requested_at > now() - interval '3 days'
       and q.status = 'open' and q.online_paid_cop is null and q.valid_until < public.bogota_date(now())
    returning q.id, q.number, q.slug, q.first_name, q.last_name, q.phone, q.wa_username, q.total_cop, q.valid_until, q.views, q.created_by, q.renew_requested_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'number', c.number, 'slug', c.slug, 'first_name', c.first_name, 'last_name', c.last_name, 'phone', c.phone, 'wa_username', c.wa_username,
           'total_cop', c.total_cop, 'valid_until', c.valid_until, 'views', c.views, 'created_by', c.created_by, 'renew_requested_at', c.renew_requested_at,
           'advisor_name', s.full_name, 'advisor_whatsapp', case when s.active then s.whatsapp end, 'items', public.quote_items_brief(c.id))), '[]'::jsonb)
    into res
    from c left join public.staff s on s.user_id = c.created_by;
  return res;
end $$;
revoke all on function public.claim_quote_renew_requests() from public, anon, authenticated;
grant execute on function public.claim_quote_renew_requests() to service_role;
