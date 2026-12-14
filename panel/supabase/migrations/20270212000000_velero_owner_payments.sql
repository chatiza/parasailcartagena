-- ============================================================================================================
-- Parasail: ¿quién recibió el dinero? Parasail Cartagena · Marine Parasail · el dueño.
--
-- En el parasail vende Parasail Cartagena, opera Marine Parasail (el proveedor de la reserva) y el contacto del proveedor (el dueño) es el dueño de la embarcación: también puede
-- recibir pagos de los clientes. Hasta hoy un pago solo podía ser «nosotros» o «el proveedor».
--
--  · payments.received_by admite 'owner' (el dueño, el dueño del parasail), SOLO en reservas de parasail (lo revisa un disparador de la
--    tabla, así vale para todos los caminos: registrar pago, venta manual, cotización, disponibilidad y corregir quién recibió).
--    Un pago en línea (Bold) sigue siendo siempre de Parasail Cartagena.
--  · Las funciones que registran o corrigen un pago aceptan 'owner' (se cambia solo la lista de valores válidos de cada una, en su
--    versión vigente: lo demás queda igual).
--  · Cruce con el proveedor: lo que cobró el dueño está fuera de Parasail Cartagena, igual que lo que cobró Marine Parasail, así que también se
--    descuenta de lo que se le paga a Marine Parasail en la liquidación del parasail (resumen por proveedor, crear y pagar liquidación,
--    provider_collected_cop / provider_net_cop de cada reserva). booking_finance trae además received_owner_cop (solo el dueño) y el
--    cierre del mes cash_in_owner_cop (dentro de «Recaudo por proveedores»).
--  · Pago total con mensaje opcional: claim_payment_received(p_payment, p_any_date) (con p_any_date el administrador decidió enviarlo
--    aunque la actividad sea vieja) y payment_closes_sale(p_id): ¿aprobar este pago deja la reserva pagada? El panel lo pregunta
--    antes de aprobar para preguntar si se le manda el «pago recibido» al cliente.
--
-- SOLO AGREGA: no cambia ningún pago existente. Es idempotente.
-- ============================================================================================================

-- ---------- 1. El valor nuevo, solo en el parasail ----------
alter table public.payments drop constraint if exists payments_received_by_check;
alter table public.payments add constraint payments_received_by_check check (received_by in ('us', 'provider', 'owner'));
comment on column public.payments.received_by is 'Quién recibió el dinero: us = Parasail Cartagena; provider = el proveedor de la reserva (Marine Parasail); owner = el dueño del parasail (el dueño), solo en parasail';

create or replace function public.payments_owner_guard() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if new.received_by = 'owner' and (tg_op = 'INSERT' or old.received_by is distinct from 'owner' or old.booking_id is distinct from new.booking_id)
     and not exists (select 1 from public.bookings b where b.id = new.booking_id and false /* Parasail: no hay un dueño aparte que reciba pagos */) then
    raise exception 'owner_only_parasail';
  end if;
  return new;
end $$;
revoke all on function public.payments_owner_guard() from public, anon, authenticated;

drop trigger if exists payments_owner_guard_t on public.payments;
create trigger payments_owner_guard_t before insert or update of received_by, booking_id on public.payments
  for each row execute function public.payments_owner_guard();

-- ---------- 2. Las funciones que registran o corrigen un pago aceptan 'owner' ----------
-- Se toma la versión vigente de cada función y se cambia SOLO el texto indicado (debe aparecer exactamente las veces esperadas; si ya
-- está cambiado, o la función no existe en esta base, no hace nada). Así no se copia a mano el cuerpo largo de create_manual_sale ni
-- de quote_make_sale.
create or replace function pg_temp.patch_fn(p_name text, p_from text, p_to text, p_times int default 1) returns void
language plpgsql as
$$
declare o oid; def text; n int;
begin
  select p.oid into o from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = p_name;
  if o is null then raise notice 'Parche de %: la función no existe en esta base (se omite)', p_name; return; end if;
  def := pg_get_functiondef(o);
  if position(p_to in def) > 0 then return; end if;
  n := (length(def) - length(replace(def, p_from, ''))) / length(p_from);
  if n <> p_times then raise exception 'Parche de %: «%» aparece % veces (se esperaban %)', p_name, p_from, n, p_times; end if;
  execute replace(def, p_from, p_to);
end $$;

select pg_temp.patch_fn(f, $q$recv not in ('us', 'provider')$q$, $q$recv not in ('us', 'provider', 'owner')$q$)
  from unnest(array['set_payment_received_by', 'report_manual_payment', 'availability_report_payment', 'create_manual_sale', 'quote_make_sale']) f;

