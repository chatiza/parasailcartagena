-- Pruebas del PASO 8 del CRM (REFERIDOS): el código de cada cliente (encuesta y ficha), revisarlo al cotizar o vender, la compra del
-- amigo (cotización pagada y venta registrada), el estado del premio, su pago y los permisos. Contra Postgres real (supabase/tests/run.sh).
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as
$$ begin if cond is not true then raise exception 'FALLÓ: %', msg; end if; raise notice 'ok  %', msg; end $$;

create or replace function pg_temp.err(uid uuid, sql text) returns text language plpgsql as
$$
declare m text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  begin execute sql; exception when others then m := sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return m;
end $$;

create or replace function pg_temp.q(uid uuid, sql text) returns text language plpgsql as
$$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  execute sql into v;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  return v;
end $$;

-- Una venta registrada directo en la base.
create or replace function pg_temp.sale(name text, phone text, d date, st text default 'confirmed') returns uuid language sql as
$$ insert into bookings (experience_id, date, slot_id, duration_id, adults, total_cop, amount_due_cop, holder_name, holder_email, holder_phone, lodging,
                         status, booking_status, plan_name, source)
   values ('otro', d, 'manual', 'manual', 2, 200000, 0, name, '', phone, '', 'paid', st, 'Cabalgata', 'manual') returning id $$;

-- Una cotización de dos productos para un celular.
create or replace function pg_temp.quote(first text, phone text) returns jsonb language sql as
$$ select jsonb_build_object('first_name', first, 'last_name', 'Amigo', 'phone', phone, 'valid_until', (current_date + 1)::text,
     'items', jsonb_build_array(
        jsonb_build_object('name', 'Cabalgata', 'per_person', false, 'unit_price_cop', 200000, 'discount_cop', 20000, 'date', (current_date + 3)::text),
        jsonb_build_object('name', 'Velero', 'per_person', false, 'unit_price_cop', 300000, 'discount_cop', 30000, 'date', (current_date + 4)::text))) $$;

\set adm 'b6000000-0000-0000-0000-000000000001'
\set laura 'b6000000-0000-0000-0000-000000000002'
insert into auth.users (id, email) values (:'adm', 'rf-admin@x.co'), (:'laura', 'rf-laura@x.co');
insert into staff (user_id, role, full_name) values (:'adm', 'admin', 'Admin RF'), (:'laura', 'advisor', 'Laura Asesora');

-- Clientes que ya viajaron: Ana (quien recomienda), Luis (ya compró antes) y Zoe (califica mal).
select pg_temp.sale('Ana Ruiz', '+573005000001', current_date - 2) as ana_b \gset
select pg_temp.sale('Luis Paz', '+573005000002', current_date - 2) as luis_b \gset
select pg_temp.sale('Zoe Mar', '+573005000003', current_date - 2) as zoe_b \gset
insert into reviews (code, phone, phone_key, name, booking_ids, plans, visit_date)
values ('ANARV234', '+573005000001', '3005000001', 'Ana Ruiz', array[:'ana_b'::uuid], 'Cabalgata', current_date - 2),
       ('ZEZRV234', '+573005000003', '3005000003', 'Zoe Mar', array[:'zoe_b'::uuid], 'Cabalgata', current_date - 2);

-- ---------- Apagado (así queda al aplicar el SQL) y ajustes ----------
select pg_temp.ok((select not enabled and friend_percent = 10 and reward_cop = 20000 from referral_settings), 'R1. nace apagado: 10 % para el amigo y $20.000 de premio');
select pg_temp.ok(pg_temp.err(:'laura', $$select referral_check('ANA234', '3009999999')$$) = 'referrals_off', 'R2. apagado: no se revisan códigos');
select pg_temp.ok(pg_temp.err(:'laura', $$select create_referral_code('+573005000002', 'Luis Paz')$$) = 'referrals_off', 'R3. apagado: no se crean códigos');
select pg_temp.ok(review_submit('ANARV234', 5) -> 'referral' = 'null'::jsonb, 'R4. apagado: la encuesta buena no da código');
select pg_temp.ok(not exists (select 1 from referral_codes), 'R5. (y no se creó ninguno)');
select pg_temp.ok(pg_temp.err(:'laura', 'select save_referral_settings(true, 10, 20000)') = 'forbidden', 'R6. los ajustes son solo del administrador');
select pg_temp.ok(pg_temp.err(:'adm', 'select save_referral_settings(true, 60, 20000)') = 'invalid_percent', 'R7. el descuento va de 0 a 50 %');
select pg_temp.ok(pg_temp.err(:'adm', 'select save_referral_settings(true, 10, -5)') = 'invalid_amount', 'R8. el premio no es negativo');
select pg_temp.q(:'adm', 'select save_referral_settings(true, 12.5, 20000)::text') as _ \gset
select pg_temp.ok((select enabled and friend_percent = 12.5 from referral_settings), 'R9. el administrador lo enciende (12,5 %)');

