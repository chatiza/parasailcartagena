-- ============================================================================================================
-- CATÁLOGO DE ALOJAMIENTOS DE CARTAGENA (hoteles, hostales, apartamentos, casas…). Empieza vacío: lo llena el equipo.
--
-- Para qué: escribir siempre el mismo nombre del hotel de recogida (venta manual, conductor, disponibilidad) y tener su UBICACIÓN, para
-- que la ruta del conductor llegue al punto exacto. Cualquier persona del equipo con sesión (administrador, asesor, proveedor,
-- control de disponibilidad, conductor) BUSCA y, si no está, lo AGREGA. Solo el administrador corrige o desactiva.
--
--   · lodgings: nombre, tipo, sector, dirección o referencia, coordenadas, teléfono, origen (OpenStreetMap / equipo).
--     Sin duplicados: el nombre se compara sin tildes, mayúsculas, signos ni la palabra «hotel» del inicio (`name_key`).
--   · search_lodgings / add_lodging / admin_update_lodging / lodgings_by_names (para la ruta del conductor).
-- La reserva sigue guardando el nombre como texto (`bookings.lodging`): no cambia nada de lo que ya existe.
-- SOLO AGREGA. Idempotente y en una transacción. Los alojamientos iniciales (OpenStreetMap) van en 20261220000100_lodgings_seed.sql.
-- ============================================================================================================
begin;

-- «Hotel Décameron  Aquarium» → «decameron aquarium» (para buscar y evitar duplicados).
create or replace function public.lodging_key(p text) returns text
language sql immutable set search_path = public as
$$
  select btrim(regexp_replace(regexp_replace(regexp_replace(
           lower(translate(coalesce(p, ''), 'ÁÉÍÓÚÜÑáéíóúüñÀÈÌÒÙàèìòù', 'AEIOUUNaeiouunAEIOUaeiou')),
           '[^a-z0-9 ]', ' ', 'g'),
           '^(hotel|posada nativa|posada|hostal|hostel|apartamentos|apartahotel|aparta hotel) ', ''),
           '\s+', ' ', 'g'))
$$;

create table if not exists public.lodgings (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  name_key text generated always as (public.lodging_key(name)) stored,
  kind text not null default 'hotel' check (kind in ('hotel', 'posada', 'hostal', 'apartamento', 'casa', 'otro')),
  sector text check (sector is null or char_length(sector) <= 60),
  address text check (address is null or char_length(address) <= 200),
  lat double precision check (lat is null or lat between 10.0 and 10.7),
  lng double precision check (lng is null or lng between -75.9 and -75.3),
  phone text check (phone is null or char_length(phone) <= 30),
  source text not null default 'team' check (source in ('osm', 'team')),
  osm_id text unique,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
comment on table public.lodgings is 'Catálogo de alojamientos de Cartagena (lugar de recogida). Lo amplía el equipo; el administrador lo corrige.';
create unique index if not exists lodgings_name_key_u on public.lodgings (name_key);
drop trigger if exists lodgings_touch on public.lodgings;
create trigger lodgings_touch before update on public.lodgings for each row execute function public.touch_updated_at_generic();
drop trigger if exists audit_lodgings on public.lodgings;
create trigger audit_lodgings after insert or update or delete on public.lodgings for each row execute function public.audit_row();

-- Fila pública del catálogo (lo que ven todos).
create or replace function public.lodging_json(l public.lodgings) returns json
language sql stable set search_path = public as
$$ select json_build_object('id', l.id, 'name', l.name, 'kind', l.kind, 'sector', l.sector, 'address', l.address, 'lat', l.lat, 'lng', l.lng,
                            'phone', l.phone, 'source', l.source, 'active', l.active, 'created_at', l.created_at) $$;

-- Buscar (cualquier persona del equipo). Vacío = los primeros por nombre. Primero los que EMPIEZAN por lo escrito.
create or replace function public.search_lodgings(p_q text default null, p_limit int default 20, p_all boolean default false) returns json
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.app_role(); k text := public.lodging_key(p_q); n int := greatest(1, least(coalesce(p_limit, 20), 500));
begin
  if r is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(json_agg(public.lodging_json(x) order by (x.name_key like k || '%') desc, x.name_key), '[]'::json)
            from (select l.* from public.lodgings l
                   where (l.active or (p_all and r = 'admin'))
                     -- Se busca en el nombre COMPLETO (con «Hotel»/«Posada»: el «_» inicial evita que lodging_key los quite), el sector y la dirección.
                     and (k = '' or public.lodging_key('_ ' || l.name || ' ' || coalesce(l.sector, '') || ' ' || coalesce(l.address, '')) like '%' || k || '%')
                   order by (l.name_key like k || '%') desc, l.name_key
                   limit n) x);