-- ---------- 3. Cruce con el proveedor: lo de el dueño también está fuera de Parasail Cartagena ----------
select pg_temp.patch_fn(f, $q$pay.received_by = 'provider'$q$, $q$pay.received_by in ('provider', 'owner')$q$)
  from unnest(array['create_settlement', 'pay_settlement', 'provider_summary']) f;
select pg_temp.patch_fn('month_report', $q$received_by = 'provider' and$q$, $q$received_by in ('provider', 'owner') and$q$);
select pg_temp.patch_fn('month_report', $q$'cash_refunds_cop', (select$q$,
  $q$'cash_in_owner_cop', (select coalesce(sum(amount_cop), 0) from public.payments where status = 'approved' and kind <> 'refund' and received_by = 'owner' and public.bogota_date(occurred_at) >= s and public.bogota_date(occurred_at) < e),
    'cash_refunds_cop', (select$q$);

create or replace view public.booking_finance with (security_invoker = true) as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'pending_verification'), 0)::int as unverified_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'us'), 0)::int as received_us_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by in ('provider', 'owner')), 0)::int as received_provider_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'owner'), 0)::int as received_owner_cop
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

create or replace view public.booking_finance_def as
select b.id as booking_id,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual')), 0)::int as received_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind = 'refund'), 0)::int as refunded_cop,
  (count(p.id) filter (where p.status = 'pending_verification'))::int as unverified_n,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'us'), 0)::int as received_us_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by in ('provider', 'owner')), 0)::int as received_provider_cop,
  coalesce(sum(p.amount_cop) filter (where p.status = 'approved' and p.kind in ('online', 'manual') and p.received_by = 'owner'), 0)::int as received_owner_cop
from public.bookings b left join public.payments p on p.booking_id = b.id
group by b.id;

-- ---------- 4. Pago total: el administrador decide si el cliente recibe el «pago recibido» ----------
-- ¿Aprobar (o haber aprobado) este pago deja la reserva pagada y el cliente aún no recibió el «pago recibido»? Solo lectura.
create or replace function public.payment_closes_sale(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare p public.payments; b public.bookings; due int;
begin
  perform public.require_role('admin');
  select * into p from public.payments where id = p_id;
  if not found or p.kind <> 'manual' or p.status not in ('pending_verification', 'approved') then return null; end if;
  select * into b from public.bookings where id = p.booking_id;
  if not found or b.booking_status = 'cancelled' or b.payment_received_notified_at is not null then return null; end if;
  due := b.total_cop - coalesce(b.discount_cop, 0) - public.net_paid(b.id) - case when p.status = 'pending_verification' then p.amount_cop else 0 end;
  if due > 0 then return null; end if;
  return jsonb_build_object('booking_id', b.id, 'holder_name', b.holder_name, 'plan_name', b.plan_name, 'experience_id', b.experience_id,
    'date', b.date, 'amount', p.amount_cop, 'old', b.date < public.bogota_date(now()) - 3);
end $$;
revoke all on function public.payment_closes_sale(uuid) from public, anon;
grant execute on function public.payment_closes_sale(uuid) to authenticated;

-- El servidor, al aprobarse un pago: ¿cerró la venta? (y la marca). Igual que antes; con p_any_date (el administrador dijo «Sí, enviar»)
-- también cierra una reserva de hace más de 3 días.
drop function if exists public.claim_payment_received(uuid);
create or replace function public.claim_payment_received(p_payment uuid, p_any_date boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.payments; b public.bookings; v_provider text; v_by text;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into p from public.payments where id = p_payment;
  if not found or p.status <> 'approved' or p.kind <> 'manual' then return null; end if;
  select * into b from public.bookings where id = p.booking_id for update;
  if not found or b.booking_status = 'cancelled' or b.payment_received_notified_at is not null then return null; end if;
  if not coalesce(p_any_date, false) and b.date < public.bogota_date(now()) - 3 then return null; end if;
  if b.total_cop - coalesce(b.discount_cop, 0) - public.net_paid(b.id) > 0 then return null; end if;
  update public.bookings set payment_received_notified_at = now() where id = b.id;
  select name into v_provider from public.providers where id = b.provider_id;
  select full_name into v_by from public.staff where user_id = p.reported_by;
  return jsonb_build_object(
    'booking_id', b.id, 'holder_name', b.holder_name, 'holder_phone', b.holder_phone, 'plan_name', b.plan_name, 'experience_id', b.experience_id,
    'date', b.date, 'amount', p.amount_cop, 'received_by', p.received_by, 'total', b.total_cop - coalesce(b.discount_cop, 0), 'source', b.source,
    'method', p.method, 'paid_before', greatest(public.net_paid(b.id) - p.amount_cop, 0), 'provider_name', v_provider, 'reported_by_name', v_by);
end $$;
revoke all on function public.claim_payment_received(uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_payment_received(uuid, boolean) to service_role;
