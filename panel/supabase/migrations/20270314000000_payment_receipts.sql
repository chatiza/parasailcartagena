-- Aviso de comprobantes: cuando un cliente manda por WhatsApp la imagen (o el PDF) de un pago, la IA la lee y queda aquí para verificarla.
-- La IA solo AVISA: nada de esto registra un pago ni confirma una reserva.
--  payment_receipts                                   un renglón por archivo recibido (message_id único: Superchat puede repetir el aviso).
--  receipt_claim(...)                                 (servidor) aparta el mensaje una sola vez y dice de qué cotización es y a qué correos avisar.
--  resolve_payment_receipt(id, estado)                el administrador lo marca verificado o «no era un pago».
--  whatsapp_template_settings.receipt_advisor_template_id   la plantilla parasail_alerta_comprobante.
-- No envía nada ni cambia datos existentes; es idempotente.
begin;

create table if not exists public.payment_receipts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  message_id text not null unique check (message_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  conversation_id text check (conversation_id is null or conversation_id ~ '^cv_[A-Za-z0-9]{1,64}$'),
  phone text check (phone is null or phone ~ '^[0-9]{10,15}$'),
  customer_name text check (customer_name is null or char_length(customer_name) <= 160),
  quote_id uuid references public.quotes(id) on delete set null,
  -- checking: leyéndolo · pending: es un comprobante (o no se pudo leer) y falta verificarlo · verified / discarded: lo resolvió alguien · not_receipt: no era un pago.
  status text not null default 'checking' check (status in ('checking', 'pending', 'verified', 'discarded', 'not_receipt')),
  amount_cop bigint check (amount_cop is null or amount_cop between 1 and 1000000000),
  bank text check (bank is null or char_length(bank) <= 80),
  paid_at text check (paid_at is null or char_length(paid_at) <= 60),
  reference text check (reference is null or char_length(reference) <= 80),
  recipient text check (recipient is null or char_length(recipient) <= 120),
  ai_error text check (ai_error is null or char_length(ai_error) <= 60),
  cost_usd numeric(10, 5) not null default 0,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null
);
create index if not exists payment_receipts_open_idx on public.payment_receipts (created_at desc) where status in ('checking', 'pending');
create index if not exists payment_receipts_created_idx on public.payment_receipts (created_at);
create index if not exists payment_receipts_quote_idx on public.payment_receipts (quote_id);
create index if not exists payment_receipts_resolved_by_idx on public.payment_receipts (resolved_by);

alter table public.payment_receipts enable row level security;
revoke all on public.payment_receipts from anon, authenticated;
grant select on public.payment_receipts to authenticated;
grant select, insert, update, delete on public.payment_receipts to service_role;
drop policy if exists payment_receipts_admin_select on public.payment_receipts;
create policy payment_receipts_admin_select on public.payment_receipts for select to authenticated using ((select public.is_admin()));

-- Aparta el mensaje (null = ya se había recibido, o se pasó el tope de archivos leídos por día) y busca la cotización más reciente del cliente.
create or replace function public.receipt_claim(p_message text, p_conversation text, p_phone text, p_handle text, p_daily_cap integer default 200)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); q public.quotes; rid uuid;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from public.payment_receipts where created_at > now() - interval '24 hours') >= p_daily_cap then
    return jsonb_build_object('capped', true);
  end if;
  select * into q from public.quotes x
   where x.status <> 'cancelled' and x.created_at > now() - interval '60 days'
     and ((length(d) = 10 and right(regexp_replace(coalesce(x.phone, ''), '\D', '', 'g'), 10) = d) or (p_handle is not null and x.wa_handle_id = p_handle))
   order by (x.status = 'open') desc, x.created_at desc limit 1;
  insert into public.payment_receipts (message_id, conversation_id, phone, quote_id, customer_name)
  values (p_message, p_conversation, nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), ''), q.id,
          left(nullif(trim(concat_ws(' ', q.first_name, q.last_name)), ''), 160))
  on conflict (message_id) do nothing returning id into rid;
  if rid is null then return null; end if;
  return jsonb_build_object(
    'id', rid,
    'quote', case when q.id is null then null else jsonb_build_object('id', q.id, 'number', q.number, 'first_name', q.first_name, 'last_name', q.last_name,
               'deposit_cop', q.deposit_cop, 'total_cop', q.total_cop, 'created_by', q.created_by, 'transfer_requested', q.transfer_requested_at is not null) end,
    'emails', coalesce((select jsonb_agg(u.email) from public.staff s join auth.users u on u.id = s.user_id
                         where s.active and s.role = 'admin' and u.email is not null), '[]'::jsonb));
end $$;
revoke all on function public.receipt_claim(text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.receipt_claim(text, text, text, text, integer) to service_role;

create or replace function public.resolve_payment_receipt(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  if p_status not in ('verified', 'discarded') then raise exception 'invalid_data' using errcode = '22023'; end if;
  update public.payment_receipts set status = p_status, resolved_at = now(), resolved_by = auth.uid()
   where id = p_id and status in ('checking', 'pending');
end $$;
revoke all on function public.resolve_payment_receipt(uuid, text) from public, anon;
grant execute on function public.resolve_payment_receipt(uuid, text) to authenticated;

alter table public.whatsapp_template_settings add column if not exists receipt_advisor_template_id text not null default '';
do $$ begin
  alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_receipt_ok check (receipt_advisor_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');
exception when duplicate_object then null; end $$;
update public.whatsapp_template_settings set receipt_advisor_template_id = 'tn_GkuJ4H9VYbcocY7jb2fpc' where singleton and receipt_advisor_template_id = '';

commit;