-- ---------- El código de cada cliente ----------
select review_submit('ANARV234', 5) -> 'referral' as rv \gset
select :'rv'::jsonb ->> 'code' as ana_code \gset
select pg_temp.ok(:'ana_code' ~ '^ANA[2-9A-HJ-NP-Z]{3}$' and (:'rv'::jsonb ->> 'percent')::numeric = 12.5 and (:'rv'::jsonb ->> 'reward_cop')::int = 20000,
  'C1. encuesta buena: su código con su nombre adelante (' || :'ana_code' || '), el descuento y el premio');
select pg_temp.ok(review_by_code('ANARV234') -> 'referral' ->> 'code' = :'ana_code' and (select count(*) from referral_codes) = 1,
  'C2. al volver a abrir la encuesta ve el mismo código (uno por cliente)');
select pg_temp.ok(review_submit('ZEZRV234', 2) -> 'referral' = 'null'::jsonb and review_by_code('ZEZRV234') -> 'referral' = 'null'::jsonb
  and not exists (select 1 from referral_codes where phone_key = '3005000003'), 'C3. calificación baja: no hay código');
select pg_temp.ok(review_by_code(:'ana_code') is null, 'C4. (el código de referido no abre ninguna encuesta)');
select pg_temp.q(:'laura', $$select create_referral_code('+57 300 500 0002', 'Luis Paz')->>'code'$$) as luis_code \gset
select pg_temp.ok(:'luis_code' ~ '^LUIS[2-9A-HJ-NP-Z]{3}$' and (select source = 'staff' and created_by = :'laura' from referral_codes where code = :'luis_code'),
  'C5. el asesor lo crea desde la ficha del cliente');
select pg_temp.ok(pg_temp.q(:'laura', $$select create_referral_code('3005000002')->>'code'$$) = :'luis_code', 'C6. pedirlo otra vez devuelve el mismo');
select pg_temp.ok(pg_temp.q(:'laura', $$select create_referral_code('+573005000099', '123')->>'code'$$) ~ '^CRAB[2-9A-HJ-NP-Z]{3}$', 'C7. sin nombre: CRAB y 3 caracteres');
select pg_temp.ok(pg_temp.err(:'laura', $$select create_referral_code('12', 'X')$$) = 'invalid_phone', 'C8. un celular que no sirve');
select pg_temp.ok(pg_temp.err(:'laura', $$select create_referral_code('3005000002', repeat('x', 121))$$) = 'invalid_name', 'C9. nombre muy largo');

-- ---------- Revisar un código al cotizar o vender ----------
select pg_temp.ok(pg_temp.q(:'laura', format($$select referral_check(%L, '+57 300 500 0010')::text$$, lower(substr(:'ana_code', 1, 3) || '-' || substr(:'ana_code', 4))))::jsonb
  @> jsonb_build_object('code', :'ana_code', 'name', 'Ana Ruiz', 'percent', 12.5), 'V1. «ana-xxx» en minúscula y con guion sirve: de quién es y el descuento');
