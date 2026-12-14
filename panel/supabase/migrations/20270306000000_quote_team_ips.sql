-- ============================================================================================================
-- «LA ABRIÓ N VECES» SIN CONTAR AL EQUIPO.
--
-- Cuando el asesor abre el enlace de su propia cotización (por ejemplo, desde el chat de WhatsApp en el mismo computador), se contaba
-- como si el cliente la hubiera abierto. Ahora el servidor anota por cotización la red desde donde el equipo la creó, la editó o la
-- envió, y si el enlace se abre desde esa misma red no suma visita (ni cuenta para «cotizaciones calientes»).
--
-- Se guarda una HUELLA de la red (SHA-256 con sal), nunca la IP: no se puede volver a la IP. En una tabla aparte, sin políticas: solo la
-- escribe y la lee el servidor (api/_lib/quoteTeamIp.ts); el panel no la ve. Así tampoco aparece en el historial de cambios de la cotización.
--
-- SOLO AGREGA una tabla vacía. No cambia funciones, tablas ni datos que ya existen. Idempotente.
-- ============================================================================================================

begin;

create table if not exists public.quote_team_ips (
  quote_id uuid not null references public.quotes (id) on delete cascade,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{32}$'),
  seen_at timestamptz not null default now(),
  primary key (quote_id, ip_hash)
);
comment on table public.quote_team_ips is 'Huellas (SHA-256 con sal) de las redes desde donde el equipo creó, editó o envió cada cotización: abrirla desde ahí no cuenta como visita del cliente.';

alter table public.quote_team_ips enable row level security;
revoke all on public.quote_team_ips from anon, authenticated;

commit;
