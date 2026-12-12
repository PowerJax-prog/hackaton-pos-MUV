-- =============================================================================
-- 002_sales_payments.supabase.test.sql  —  PRUEBAS DE LA MIGRACIÓN 002 PARA EL SQL EDITOR DE SUPABASE
-- =============================================================================
-- Equivale a 002_sales_payments.test.sql (las mismas 27 pruebas, con los mismos cuerpos),
-- pero TODO va en UN SOLO bloque DO. Motivo: el SQL Editor de Supabase no conserva la
-- sesión entre sentencias, así que BEGIN/ROLLBACK y las tablas temporales por separado
-- no sirven ("relation t_ids does not exist").
--
-- SOLO para un proyecto Supabase de DESARROLLO/PRUEBAS, con 001 y 002 ya aplicadas.
-- NUNCA en producción. No modifica 001, 002 ni RLS. No hace cobros ni llamadas a pey.
--
-- CÓMO EJECUTARLO
--   1. Pegar el archivo COMPLETO en el SQL Editor y pulsar Run (una sola vez).
--   2. El editor mostrará un ERROR que empieza con "RESULTADO". Es INTENCIONAL: es la
--      única forma de que un DO devuelva un informe y de garantizar que TODOS los datos de
--      prueba se reviertan, incluso cuando todo pasa.
--        - Aprobadas : "RESULTADO PX900: 27 de 27 pruebas OK"  (código PX900)
--        - Con fallas: "RESULTADO PX901: n pruebas FALLARON de 27" + la lista (código PX901)
--        - Cualquier otro error (p. ej. "no se puede ejecutar: ...") significa que la
--          suite no llegó a correr; no es un resultado de pruebas.
--   3. Si la ejecución llega a "Success", algo cambió en el archivo: no confiar en ella.
--
-- GARANTÍA DE REVERSIÓN: el bloque termina SIEMPRE con una excepción, lo que deshace la
-- transacción completa (productos, ventas, pagos, eventos y la tabla temporal) tanto si
-- las pruebas pasan como si fallan. Cada prueba corre además en su propia subtransacción.
--
-- Cobertura: las 27 pruebas, incluidas permisos y seguridad (21 y 27). La 21 usa
-- SET LOCAL ROLE authenticated; si el rol no existe se omite (en Supabase sí existe).
-- =============================================================================

do $pruebas$
declare
  zz_total   constant integer := 27;
  zz_ok      integer := 0;
  zz_fail    integer := 0;
  zz_lines   text := '';
  zz_failed  text := '';
  zz_msg     text;
  zz_state   text;
  zz_hdr     text;
