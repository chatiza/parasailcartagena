-- Clientes que dejaron sus datos y no pagaron (booking_leads): estados, seguimiento y disparador de bookings.
do $$
declare
  adv uuid := gen_random_uuid(); prov uuid := gen_random_uuid(); lead uuid := gen_random_uuid(); lead2 uuid := gen_random_uuid();
  bk uuid; n int; st text;
begin
  insert into auth.users (id, email) values (adv, 'asesor-leads@test.co'), (prov, 'prov-leads@test.co');
  insert into public.staff (user_id, role, full_name) values (adv, 'advisor', 'Asesor Leads');
  insert into public.providers (name) values ('Prov leads');
  insert into public.staff (user_id, role, full_name, provider_id) select prov, 'provider', 'Proveedor Leads', id from public.providers where name = 'Prov leads';

  insert into public.booking_leads (id, items, summary, total_cop, holder_name, holder_email, holder_phone, lodging)
  values (lead, '[{"experience_id":"cabalgata"}]', 'Cabalgata', 130000, 'Ana Pérez', 'Ana@Test.co', '+57 300 1112233', 'Hotel X'),
         (lead2, '[{"experience_id":"paddle"}]', 'Paddle', 210000, 'Luis Gómez', 'luis@test.co', '+57 300 9998877', 'Hotel Y');

  -- «Sin pagar» es solo del administrador: el asesor (vendedor) ya no los ve ni los atiende; el proveedor tampoco.
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000ad01', 'admin0-leads@test.co');
  insert into public.staff (user_id, role, full_name) values ('00000000-0000-0000-0000-00000000ad01', 'admin', 'Admin Cero');
  perform set_config('request.jwt.claim.sub', adv::text, true); perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.booking_leads; assert n = 0, 'el asesor ya no ve los pendientes';
  begin perform public.set_lead_status(lead, 'contacted', 'x'); assert false, 'el asesor no atiende'; exception when others then assert sqlerrm = 'forbidden', 'asesor: ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000ad01', true);
  set local role authenticated;
  select count(*) into n from public.booking_leads; assert n = 2, 'el administrador ve los pendientes';
  perform public.set_lead_status(lead, 'contacted', 'Le escribí');
  select status into st from public.booking_leads where id = lead; assert st = 'contacted', 'queda contactado';
  begin perform public.set_lead_status(lead, 'paid', null); assert false, 'no puede poner paid'; exception when others then assert sqlerrm = 'invalid_status'; end;
  begin update public.booking_leads set status = 'paid' where id = lead; assert false, 'no puede escribir directo'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub', prov::text, true);
  set local role authenticated;
  select count(*) into n from public.booking_leads; assert n = 0, 'el proveedor no ve pendientes';
  begin perform public.set_lead_status(lead, 'discarded', null); assert false; exception when others then assert sqlerrm = 'forbidden'; end;
  reset role;

  -- Una reserva con el mismo correo (mayúsculas distintas) pasa el intento a «checkout»; al pagar, a «paid».
  insert into public.bookings (status, experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging)
  values ('pending_payment', 'cabalgata', current_date + 3, 'morning', 'std', 1, 130000, 26000, 'Ana Pérez', 'ana@test.co', '+57 300 0000000', 'Hotel X') returning id into bk;
  select status into st from public.booking_leads where id = lead; assert st = 'checkout', 'checkout por correo: ' || st;
  select status into st from public.booking_leads where id = lead2; assert st = 'open', 'otro cliente no cambia';
  update public.bookings set status = 'paid', paid_at = now() where id = bk;
  select status into st from public.booking_leads where id = lead; assert st = 'paid', 'paid: ' || st;

  -- Eliminar (solo administrador): exige ELIMINAR y motivo, deja constancia SIN datos personales y no toca reservas.
  declare adm uuid := gen_random_uuid(); r json; n2 int; aud jsonb;
  begin
    insert into auth.users (id, email) values (adm, 'admin-leads@test.co');
    insert into public.staff (user_id, role, full_name) values (adm, 'admin', 'Admin Leads');
    perform set_config('request.jwt.claim.sub', adv::text, true);
    set local role authenticated;
    begin perform public.admin_delete_booking_leads(array[lead2], 'prueba', 'ELIMINAR'); assert false, 'el asesor no elimina'; exception when others then assert sqlerrm = 'forbidden', 'asesor: ' || sqlerrm; end;
    reset role;
    perform set_config('request.jwt.claim.sub', adm::text, true);
    set local role authenticated;
    begin perform public.admin_delete_booking_leads(array[lead2], 'prueba', 'eliminar'); assert false; exception when others then assert sqlerrm = 'confirmation_required'; end;
    begin perform public.admin_delete_booking_leads(array[lead2], 'x', 'ELIMINAR'); assert false; exception when others then assert sqlerrm = 'reason_required'; end;
    begin perform public.admin_delete_booking_leads('{}', 'prueba', 'ELIMINAR'); assert false; exception when others then assert sqlerrm = 'invalid_data'; end;
    select count(*) into n2 from public.booking_leads; assert n2 = 2, 'los intentos rechazados no borran nada';
    r := public.admin_delete_booking_leads(array[lead2, lead2, gen_random_uuid()], 'Pruebas del sistema', 'ELIMINAR');
    assert json_array_length(r->'deleted') = 1 and json_array_length(r->'missing') = 1, 'un id repetido cuenta una vez y el inexistente se omite: ' || r::text;
    reset role;
    select count(*) into n2 from public.booking_leads where id = lead2; assert n2 = 0, 'el cliente ya no existe';
    select count(*) into n2 from public.booking_leads where id = lead; assert n2 = 1, 'los demás quedan';
    select count(*) into n2 from public.bookings where id = bk; assert n2 = 1, 'la reserva real no se toca';
    select old_values into aud from public.audit_log where table_name = 'booking_leads' and action = 'delete' and record_id = lead2::text;
    assert aud is not null and aud ? 'summary' and not (aud ? 'holder_name' or aud ? 'holder_phone' or aud ? 'holder_email'), 'constancia sin datos personales';
  end;
  raise notice 'booking_leads: OK';
end $$;
