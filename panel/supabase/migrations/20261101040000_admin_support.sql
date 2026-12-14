-- ============================================================================================================
-- Dashboard administrativo · Parte 5: perfil, "mis solicitudes" y alta de personal.
-- ============================================================================================================

-- Quién soy (la API lo consulta con el JWT del usuario; null = sin rol asignado → sin acceso).
create or replace function public.app_me() returns json
language sql stable security definer set search_path = public as
$$
  select json_build_object('id', s.user_id, 'role', s.role, 'full_name', s.full_name, 'provider_id', s.provider_id, 'provider_name', p.name)
    from public.staff s left join public.providers p on p.id = s.provider_id
   where s.user_id = auth.uid() and s.active
$$;

-- Novedades visibles para quien las reportó (asesor/proveedor) o para el administrador. Sin datos de otras personas.
create or replace view public.my_changes as
select c.id, c.booking_id, c.kind, c.reason, c.reported_at, c.original_date, c.new_date, c.new_experience_id, c.evidence,
       c.approval_status, c.decided_at, c.admin_comment, c.applied_at,
       b.holder_name, b.experience_id, b.date as booking_date,
       case when public.app_role() = 'admin' then rs.full_name end as reported_by_name
from public.booking_changes c
join public.bookings b on b.id = c.booking_id
left join public.staff rs on rs.user_id = c.reported_by
where public.app_role() is not null and (public.app_role() = 'admin' or c.reported_by = auth.uid());
revoke all on public.my_changes from public, anon, authenticated;
grant select on public.my_changes to authenticated;

-- El servidor crea primero el usuario en Supabase Auth (con la llave de servicio) y luego llama a esta función con el JWT del
-- administrador, para que el alta quede en la auditoría a nombre de quien la hizo.
create or replace function public.admin_create_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid default null) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider') then raise exception 'invalid_role'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  insert into public.staff (user_id, role, full_name, provider_id) values (p_user, p_role, btrim(p_full_name), case when p_role = 'provider' then p_provider end);
end $$;

-- Cambiar rol / activar / desactivar. Nadie puede quitarse a sí mismo el rol de administrador (evita quedarse sin acceso).
create or replace function public.admin_update_staff(p_user uuid, p_role text, p_full_name text, p_provider uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  if p_role not in ('admin', 'advisor', 'provider') then raise exception 'invalid_role'; end if;
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then raise exception 'cannot_demote_self'; end if;
  if p_role = 'provider' and not exists (select 1 from public.providers where id = p_provider and active) then raise exception 'provider_required'; end if;
  update public.staff set role = p_role, full_name = btrim(p_full_name), provider_id = case when p_role = 'provider' then p_provider end, active = p_active
   where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
end $$;

-- Lista de personal con correo (auth.users no es legible por la API de usuarios).
create or replace function public.admin_list_staff() returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(json_build_object('user_id', s.user_id, 'email', u.email, 'role', s.role, 'full_name', s.full_name,
            'provider_id', s.provider_id, 'provider_name', p.name, 'active', s.active, 'created_at', s.created_at) order by s.created_at), '[]')
            from public.staff s join auth.users u on u.id = s.user_id left join public.providers p on p.id = s.provider_id);
end $$;

revoke all on function public.app_me(), public.admin_create_staff(uuid, text, text, uuid), public.admin_update_staff(uuid, text, text, uuid, boolean), public.admin_list_staff() from public, anon;
grant execute on function public.app_me(), public.admin_create_staff(uuid, text, text, uuid), public.admin_update_staff(uuid, text, text, uuid, boolean), public.admin_list_staff() to authenticated, service_role;

-- El primer administrador se crea UNA vez desde el SQL Editor de Supabase (ver docs/dashboard/README.md); no hay registro público.

-- ---------- Resumen por proveedor (módulo Proveedores) ----------
-- En el rango (por fecha de actividad) y, aparte, lo que se le debe hoy (sin importar la fecha).
create or replace function public.provider_summary(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as
$$
begin
  perform public.require_role('admin');
  return (select coalesce(json_agg(r order by r.name), '[]') from (
    select p.id, p.name, p.active,
      count(b.id) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to) as bookings,
      coalesce(sum(b.adults + b.children) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to), 0) as passengers,
      coalesce(sum(b.total_cop - b.discount_cop) filter (where b.booking_status in ('confirmed', 'rescheduled', 'reschedule_requested', 'completed') and b.date between p_from and p_to), 0) as sales_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status in ('pending', 'in_settlement', 'paid') and b.date between p_from and p_to), 0) as commission_generated_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status = 'paid' and b.date between p_from and p_to), 0) as commission_paid_cop,
      coalesce(sum(b.commission_cop) filter (where b.commission_status = 'pending' and b.date between p_from and p_to), 0) as commission_pending_cop,
      (select coalesce(sum(a.amount_cop), 0) from public.settlement_adjustments a join public.provider_settlements s on s.id = a.settlement_id
        where s.provider_id = p.id and s.status <> 'void' and public.bogota_date(a.created_at) between p_from and p_to) as adjustments_cop,
      (select coalesce(sum(s.total_cop), 0) from public.provider_settlements s where s.provider_id = p.id and s.status = 'paid' and public.bogota_date(s.paid_at) between p_from and p_to) as settled_cop,
      -- Saldo pendiente por pagar HOY: comisiones sin pagar + ajustes de liquidaciones en borrador
      coalesce(sum(b.commission_cop) filter (where b.commission_status in ('pending', 'in_settlement')), 0)
        + (select coalesce(sum(s.adjustments_cop), 0) from public.provider_settlements s where s.provider_id = p.id and s.status = 'draft') as owed_now_cop
    from public.providers p left join public.bookings b on b.provider_id = p.id
    group by p.id, p.name, p.active) r);
end $$;
revoke all on function public.provider_summary(date, date) from public, anon;
grant execute on function public.provider_summary(date, date) to authenticated, service_role;
