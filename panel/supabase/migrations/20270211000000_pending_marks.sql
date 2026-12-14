-- ============================================================================================================
-- Pendientes · «Ya lo atendí» guardado en la base (antes vivía en el navegador): la marca se ve igual en el celular y en el computador.
--
-- Una fila por persona y pendiente marcado: cotizaciones que el cliente abrió (hot), cotizaciones por vencer (expiring) y «Sin pagar»
-- de la web (leads). `sig` es la «firma» del pendiente al marcarlo (la última vez que el cliente abrió la cotización, o su vigencia):
-- el panel deja de contarlo mientras la firma no cambie; si el cliente vuelve a abrir la cotización, vuelve a contar.
-- Cada persona solo ve y cambia sus propias marcas (administrador y asesores). Las marcas de más de 45 días se borran solas al marcar.
-- SOLO AGREGA una tabla y dos funciones. Idempotente: se puede ejecutar más de una vez.
-- ============================================================================================================

create table if not exists public.pending_marks (
  user_id uuid not null references public.staff (user_id) on delete cascade,
  kind text not null check (kind in ('hot', 'expiring', 'leads')),
  item_id uuid not null,
  sig text not null default '' check (char_length(sig) <= 60),
  marked_at timestamptz not null default now(),
  primary key (user_id, kind, item_id)
);
comment on table public.pending_marks is 'Pendientes marcados «Ya lo atendí» por cada persona (Inicio → Pendientes y la bandeja del encabezado).';

alter table public.pending_marks enable row level security;
revoke all on public.pending_marks from anon, authenticated;
grant select on public.pending_marks to authenticated;
drop policy if exists pending_marks_read on public.pending_marks;
create policy pending_marks_read on public.pending_marks for select to authenticated using (user_id = auth.uid());

-- Marcar (o actualizar la firma): solo para uno mismo.
create or replace function public.pending_mark(p_kind text, p_id uuid, p_sig text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  if p_kind is null or p_kind not in ('hot', 'expiring', 'leads') or p_id is null then raise exception 'invalid_data'; end if;
  if char_length(coalesce(p_sig, '')) > 60 then raise exception 'invalid_data'; end if;
  delete from public.pending_marks where user_id = auth.uid() and marked_at < now() - interval '45 days';
  insert into public.pending_marks (user_id, kind, item_id, sig, marked_at)
  values (auth.uid(), p_kind, p_id, coalesce(p_sig, ''), now())
  on conflict (user_id, kind, item_id) do update set sig = excluded.sig, marked_at = excluded.marked_at;
end $$;
revoke all on function public.pending_mark(text, uuid, text) from public, anon;
grant execute on function public.pending_mark(text, uuid, text) to authenticated, service_role;

-- Desmarcar: solo las propias.
create or replace function public.pending_unmark(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin', 'advisor');
  delete from public.pending_marks where user_id = auth.uid() and kind = p_kind and item_id = p_id;
end $$;
revoke all on function public.pending_unmark(text, uuid) from public, anon;
grant execute on function public.pending_unmark(text, uuid) to authenticated, service_role;
