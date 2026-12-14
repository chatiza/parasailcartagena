-- ============================================================================================================
-- Formas de pago de la cotización: cada cotización dice CÓMO reserva el cliente. El saldo SIEMPRE lo cobra el guía del operador el día
-- de la actividad (se registra como «lo recibió el proveedor»); lo que cambia es cuánto paga el cliente para reservar:
--
--  · 'deposit'     Abono: un porcentaje del total (10 / 20 / 30 / 50 %, o la cifra que escriba el asesor, o todo).
--  · 'commission'  Solo comisión: paga solo lo de Parasail Cartagena (precio − neto del operador) y el resto al guía del operador.
--  · 'onsite'      Todo en la actividad: no paga nada hoy. Los cupos se bloquean solo cuando el CLIENTE confirma su asistencia en el
--                  enlace de la cotización («Confirmo mi asistencia»); desde ahí sigue como una venta rápida sin abono (paga al guía):
--                  confirmación por WhatsApp, recordatorio el día anterior y «pago recibido» cuando el guía cobra.
--
--  quotes.pay_plan / attendance_confirmed_at   la forma de pago y, en «todo en la actividad», cuándo confirmó el cliente.
--  bookings.pay_plan                           la de la venta: se copia de la cotización al venderla (trigger).
--  set_quote_pay_plan(cotización, forma)       después de save_quote. En 'onsite' deja el abono en $0 (no hay link de pago).
--  quote_net_estimate(items)                   la comisión de unos productos (precio − neto del operador) para «Solo comisión».
--  quote_confirm_attendance(cotización)        (servidor) el cliente confirmó su asistencia: la cotización se vuelve venta con abono $0.
--
-- SOLO AGREGA (columnas y funciones). No cambia reservas, pagos ni cotizaciones existentes (quedan como 'deposit'). Es idempotente y va
-- dentro de una transacción. Si se publica el código ANTES de aplicar este SQL, nada se rompe: todas quedan como «Abono», como hoy.
-- ============================================================================================================
begin;

