-- ============================================================================================================
-- Proveedor por defecto de cada experiencia.
-- Las ventas de la web no traen proveedor: con esto, cada reserva nueva se asigna sola al proveedor de su experiencia, y como
-- ya tiene proveedor, al confirmarse el pago se calcula sola el valor neto a pagarle (según su regla de "Valor a pagar").
-- Solo AGREGA una tabla, un trigger de alta y una función. No cambia nada existente.
-- ============================================================================================================

create table if not exists public.experience_providers (
  experience_id text primary key check (experience_id in ('parasail')),
  provider_id uuid not null references public.providers (id),
  updated_at timestamptz not null default now()
);
alter table public.experience_providers enable row level security;
revoke all on public.experience_providers from anon, authenticated;
grant select on public.experience_providers to authenticated;
create policy experience_providers_admin_select on public.experience_providers for select to authenticated using (public.is_admin());
create trigger audit_experience_providers after insert or update or delete on public.experience_providers for each row execute function public.audit_row();

-- Reserva nueva sin proveedor → el de su experiencia (si hay uno configurado y activo). Nunca falla el alta de una reserva.
create or replace function public.bookings_default_provider() returns trigger language plpgsql security definer set search_path = public as
$$
begin
  if new.provider_id is null then
    begin
      select ep.provider_id into new.provider_id
        from public.experience_providers ep join public.providers p on p.id = ep.provider_id and p.active
       where ep.experience_id = new.experience_id;
    exception when others then
      raise warning 'proveedor por defecto no asignado: %', sqlerrm;
    end;
  end if;
  return new;
end $$;
-- El nombre ordena este trigger ANTES de bookings_state_sync_t (que calcula el valor a pagar con el proveedor ya asignado).
create trigger bookings_default_provider_t before insert on public.bookings for each row execute function public.bookings_default_provider();

-- Elegir (o quitar, con null) el proveedor de una experiencia. Con p_apply_existing también se asigna a las reservas
-- que ya existen sin proveedor y no están canceladas (se omiten las de meses con cierre aprobado).
create or replace function public.set_experience_provider(p_experience text, p_provider uuid, p_apply_existing boolean default false) returns json
language plpgsql security definer set search_path = public as
$$
declare n int := 0; r record;
begin
  perform public.require_role('admin');
  if p_experience not in ('parasail') then raise exception 'invalid_experience'; end if;
  if p_provider is null then
    delete from public.experience_providers where experience_id = p_experience;
    return json_build_object('assigned', 0);
  end if;
  if not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  insert into public.experience_providers (experience_id, provider_id) values (p_experience, p_provider)
  on conflict (experience_id) do update set provider_id = excluded.provider_id, updated_at = now();
  if p_apply_existing then
    for r in select id, date from public.bookings where experience_id = p_experience and provider_id is null and booking_status <> 'cancelled' loop
      if public.period_locked(r.date) or exists (select 1 from public.month_closings c where c.period = date_trunc('month', r.date)::date and c.status = 'approved') then continue; end if;
      update public.bookings set provider_id = p_provider where id = r.id;
      n := n + 1;
    end loop;
  end if;
  return json_build_object('assigned', n);
end $$;
revoke all on function public.set_experience_provider(text, uuid, boolean) from public, anon;
grant execute on function public.set_experience_provider(text, uuid, boolean) to authenticated, service_role;
