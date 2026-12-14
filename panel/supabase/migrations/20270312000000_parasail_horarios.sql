-- ============================================================================================================
-- PARASAIL CARTAGENA · Horarios de salida
--
-- Salidas diarias confirmadas por la operación: 9:00 a. m., 11:00 a. m., 2:00 p. m. y 4:00 p. m.
-- Los mismos cuatro horarios viven en el código (src/config/experiences.ts, SLOT_TIME en src/admin/labels.ts y WEB_SLOT_TIME en
-- src/admin/availability/model.ts); una prueba comprueba que valid_slot coincida con experiences.ts.
--  · valid_slot: qué horarios de la web acepta un cambio de fecha u hora.
--  · inventory_slot_time: la hora (HH:MM) de cada horario de la web, para contar cupos.
--  · sale_products: el producto «Parasail» ofrece estas horas en Nueva venta y Cotizar (sigue INACTIVO y con precio 0 hasta que el
--    administrador ponga la tarifa real).
--  · inventory_turns: las cuatro salidas quedan activas SIN control de cupo (capacity null). Nada se inventa: el cupo por salida
--    lo pone el administrador en Cupos.
-- Idempotente: se puede volver a aplicar sin duplicar.
-- ============================================================================================================
begin;

create or replace function public.valid_slot(p_experience text, p_slot text) returns boolean
language sql immutable as
$$
  select case p_experience
    when 'parasail' then p_slot in ('morning_0900', 'morning_1100', 'afternoon_1400', 'afternoon_1600')
    else false
  end
$$;

create or replace function public.inventory_slot_time(p_experience text, p_slot text, p_start_time text) returns text
language sql immutable as
$$
  select case
    when p_slot = 'manual' then p_start_time
    when p_experience = 'parasail' then case p_slot
      when 'morning_0900' then '09:00'
      when 'morning_1100' then '11:00'
      when 'afternoon_1400' then '14:00'
      when 'afternoon_1600' then '16:00'
    end
  end
$$;

-- Solo si el producto aún no tiene horas: no se pisa lo que el administrador ya haya escrito en Productos.
update public.sale_products
   set times = array['09:00', '11:00', '14:00', '16:00']
 where experience_id = 'parasail' and times = '{}';

-- No cambia una salida que ya exista (su cupo o si está activa los decide el administrador).
insert into public.inventory_turns (experience_id, turn, capacity, active)
values ('parasail', '09:00', null, true), ('parasail', '11:00', null, true), ('parasail', '14:00', null, true), ('parasail', '16:00', null, true)
on conflict (experience_id, turn) do nothing;

commit;
