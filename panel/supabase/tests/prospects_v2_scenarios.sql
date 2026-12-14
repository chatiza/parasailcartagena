-- Potenciales v2: recontacto según la llegada (p_suggested), ediciones del panel que se respetan, ficha editable y plantilla enviada.
do $$
declare
  adv uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
  today date := public.bogota_date(now());
  r json; pid uuid; p public.prospects; n int;
begin
  insert into auth.users (id, email) values (adv, 'asesor-v2@test.co'), (prov, 'prov-v2@test.co');
  insert into public.staff (user_id, role, full_name) values (adv, 'advisor', 'Asesor V2');
  insert into public.providers (name) values ('Prov v2');
  insert into public.staff (user_id, role, full_name, provider_id) select prov, 'provider', 'Proveedor V2', id from public.providers where name = 'Prov v2';

  -- Alta: el recontacto es el sugerido (calculado con la llegada), no mañana. Se guarda el handle de WhatsApp.
  r := public.upsert_superchat_prospect('ct_v2aaa', 'Ana Pérez', '+573001112233', '@anap', 'Cabalgata', today + 40, 2, null, 'nota sc', today + 33, 'ch_wa1');
  pid := (r->>'id')::uuid;
  select * into p from public.prospects where id = pid;
  assert r->>'action' = 'created' and p.followup_date = today + 33 and p.wa_handle_id = 'ch_wa1' and p.sc_snapshot->>'plan' = 'Cabalgata', 'alta con sugerido: ' || r::text;
  -- Un sugerido en el pasado no sirve: mañana.
  r := public.upsert_superchat_prospect('ct_v2bbb', 'Luis', '', null, 'Velero', null, null, null, null, today - 3, 'malo');
  select * into p from public.prospects where superchat_contact_id = 'ct_v2bbb';
  assert p.followup_date = today + 1 and p.wa_handle_id is null, 'sugerido pasado o handle inválido se ignoran';

  -- (Superchat se lo asignó al asesor: el asesor solo atiende los suyos.)
  update public.prospects set owner_id = adv where id = pid;
  -- El asesor corrige la ficha.
  perform set_config('request.jwt.claim.sub', adv::text, true); perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  perform public.update_prospect(pid, '{"holder_phone":"3109998877","plan":"Velero","note":"llamar tarde","pax":3}');
  select * into p from public.prospects where id = pid;
  assert p.holder_phone = '+573109998877' and p.plan = 'Velero' and p.note = 'llamar tarde' and p.pax = 3, 'ficha editada';
  begin perform public.update_prospect(pid, '{"status":"won"}'); assert false; exception when others then assert sqlerrm = 'field_not_allowed: status'; end;
  begin perform public.update_prospect(pid, '{"holder_phone":"12"}'); assert false; exception when others then assert sqlerrm = 'invalid_phone'; end;
  begin perform public.update_prospect(pid, '{"holder_name":"  "}'); assert false; exception when others then assert sqlerrm = 'invalid_name'; end;
  begin perform public.update_prospect(pid, '{"pax":0}'); assert false; exception when others then assert sqlerrm = 'invalid_data'; end;
  begin perform public.update_prospect(pid, ('{"followup_date":"' || (today + 41) || '"}')::jsonb); assert false; exception when others then assert sqlerrm = 'date_after_trip'; end;
  begin perform public.update_prospect(pid, ('{"followup_date":"' || (today - 1) || '"}')::jsonb); assert false; exception when others then assert sqlerrm = 'invalid_date'; end;
  perform public.update_prospect(pid, ('{"followup_date":"' || (today + 10) || '"}')::jsonb);
  assert (select followup_date from public.prospects where id = pid) = today + 10, 'recontacto movido en la ficha';
  -- Plantilla enviada desde el panel: cuenta como seguimiento.
  perform public.prospect_template_sent(pid, 'recontacto_potencial');
  select * into p from public.prospects where id = pid;
  assert p.followups = 1 and p.last_contact_by = adv and p.last_template_name = 'recontacto_potencial' and p.last_template_at is not null, 'plantilla registrada';
  reset role;
  perform set_config('request.jwt.claim.sub', prov::text, true);
  set local role authenticated;
  begin perform public.update_prospect(pid, '{"plan":"x"}'); assert false; exception when others then assert sqlerrm = 'forbidden'; end;
  begin perform public.prospect_template_sent(pid, 'x'); assert false; exception when others then assert sqlerrm = 'forbidden'; end;
  reset role;

  -- Superchat vuelve a avisar y solo cambian los pasajeros: lo corregido en el panel se respeta.
  r := public.upsert_superchat_prospect('ct_v2aaa', 'Ana Pérez', '+573001112233', '@anap', 'Cabalgata', today + 40, 5, null, 'nota sc', today + 33, 'ch_wa1');
  select * into p from public.prospects where id = pid;
  assert p.holder_phone = '+573109998877' and p.plan = 'Velero' and p.pax = 5 and p.followup_date = today + 10, 'ediciones respetadas: ' || p.plan || ' ' || p.followup_date;
  -- Cambia la llegada en Superchat: el recontacto se recalcula con el sugerido.
  r := public.upsert_superchat_prospect('ct_v2aaa', 'Ana Pérez', '+573001112233', '@anap', 'Cabalgata', today + 60, 5, null, 'nota sc', today + 45, null);
  select * into p from public.prospects where id = pid;
  assert p.plan_date = today + 60 and p.followup_date = today + 45 and p.wa_handle_id = 'ch_wa1', 'nueva llegada recalcula';
  -- Cambia la experiencia en Superchat: ahora sí se aplica.
  r := public.upsert_superchat_prospect('ct_v2aaa', 'Ana Pérez', '+573001112233', '@anap', 'Snorkel', today + 60, 5, null, 'nota sc', today + 45, null);
  assert (select plan from public.prospects where id = pid) = 'Snorkel', 'cambio de Superchat se aplica';
  -- Una «Fecha de seguimiento» nueva en Superchat sigue mandando sobre el sugerido.
  r := public.upsert_superchat_prospect('ct_v2aaa', 'Ana Pérez', '+573001112233', '@anap', 'Snorkel', today + 61, 5, today + 5, 'nota sc', today + 46, null);
  assert (select followup_date from public.prospects where id = pid) = today + 5, 'fecha de seguimiento de Superchat manda';

  select count(*) into n from public.audit_log where table_name = 'prospects';
  assert n > 0, 'los cambios quedan en auditoría';
  raise notice 'prospects v2: OK';
end $$;