alter table public.quotes add column if not exists pay_plan text not null default 'deposit';
alter table public.quotes add column if not exists attendance_confirmed_at timestamptz;
alter table public.bookings add column if not exists pay_plan text;
do $$ begin
  alter table public.quotes add constraint quotes_pay_plan_check check (pay_plan in ('deposit', 'commission', 'onsite'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.bookings add constraint bookings_pay_plan_check check (pay_plan is null or pay_plan in ('deposit', 'commission', 'onsite'));
exception when duplicate_object then null; end $$;
comment on column public.quotes.pay_plan is 'Cómo reserva el cliente: deposit (abono en %) · commission (solo la comisión) · onsite (todo en la actividad, confirma asistencia). El saldo siempre lo cobra el guía del operador.';
comment on column public.quotes.attendance_confirmed_at is 'Todo en la actividad: cuándo el cliente confirmó su asistencia en el enlace (ahí se bloquearon los cupos).';
comment on column public.bookings.pay_plan is 'Forma de pago de la venta (ver quotes.pay_plan). Vacía = ventas de antes, de la web o manuales.';

-- Después de save_quote (como el código de referido). El asesor, solo en las suyas (la guarda de dueño de quotes lo frena).
create or replace function public.set_quote_pay_plan(p_quote uuid, p_plan text) returns void
language plpgsql security definer set search_path = public as $$
declare q public.quotes;
begin
  perform public.require_role('admin', 'advisor');
  select * into q from public.quotes where id = p_quote for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'open' then raise exception 'quote_closed'; end if;
  if coalesce(p_plan, '') not in ('deposit', 'commission', 'onsite') then raise exception 'invalid_pay_plan'; end if;
  -- Pagó en línea y luego le cambian a «todo en la actividad»: no (ese pago ya cuenta como abono).
  if p_plan = 'onsite' and q.online_paid_cop is not null then raise exception 'already_paid_online'; end if;
  update public.quotes
     set pay_plan = p_plan,
         deposit_cop = case when p_plan = 'onsite' then 0 else deposit_cop end,
         bold_link_id = case when p_plan = 'onsite' then null else bold_link_id end,
         bold_link_url = case when p_plan = 'onsite' then null else bold_link_url end,
         bold_link_amount = case when p_plan = 'onsite' then null else bold_link_amount end,
         bold_link_at = case when p_plan = 'onsite' then null else bold_link_at end
   where id = q.id;
end $$;
revoke all on function public.set_quote_pay_plan(uuid, text) from public, anon;
grant execute on function public.set_quote_pay_plan(uuid, text) to authenticated;

-- Al venderse la cotización, sus reservas (todas las del grupo) quedan con la misma forma de pago.
create or replace function public.quote_sold_pay_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'sold' and old.status is distinct from 'sold' and new.group_id is not null then
    update public.bookings set pay_plan = new.pay_plan where id = new.group_id or group_id = new.group_id;
  end if;
  return new;
end $$;
revoke all on function public.quote_sold_pay_plan() from public, anon, authenticated;
drop trigger if exists quotes_sold_pay_plan on public.quotes;
create trigger quotes_sold_pay_plan after update of status on public.quotes for each row execute function public.quote_sold_pay_plan();

-- «Solo comisión»: lo de Parasail Cartagena en unos productos = su valor − el neto del operador. Primero el neto del producto (Productos → valor
-- neto); si no tiene, la regla «Valor a pagar» del operador de su experiencia (Parasail). Asesor y administrador (los
-- asesores ven los netos). items: [{product_id, date, adults, children, total_cop, name}].
-- Devuelve {commission_cop, net_cop, priced_cop, missing: [nombres sin neto]}: la comisión es solo de los productos con neto.
create or replace function public.quote_net_estimate(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare it jsonb; pid uuid; prov uuid; exp text; dt date; c jsonb; net int := 0; priced int := 0; t int; ad int; ch int; missing jsonb := '[]'::jsonb;
begin
  perform public.require_role('admin', 'advisor');
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 20 then raise exception 'invalid_data'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    begin
      t := greatest(coalesce((it->>'total_cop')::int, 0), 0);
      ad := greatest(coalesce((it->>'adults')::int, 0), 0);
      ch := greatest(coalesce((it->>'children')::int, 0), 0);
      pid := nullif(it->>'product_id', '')::uuid;
      dt := coalesce(nullif(it->>'date', '')::date, public.bogota_date(now()));
    exception when others then raise exception 'invalid_data';
    end;
    c := null;
    if pid is not null then
      prov := null;
      select n.provider_id into prov from public.product_provider_net n join public.providers p on p.id = n.provider_id and p.active where n.product_id = pid;
      c := public.product_commission_for(pid, prov, ad, ch, t);
      if c is null then
        select sp.experience_id into exp from public.sale_products sp where sp.id = pid;
        if exp is not null then
          prov := null;
          select ep.provider_id into prov from public.experience_providers ep join public.providers p on p.id = ep.provider_id and p.active where ep.experience_id = exp;
          if prov is not null then c := public.commission_for(prov, exp, dt, ad, ch, t); end if;
        end if;
      end if;
    end if;
    if c is null then
      if t > 0 then missing := missing || to_jsonb(left(coalesce(nullif(btrim(it->>'name'), ''), 'Producto sin neto'), 120)); end if;
    else
      net := net + least((c->>'commission_cop')::int, t);
      priced := priced + t;
    end if;
  end loop;
  return jsonb_build_object('net_cop', net, 'priced_cop', priced, 'commission_cop', greatest(priced - net, 0), 'missing', missing);
end $$;
revoke all on function public.quote_net_estimate(jsonb) from public, anon;
grant execute on function public.quote_net_estimate(jsonb) to authenticated;

-- «Todo en la actividad»: el cliente tocó «Confirmo mi asistencia» en su enlace (solo el servidor). La cotización se vuelve venta con
-- abono $0 (como una venta rápida sin abono): ahí se bloquean los cupos. Si ya no hay cupo o falta una fecha, no se vende y el error queda
-- en la cotización para el asesor. Idempotente: confirmar otra vez responde 'already_sold'.
create or replace function public.quote_confirm_attendance(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.quotes; first_id uuid; err text;
begin
  select * into q from public.quotes where id = p_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if q.status = 'sold' then return jsonb_build_object('status', 'already_sold', 'booking_id', q.group_id); end if;
  if q.status <> 'open' then return jsonb_build_object('status', 'quote_closed'); end if;
  if q.pay_plan <> 'onsite' then return jsonb_build_object('status', 'not_onsite'); end if;
  if q.valid_until < public.bogota_date(now()) then return jsonb_build_object('status', 'quote_expired'); end if;
  begin
    first_id := public.quote_make_sale(p_id, 0, null, 'us', false, null, null, true, null);
  exception when others then
    err := sqlerrm;
    update public.quotes set convert_error = left(err, 200) where id = p_id;
    return jsonb_build_object('status', 'not_converted', 'error', err);
  end;
  update public.quotes set attendance_confirmed_at = now() where id = p_id;
  return jsonb_build_object('status', 'sold', 'booking_id', first_id);
end $$;
revoke all on function public.quote_confirm_attendance(uuid) from public, anon, authenticated;
grant execute on function public.quote_confirm_attendance(uuid) to service_role;

commit;
