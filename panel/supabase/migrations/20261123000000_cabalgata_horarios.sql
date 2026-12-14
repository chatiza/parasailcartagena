-- ============================================================================================================
-- Horarios de la web por experiencia (Parasail: pendientes de confirmar).
--
-- Solo se valida el horario NUEVO cuando se cambia una reserva de la web. Una prueba comprueba que esta lista coincida con src/config/experiences.ts.
-- ============================================================================================================
create or replace function public.valid_slot(p_experience text, p_slot text) returns boolean
language sql immutable as
$$
  select case p_experience
    when 'parasail' then false -- PENDIENTE: horarios de la web de Parasail (src/config/experiences.ts)
    else false
  end
$$;

