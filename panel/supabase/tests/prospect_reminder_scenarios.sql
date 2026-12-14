-- Potenciales · «Recordar el día…»: el asesor elige la fecha, el servidor la respeta (antes del viaje), y «Ya le escribí» apaga el envío.
do $$
declare
  adv uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
  today date := public.bogota_date(now());
  pid uuid; p public.prospects;
begin
  insert into auth.users (id, email) values (adv, 'asesor-rec@test.co'), (prov, 'prov-rec@test.co');
  insert into public.staff (user_id, role, full_name) values (adv, 'advisor', 'Asesor Rec');
  insert into public.providers (name) values ('Prov rec');
  insert into public.staff (user_id, role, full_name, provider_id) select prov, 'provider', 'Proveedor Rec', id from public.providers where name = 'Prov rec';

  perform public.upsert_superchat_prospect('ct_rec111', 'Ana Viaje', '+573001230000', null, 'Cabalgata', today + 30, 2, null, null);
  select id into pid from public.prospects where superchat_contact_id = 'ct_rec111';
  update public.prospects set owner_id = adv where id = pid;  -- (Superchat se lo asignó al asesor: el asesor solo atiende los suyos)
  assert (select not auto_remind and reminder_sent_at is null from public.prospects where id = pid), 'por defecto no se envía solo';

  perform set_config('request.jwt.claim.sub', adv::text, true); perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  -- Elegir el día (una semana antes del viaje) con envío automático.
  perform public.set_prospect_reminder(pid, today + 23, true);
  select * into p from public.prospects where id = pid;
  assert p.followup_date = today + 23 and p.auto_remind and p.reminder_sent_at is null, 'día elegido y envío automático';
  -- Reglas: no en el pasado, no después del viaje, no a más de un año.
  begin perform public.set_prospect_reminder(pid, today - 1, true); assert false; exception when others then assert sqlerrm = 'invalid_date', 'pasado: ' || sqlerrm; end;
  begin perform public.set_prospect_reminder(pid, today + 31, true); assert false; exception when others then assert sqlerrm = 'date_after_trip', 'después del viaje: ' || sqlerrm; end;
  begin perform public.set_prospect_reminder(pid, null, true); assert false; exception when others then assert sqlerrm = 'invalid_date', 'sin fecha: ' || sqlerrm; end;
  begin perform public.set_prospect_reminder(gen_random_uuid(), today + 1, true); assert false; exception when others then assert sqlerrm = 'not_found'; end;
  -- Hoy sí se puede (el día del viaje también).
  perform public.set_prospect_reminder(pid, today + 30, true);
  perform public.set_prospect_reminder(pid, today + 23, true);
  reset role;

  -- El servidor envió la plantilla: queda marcado; cambiar la fecha la vuelve a programar.
  update public.prospects set reminder_sent_at = now() where id = pid;
  set local role authenticated;
  perform public.set_prospect_reminder(pid, today + 25, true);
  reset role;
  assert (select reminder_sent_at is null from public.prospects where id = pid), 'otra fecha vuelve a programar el envío';
  -- Misma fecha y mismo interruptor: no se reprograma (ya enviada).
  update public.prospects set reminder_sent_at = now() where id = pid;
  set local role authenticated;
  perform public.set_prospect_reminder(pid, today + 25, true);
  reset role;
  assert (select reminder_sent_at is not null from public.prospects where id = pid), 'sin cambios no se reenvía';
  -- Apagar y volver a encender sí lo reprograma.
  set local role authenticated;
  perform public.set_prospect_reminder(pid, today + 25, false);
  perform public.set_prospect_reminder(pid, today + 25, true);
  reset role;
  assert (select reminder_sent_at is null and auto_remind from public.prospects where id = pid), 'encender de nuevo reprograma';

  -- «Ya le escribí» (seguimiento manual) apaga el envío automático: nunca sale una plantilla no pedida.
  set local role authenticated;
  perform public.prospect_followup(pid, today + 2, 'Le escribí por chat');
  reset role;
  select * into p from public.prospects where id = pid;
  assert p.followup_date = today + 2 and not p.auto_remind and p.followups = 1, '«Ya le escribí» apaga el envío automático';

  -- Los proveedores no programan recordatorios.
  perform set_config('request.jwt.claim.sub', prov::text, true);
  set local role authenticated;
  begin perform public.set_prospect_reminder(pid, today + 3, true); assert false; exception when others then assert sqlerrm = 'forbidden'; end;
  reset role;
  -- Un potencial cerrado no se programa.
  update public.prospects set status = 'lost' where id = pid;
  perform set_config('request.jwt.claim.sub', adv::text, true);
  set local role authenticated;
  begin perform public.set_prospect_reminder(pid, today + 3, true); assert false; exception when others then assert sqlerrm = 'not_found', 'cerrado: ' || sqlerrm; end;
  reset role;

  raise notice 'prospect_reminder: OK';
end $$;