end $$;

-- Agregar (cualquier persona del equipo). Si ya existe con ese nombre (sin tildes ni mayúsculas), devuelve el existente.
create or replace function public.add_lodging(p_name text, p_kind text default 'hotel', p_sector text default null, p_address text default null,
                                              p_lat double precision default null, p_lng double precision default null, p_phone text default null) returns json
language plpgsql security definer set search_path = public as
$$
declare r text := public.app_role(); nm text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'); l public.lodgings;
begin
  if r is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(nm) < 2 or char_length(nm) > 120 or public.lodging_key(nm) = '' then raise exception 'invalid_lodging_name'; end if;
  if coalesce(p_kind, 'hotel') not in ('hotel', 'posada', 'hostal', 'apartamento', 'casa', 'otro') then raise exception 'invalid_data'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between 10.0 and 10.7 or p_lng not between -75.9 and -75.3)) then
    raise exception 'invalid_location';
  end if;
  select * into l from public.lodgings where name_key = public.lodging_key(nm);
  if found then
    -- Ya estaba: si no tenía ubicación y ahora la traen, se la completa (no pisa nada más).
    if l.lat is null and p_lat is not null then
      update public.lodgings set lat = p_lat, lng = p_lng where id = l.id returning * into l;
    end if;
    return json_build_object('existing', true, 'lodging', public.lodging_json(l));
  end if;
  insert into public.lodgings (name, kind, sector, address, lat, lng, phone, source, created_by)
  values (nm, coalesce(p_kind, 'hotel'), nullif(btrim(coalesce(p_sector, '')), ''), nullif(btrim(coalesce(p_address, '')), ''), p_lat, p_lng,
          nullif(btrim(coalesce(p_phone, '')), ''), 'team', auth.uid())
  returning * into l;
  return json_build_object('existing', false, 'lodging', public.lodging_json(l));
end $$;

-- Corregir o desactivar (solo administrador).
create or replace function public.admin_update_lodging(p_id uuid, p_name text, p_kind text, p_sector text, p_address text,
                                                       p_lat double precision, p_lng double precision, p_phone text, p_active boolean) returns json
language plpgsql security definer set search_path = public as
$$
declare nm text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'); l public.lodgings;
begin
  perform public.require_role('admin');
  if char_length(nm) < 2 or char_length(nm) > 120 or public.lodging_key(nm) = '' then raise exception 'invalid_lodging_name'; end if;
  if p_kind not in ('hotel', 'posada', 'hostal', 'apartamento', 'casa', 'otro') or p_active is null then raise exception 'invalid_data'; end if;
  if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between 10.0 and 10.7 or p_lng not between -75.9 and -75.3)) then
    raise exception 'invalid_location';
  end if;
  if exists (select 1 from public.lodgings where name_key = public.lodging_key(nm) and id <> p_id) then raise exception 'lodging_exists'; end if;
  update public.lodgings set name = nm, kind = p_kind, sector = nullif(btrim(coalesce(p_sector, '')), ''), address = nullif(btrim(coalesce(p_address, '')), ''),
         lat = p_lat, lng = p_lng, phone = nullif(btrim(coalesce(p_phone, '')), ''), active = p_active
   where id = p_id returning * into l;
  if not found then raise exception 'not_found'; end if;
  return public.lodging_json(l);
end $$;

-- Ubicación de varios hoteles por su nombre tal como quedó en las reservas (ruta del conductor). Solo los que tienen coordenadas.
create or replace function public.lodgings_by_names(p_names text[]) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  if public.app_role() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(json_agg(json_build_object('query', q.n, 'name', l.name, 'lat', l.lat, 'lng', l.lng)), '[]'::json)
            from (select distinct unnest(p_names[1:100]) as n) q
            join public.lodgings l on l.name_key = public.lodging_key(q.n) and l.active and l.lat is not null);
end $$;

alter table public.lodgings enable row level security;
revoke all on public.lodgings from public, anon, authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('search_lodgings', 'add_lodging', 'admin_update_lodging', 'lodgings_by_names', 'lodging_key')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'lodging_json'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
