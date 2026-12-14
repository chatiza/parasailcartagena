-- ============================================================================================================
-- Vender desde un potencial (Reservas → Potenciales → «Vender»).
--
-- El asesor pulsa «Vender» en la tarjeta del potencial y elige «Registrar venta» o «Cotizar»: el formulario se abre con los datos del
-- cliente (nombre, celular, experiencia y pasajeros) y, al guardar, la venta o la cotización queda ENLAZADA al potencial por su id (sin
-- depender de que el celular se escriba igual):
--
--  · quotes.prospect_id: la cotización hecha desde un potencial. La tarjeta del potencial la muestra (enviada, vista, vendida…).
--  · link_prospect(p_id, p_quote, p_booking): lo llama el panel justo después de guardar.
--      - con p_booking (venta manual): el potencial pasa a «Vendido» con esa reserva.
--      - con p_quote (cotización): la cotización queda enlazada al potencial (si ya estaba vendida, el potencial también pasa a «Vendido»).
--    Solo el administrador o quien hizo la venta / la cotización.
--  · Al venderse una cotización enlazada (el cliente pagó en línea o el asesor la convirtió), el potencial pasa solo a «Vendido» con la
--    primera reserva de esa venta. Nunca impide la venta: cualquier fallo aquí se ignora (como el cierre por celular de siempre).
--
-- SOLO AGREGA (una columna, una función y un disparador). No cambia save_quote ni create_manual_sale. Es idempotente.
-- ============================================================================================================

alter table public.quotes add column if not exists prospect_id uuid references public.prospects (id) on delete set null;
comment on column public.quotes.prospect_id is 'Potencial desde el que se hizo la cotización (Reservas → Potenciales → Vender → Cotizar).';
create index if not exists quotes_prospect_idx on public.quotes (prospect_id) where prospect_id is not null;

-- ---------- Enlazar la venta o la cotización con el potencial (administrador y asesores) ----------
create or replace function public.link_prospect(p_id uuid, p_quote uuid default null, p_booking uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r text; q public.quotes; b public.bookings;
begin
  r := public.require_role('admin', 'advisor');
  if p_id is null or (p_quote is null) = (p_booking is null) then raise exception 'invalid_data'; end if;
  perform 1 from public.prospects where id = p_id for update;
  if not found then raise exception 'not_found'; end if;

  if p_booking is not null then
    select * into b from public.bookings where id = p_booking;
    if not found then raise exception 'not_found'; end if;
    if r <> 'admin' and b.advisor_id is distinct from auth.uid() then raise exception 'forbidden'; end if;
    -- Solo una venta de verdad (pagada / venta manual) y no anulada.
    if b.status <> 'paid' or b.booking_status = 'cancelled' then raise exception 'not_a_sale'; end if;
    update public.prospects
       set status = 'won',
           closed_at = case when status = 'won' then coalesce(closed_at, now()) else now() end,
           booking_id = b.id
     where id = p_id;
    return;
  end if;

  select * into q from public.quotes where id = p_quote for update;
  if not found then raise exception 'not_found'; end if;
  if r <> 'admin' and q.created_by is distinct from auth.uid() then raise exception 'forbidden'; end if;
  update public.quotes set prospect_id = p_id where id = q.id;
  if q.status = 'sold' then
    update public.prospects
       set status = 'won',
           closed_at = case when status = 'won' then coalesce(closed_at, now()) else now() end,
           booking_id = coalesce(q.group_id, booking_id)
     where id = p_id;
  end if;
end $$;
revoke all on function public.link_prospect(uuid, uuid, uuid) from public, anon;
grant execute on function public.link_prospect(uuid, uuid, uuid) to authenticated;

-- ---------- Cotización vendida → su potencial pasa a «Vendido» ----------
create or replace function public.quote_sold_closes_prospect() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.prospect_id is not null and new.status = 'sold' and old.status is distinct from 'sold' then
      update public.prospects
         set status = 'won',
             closed_at = case when status = 'won' then coalesce(closed_at, now()) else now() end,
             booking_id = coalesce(new.group_id, booking_id)
       where id = new.prospect_id;
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.quote_sold_closes_prospect() from public, anon, authenticated;
drop trigger if exists quotes_close_prospect on public.quotes;
create trigger quotes_close_prospect after update of status on public.quotes for each row execute function public.quote_sold_closes_prospect();
