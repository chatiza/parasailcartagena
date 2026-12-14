-- ============================================================================================================
-- Cotización por WhatsApp: el cliente elige cómo pagar con un botón.
--
-- Después del mensaje con el valor (abono o solo comisión) sale la plantilla «forma de pago» con dos botones:
--   · «En línea» (botón de enlace): https://<dominio>/pagar/<código> → el link de Bold por el valor exacto de la cotización.
--   · «Transferencia» (respuesta rápida): el sistema le manda la plantilla con los datos de la cuenta, después «Cuando transfieras,
--     envíame el comprobante por aquí y confirmo tu reserva.» y le avisa al asesor.
--
--  whatsapp_template_settings.pay_choice_template_id   la plantilla con los botones (Comunicación → WhatsApp → Plantillas).
--  whatsapp_template_settings.transfer_template_id     la plantilla con la imagen y los datos de la cuenta (queda puesta: tn_FHcb4CtIjHsrMGEsQjEjo).
--  quotes.transfer_requested_at                         cuándo el cliente eligió transferencia (el aviso al asesor sale una vez).
--  quote_for_transfer(celular)                          (servidor) la cotización abierta de ese cliente que se le envió por WhatsApp.
--
-- SOLO AGREGA (columnas y una función). Es idempotente y va dentro de una transacción. Si se publica el código antes, nada se
-- rompe: sin la plantilla el 4.º mensaje sale como texto («¿Prefieres pagar desde la web o te ayudo por aquí?»).
-- ============================================================================================================
begin;

-- ---------- La plantilla ----------
alter table public.whatsapp_template_settings add column if not exists pay_choice_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_pay_choice_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_pay_choice_ok check (pay_choice_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

-- ---------- La plantilla con los datos para transferir ----------
-- La plantilla de Superchat con la imagen y la cuenta («01: Pago Parasail Cartagena»). Queda puesta; se cambia en el panel.
alter table public.whatsapp_template_settings add column if not exists transfer_template_id text not null default '';
alter table public.whatsapp_template_settings drop constraint if exists whatsapp_template_settings_transfer_ok;
alter table public.whatsapp_template_settings add constraint whatsapp_template_settings_transfer_ok check (transfer_template_id ~ '^([A-Za-z0-9_-]{3,80})?$');

-- ---------- El cliente tocó «Transferencia» ----------
alter table public.quotes add column if not exists transfer_requested_at timestamptz;
comment on column public.quotes.transfer_requested_at is 'Cuándo el cliente tocó «Transferencia» en la plantilla de forma de pago (el aviso al asesor sale una sola vez).';

-- La cotización abierta más reciente de ese celular (últimos 10 dígitos) que se le envió por WhatsApp en los últimos 7 días y tiene algo
-- que pagar por adelantado. La marca (la primera vez) y la devuelve con `first` = es la primera vez que la pide. null si no hay.
create or replace function public.quote_for_transfer(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); q public.quotes; first boolean;
begin
  if not public.is_system() then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(d) <> 10 then return null; end if;
  select * into q from public.quotes x
   where x.status = 'open' and x.online_paid_cop is null and x.pay_plan in ('deposit', 'commission') and x.deposit_cop > 0
     and x.valid_until >= public.bogota_date(now())
     and x.wa_sent_at is not null and x.wa_sent_at > now() - interval '7 days'
     and right(regexp_replace(coalesce(x.phone, ''), '\D', '', 'g'), 10) = d
   order by x.wa_sent_at desc
   limit 1
   for update;
  if not found then return null; end if;
  first := q.transfer_requested_at is null;
  if first then update public.quotes set transfer_requested_at = now() where id = q.id; end if;
  return jsonb_build_object('id', q.id, 'number', q.number, 'slug', q.slug, 'first_name', q.first_name, 'last_name', q.last_name, 'phone', q.phone,
                            'deposit_cop', q.deposit_cop, 'total_cop', q.total_cop, 'pay_plan', q.pay_plan, 'created_by', q.created_by, 'first', first);
end $$;
revoke all on function public.quote_for_transfer(text) from public, anon, authenticated;
grant execute on function public.quote_for_transfer(text) to service_role;

notify pgrst, 'reload schema';

commit;
