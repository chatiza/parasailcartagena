-- ============================================================================================================
-- Los asesores ven TODAS las reservas.
-- Antes (migración 20261114): el asesor veía las reservas sin asesor, las suyas y las que quedaron a nombre de un administrador.
-- Ahora: ve las de todos. Sigue siendo UNA sola regla (advisor_can_see), aplicada en la lista/resumen/abonos (ops_bookings) y al
-- abrir una reserva o actuar sobre ella (visible_booking: marcar asistencia, reportar novedades y abonos).
-- NO cambia: el asesor solo ve reservas con pago confirmado (confirmadas, reprogramadas o completadas; no las pendientes de pago ni
-- las canceladas), sigue sin ver descuentos, comisiones, auditoría ni usuarios, y no edita ni borra nada. El administrador y el
-- proveedor no cambian (el proveedor solo ve las de su empresa).
-- Idempotente: se puede ejecutar más de una vez. No toca datos. Para deshacerlo: revertir-asesores-ven-todo.sql
-- ============================================================================================================

create or replace function public.advisor_can_see(p_advisor uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select true $$;
