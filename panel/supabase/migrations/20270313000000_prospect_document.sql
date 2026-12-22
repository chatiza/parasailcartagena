-- Potenciales de Superchat: documento (si lo tiene) y nombre y apellido por separado, para llenar la venta y la cotización sin volver a
-- escribirlos. Los pone solo el servidor al leer el contacto. Solo agrega columnas; es idempotente.
begin;
alter table public.prospects add column if not exists document text;
alter table public.prospects add column if not exists first_name text;
alter table public.prospects add column if not exists last_name text;
do $$ begin
  alter table public.prospects add constraint prospects_contact_data_chk check (
    (document is null or char_length(document) <= 30) and (first_name is null or char_length(first_name) <= 120) and (last_name is null or char_length(last_name) <= 120));
exception when duplicate_object then null; end $$;
comment on column public.prospects.document is 'Número de documento del contacto en Superchat (atributo «Documento»), si lo tiene.';
commit;