select pg_temp.ok(pg_temp.err(:'laura', $$select referral_check('NOEXISTE', null)$$) = 'referral_not_found', 'V2. un código que no existe');
select pg_temp.ok(pg_temp.err(:'laura', $$select referral_check('**', null)$$) = 'referral_not_found', 'V3. basura');
select pg_temp.ok(pg_temp.err(:'laura', format($$select referral_check(%L, '3005000001')$$, :'ana_code')) = 'self_referral', 'V4. no se usa el código propio');
select pg_temp.ok(pg_temp.err(:'laura', format($$select referral_check(%L, '+573005000002')$$, :'ana_code')) = 'not_new_customer', 'V5. es para clientes nuevos: Luis ya compró');
select pg_temp.ok(pg_temp.q(:'laura', format($$select referral_check(%L, null)->>'code'$$, :'ana_code')) = :'ana_code', 'V6. solo con usuario de WhatsApp (sin celular) se acepta');
select (select id from referral_codes where code = :'ana_code') as ana_id \gset
select pg_temp.ok(pg_temp.err(:'laura', format('select set_referral_code_active(%L, false)', :'ana_id')) = 'forbidden', 'V7. desactivar un código es del administrador');
select pg_temp.q(:'adm', format('select set_referral_code_active(%L, false)::text', :'ana_id')) as _ \gset
select pg_temp.ok(pg_temp.err(:'laura', format($$select referral_check(%L, '3005000010')$$, :'ana_code')) = 'referral_not_found', 'V8. desactivado ya no sirve');
select pg_temp.q(:'adm', format('select set_referral_code_active(%L, true)::text', :'ana_id')) as _ \gset
select pg_temp.ok(review_by_code('ANARV234') -> 'referral' ->> 'code' = :'ana_code', 'V9. activo otra vez');

-- ---------- Cotización con código → al pagarse nace el referido ----------
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.quote('Pepe', '+573005000010'))) as q1 \gset
select pg_temp.q(:'laura', format('select set_quote_referral(%L, %L)::text', :'q1', lower(:'ana_code'))) as sq \gset
select pg_temp.ok(:'sq'::jsonb ->> 'name' = 'Ana Ruiz' and (select referral_code from quotes where id = :'q1') = :'ana_code', 'Q1. el asesor pone el código en la cotización de Pepe');
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.quote('Ana', '3005000001'))) as q2 \gset
select pg_temp.ok(pg_temp.err(:'laura', format('select set_quote_referral(%L, %L)', :'q2', :'ana_code')) = 'self_referral', 'Q2. Ana no se cotiza con su propio código');
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.quote('Rita', '3005000012'))) as q3 \gset
select pg_temp.q(:'laura', format('select set_quote_referral(%L, %L)::text', :'q3', :'luis_code')) as _ \gset
select coalesce(pg_temp.q(:'laura', format($$select set_quote_referral(%L, '  ')::text$$, :'q3')), 'vacío') as sq \gset
select pg_temp.ok(:'sq' = 'vacío' and (select referral_code from quotes where id = :'q3') is null, 'Q3. vacío lo quita');
select pg_temp.ok(not exists (select 1 from referrals), 'Q4. cotizar no es comprar: todavía no hay referido');
select pg_temp.q(:'laura', format('select convert_quote(%L, 0, null)::text', :'q1')) as _ \gset
select pg_temp.ok((select count(*) = 1 and bool_and(r.quote_id = :'q1' and r.phone_key = '3005000010' and r.name = 'Pepe Amigo' and r.reward_cop = 20000
                     and cardinality(r.booking_ids) = 2 and r.code_id = :'ana_id' and r.created_by = :'laura') from referrals r),
  'Q5. pagada: el referido nace con las dos reservas, el premio vigente y quién la vendió');
select pg_temp.ok((select referral_status(booking_ids, paid_at) from referrals where quote_id = :'q1') = 'pending', 'Q6. aún no viaja');
select pg_temp.ok(pg_temp.err(:'laura', format('select set_quote_referral(%L, null)', :'q1')) = 'quote_closed', 'Q7. una cotización vendida ya no cambia');
select pg_temp.ok(pg_temp.err(:'laura', format($$select referral_check(%L, '3005000010')$$, :'luis_code')) = 'not_new_customer', 'Q8. Pepe ya compró: otro código no le sirve');
-- Una cotización cuyo código se vuelve el del mismo cliente no rompe el pago (se ignora): la venta sale igual.
select pg_temp.q(:'laura', format('select save_quote(null, %L::jsonb)::text', pg_temp.quote('Ana', '3005000001'))) as q4 \gset
update quotes set referral_code = :'ana_code' where id = :'q4';
select pg_temp.q(:'laura', format('select convert_quote(%L, 0, null)::text', :'q4')) as cq \gset
select pg_temp.ok((select status from quotes where id = :'q4') = 'sold' and (select count(*) from referrals) = 1, 'Q9. un código que no corresponde nunca impide vender la cotización');

