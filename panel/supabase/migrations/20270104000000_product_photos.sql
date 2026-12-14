-- ============================================================================================================
-- Fotos de los productos (catálogo de Nueva venta) en las cotizaciones
--
--   · sale_products.photo_url: la foto del producto, SIEMPRE una ruta de nuestro dominio:
--       /photos/<archivo>  las fotos de la web (parasail, parasail y parasail arrancan con ellas)
--       /fotos/<archivo>   las que sube el administrador (Supabase Storage, bucket público «product-photos»; vercel.json las sirve
--                          desde https://<dominio>/fotos/… para que el cliente nunca vea otra dirección)
--     La regla de la columna no deja guardar direcciones de otros sitios: el servidor que arma el PDF solo descarga fotos nuestras.
--   · admin_set_product_photo(p_id, p_photo): solo el administrador pone o quita la foto (null = sin foto).
--   · quote_by_token: cada producto de la cotización trae `photo` (la foto ACTUAL de su producto del catálogo; los libres, sin foto).
--   · Bucket «product-photos» (público, solo JPG hasta 2 MB). Se crea solo si existe el esquema de Storage (en Supabase siempre).
--
-- Idempotente y en una transacción. No cambia precios, horarios ni ventas.
-- ============================================================================================================
begin;

alter table public.sale_products add column if not exists photo_url text;
alter table public.sale_products drop constraint if exists sale_products_photo_url_check;
alter table public.sale_products add constraint sale_products_photo_url_check
  check (photo_url is null or photo_url ~ '^/(photos|fotos)/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(jpg|jpeg)$');

-- Parasail, parasail y parasail arrancan con las fotos de la web (versión JPG: el PDF no lee WebP).
update public.sale_products set photo_url = '/photos/' || experience_id || '-700.jpg'
 where photo_url is null and experience_id in ('parasail');

create or replace function public.admin_set_product_photo(p_id uuid, p_photo text) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_photo is not null and p_photo !~ '^/(photos|fotos)/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(jpg|jpeg)$' then raise exception 'invalid_photo'; end if;
  update public.sale_products set photo_url = p_photo, updated_at = now() where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;
revoke all on function public.admin_set_product_photo(uuid, text) from public, anon;
grant execute on function public.admin_set_product_photo(uuid, text) to authenticated;

-- Lo que ve el cliente: igual que antes + la foto de cada producto.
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
              'discount_cop', i.discount_cop, 'total_cop', i.total_cop, 'photo', sp.photo_url) order by i.position)
              from public.quote_items i left join public.sale_products sp on sp.id = i.product_id where i.quote_id = q.id), '[]'::jsonb)
  );
end $$;
revoke all on function public.quote_by_token(text, boolean) from public, anon, authenticated;
grant execute on function public.quote_by_token(text, boolean) to service_role;

-- Bucket público de las fotos que sube el administrador (lectura pública; solo el servidor, con la llave de servicio, escribe).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('product-photos', 'product-photos', true, 2097152, array['image/jpeg'])
    on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];
  end if;
end $$;

commit;