begin
  -- Seguridad: no mezclar con datos reales de prueba previos.
  if exists (select 1 from public.products where barcode like 'TEST0000000000_') then
    raise exception 'no se puede ejecutar: ya existen productos TEST0000000000x; limpiar antes (la suite los crea y revierte)';
  end if;
  if to_regprocedure('public.create_sale(jsonb,jsonb,bigint)') is null then
    raise exception 'no se puede ejecutar: falta la migración 002 (public.create_sale)';
  end if;

  -- Datos de prueba: dos productos activos y uno inactivo.
  insert into public.products (barcode, name, price_cents, active) values
    ('TEST00000000001', 'Producto prueba A', 1800, true),
    ('TEST00000000002', 'Producto prueba B', 2500, true),
    ('TEST00000000003', 'Producto inactivo', 900,  false);

  create temp table pg_temp.t_ids (k text primary key, v uuid) on commit drop;
  insert into pg_temp.t_ids select 'A', id from public.products where barcode = 'TEST00000000001';
  insert into pg_temp.t_ids select 'B', id from public.products where barcode = 'TEST00000000002';
  insert into pg_temp.t_ids select 'I', id from public.products where barcode = 'TEST00000000003';

  -- ---------------------------------------------------------------------------
  -- 1. create_sale: fusión de líneas, total, precio del servidor
  -- ---------------------------------------------------------------------------
  begin
    declare res jsonb; a uuid := (select v from pg_temp.t_ids where k = 'A'); b uuid := (select v from pg_temp.t_ids where k = 'B');
    begin
      res := public.create_sale(null,
        jsonb_build_array(
          jsonb_build_object('productId', a, 'quantity', 2),
          jsonb_build_object('productId', a, 'quantity', 1),   -- se fusiona: 3 x 1800
          jsonb_build_object('productId', b, 'quantity', 1)),
        100000);
      if (res->>'total_cents')::bigint <> 3 * 1800 + 2500 then
        raise exception 'FALLO 1: total esperado %, obtenido %', 3*1800+2500, res->>'total_cents';
      end if;
      if jsonb_array_length(res->'items') <> 2 then
        raise exception 'FALLO 1: debían fusionarse a 2 líneas';
      end if;
      if res->>'status' <> 'pending' then raise exception 'FALLO 1: status inicial'; end if;
      raise notice 'OK 1: create_sale fusiona líneas y calcula el total en servidor (folio %)', res->>'folio';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 1, 'create_sale: fusión de líneas, total, precio del servidor');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 1, 'create_sale: fusión de líneas, total, precio del servidor');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 1, 'create_sale: fusión de líneas, total, precio del servidor', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 2. Folios consecutivos
  -- ---------------------------------------------------------------------------
  begin
    declare f1 bigint; f2 bigint; a uuid := (select v from pg_temp.t_ids where k = 'A');
    begin
      select (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'folio')::bigint into f1;
      select (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'folio')::bigint into f2;
      if f2 <> f1 + 1 then raise exception 'FALLO 2: folios no consecutivos (% y %)', f1, f2; end if;
      raise notice 'OK 2: folios consecutivos';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 2, 'Folios consecutivos');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 2, 'Folios consecutivos');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 2, 'Folios consecutivos', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 3. Límites de cantidad y validación de entradas
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A');
    begin
      begin
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 100)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- fusión que supera 99
        perform public.create_sale(null, jsonb_build_array(
          jsonb_build_object('productId', a, 'quantity', 60),
          jsonb_build_object('productId', a, 'quantity', 60)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- cantidad 0
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 0)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- cantidad como texto
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', '2')), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- cantidad sin campo (no debe provocar un error SQL distinto)
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- productId que no es uuid
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', 'no-uuid', 'quantity', 1)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- lista vacía
        perform public.create_sale(null, '[]'::jsonb, 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- objeto en lugar de arreglo
        perform public.create_sale(null, '{}'::jsonb, 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      raise notice 'OK 3: validación de cantidades y formas de entrada';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 3, 'Límites de cantidad y validación de entradas');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 3, 'Límites de cantidad y validación de entradas');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 3, 'Límites de cantidad y validación de entradas', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 4. Productos inexistentes o inactivos
  -- ---------------------------------------------------------------------------
  begin
    declare i uuid := (select v from pg_temp.t_ids where k = 'I');
    begin
      begin
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', i, 'quantity', 1)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX001' then null; end;

      begin
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', gen_random_uuid(), 'quantity', 1)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX001' then null; end;
      raise notice 'OK 4: producto inactivo o inexistente rechazado';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 4, 'Productos inexistentes o inactivos');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 4, 'Productos inexistentes o inactivos');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 4, 'Productos inexistentes o inactivos', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 5. Límite de total y datos del cliente
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A');
    begin
      begin
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 10)), 1000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX012' then null; end;

      begin
        perform public.create_sale('{"phone":"123"}'::jsonb, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin
        perform public.create_sale('{"email":"sin-arroba"}'::jsonb, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      raise notice 'OK 5: límite de total y validación de cliente';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 5, 'Límite de total y datos del cliente');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 5, 'Límite de total y datos del cliente');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 5, 'Límite de total y datos del cliente', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 6. Reserva de pago: intento nuevo, en curso, y reutilización de QR vigente
  -- ---------------------------------------------------------------------------
  begin
    declare
      a uuid := (select v from pg_temp.t_ids where k = 'A');
      sale jsonb; sid uuid; r1 jsonb; r2 jsonb; pid uuid;
    begin
      sale := public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000);
      sid := (sale->>'sale_id')::uuid;

      r1 := public.reserve_payment(sid, 900);
      if (r1->>'reused')::boolean or (r1->>'ok')::boolean is not true then raise exception 'FALLO 6a: reserva inicial'; end if;
      if r1->>'reference' !~ '^PAY-[0-9]{6,7}-1$' then raise exception 'FALLO 6b: referencia %', r1->>'reference'; end if;
      if r1->>'num_ref' <> ltrim(sale->>'folio', '0') then raise exception 'FALLO 6c: numRef no coincide con folio'; end if;
      pid := (r1->>'payment_id')::uuid;

      begin  -- segunda reserva mientras está creating
        perform public.reserve_payment(sid, 900);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX005' then null; end;

      perform public.finish_payment(pid, 'IDC-TEST-1', 'qr-string-test', null);

      r2 := public.reserve_payment(sid, 900);
      if (r2->>'reused')::boolean is not true then raise exception 'FALLO 6d: debe reutilizar el QR vigente'; end if;
      if (select count(*) from public.payments where sale_id = sid) <> 1 then
        raise exception 'FALLO 6e: no debe crear otro pago';
      end if;

      raise notice 'OK 6: reserva, bloqueo en curso y reutilización de QR';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 6, 'Reserva de pago: intento nuevo, en curso, y reutilización de QR vigente');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 6, 'Reserva de pago: intento nuevo, en curso, y reutilización de QR vigente');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 6, 'Reserva de pago: intento nuevo, en curso, y reutilización de QR vigente', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 7. Intento incierto: bloquea nuevos intentos (PX006) y no cambia por tiempo
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; st text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.fail_payment(pid, 'unknown', 'TIMEOUT');

      select status into st from public.payments where id = pid;
      if st <> 'creating' then raise exception 'FALLO 7a: intento incierto no debe cambiar de status'; end if;

      begin
        perform public.reserve_payment(sid, 900);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX006' then null; end;

      -- Intento creating antiguo (sin marca): mark_stale lo marca, pero no cambia status
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      update public.payments set requested_at = now() - interval '1 day' where id = pid;
      if public.mark_stale_creating_payments(interval '2 minutes') < 1 then
        raise exception 'FALLO 7b: mark_stale debía marcar el intento antiguo';
      end if;
      select status into st from public.payments where id = pid;
      if st <> 'creating' then raise exception 'FALLO 7c: mark_stale no debe cambiar status'; end if;
      if not (select needs_reconciliation from public.payments where id = pid) then
        raise exception 'FALLO 7d: debe quedar marcado para conciliación';
      end if;

      raise notice 'OK 7: resultado incierto no se resuelve por tiempo';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 7, 'Intento incierto: bloquea nuevos intentos (PX006) y no cambia por tiempo');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 7, 'Intento incierto: bloquea nuevos intentos (PX006) y no cambia por tiempo');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 7, 'Intento incierto: bloquea nuevos intentos (PX006) y no cambia por tiempo', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 8. Rechazo de pey (not_created): la venta sigue pending y puede reintentar
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; p1 uuid; r2 jsonb;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      p1 := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.fail_payment(p1, 'not_created', 'HTTP_400');

      if (select status from public.sales where id = sid) <> 'pending' then raise exception 'FALLO 8a: venta debe seguir pending'; end if;

      r2 := public.reserve_payment(sid, 900);
      if r2->>'reference' not like '%-2' then raise exception 'FALLO 8b: el segundo intento debe ser -2'; end if;

      begin
        perform public.finish_payment(p1, 'IDC-X', 'x', null);  -- pago en error: no debe activarse
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX008' then null; end;

      raise notice 'OK 8: rechazo de pey permite reintento con referencia nueva';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 8, 'Rechazo de pey (not_created): la venta sigue pending y puede reintentar');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 8, 'Rechazo de pey (not_created): la venta sigue pending y puede reintentar');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 8, 'Rechazo de pey (not_created): la venta sigue pending y puede reintentar', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 9. Expiración: QR vencido sin pago -> venta expired
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; res jsonb; st text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-EXP-1', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;

      res := public.expire_stale_payments(sid);
      if (res->>'payments_expired')::int <> 1 or (res->>'sales_expired')::int <> 1 then
        raise exception 'FALLO 9a: conteo de expiración %', res;
      end if;
      select status into st from public.sales where id = sid;
      if st <> 'expired' then raise exception 'FALLO 9b: venta debe estar expired'; end if;

      begin
        perform public.reserve_payment(sid, 900);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX004' then null; end;
      raise notice 'OK 9: expiración de QR y venta';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 9, 'Expiración: QR vencido sin pago -> venta expired');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 9, 'Expiración: QR vencido sin pago -> venta expired');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 9, 'Expiración: QR vencido sin pago -> venta expired', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 10. Reserva con QR vencido: devuelve ok=false sin excepción y persiste la expiración
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; r jsonb; ps text; ss text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-EXP-2', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;

      r := public.reserve_payment(sid, 900);
      if (r->>'ok')::boolean is not false or r->>'code' <> 'SALE_EXPIRED' then raise exception 'FALLO 10a: %', r; end if;
      select status into ps from public.payments where id = pid;
      select status into ss from public.sales where id = sid;
      if ps <> 'expired' or ss <> 'expired' then raise exception 'FALLO 10b: la expiración debe persistir (%, %)', ps, ss; end if;
      raise notice 'OK 10: reserva sobre QR vencido persiste la expiración';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 10, 'Reserva con QR vencido: devuelve ok=false sin excepción y persiste la expiración');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 10, 'Reserva con QR vencido: devuelve ok=false sin excepción y persiste la expiración');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 10, 'Reserva con QR vencido: devuelve ok=false sin excepción y persiste la expiración', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 11. Webhook válido: applied, venta paid, referencia copiada
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; r jsonb; ss text; total bigint;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-PAY-1', 'qr', null);
      select total_cents into total from public.sales where id = sid;

      r := public.process_codi_webhook('TX-0001', 'codi.qr.payment_received', 'IDC-PAY-1', total, now(), '{"numRef":"1"}'::jsonb, true);
      if r->>'outcome' <> 'applied' then raise exception 'FALLO 11a: %', r; end if;
      if (r->>'was_late')::boolean then raise exception 'FALLO 11b: no es tardío'; end if;
      select status into ss from public.sales where id = sid;
      if ss <> 'paid' then raise exception 'FALLO 11c: venta debe estar paid'; end if;
      if (select payment_reference from public.sales where id = sid) is null then raise exception 'FALLO 11d: payment_reference'; end if;
      raise notice 'OK 11: webhook válido marca la venta como pagada';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 11, 'Webhook válido: applied, venta paid, referencia copiada');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 11, 'Webhook válido: applied, venta paid, referencia copiada');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 11, 'Webhook válido: applied, venta paid, referencia copiada', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 12. Webhook repetido -> duplicate, sin cambios
  -- ---------------------------------------------------------------------------
  begin
    declare r jsonb;
    begin
      r := public.process_codi_webhook('TX-0001', 'codi.qr.payment_received', 'IDC-PAY-1', 1800, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'duplicate' then raise exception 'FALLO 12: %', r; end if;
      raise notice 'OK 12: evento repetido es duplicate';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 12, 'Webhook repetido -> duplicate, sin cambios');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 12, 'Webhook repetido -> duplicate, sin cambios');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 12, 'Webhook repetido -> duplicate, sin cambios', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 13. Monto distinto -> mismatch, la venta sigue pending
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; r jsonb; ss text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-MIS-1', 'qr', null);

      r := public.process_codi_webhook('TX-MIS-1', 'codi.qr.payment_received', 'IDC-MIS-1', 1, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'mismatch' then raise exception 'FALLO 13a: %', r; end if;
      select status into ss from public.sales where id = sid;
      if ss <> 'pending' then raise exception 'FALLO 13b: venta debe seguir pending'; end if;
      raise notice 'OK 13: monto distinto no paga la venta';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 13, 'Monto distinto -> mismatch, la venta sigue pending');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 13, 'Monto distinto -> mismatch, la venta sigue pending');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 13, 'Monto distinto -> mismatch, la venta sigue pending', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 14. Pago tardío: venta expired + evento válido -> applied, was_late = true
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; total bigint; r jsonb; ss text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-LATE-1', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;
      perform public.expire_stale_payments(sid);
      select total_cents into total from public.sales where id = sid;

      r := public.process_codi_webhook('TX-LATE-1', 'codi.qr.payment_received', 'IDC-LATE-1', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'applied' or (r->>'was_late')::boolean is not true then raise exception 'FALLO 14a: %', r; end if;
      select status into ss from public.sales where id = sid;
      if ss <> 'paid' then raise exception 'FALLO 14b: pago tardío debe marcar paid'; end if;
      raise notice 'OK 14: pago tardío válido se aplica';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 14, 'Pago tardío: venta expired + evento válido -> applied, was_late = true');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 14, 'Pago tardío: venta expired + evento válido -> applied, was_late = true');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 14, 'Pago tardío: venta expired + evento válido -> applied, was_late = true', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 15. Pago adicional real (otro transactionId) -> extra_payment, venta sin cambios
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; total bigint; r jsonb; ss text; paid_at_before timestamptz;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-EXTRA-1', 'qr', null);
      select total_cents into total from public.sales where id = sid;
      perform public.process_codi_webhook('TX-EXTRA-A', 'codi.qr.payment_received', 'IDC-EXTRA-1', total, now(), '{}'::jsonb, true);
      select paid_at into paid_at_before from public.sales where id = sid;

      r := public.process_codi_webhook('TX-EXTRA-B', 'codi.qr.payment_received', 'IDC-EXTRA-1', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'extra_payment' then raise exception 'FALLO 15a: %', r; end if;
      if (select paid_at from public.sales where id = sid) is distinct from paid_at_before then
        raise exception 'FALLO 15b: un pago adicional no debe reabrir ni cambiar la venta';
      end if;
      raise notice 'OK 15: pago adicional se registra sin cambiar la venta';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 15, 'Pago adicional real (otro transactionId) -> extra_payment, venta sin cambios');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 15, 'Pago adicional real (otro transactionId) -> extra_payment, venta sin cambios');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 15, 'Pago adicional real (otro transactionId) -> extra_payment, venta sin cambios', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 16. Evento sin pago asociado -> unmatched; conciliación con evidencia lo aplica
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; total bigint; r jsonb; ss text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      select total_cents into total from public.sales where id = sid;

      -- El evento llega antes de que el QR quede registrado (intento creating)
      r := public.process_codi_webhook('TX-UNM-1', 'codi.qr.payment_received', 'IDC-UNM-1', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'unmatched' then raise exception 'FALLO 16a: %', r; end if;

      perform public.fail_payment(pid, 'unknown', 'TIMEOUT');
      r := public.resolve_uncertain_payment(pid, jsonb_build_object(
             'source', 'verified_webhook', 'provider_event_id', 'TX-UNM-1',
             'codi_qr_id', 'IDC-UNM-1', 'amount_cents', total,
             'num_ref', (select num_ref from public.payments where id = pid), 'sale_id', sid));
      if (r->>'reapplied')::int <> 1 then raise exception 'FALLO 16b: %', r; end if;
      select status into ss from public.sales where id = sid;
      if ss <> 'paid' then raise exception 'FALLO 16c: la conciliación debe aplicar el pago'; end if;
      raise notice 'OK 16: evento unmatched se aplica al conciliar con evidencia';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 16, 'Evento sin pago asociado -> unmatched; conciliación con evidencia lo aplica');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 16, 'Evento sin pago asociado -> unmatched; conciliación con evidencia lo aplica');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 16, 'Evento sin pago asociado -> unmatched; conciliación con evidencia lo aplica', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 17. Conciliación con evidencia incorrecta -> PX010, el pago no cambia
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; st text;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.fail_payment(pid, 'unknown', 'TIMEOUT');

      begin  -- monto distinto
        perform public.resolve_uncertain_payment(pid, jsonb_build_object(
          'source', 'provider_lookup', 'lookup_verified', 'true', 'codi_qr_id', 'IDC-BAD-1',
          'qr_string', 'qr', 'amount_cents', 1, 'num_ref', (select num_ref from public.payments where id = pid),
          'sale_id', sid));
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX010' then null; end;

      begin  -- lookup no verificado
        perform public.resolve_uncertain_payment(pid, jsonb_build_object(
          'source', 'provider_lookup', 'lookup_verified', 'false', 'codi_qr_id', 'IDC-BAD-1',
          'qr_string', 'qr', 'amount_cents', (select amount_cents from public.payments where id = pid),
          'num_ref', (select num_ref from public.payments where id = pid), 'sale_id', sid));
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX010' then null; end;

      select status into st from public.payments where id = pid;
      if st <> 'creating' then raise exception 'FALLO 17: el pago no debe cambiar'; end if;
      raise notice 'OK 17: conciliación sin evidencia válida no cambia el pago';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 17, 'Conciliación con evidencia incorrecta -> PX010, el pago no cambia');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 17, 'Conciliación con evidencia incorrecta -> PX010, el pago no cambia');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 17, 'Conciliación con evidencia incorrecta -> PX010, el pago no cambia', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 18. Firma no verificada -> PX007 y nada se registra
  -- ---------------------------------------------------------------------------
  begin
    declare n_before integer; n_after integer;
    begin
      select count(*) into n_before from public.payment_events;
      begin
        perform public.process_codi_webhook('TX-SIG-1', 'codi.qr.payment_received', 'IDC-X', 100, now(), '{}'::jsonb, false);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX007' then null; end;
      select count(*) into n_after from public.payment_events;
      if n_after <> n_before then raise exception 'FALLO 18: no debe registrarse un evento sin firma'; end if;
      raise notice 'OK 18: firma no verificada no se registra';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 18, 'Firma no verificada -> PX007 y nada se registra');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 18, 'Firma no verificada -> PX007 y nada se registra');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 18, 'Firma no verificada -> PX007 y nada se registra', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 19. Restricciones CHECK y de consistencia
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid;
    begin
      begin  -- venta pagada sin paid_at
        update public.sales set status = 'paid', paid_at = null where true;
        raise exception 'NO_FALLO';
      exception when check_violation then null; end;

      begin  -- total 0
        insert into public.sales (total_cents) values (0);
        raise exception 'NO_FALLO';
      exception when check_violation then null; end;

      begin  -- cantidad 100 en sale_items
        sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
        insert into public.sale_items (sale_id, product_id, product_name, quantity, unit_price_cents, subtotal_cents)
        values (sid, a, 'x', 100, 1800, 180000);
        raise exception 'NO_FALLO';
      exception when check_violation then null; end;

      begin  -- subtotal inconsistente
        insert into public.sale_items (sale_id, product_id, product_name, quantity, unit_price_cents, subtotal_cents)
        values (sid, (select v from pg_temp.t_ids where k = 'B'), 'x', 1, 2500, 1);
        raise exception 'NO_FALLO';
      exception when check_violation then null; end;

      begin  -- expiration_seconds menor a 360
        insert into public.payments (sale_id, reference, num_ref, status, amount_cents, expiration_seconds, requested_at)
        values (sid, 'PAY-000001-9', '1', 'creating', 100, 0, now());
        raise exception 'NO_FALLO';
      exception when check_violation then null; end;

      begin  -- QR activo sin expires_at
        insert into public.payments (sale_id, reference, num_ref, status, amount_cents, expiration_seconds, requested_at, codi_qr_id)
        values (sid, 'PAY-000001-8', '1', 'active', 100, 900, now(), 'IDC-NOEXP');
        raise exception 'NO_FALLO';
      exception when check_violation then null; end;

      raise notice 'OK 19: restricciones CHECK';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 19, 'Restricciones CHECK y de consistencia');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 19, 'Restricciones CHECK y de consistencia');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 19, 'Restricciones CHECK y de consistencia', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 20. Inmutabilidad de importes y prohibición de borrado
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      begin
        update public.sales set total_cents = 1 where id = sid;
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX013' then null; end;

      begin
        delete from public.sales where id = sid;
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX014' then null; end;
      raise notice 'OK 20: importes inmutables y sin borrado';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 20, 'Inmutabilidad de importes y prohibición de borrado');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 20, 'Inmutabilidad de importes y prohibición de borrado');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 20, 'Inmutabilidad de importes y prohibición de borrado', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 21. Permisos: un usuario autenticado no puede llamar a las funciones
  -- ---------------------------------------------------------------------------
  begin
    begin
      if exists (select 1 from pg_roles where rolname = 'authenticated') then
        set local role authenticated;
        begin
          perform public.create_sale(null, '[]'::jsonb, 100000);
          raise exception 'NO_FALLO';
        exception when insufficient_privilege then null; end;
        reset role;
        raise notice 'OK 21: authenticated no puede ejecutar create_sale';
      else
        raise notice 'OMITIDO 21: el rol authenticated no existe en esta base (solo aplica en Supabase)';
      end if;
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 21, 'Permisos: un usuario autenticado no puede llamar a las funciones');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 21, 'Permisos: un usuario autenticado no puede llamar a las funciones');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 21, 'Permisos: un usuario autenticado no puede llamar a las funciones', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 22. Límite de total obligatorio y aplicado en la creación transaccional (MAX_SALE_TOTAL_CENTS = 100000)
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A');
    begin
      begin  -- sin límite: el backend no puede omitirlo
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), null);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;

      begin  -- 99 x 1800 = 178200 > 100000
        perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 99)), 100000);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX012' then null; end;

      -- exactamente en el límite se permite: 100000 / 1800 no es entero; 50 x 1800 = 90000 <= 100000
      perform public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 50)), 100000);

      -- ninguna de las ventas rechazadas dejó filas
      if exists (select 1 from public.sales where total_cents > 100000) then
        raise exception 'FALLO 22: una venta sobre el límite quedó guardada';
      end if;
      raise notice 'OK 22: límite de total obligatorio y aplicado en la transacción';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 22, 'Límite de total obligatorio y aplicado en la creación transaccional (MAX_SALE_TOTAL_CENTS = 100000)');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 22, 'Límite de total obligatorio y aplicado en la creación transaccional (MAX_SALE_TOTAL_CENTS = 100000)');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 22, 'Límite de total obligatorio y aplicado en la creación transaccional (MAX_SALE_TOTAL_CENTS = 100000)', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 23. finish_payment con codi_qr_id duplicado: marca conciliación y NO permite otro QR
  -- ---------------------------------------------------------------------------
  begin
    declare
      a uuid := (select v from pg_temp.t_ids where k = 'A');
      s1 uuid; s2 uuid; p1 uuid; p2 uuid; r jsonb; n_before integer; n_after integer;
    begin
      s1 := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      s2 := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      p1 := (public.reserve_payment(s1, 900)->>'payment_id')::uuid;
      p2 := (public.reserve_payment(s2, 900)->>'payment_id')::uuid;
      perform public.finish_payment(p1, 'IDC-DUP-1', 'qr1', null);

      r := public.finish_payment(p2, 'IDC-DUP-1', 'qr2', null);   -- mismo codi_qr_id
      if (r->>'ok')::boolean is not false or r->>'code' <> 'QR_ID_CONFLICT' then
        raise exception 'FALLO 23a: %', r;
      end if;
      if not (select needs_reconciliation from public.payments where id = p2) then
        raise exception 'FALLO 23b: la marca de conciliación debe persistir';
      end if;
      if (select status from public.payments where id = p2) <> 'creating'
         or (select codi_qr_id from public.payments where id = p2) is not null then
        raise exception 'FALLO 23c: el pago no debe activarse ni guardar el QR duplicado';
      end if;

      select count(*) into n_before from public.payments where sale_id = s2;
      begin
        perform public.reserve_payment(s2, 900);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX006' then null; end;
      select count(*) into n_after from public.payments where sale_id = s2;
      if n_after <> n_before then raise exception 'FALLO 23d: no debe crearse otro intento'; end if;

      -- El QR del primer pago sigue intacto
      if (select status from public.payments where id = p1) <> 'active' then
        raise exception 'FALLO 23e: el primer pago debe seguir activo';
      end if;
      raise notice 'OK 23: unicidad violada en finish_payment exige conciliación y bloquea otro QR';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 23, 'finish_payment con codi_qr_id duplicado: marca conciliación y NO permite otro QR');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 23, 'finish_payment con codi_qr_id duplicado: marca conciliación y NO permite otro QR');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 23, 'finish_payment con codi_qr_id duplicado: marca conciliación y NO permite otro QR', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 24. Evento que llega ANTES de que finish_payment registre el QR: se reevalúa al activarlo
  -- ---------------------------------------------------------------------------
  begin
    declare a uuid := (select v from pg_temp.t_ids where k = 'A'); sid uuid; pid uuid; total bigint; r jsonb; f jsonb;
    begin
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      select total_cents into total from public.sales where id = sid;

      r := public.process_codi_webhook('TX-EARLY-1', 'codi.qr.payment_received', 'IDC-EARLY-1', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'unmatched' then raise exception 'FALLO 24a: %', r; end if;

      f := public.finish_payment(pid, 'IDC-EARLY-1', 'qr', null);
      if (f->>'reapplied')::int <> 1 or f->>'sale_status' <> 'paid' or f->>'status' <> 'paid' then
        raise exception 'FALLO 24b: %', f;
      end if;
      raise notice 'OK 24: evento temprano se aplica al registrar el QR';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 24, 'Evento que llega ANTES de que finish_payment registre el QR: se reevalúa al activarlo');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 24, 'Evento que llega ANTES de que finish_payment registre el QR: se reevalúa al activarlo');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 24, 'Evento que llega ANTES de que finish_payment registre el QR: se reevalúa al activarlo', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 25. Eventos tardíos y ventas vencidas
  -- ---------------------------------------------------------------------------
  begin
    declare
      a uuid := (select v from pg_temp.t_ids where k = 'A');
      sid uuid; pid uuid; total bigint; r jsonb; ss text; w boolean;
    begin
      -- (a) QR vencido por tiempo, el job no corrió, el pago fue ANTES del vencimiento: aplica, no tardío
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-L-A', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;
      select total_cents into total from public.sales where id = sid;
      r := public.process_codi_webhook('TX-L-A', 'codi.qr.payment_received', 'IDC-L-A', total, now() - interval '2 minutes', '{}'::jsonb, true);
      if r->>'outcome' <> 'applied' or (r->>'was_late')::boolean then raise exception 'FALLO 25a: %', r; end if;

      -- (b) el pago ocurrió DESPUÉS del vencimiento, venta aún pending: aplica y se marca tardío
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-L-B', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;
      select total_cents into total from public.sales where id = sid;
      r := public.process_codi_webhook('TX-L-B', 'codi.qr.payment_received', 'IDC-L-B', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'applied' or (r->>'was_late')::boolean is not true then raise exception 'FALLO 25b: %', r; end if;

      -- (c) venta vencida y monto incorrecto: mismatch, la venta sigue vencida, el evento queda enlazado para revisión
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-L-C', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;
      perform public.expire_stale_payments(sid);
      r := public.process_codi_webhook('TX-L-C', 'codi.qr.payment_received', 'IDC-L-C', 1, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'mismatch' then raise exception 'FALLO 25c1: %', r; end if;
      select status into ss from public.sales where id = sid;
      if ss <> 'expired' then raise exception 'FALLO 25c2: la venta debe seguir vencida'; end if;
      if (select sale_id from public.payment_events where provider_event_id = 'TX-L-C') is distinct from sid then
        raise exception 'FALLO 25c3: el evento debe quedar enlazado a la venta para revisión';
      end if;

      -- (d) pago tardío aplicado y luego otro pago real con transactionId distinto: extra_payment
      sid := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', a, 'quantity', 1)), 100000)->>'sale_id')::uuid;
      pid := (public.reserve_payment(sid, 900)->>'payment_id')::uuid;
      perform public.finish_payment(pid, 'IDC-L-D', 'qr', null);
      update public.payments set expires_at = now() - interval '1 minute' where id = pid;
      perform public.expire_stale_payments(sid);
      select total_cents into total from public.sales where id = sid;
      r := public.process_codi_webhook('TX-L-D1', 'codi.qr.payment_received', 'IDC-L-D', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'applied' or (r->>'was_late')::boolean is not true then raise exception 'FALLO 25d1: %', r; end if;
      r := public.process_codi_webhook('TX-L-D2', 'codi.qr.payment_received', 'IDC-L-D', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'extra_payment' then raise exception 'FALLO 25d2: %', r; end if;
      -- el mismo transactionId repetido sigue siendo duplicate, no extra_payment
      r := public.process_codi_webhook('TX-L-D2', 'codi.qr.payment_received', 'IDC-L-D', total, now(), '{}'::jsonb, true);
      if r->>'outcome' <> 'duplicate' then raise exception 'FALLO 25d3: %', r; end if;

      raise notice 'OK 25: eventos tardíos, ventas vencidas, extra_payment y duplicate';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 25, 'Eventos tardíos y ventas vencidas');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 25, 'Eventos tardíos y ventas vencidas');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 25, 'Eventos tardíos y ventas vencidas', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 26. Eventos de otro tipo y datos incompletos
  -- ---------------------------------------------------------------------------
  begin
    declare r jsonb;
    begin
      r := public.process_codi_webhook('TX-OTHER-1', 'bank.account.updated', null, null, null, '{}'::jsonb, true);
      if r->>'outcome' <> 'ignored' then raise exception 'FALLO 26a: %', r; end if;
      begin  -- evento de pago sin monto
        perform public.process_codi_webhook('TX-BAD-1', 'codi.qr.payment_received', 'IDC-X', null, now(), '{}'::jsonb, true);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;
      begin  -- monto 0
        perform public.process_codi_webhook('TX-BAD-2', 'codi.qr.payment_received', 'IDC-X', 0, now(), '{}'::jsonb, true);
        raise exception 'NO_FALLO';
      exception when sqlstate 'PX011' then null; end;
      if exists (select 1 from public.payment_events where provider_event_id in ('TX-BAD-1', 'TX-BAD-2')) then
        raise exception 'FALLO 26b: un evento inválido no debe registrarse';
      end if;
      raise notice 'OK 26: eventos ignorados y datos incompletos';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 26, 'Eventos de otro tipo y datos incompletos');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 26, 'Eventos de otro tipo y datos incompletos');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 26, 'Eventos de otro tipo y datos incompletos', zz_state, zz_msg);
  end;

  -- ---------------------------------------------------------------------------
  -- 27. Privilegios: ni PUBLIC, ni anon, ni authenticated ejecutan las funciones; solo service_role las expuestas
  -- ---------------------------------------------------------------------------
  begin
    declare
      exposed  text[] := array[
        'public.create_sale(jsonb,jsonb,bigint)', 'public.reserve_payment(uuid,integer)',
        'public.finish_payment(uuid,text,text,text)', 'public.fail_payment(uuid,text,text)',
        'public.mark_stale_creating_payments(interval)', 'public.expire_stale_payments(uuid)',
        'public.process_codi_webhook(text,text,text,bigint,timestamptz,jsonb,boolean)',
        'public.resolve_uncertain_payment(uuid,jsonb)'];
      internal text[] := array[
        'public.apply_codi_event(text)', 'public.reapply_unmatched_events(text)', 'public.set_updated_at()',
        'public.forbid_sales_money_change()', 'public.forbid_payment_money_change()', 'public.forbid_delete()'];
      f text; oid_ regprocedure; rl text; t text; priv text;
    begin
      foreach f in array exposed || internal loop
        oid_ := to_regprocedure(f);
        if oid_ is null then raise exception 'FALLO 27: no existe la función %', f; end if;
        -- PUBLIC (grantee 0) no debe tener EXECUTE
        if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    where p.oid = oid_ and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
          raise exception 'FALLO 27: PUBLIC puede ejecutar %', f;
        end if;
        foreach rl in array array['anon', 'authenticated'] loop
          if has_function_privilege(rl, oid_, 'EXECUTE') then
            raise exception 'FALLO 27: % puede ejecutar %', rl, f;
          end if;
        end loop;
      end loop;

      foreach f in array exposed loop
        if not has_function_privilege('service_role', to_regprocedure(f), 'EXECUTE') then
          raise exception 'FALLO 27: service_role debe poder ejecutar %', f;
        end if;
      end loop;
      foreach f in array internal loop
        if has_function_privilege('service_role', to_regprocedure(f), 'EXECUTE') then
          raise exception 'FALLO 27: service_role no debe ejecutar la función interna %', f;
        end if;
      end loop;

      -- Tablas de ventas y pagos: sin acceso para anon ni authenticated
      foreach t in array array['public.sales', 'public.sale_items', 'public.payments', 'public.payment_events'] loop
        foreach rl in array array['anon', 'authenticated'] loop
          foreach priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
            if has_table_privilege(rl, t, priv) then
              raise exception 'FALLO 27: % tiene % sobre %', rl, priv, t;
            end if;
          end loop;
        end loop;
        if not (select relrowsecurity from pg_class where oid = t::regclass) then
          raise exception 'FALLO 27: RLS desactivado en %', t;
        end if;
        -- PUBLIC (grantee 0) no debe figurar en el ACL de la tabla
        if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                    where c.oid = t::regclass and a.grantee = 0) then
          raise exception 'FALLO 27: PUBLIC tiene privilegios sobre %', t;
        end if;
        -- service_role: sin TRUNCATE/REFERENCES/TRIGGER (ni MAINTAIN en PG17+)
        foreach priv in array array['TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
          if has_table_privilege('service_role', t, priv) then
            raise exception 'FALLO 27: service_role tiene % sobre %', priv, t;
          end if;
        end loop;
        if current_setting('server_version_num')::int >= 170000 and has_table_privilege('service_role', t, 'MAINTAIN') then
          raise exception 'FALLO 27: service_role tiene MAINTAIN sobre %', t;
        end if;
        -- anon/authenticated sin MAINTAIN (PG17+)
        if current_setting('server_version_num')::int >= 170000 then
          foreach rl in array array['anon', 'authenticated'] loop
            if has_table_privilege(rl, t, 'MAINTAIN') then
              raise exception 'FALLO 27: % tiene MAINTAIN sobre %', rl, t;
            end if;
          end loop;
        end if;
        -- service_role conserva lectura/escritura
        foreach priv in array array['SELECT', 'INSERT', 'UPDATE'] loop
          if not has_table_privilege('service_role', t, priv) then
            raise exception 'FALLO 27: service_role necesita % sobre %', priv, t;
          end if;
        end loop;
      end loop;
      raise notice 'OK 27: funciones y tablas sin acceso para PUBLIC, anon y authenticated';
    end;
    zz_ok := zz_ok + 1;
    zz_lines := zz_lines || format(E'\n  OK     %s. %s', 27, 'Privilegios: ni PUBLIC, ni anon, ni authenticated ejecutan las funciones; solo service_role las expuestas');
  exception when others then
    get stacked diagnostics zz_msg = message_text;
    zz_state := sqlstate;
    zz_fail := zz_fail + 1;
    zz_lines := zz_lines || format(E'\n  FALLA  %s. %s', 27, 'Privilegios: ni PUBLIC, ni anon, ni authenticated ejecutan las funciones; solo service_role las expuestas');
    zz_failed := zz_failed || format(E'\n  FALLA %s. %s\n         [%s] %s', 27, 'Privilegios: ni PUBLIC, ni anon, ni authenticated ejecutan las funciones; solo service_role las expuestas', zz_state, zz_msg);
  end;

  -- Informe final. La excepción es intencional: revierte TODO lo anterior.
  if zz_ok + zz_fail <> zz_total then
    raise exception 'no se puede ejecutar: se esperaban % pruebas y se ejecutaron %', zz_total, zz_ok + zz_fail;
  end if;
  if zz_fail = 0 then
    raise exception using errcode = 'PX900',
      message = format(E'RESULTADO PX900: %s de %s pruebas OK. (Error intencional: revierte los datos de prueba.)%s', zz_ok, zz_total, zz_lines);
  else
    raise exception using errcode = 'PX901',
      message = format(E'RESULTADO PX901: %s pruebas FALLARON de %s (%s OK). (Error intencional: revierte los datos de prueba.)%s\n\nDetalle de fallas:%s', zz_fail, zz_total, zz_ok, zz_lines, zz_failed);
  end if;
end
$pruebas$;
