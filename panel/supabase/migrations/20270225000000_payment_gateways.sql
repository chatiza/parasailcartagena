-- ============================================================================================================
-- Pasarelas de pago en línea: Bold y Wompi (Bancolombia), con el operador activo elegido en el panel.
--
--  · payment_gateway_settings (una sola fila): qué pasarela cobra hoy los pagos NUEVOS en línea (web y cotizaciones) y la comisión
--    de cada una (porcentaje + valor fijo por transacción, con o sin IVA del 19 % sobre la comisión). Solo el administrador la ve y
--    la cambia (admin_set_payment_gateway, con motivo; queda en Auditoría). Cambiar de pasarela NO toca los cobros ya creados: cada
--    reserva sigue confirmándose con la pasarela con que se creó su link.
--  · bookings.pay_provider / quotes.pay_provider: con qué pasarela se creó el link de pago. Vacío = Bold (todo lo anterior).
--    Las columnas bold_link_id / bold_payment_url / bold_payment_id guardan el link, la URL y la transacción de la pasarela que sea
--    (los nombres se conservan para no tocar el resto del sistema).
--  · payments.method queda en 'wompi' (en vez de 'bold') para los cobros de Wompi: un disparador lo corrige en todos los caminos
--    (reserva web, cotización pagada en línea, pago que llega después de vender), mirando la pasarela de la reserva o el prefijo
--    'wompi:' de la transacción. Los pagos que registra una persona (source = 'staff') no se tocan.
--  · online_gateway_summary(desde, hasta): el comparativo de Pagos → Transacciones en línea (intentos, aprobados, tasa de
--    aprobación, recaudo, comisión estimada y neto por pasarela).
--
-- SOLO AGREGA: no cambia ningún pago ni reserva existente. Es idempotente.
-- ============================================================================================================

-- ---------- 1. Con qué pasarela se cobró cada reserva / cotización ----------
alter table public.bookings add column if not exists pay_provider text;
alter table public.bookings drop constraint if exists bookings_pay_provider_check;
alter table public.bookings add constraint bookings_pay_provider_check check (pay_provider is null or pay_provider in ('bold', 'wompi'));
comment on column public.bookings.pay_provider is 'Pasarela del link de pago en línea (bold | wompi). Vacío = Bold (reservas anteriores a Wompi).';

alter table public.quotes add column if not exists pay_provider text;
alter table public.quotes drop constraint if exists quotes_pay_provider_check;
alter table public.quotes add constraint quotes_pay_provider_check check (pay_provider is null or pay_provider in ('bold', 'wompi'));
comment on column public.quotes.pay_provider is 'Pasarela del último link de pago de la cotización (bold | wompi). Vacío = Bold.';

create index if not exists bookings_pay_provider_idx on public.bookings (pay_provider) where pay_provider is not null;