-- ---------- Venta registrada con código ----------
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Sara', 'Gil', '+57 300 500 0011', null, 'Cabalgata', current_date + 5, '09:00', null, null, 2, 300000, 36000, 100000, 'nequi', null, 'us', 2, 0)$$) as s1 \gset
select pg_temp.q(:'laura', format('select apply_booking_referral(%L, %L)::text', :'s1', :'luis_code')) as ap \gset
select pg_temp.ok(:'ap'::jsonb ->> 'name' = 'Luis Paz'
  and (select booking_ids = array[:'s1'::uuid] and phone_key = '3005000011' and name = 'Sara Gil' from referrals where code_id = (select id from referral_codes where code = :'luis_code')),
  'M1. la venta de Sara queda referida por Luis (su propia venta no cuenta como «compra anterior»)');
select pg_temp.ok(pg_temp.err(:'laura', format('select apply_booking_referral(%L, %L)', :'s1', :'ana_code')) = 'already_referred', 'M2. una venta tiene un solo referido');
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Luis', 'Paz', '3005000002', null, 'Velero', current_date + 5, '09:00', null, null, 2, 300000, 0, 100000, 'nequi', null, 'us', 2, 0)$$) as s2 \gset
select pg_temp.ok(pg_temp.err(:'laura', format('select apply_booking_referral(%L, %L)', :'s2', :'ana_code')) = 'not_new_customer', 'M3. Luis ya había comprado');
select pg_temp.sale('Can Celo', '+573005000013', current_date + 3, 'cancelled') as s3 \gset
select pg_temp.ok(pg_temp.err(:'adm', format('select apply_booking_referral(%L, %L)', :'s3', :'ana_code')) = 'referral_sale_required', 'M4. solo sobre una venta en pie');

-- ---------- El premio: aún no viaja → ganado → pagado; anulado ----------
select id as r_sara from referrals where phone_key = '3005000011' \gset
select pg_temp.ok(pg_temp.err(:'adm', format('select mark_referral_paid(%L, true)', :'r_sara')) = 'referral_not_earned', 'S1. no se paga antes de que el amigo viaje');
update bookings set date = current_date - 1 where id = :'s1';
select pg_temp.ok((select referral_status(booking_ids, paid_at) from referrals where id = :'r_sara') = 'earned', 'S2. ya viajó: premio ganado');
select pg_temp.q(:'adm', 'select referrals_board()::text') as board \gset
select pg_temp.ok((:'board'::jsonb -> 'totals') @> '{"friends": 2, "pending": 1, "to_pay": 1, "to_pay_cop": 20000, "paid_cop": 0, "codes": 3, "codes_review": 1}'::jsonb
  and (:'board'::jsonb -> 'totals' ->> 'sold_cop')::int = 450000 + 264000,
  'S3. el tablero: 2 amigos, 1 por viajar, 1 por pagar ($20.000) y lo que compraron (neto)');
select pg_temp.ok((:'board'::jsonb -> 'referrals' -> 0) @> jsonb_build_object('friend', 'Sara Gil', 'referrer', 'Luis Paz', 'status', 'earned', 'discount_cop', 36000),
  'S4. primero lo que hay que pagar');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'board'::jsonb -> 'codes') c where c @> jsonb_build_object('code', :'ana_code', 'friends', 1, 'sold_cop', 450000)),
  'S5. cada código con sus amigos y lo que compraron');
select pg_temp.q(:'adm', format('select mark_referral_paid(%L, true)::text', :'r_sara')) as _ \gset
select pg_temp.ok((select referral_status(booking_ids, paid_at) = 'paid' and paid_by = :'adm' from referrals where id = :'r_sara'), 'S6. pagado (y quién lo pagó)');
select pg_temp.ok(exists (select 1 from audit_log where table_name = 'referrals' and record_id = :'r_sara'), 'S7. el pago queda en Auditoría');
select pg_temp.ok(pg_temp.q(:'laura', $$select customer_referral('3005000002')::text$$)::jsonb -> 'code' @> '{"friends": 1, "traveled": 1, "earned_cop": 20000, "paid_cop": 20000}'::jsonb,
  'S8. en la ficha de Luis: su código, 1 amigo que viajó y su premio pagado');
select pg_temp.ok(pg_temp.q(:'laura', $$select customer_referral('3005000011')::text$$)::jsonb -> 'referred_by' ->> 'code' = :'luis_code'
  and pg_temp.q(:'laura', $$select customer_referral('3005000011')::text$$)::jsonb -> 'code' = 'null'::jsonb, 'S9. en la ficha de Sara: la recomendó Luis (ella aún no tiene código)');
