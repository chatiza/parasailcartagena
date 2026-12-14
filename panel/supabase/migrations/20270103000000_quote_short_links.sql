-- ============================================================================================================
-- Cotizaciones: enlaces cortos y de marca
--
-- Antes el enlace del cliente era https://<dominio>/q/<64 caracteres> y el PDF del panel salía por /api/admin/…: largos y con «api» y
-- «admin» a la vista. Ahora cada cotización tiene un CÓDIGO CORTO de 10 caracteres y sus enlaces son:
--     https://<dominio>/cotizacion/K7P2QX9MHT        la cotización en línea
--     https://<dominio>/cotizacion/K7P2QX9MHT.pdf    el PDF
--
--   · quotes.slug: 10 caracteres de un alfabeto de 32 sin los que se confunden (sin 0/O ni 1/I): 32^10 ≈ 10^15 combinaciones, sacadas de
--     los bytes al azar de gen_random_uuid() (no de random()). Junto con el freno por IP del servidor, nadie lo adivina.
--   · Se llena para las cotizaciones que ya existen y queda como valor por defecto de las nuevas.
--   · quote_by_token acepta el código corto o el enlace largo de antes (los enlaces ya enviados siguen funcionando) y devuelve `slug`.
--
-- Idempotente y en una transacción. No borra ni cambia nada más.
-- ============================================================================================================
begin;

-- Código corto al azar: 10 bytes totalmente aleatorios de un UUID v4 (se saltan los de versión y variante), cada uno → 1 de 32 letras.
create or replace function public.quote_new_slug() returns text language plpgsql volatile as
$$
declare b bytea := uuid_send(gen_random_uuid()); s text := ''; i int;
begin
  foreach i in array array[0, 1, 2, 3, 4, 5, 9, 10, 11, 12] loop
    s := s || substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + (get_byte(b, i) % 32), 1);
  end loop;
  return s;
end $$;

alter table public.quotes add column if not exists slug text;
update public.quotes set slug = public.quote_new_slug() where slug is null;
alter table public.quotes alter column slug set default public.quote_new_slug();
alter table public.quotes alter column slug set not null;
create unique index if not exists quotes_slug_uq on public.quotes (slug);

-- Lo que ve el cliente: por código corto (nuevo) o por el enlace largo de antes.
create or replace function public.quote_by_token(p_token text, p_track boolean default false) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare q public.quotes; today date := public.bogota_date(now()); seller text; k text := coalesce(p_token, '');
begin
  if upper(k) ~ '^[2-9A-HJ-NP-Z]{10}$' then
    select * into q from public.quotes where slug = upper(k);
  elsif k ~ '^[0-9a-f]{64}$' then
    select * into q from public.quotes where token = k;
  else
    return null;
  end if;
  if not found then return null; end if;
  if p_track and q.status = 'open' then
    update public.quotes set views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now() where id = q.id;
  end if;
  select full_name into seller from public.staff where user_id = q.created_by;
  return jsonb_build_object(
    'id', q.id, 'slug', q.slug, 'code', public.quote_code(q.number), 'created_at', q.created_at, 'valid_until', q.valid_until,
    'state', case when q.status = 'sold' then 'sold' when q.status = 'cancelled' then 'cancelled'
                  when q.online_paid_cop is not null then 'paid' when q.valid_until < today then 'expired' else 'open' end,
    'first_name', q.first_name, 'last_name', q.last_name, 'hotel', q.hotel, 'message', q.message,
    'total_cop', q.total_cop, 'deposit_cop', q.deposit_cop, 'paid_cop', coalesce(q.online_paid_cop, 0), 'seller', seller,
    'bold_link_id', q.bold_link_id, 'bold_link_url', q.bold_link_url, 'bold_link_amount', q.bold_link_amount, 'bold_link_at', q.bold_link_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'description', i.description, 'date', i.date, 'start_time', i.start_time,
              'adults', i.adults, 'children', i.children, 'infants', i.infants, 'per_person', i.per_person, 'unit_price_cop', i.unit_price_cop,
              'discount_cop', i.discount_cop, 'total_cop', i.total_cop) order by i.position) from public.quote_items i where i.quote_id = q.id), '[]'::jsonb)
  );
end $$;

revoke all on function public.quote_by_token(text, boolean) from public, anon, authenticated;
grant execute on function public.quote_by_token(text, boolean) to service_role;
-- La usa el valor por defecto de la columna (quien inserta es save_quote, security definer); nadie más la necesita.
revoke all on function public.quote_new_slug() from public, anon, authenticated;

commit;
