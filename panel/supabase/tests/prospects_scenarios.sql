-- Clientes potenciales desde Superchat (prospects): alta y cambios desde Superchat, agenda, seguimiento y cierre automático al comprar.
do $$
declare
  adv uuid := gen_random_uuid(); prov uuid := gen_random_uuid();
  today date := public.bogota_date(now());
  r json; pid uuid; p public.prospects; n int; bk uuid;
begin
  insert into auth.users (id, email) values (adv, 'asesor-pot@test.co'), (prov, 'prov-pot@test.co');
  insert into public.staff (user_id, role, full_name) values (adv, 'advisor', 'Asesor Pot');
  insert into public.providers (name) values ('Prov pot');
  insert into public.staff (user_id, role, full_name, provider_id) select prov, 'provider', 'Proveedor Pot', id from public.providers where name = 'Prov pot';

  -- Alta: sin «Fecha de seguimiento» → mañana; con plan para hoy → hoy.
  r := public.upsert_superchat_prospect('ct_aaa111', 'Ana Pérez', '+573001112233', '@anap', 'Cabalgata', today + 20, 4, null, 'Viene con 2 niños');
  assert r->>'action' = 'created', 'alta: ' || r::text;
  pid := (r->>'id')::uuid;
  select * into p from public.prospects where id = pid;
  assert p.followup_date = today + 1 and p.status = 'open' and p.notes = 'Viene con 2 niños' and p.pax = 4 and p.wa_username = '@anap', 'seguimiento por defecto mañana';
  r := public.upsert_superchat_prospect('ct_bbb222', 'Luis', '+573009998877', null, 'Velero', today, null, null, null);
  assert (select followup_date from public.prospects where superchat_contact_id = 'ct_bbb222') = today, 'plan hoy → seguimiento hoy';
  r := public.upsert_superchat_prospect('ct_ccc333', 'Eva', '+573005554433', null, 'Paddle', null, null, today - 5, null);
  assert (select followup_date from public.prospects where superchat_contact_id = 'ct_ccc333') = today, 'seguimiento pasado → hoy';
  begin perform public.upsert_superchat_prospect('malo', 'x', '', null, '', null, null, null, null); assert false; exception when others then assert sqlerrm = 'invalid_data'; end;

  -- Superchat le asigna dos al asesor; el tercero queda sin dueño (ese lo ve y lo asigna el administrador).
  update public.prospects set owner_id = adv where superchat_contact_id in ('ct_aaa111', 'ct_bbb222');
  select id into bk from public.prospects where superchat_contact_id = 'ct_ccc333';
  -- El asesor ve y da seguimiento a LOS SUYOS; el proveedor no ve nada; nadie escribe directo.
  perform set_config('request.jwt.claim.sub', adv::text, true); perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.prospects; assert n = 2, 'el asesor ve solo sus potenciales: ' || n;
  begin perform public.prospect_followup(bk, today + 2, null); assert false, 'no toca uno sin dueño';
  exception when others then assert sqlerrm = 'prospect_not_yours', 'sin dueño: ' || sqlerrm; end;
  begin perform public.upsert_superchat_prospect('ct_zzz999', 'x', '', null, 'x', null, null, null, null); assert false, 'solo el servidor da de alta'; exception when insufficient_privilege then null; end;
  perform public.prospect_followup(pid, today + 7, 'Le mandé fotos');
  select * into p from public.prospects where id = pid;
  assert p.followup_date = today + 7 and p.followups = 1 and p.last_contact_by = adv and p.note = 'Le mandé fotos', 'seguimiento registrado';
  begin perform public.prospect_followup(pid, today - 1, null); assert false; exception when others then assert sqlerrm = 'invalid_date'; end;
  begin perform public.set_prospect_status(pid, 'bogus', null); assert false; exception when others then assert sqlerrm = 'invalid_status'; end;
  begin update public.prospects set status = 'won' where id = pid; assert false, 'no puede escribir directo'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub', prov::text, true);
  set local role authenticated;
  select count(*) into n from public.prospects; assert n = 0, 'el proveedor no ve potenciales';
  begin perform public.prospect_followup(pid, today + 1, null); assert false; exception when others then assert sqlerrm = 'forbidden'; end;
  reset role;

  -- Superchat vuelve a avisar sin cambios de seguimiento: se respeta la fecha que movió el asesor.
  r := public.upsert_superchat_prospect('ct_aaa111', 'Ana María Pérez', '+573001112233', null, 'Cabalgata', today + 20, null, null, 'Viene con 2 niños');
  select * into p from public.prospects where id = pid;
  assert r->>'action' = 'updated' and p.followup_date = today + 7 and p.holder_name = 'Ana María Pérez', 'sin cambios de seguimiento: ' || r::text;
  -- Una «Fecha de seguimiento» nueva en Superchat manda.
  r := public.upsert_superchat_prospect('ct_aaa111', 'Ana María Pérez', '+573001112233', null, 'Cabalgata', today + 20, null, today + 3, null);
  assert (select followup_date from public.prospects where id = pid) = today + 3, 'fecha nueva de Superchat';

  -- Perdido y luego interés nuevo (otra fecha) → se reabre.
  perform set_config('request.jwt.claim.sub', adv::text, true);
  set local role authenticated;
  perform public.set_prospect_status(pid, 'lost', 'Muy caro');
  reset role;
  r := public.upsert_superchat_prospect('ct_aaa111', 'Ana María Pérez', '+573001112233', null, 'Cabalgata', today + 20, null, today + 3, null);
  assert r->>'action' = 'updated' and (select status from public.prospects where id = pid) = 'lost', 'mismo plan: sigue perdido';
  r := public.upsert_superchat_prospect('ct_aaa111', 'Ana María Pérez', '+573001112233', null, 'Cabalgata', today + 40, null, today + 3, null);
  select * into p from public.prospects where id = pid;
  assert r->>'action' = 'reopened' and p.status = 'open' and p.closed_at is null and p.followup_date = today + 1, 'interés nuevo reabre: ' || r::text || ' ' || p.followup_date;

  -- Venta manual (nace pagada) con el mismo celular en otro formato → vendido.
  insert into public.bookings (status, experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging)
  values ('paid', 'cabalgata', today + 40, 'morning', 'std', 1, 130000, 26000, 'Ana', '', '+57 300 111 2233', '') returning id into bk;
  select * into p from public.prospects where id = pid;
  assert p.status = 'won' and p.booking_id = bk, 'compra cierra el potencial: ' || p.status;
  -- Una reserva sin pagar no cierra a nadie.
  insert into public.bookings (status, experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging)
  values ('pending_payment', 'paddle', today + 3, 'morning', 'std', 1, 210000, 42000, 'Eva', 'eva@test.co', '3005554433', '');
  assert (select status from public.prospects where superchat_contact_id = 'ct_ccc333') = 'open', 'sin pagar no cierra';

  raise notice 'prospects: OK';
end $$;