select pg_temp.q(:'adm', format('select mark_referral_paid(%L, false)::text', :'r_sara')) as _ \gset
select pg_temp.ok((select referral_status(booking_ids, paid_at) from referrals where id = :'r_sara') = 'earned', 'S10. se puede deshacer el pago');
update bookings set attendance_status = 'no_show' where id = :'s1';
select pg_temp.ok((select referral_status(booking_ids, paid_at) from referrals where id = :'r_sara') = 'void', 'S11. no asistió: no hay premio');
update bookings set attendance_status = 'pending' where id = :'s1';
select pg_temp.q(:'adm', 'select save_referral_settings(true, 12.5, 30000)::text') as _ \gset
select pg_temp.ok((select reward_cop from referrals where id = :'r_sara') = 20000, 'S12. cambiar el premio no cambia lo que ya se ganó');
-- Las reservas de Pepe se anulan: su referido se cae y vuelve a poder ser referido (se reutiliza la misma fila).
update bookings set booking_status = 'cancelled' where id in (select unnest(booking_ids) from referrals where quote_id = :'q1');
select pg_temp.ok((select referral_status(booking_ids, paid_at) from referrals where quote_id = :'q1') = 'void', 'S13. venta anulada: premio anulado');
select pg_temp.ok(pg_temp.q(:'laura', $$select customer_referral('3005000010')::text$$)::jsonb -> 'referred_by' = 'null'::jsonb, 'S14. (y ya no figura como referido)');
select pg_temp.q(:'laura', $$select create_manual_sale('whatsapp', 'Pepe', 'Amigo', '3005000010', null, 'Cabalgata', current_date + 6, '09:00', null, null, 2, 200000, 0, 100000, 'nequi', null, 'us', 2, 0)$$) as s4 \gset
select pg_temp.q(:'laura', format('select apply_booking_referral(%L, %L)::text', :'s4', :'luis_code')) as _ \gset
select pg_temp.ok((select count(*) = 1 and bool_and(booking_ids = array[:'s4'::uuid] and quote_id is null and reward_cop = 30000
                     and code_id = (select id from referral_codes where code = :'luis_code')) from referrals where phone_key = '3005000010'),
  'S15. Pepe compra de nuevo con otro código: el mismo registro, con la compra y el premio nuevos');
select pg_temp.ok(pg_temp.err(:'adm', format('select mark_referral_paid(%L, true)', '00000000-0000-0000-0000-000000000000')) = 'not_found', 'S16. un premio que no existe');

-- ---------- Permisos ----------
select pg_temp.ok(pg_temp.err(:'laura', 'select referrals_board()') = 'forbidden', 'P1. el tablero es del administrador');
select pg_temp.ok(pg_temp.err(:'laura', format('select mark_referral_paid(%L, true)', :'r_sara')) = 'forbidden', 'P2. pagar es del administrador');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from referrals') = '0' and pg_temp.q(:'laura', 'select count(*)::text from referral_settings') = '0',
  'P3. el asesor no lee los premios ni los ajustes directo');
select pg_temp.ok(pg_temp.q(:'laura', 'select count(*)::text from referral_codes')::int = 3, 'P4. sí ve los códigos (para atender al cliente)');
select pg_temp.ok(pg_temp.err(null, $$select referral_check('X', null)$$) = 'forbidden', 'P5. sin usuario no se revisa nada');
create or replace function pg_temp.anon(sql text) returns text language plpgsql as
$$ declare m text; begin set local role anon; begin execute sql; exception when others then m := sqlerrm; end; reset role; return m; end $$;
select pg_temp.ok(pg_temp.anon($$select referral_check('X', null)$$) like 'permission denied%' and pg_temp.anon('select referrals_board()') like 'permission denied%'
  and pg_temp.anon('select count(*) from referral_codes') like 'permission denied%' and pg_temp.anon('select count(*) from referrals') like 'permission denied%', 'P5b. desde la web pública (sin sesión) tampoco');
select pg_temp.ok(pg_temp.err(:'laura', $$select referral_code_for('3001', 'x', 'staff', null)$$) like 'permission denied%', 'P6. las piezas internas no se llaman desde el panel');
select pg_temp.ok(pg_temp.err(:'laura', $$insert into referral_codes (code, phone_key, phone, source) values ('HACK234', '3001111111', '3001111111', 'staff')$$) like 'permission denied%',
  'P7. nadie escribe directo en las tablas');
