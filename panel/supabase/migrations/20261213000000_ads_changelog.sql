-- ============================================================================================================
-- Anuncios · Bitácora de cambios: qué se cambió en Meta (y qué anotó el equipo) y cuándo, para comparar el ANTES y el DESPUÉS.
--
--  · ads_changelog: una fila por cambio. Dos fuentes: 'meta' (el registro de actividad de la cuenta publicitaria, que trae el servidor con
--    la llave de servicio; sin el nombre de la persona que lo hizo) y 'note' (una nota del equipo). SOLO AGREGA: nadie edita ni borra una fila
--    (ni siquiera la llave de servicio ni un administrador de la base: lo impiden los permisos y un disparador). Cada cambio de Meta lleva una
--    llave única (meta_key): volver a leerlo no lo duplica.
--  · ads_changelog_list(desde, hasta): los cambios del periodo (los 500 más recientes), solo para el administrador.
--  · ads_add_note(texto, cuándo): agrega una nota del equipo (solo el administrador; queda con quién la escribió).
--
-- Solo agrega una tabla y dos funciones. Es idempotente. Antes hay que haber aplicado las migraciones de Anuncios (20261205…20261212).
-- ============================================================================================================

create table if not exists public.ads_changelog (
  id bigint generated always as identity primary key,
  happened_at timestamptz not null,
  source text not null check (source in ('meta', 'note')),
  kind text not null check (kind in ('presupuesto', 'estado', 'publico', 'meta_optimizacion', 'puja', 'creativo', 'nombre', 'creacion', 'nota', 'otro')),
  description text not null check (char_length(description) between 1 and 400),
  affected text check (affected is null or char_length(affected) <= 200),
  object_id text check (object_id is null or object_id ~ '^[0-9]{1,30}$'),
  object_type text check (object_type is null or object_type in ('campaign', 'adset', 'ad', 'account')),
  detail jsonb,
  meta_key text unique check (meta_key is null or char_length(meta_key) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint ads_changelog_source_chk check ((source = 'meta' and meta_key is not null and created_by is null) or (source = 'note' and meta_key is null))
);
comment on table public.ads_changelog is 'Bitácora de cambios de Anuncios: cambios de Meta (sin nombre de quien los hizo) y notas del equipo. Solo agrega; nadie edita ni borra.';
create index if not exists ads_changelog_at_idx on public.ads_changelog (happened_at desc, id desc);
create index if not exists ads_changelog_object_idx on public.ads_changelog (object_id) where object_id is not null;

-- SOLO AGREGA: ni editar, ni borrar, ni vaciar (se corrige con una nota nueva).
create or replace function public.ads_changelog_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'append_only';
end $$;
create or replace trigger ads_changelog_no_change before update or delete on public.ads_changelog for each row execute function public.ads_changelog_immutable();
create or replace trigger ads_changelog_no_truncate before truncate on public.ads_changelog for each statement execute function public.ads_changelog_immutable();

alter table public.ads_changelog enable row level security;
revoke all on public.ads_changelog from anon, authenticated;
revoke update, delete, truncate on public.ads_changelog from service_role;
grant select on public.ads_changelog to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ads_changelog' and policyname = 'ads_changelog_admin_select') then
    create policy ads_changelog_admin_select on public.ads_changelog for select to authenticated using (public.app_role() = 'admin');
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert on public.ads_changelog to service_role;
    grant usage on sequence public.ads_changelog_id_seq to service_role;
  end if;
end $$;

-- ---------- Los cambios de un periodo ----------
create or replace function public.ads_changelog_list(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.require_role('admin');
  perform public.ads_check_period(p_from, p_to);
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total', (select count(*) from public.ads_changelog c where public.bogota_date(c.happened_at) between p_from and p_to),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'at', t.happened_at, 'source', t.source, 'kind', t.kind, 'description', t.description, 'affected', t.affected,
               'object_id', t.object_id, 'object_type', t.object_type)
             order by t.happened_at desc, t.id desc)
        from (select * from public.ads_changelog c where public.bogota_date(c.happened_at) between p_from and p_to
               order by c.happened_at desc, c.id desc limit 500) t), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke all on function public.ads_changelog_list(date, date) from public, anon;
grant execute on function public.ads_changelog_list(date, date) to authenticated;

-- ---------- Una nota del equipo ----------
create or replace function public.ads_add_note(p_text text, p_at timestamptz default now()) returns bigint
language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_text, '')); at timestamptz := coalesce(p_at, now()); new_id bigint;
begin
  perform public.require_role('admin');
  if char_length(t) < 3 or char_length(t) > 400 then raise exception 'invalid_data'; end if;
  if at > now() + interval '5 minutes' or at < now() - interval '24 months' then raise exception 'invalid_date'; end if;
  insert into public.ads_changelog (happened_at, source, kind, description, created_by)
  values (at, 'note', 'nota', t, auth.uid())
  returning id into new_id;
  return new_id;
end $$;
revoke all on function public.ads_add_note(text, timestamptz) from public, anon;
grant execute on function public.ads_add_note(text, timestamptz) to authenticated;

notify pgrst, 'reload schema';
