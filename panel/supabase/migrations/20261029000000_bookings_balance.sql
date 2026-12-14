-- Saldo del contrato: total - pagado en línea. Misma regla que balanceDue() en src/lib/pricing.ts.
-- Es una columna calculada (no se inserta ni se edita) para poder consultar saldos directamente, p. ej.:
--   select date, count(*), sum(balance_cop) from bookings where status = 'paid' group by date order by date;
alter table public.bookings
  add column if not exists balance_cop int generated always as (greatest(total_cop - amount_due_cop, 0)) stored;