-- ---------- 2. Ajustes: pasarela activa y comisiones ----------
create table if not exists public.payment_gateway_settings (
  id smallint primary key default 1 check (id = 1),
  active_provider text not null default 'bold' check (active_provider in ('bold', 'wompi')),
  bold_fee_pct numeric(5, 3) not null default 0 check (bold_fee_pct between 0 and 20),
  bold_fee_fixed_cop int not null default 0 check (bold_fee_fixed_cop between 0 and 100000),
  wompi_fee_pct numeric(5, 3) not null default 0 check (wompi_fee_pct between 0 and 20),
  wompi_fee_fixed_cop int not null default 0 check (wompi_fee_fixed_cop between 0 and 100000),
  fee_vat boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.payment_gateway_settings is 'Pasarela activa para cobros en línea nuevos (bold | wompi) y comisión de cada una para el comparativo de rentabilidad.';
alter table public.payment_gateway_settings add column if not exists wompi_pending_template_id text;
comment on column public.payment_gateway_settings.wompi_pending_template_id is 'Plantilla de Superchat «completa tu pago» para cobros de Wompi (pago_pendiente_web): la crea el panel. La variable SUPERCHAT_TPL_PENDING_CUSTOMER_SITE, si existe, manda.';
comment on column public.payment_gateway_settings.fee_vat is 'Sumar IVA (19 %) sobre la comisión al estimar el costo de cada transacción.';
-- Tarifas públicas de referencia (noviembre 2026, antes de IVA y retenciones): Bold 2,99 % + $900 (tarjetas Visa/Mastercard, «Pagos en
-- línea»); Wompi 2,65 % + $700 (Plan Avanzado). Solo la primera vez: después mandan las que guarde el administrador (las de su contrato).
insert into public.payment_gateway_settings (id, bold_fee_pct, bold_fee_fixed_cop, wompi_fee_pct, wompi_fee_fixed_cop, fee_vat)
values (1, 2.99, 900, 2.65, 700, true) on conflict (id) do nothing;

alter table public.payment_gateway_settings enable row level security;
drop policy if exists payment_gateway_settings_admin on public.payment_gateway_settings;
create policy payment_gateway_settings_admin on public.payment_gateway_settings for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.payment_gateway_settings from anon, authenticated;
grant select on public.payment_gateway_settings to authenticated;

drop trigger if exists audit_payment_gateway_settings on public.payment_gateway_settings;
create trigger audit_payment_gateway_settings after insert or update or delete on public.payment_gateway_settings for each row execute function public.audit_row();

-- Cambiar la pasarela y/o las comisiones (solo el administrador, con motivo). p_fees: {"bold_fee_pct":3.29,"bold_fee_fixed_cop":300,...}
-- Lo que no venga en p_fees se deja como está.
create or replace function public.admin_set_payment_gateway(p_provider text, p_fees jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.payment_gateway_settings; v text := lower(coalesce(p_provider, ''));
begin
  perform public.require_role('admin');
  if v not in ('bold', 'wompi') then raise exception 'invalid_provider'; end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'reason_required'; end if;
  if p_fees is not null and jsonb_typeof(p_fees) <> 'object' then raise exception 'invalid_data'; end if;
  insert into public.payment_gateway_settings (id) values (1) on conflict (id) do nothing;
  select * into s from public.payment_gateway_settings where id = 1 for update;
  perform set_config('app.reason', left(trim(p_reason), 300), true);
  update public.payment_gateway_settings set
    active_provider = v,
    bold_fee_pct = coalesce((p_fees->>'bold_fee_pct')::numeric, s.bold_fee_pct),
    bold_fee_fixed_cop = coalesce((p_fees->>'bold_fee_fixed_cop')::int, s.bold_fee_fixed_cop),
    wompi_fee_pct = coalesce((p_fees->>'wompi_fee_pct')::numeric, s.wompi_fee_pct),
    wompi_fee_fixed_cop = coalesce((p_fees->>'wompi_fee_fixed_cop')::int, s.wompi_fee_fixed_cop),
    fee_vat = coalesce((p_fees->>'fee_vat')::boolean, s.fee_vat),
    updated_at = now(), updated_by = auth.uid()
  where id = 1;
exception
  when check_violation or invalid_text_representation or numeric_value_out_of_range then raise exception 'invalid_data';
end $$;
revoke all on function public.admin_set_payment_gateway(text, jsonb, text) from public, anon;
grant execute on function public.admin_set_payment_gateway(text, jsonb, text) to authenticated;

-- ---------- 3. El libro de pagos dice la pasarela real ----------
create or replace function public.payments_gateway_method() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  -- También cuando ya es 'wompi': el disparador del cobro en línea escribe después «firmado por Bold» / «rechazado por Bold» al aprobar o rechazar.
  if new.method in ('bold', 'wompi') and new.source in ('system', 'webhook')
     and (new.method = 'wompi' or coalesce(new.provider_txn_id, '') like 'wompi:%'
          or exists (select 1 from public.bookings b where b.id = new.booking_id and b.pay_provider = 'wompi')) then
    new.method := 'wompi';
    new.error := replace(new.error, 'Bold', 'Wompi');
    new.note := replace(new.note, 'Bold', 'Wompi');
    if new.verification_result = 'webhook_bold_firmado' then new.verification_result := 'webhook_wompi_firmado'; end if;
  end if;
  return new;
end $$;
revoke all on function public.payments_gateway_method() from public, anon, authenticated;
drop trigger if exists payments_gateway_method_t on public.payments;
create trigger payments_gateway_method_t before insert or update of method, provider_txn_id, verification_result, error on public.payments
  for each row execute function public.payments_gateway_method();

-- ---------- 4. Comparativo por pasarela ----------
-- Costo estimado de una transacción aprobada: porcentaje + fijo, más IVA sobre la comisión si así está configurado.
create or replace function public.gateway_fee(p_provider text, p_amount int) returns int
language sql stable security definer set search_path = public as $$
  select round(
    (p_amount * case when p_provider = 'wompi' then s.wompi_fee_pct else s.bold_fee_pct end / 100.0
      + case when p_provider = 'wompi' then s.wompi_fee_fixed_cop else s.bold_fee_fixed_cop end)
    * case when s.fee_vat then 1.19 else 1 end)::int
  from public.payment_gateway_settings s where s.id = 1
$$;
revoke all on function public.gateway_fee(text, int) from public, anon;
grant execute on function public.gateway_fee(text, int) to authenticated;

create or replace function public.online_gateway_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz; z timestamptz; res jsonb;
begin
  perform public.require_role('admin');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'invalid_date'; end if;
  a := (p_from::text || 'T00:00:00-05:00')::timestamptz;
  z := ((p_to + 1)::text || 'T00:00:00-05:00')::timestamptz;
  with tx as (
    select p.method, p.kind, p.status, p.amount_cop
    from public.payments p
    where p.method in ('bold', 'wompi') and p.occurred_at >= a and p.occurred_at < z
  ), g(provider) as (values ('bold'), ('wompi'))
  select jsonb_build_object(
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' from public.payment_gateway_settings s where s.id = 1),
    'providers', coalesce(jsonb_agg(jsonb_build_object(
      'provider', g.provider,
      'attempts', (select count(*) from tx where tx.method = g.provider and tx.kind = 'online'),
      'approved_n', (select count(*) from tx where tx.method = g.provider and tx.kind <> 'refund' and tx.status = 'approved'),
      'rejected_n', (select count(*) from tx where tx.method = g.provider and tx.kind = 'online' and tx.status = 'rejected'),
      'expired_n', (select count(*) from tx where tx.method = g.provider and tx.kind = 'online' and tx.status in ('expired', 'initiated')),
      'review_n', (select count(*) from tx where tx.method = g.provider and tx.status = 'pending_verification'),
      'approved_cop', (select coalesce(sum(amount_cop), 0) from tx where tx.method = g.provider and tx.kind <> 'refund' and tx.status = 'approved'),
      'refunded_cop', (select coalesce(sum(amount_cop), 0) from tx where tx.method = g.provider and tx.kind = 'refund' and tx.status = 'approved'),
      'fee_cop', (select coalesce(sum(public.gateway_fee(g.provider, amount_cop)), 0) from tx where tx.method = g.provider and tx.kind <> 'refund' and tx.status = 'approved')
    ) order by g.provider), '[]'::jsonb)
  ) into res
  from g;
  return res;
end $$;
revoke all on function public.online_gateway_summary(date, date) from public, anon;
grant execute on function public.online_gateway_summary(date, date) to authenticated;
