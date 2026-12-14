-- ============================================================================================================
-- OPERADOR ALTERNATIVO · Fase 2: lo que necesita el panel.
--
-- fulfillment_options(): para el asesor y el administrador, en una sola llamada:
--   · providers  → los proveedores activos (id, nombre, contacto, celular), para elegir el operador alternativo.
--   · regular    → por experiencia, el proveedor y el operador habituales (parasail → Marine Parasail, que es proveedor y operador), para
--                  decir «Capacidad habitual (Marine Parasail)» y avisar que la venta alternativa no ocupa sus cupos.
--   · recipients → SOLO al administrador: a qué proveedor está ligado cada número de «Avisos WhatsApp» (Configuración →
--                  Notificaciones → «Es de…»), con su nombre aunque esté desactivado (el dueño, el dueño del parasail, no opera: solo
--                  identifica el número de el contacto del proveedor).
-- El asesor no lee la tabla de proveedores (sigue siendo del administrador): solo esta lista corta.
--
-- Requiere 20270221000000_alternative_operator.sql. SOLO AGREGA una función. Idempotente.
-- ============================================================================================================

create or replace function public.fulfillment_options() returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare r text := public.require_role('admin', 'advisor');
begin
  return jsonb_build_object(
    'providers', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'contact_name', p.contact_name, 'phone', p.phone) order by lower(p.name))
        from public.providers p where p.active), '[]'::jsonb),
    'regular', coalesce((
      select jsonb_object_agg(ep.experience_id, jsonb_build_object(
               'provider_id', ep.provider_id, 'provider_name', pp.name,
               'operator_id', coalesce(op.id, pp.id), 'operator_name', coalesce(op.name, pp.name)))
        from public.experience_providers ep
        join public.providers pp on pp.id = ep.provider_id
        left join public.providers op on op.id = ep.operator_id), '{}'::jsonb),
    'recipients', case when r = 'admin' then coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'provider_id', w.provider_id, 'provider_name', p.name))
        from public.whatsapp_recipients w left join public.providers p on p.id = w.provider_id), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;
revoke all on function public.fulfillment_options() from public, anon;
grant execute on function public.fulfillment_options() to authenticated;

notify pgrst, 'reload schema';
