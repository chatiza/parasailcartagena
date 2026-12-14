-- ============================================================================================================
-- Conductor · MENSAJES DE WHATSAPP EDITABLES por producto (los 2 avisos: «Confirmar recogida» y «Voy en camino»).
--
-- El administrador los edita en Ajustes → Conductores. Sin texto guardado se usa el EJEMPLO que trae el panel (en el código), así
-- que borrar el texto vuelve al ejemplo. Los datos de cada cliente se ponen solos con estas marcas:
--   {nombre} {conductor} {experiencia} {cuando} {hotel} {personas} {carro}
-- Lo leen el administrador y los conductores (solo los de sus productos). Solo el administrador los cambia. No toca nada más.
-- Idempotente y en una transacción.
-- ============================================================================================================
begin;

create table if not exists public.driver_message_templates (
  experience_id text not null check (experience_id in ('parasail')),
  kind text not null check (kind in ('night', 'onway')),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (experience_id, kind)
);
comment on table public.driver_message_templates is 'Texto de los avisos de WhatsApp del conductor por producto. Sin fila = el ejemplo del panel.';
alter table public.driver_message_templates enable row level security;
revoke all on public.driver_message_templates from public, anon, authenticated;

-- Textos guardados: el administrador ve todos; el conductor, los de sus productos.
create or replace function public.driver_message_templates() returns json
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.app_role();
begin
  if r is distinct from 'admin' and r is distinct from 'driver' then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select json_agg(json_build_object('experience_id', t.experience_id, 'kind', t.kind, 'body', t.body, 'updated_at', t.updated_at) order by t.experience_id, t.kind)
      from public.driver_message_templates t
     where r = 'admin' or t.experience_id = any(public.driver_products())), '[]'::json);
end $$;

-- Guardar (o, con el texto vacío, volver al ejemplo). Solo administrador.
create or replace function public.admin_save_driver_message(p_experience text, p_kind text, p_body text) returns void
language plpgsql security definer set search_path = public as
$$
declare txt text := btrim(coalesce(p_body, ''));
begin
  perform public.require_role('admin');
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  if p_kind not in ('night', 'onway') then raise exception 'invalid_data'; end if;
  if char_length(txt) > 1000 then raise exception 'note_too_long'; end if;
  if txt = '' then
    delete from public.driver_message_templates where experience_id = p_experience and kind = p_kind;
    return;
  end if;
  insert into public.driver_message_templates (experience_id, kind, body, updated_by) values (p_experience, p_kind, txt, auth.uid())
  on conflict (experience_id, kind) do update set body = excluded.body, updated_at = now(), updated_by = excluded.updated_by;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('driver_message_templates', 'admin_save_driver_message')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
