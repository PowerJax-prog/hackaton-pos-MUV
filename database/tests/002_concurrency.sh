#!/usr/bin/env bash
# =============================================================================
# 002_concurrency.sh  —  Pruebas de concurrencia C2..C7 (dos sesiones psql reales)
# =============================================================================
# SOLO para una base de datos de PRUEBA con 001 y 002 aplicadas. Hace COMMIT de datos de prueba.
# NUNCA ejecutar contra el proyecto real de Supabase.
#
# Uso (conexión por variables estándar de PostgreSQL):
#   CONFIRM_TEST_DB=yes PGHOST=localhost PGPORT=55432 PGUSER=postgres PGDATABASE=pos_test \
#     bash database/tests/002_concurrency.sh
# Variable opcional: PSQL_BIN="/ruta/a/psql" (por defecto: psql en el PATH).
#
# Cada escenario abre la sesión A (retiene bloqueos ~3 s dentro de una transacción) y, 1 s después,
# la sesión B. Se imprime lo que devolvió cada una y cuánto esperó B.
# =============================================================================
set -u
PSQL="${PSQL_BIN:-psql}"

if [ "${CONFIRM_TEST_DB:-}" != "yes" ]; then
  echo "Detenido: define CONFIRM_TEST_DB=yes para confirmar que la base ES de pruebas." >&2
  exit 2
fi
case "${PGDATABASE:-}" in
  *test*|*prueba*|*scratch*) ;;
  *) echo "Detenido: PGDATABASE ('${PGDATABASE:-}') debe contener 'test', 'prueba' o 'scratch'." >&2; exit 2 ;;
esac

TMP="$(mktemp -d)"; cd "$TMP" || exit 1
Q() { "$PSQL" -X -q -t -A "$@" | tr -d '\r'; }

Q -c "insert into public.products (barcode,name,price_cents) values ('CONC-P','Concurrencia',1000) on conflict do nothing;"
Q -c "update public.products set price_cents = 1000 where barcode='CONC-P';"
PID=$(Q -c "select id from public.products where barcode='CONC-P';")
SUF=$(date +%s)   # sufijo para no repetir ids entre ejecuciones

new_sale()    { Q -c "select public.create_sale(null, jsonb_build_array(jsonb_build_object('productId','$PID','quantity',1)), 100000)->>'sale_id';"; }
total_of()    { Q -c "select total_cents from public.sales where id='$1';"; }
reserve()     { Q -c "select public.reserve_payment('$1', 900)->>'payment_id';"; }
activate()    { Q -c "select public.finish_payment('$1','$2','qr',null)->>'ok';" >/dev/null; }
past_expiry() { Q -c "update public.payments set expires_at = now() - interval '1 minute' where id='$1';" >/dev/null; }
sale_status() { Q -c "select status from public.sales where id='$1';"; }
unknown()     { Q -c "select public.fail_payment('$1','unknown','TIMEOUT');" >/dev/null; }
numref()      { Q -c "select num_ref from public.payments where id='$1';"; }

race() {
  local n="$1"
  "$PSQL" -X -t -A -f "${n}_A.sql" > "${n}_A.out" 2>&1 &
  local apid=$!
  sleep 1
  "$PSQL" -X -t -A -f "${n}_B.sql" > "${n}_B.out" 2>&1
  wait "$apid"
  echo "== $n =="
  echo "  A: $(grep -v '^$' "${n}_A.out" | grep -vE '^(BEGIN|COMMIT|ROLLBACK|UPDATE [0-9]+)$' | sed 's/psql:[^ ]*: //' | tr '\n' ' ')"
  echo "  B: $(grep -v '^$' "${n}_B.out" | sed 's/psql:[^ ]*: //' | tr '\n' ' ')"
}
BWAIT="select round(extract(epoch from clock_timestamp() - :'t0'::timestamptz)::numeric,1) as b_espero_segundos;"
W="'codi.qr.payment_received'"

# C2: cambio de precio durante create_sale (commit y rollback)
printf "begin;\nupdate public.products set price_cents = 2000 where id = '%s';\nselect pg_sleep(3);\ncommit;\n" "$PID" > C2a_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'precio_usado=' || (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId','%s','quantity',1)), 100000)->'items'->0->>'unit_price_cents');\n%s\n" "$PID" "$BWAIT" > C2a_B.sql
race C2a; echo "  esperado: B espera >=2 s y usa 2000"
printf "begin;\nupdate public.products set price_cents = 3000 where id = '%s';\nselect pg_sleep(3);\nrollback;\n" "$PID" > C2b_A.sql
cp C2a_B.sql C2b_B.sql
race C2b; echo "  esperado: B espera >=2 s y usa 2000 (el 3000 se revirtió)"

# C3: webhook duplicado simultáneo
S=$(new_sale); P=$(reserve "$S"); activate "$P" "IDC-C3-$SUF"; T=$(total_of "$S")
printf "begin;\nselect 'A=' || (public.process_codi_webhook('TX-C3-%s',%s,'IDC-C3-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\nselect pg_sleep(3);\ncommit;\n" "$SUF" "$W" "$SUF" "$T" > C3_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.process_codi_webhook('TX-C3-%s',%s,'IDC-C3-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\n%s\n" "$SUF" "$W" "$SUF" "$T" "$BWAIT" > C3_B.sql
race C3; echo "  esperado: A=applied, B=duplicate; eventos=1; venta paid"
echo "  eventos: $(Q -c "select count(*) from public.payment_events where provider_event_id='TX-C3-$SUF';")  venta: $(sale_status "$S")"

# C4a: webhook (A) vs expiración (B)
S=$(new_sale); P=$(reserve "$S"); activate "$P" "IDC-C4A-$SUF"; past_expiry "$P"; T=$(total_of "$S")
printf "begin;\nselect 'A=' || (public.process_codi_webhook('TX-C4A-%s',%s,'IDC-C4A-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\nselect pg_sleep(3);\ncommit;\n" "$SUF" "$W" "$SUF" "$T" > C4a_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.expire_stale_payments('%s'))::text;\n%s\n" "$S" "$BWAIT" > C4a_B.sql
race C4a; echo "  esperado: A=applied; B no expira nada (0/0); venta paid"
echo "  venta: $(sale_status "$S")  was_late: $(Q -c "select was_late from public.payment_events where provider_event_id='TX-C4A-$SUF';")"

# C4b: expiración (A) vs webhook (B)
S=$(new_sale); P=$(reserve "$S"); activate "$P" "IDC-C4B-$SUF"; past_expiry "$P"; T=$(total_of "$S")
printf "begin;\nselect 'A=' || (public.expire_stale_payments('%s'))::text;\nselect pg_sleep(3);\ncommit;\n" "$S" > C4b_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.process_codi_webhook('TX-C4B-%s',%s,'IDC-C4B-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\n%s\n" "$SUF" "$W" "$SUF" "$T" "$BWAIT" > C4b_B.sql
race C4b; echo "  esperado: A expira pago y venta; B espera y aplica el pago tardío; venta paid; was_late=t"
echo "  venta: $(sale_status "$S")  was_late: $(Q -c "select was_late from public.payment_events where provider_event_id='TX-C4B-$SUF';")"

# C5: dos conciliaciones con la misma evidencia
S=$(new_sale); P=$(reserve "$S"); unknown "$P"; T=$(total_of "$S"); NR=$(numref "$P")
Q -c "select public.process_codi_webhook('TX-C5-$SUF',$W,'IDC-C5-$SUF',$T,now(),'{}'::jsonb,true)->>'outcome';" >/dev/null
EV="jsonb_build_object('source','verified_webhook','provider_event_id','TX-C5-$SUF','codi_qr_id','IDC-C5-$SUF','amount_cents',$T,'num_ref','$NR','sale_id','$S')"
printf "begin;\nselect 'A=' || (public.resolve_uncertain_payment('%s', %s))::text;\nselect pg_sleep(3);\ncommit;\n" "$P" "$EV" > C5_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.resolve_uncertain_payment('%s', %s))::text;\n%s\n" "$P" "$EV" "$BWAIT" > C5_B.sql
race C5; echo "  esperado: A resolved/reapplied=1; B PAYMENT_STATE_CONFLICT; venta paid una vez"
echo "  venta: $(sale_status "$S")  applied: $(Q -c "select count(*) from public.payment_events where codi_qr_id='IDC-C5-$SUF' and outcome='applied';")"

# C6a: conciliación (A) vs webhook (B)
S=$(new_sale); P=$(reserve "$S"); unknown "$P"; T=$(total_of "$S"); NR=$(numref "$P")
EVL="jsonb_build_object('source','provider_lookup','lookup_verified','true','codi_qr_id','IDC-C6A-$SUF','qr_string','qr','amount_cents',$T,'num_ref','$NR','sale_id','$S')"
printf "begin;\nselect 'A=' || (public.resolve_uncertain_payment('%s', %s))::text;\nselect pg_sleep(3);\ncommit;\n" "$P" "$EVL" > C6a_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.process_codi_webhook('TX-C6A-%s',%s,'IDC-C6A-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\n%s\n" "$SUF" "$W" "$SUF" "$T" "$BWAIT" > C6a_B.sql
race C6a; echo "  esperado: B espera a A y devuelve applied (no queda unmatched); venta paid"
echo "  venta: $(sale_status "$S")"

# C6b: webhook (A) vs conciliación (B)
S=$(new_sale); P=$(reserve "$S"); unknown "$P"; T=$(total_of "$S"); NR=$(numref "$P")
EVL="jsonb_build_object('source','provider_lookup','lookup_verified','true','codi_qr_id','IDC-C6B-$SUF','qr_string','qr','amount_cents',$T,'num_ref','$NR','sale_id','$S')"
printf "begin;\nselect 'A=' || (public.process_codi_webhook('TX-C6B-%s',%s,'IDC-C6B-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\nselect pg_sleep(3);\ncommit;\n" "$SUF" "$W" "$SUF" "$T" > C6b_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.resolve_uncertain_payment('%s', %s))::text;\n%s\n" "$P" "$EVL" "$BWAIT" > C6b_B.sql
race C6b; echo "  esperado: A=unmatched; B espera y reevalúa (reapplied=1); venta paid"
echo "  venta: $(sale_status "$S")"

# C7a: finish_payment (A) vs webhook (B)
S=$(new_sale); P=$(reserve "$S"); T=$(total_of "$S")
printf "begin;\nselect 'A=ok:' || (public.finish_payment('%s','IDC-C7A-%s','qr',null)->>'ok');\nselect pg_sleep(3);\ncommit;\n" "$P" "$SUF" > C7a_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=' || (public.process_codi_webhook('TX-C7A-%s',%s,'IDC-C7A-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\n%s\n" "$SUF" "$W" "$SUF" "$T" "$BWAIT" > C7a_B.sql
race C7a; echo "  esperado: B espera a A y devuelve applied; venta paid"
echo "  venta: $(sale_status "$S")"

# C7b: webhook (A) vs finish_payment (B)
S=$(new_sale); P=$(reserve "$S"); T=$(total_of "$S")
printf "begin;\nselect 'A=' || (public.process_codi_webhook('TX-C7B-%s',%s,'IDC-C7B-%s',%s,now(),'{}'::jsonb,true)->>'outcome');\nselect pg_sleep(3);\ncommit;\n" "$SUF" "$W" "$SUF" "$T" > C7b_A.sql
printf "select clock_timestamp() as t0 \\\\gset\nselect 'B=sale_status:' || (public.finish_payment('%s','IDC-C7B-%s','qr',null)->>'sale_status');\n%s\n" "$P" "$SUF" "$BWAIT" > C7b_B.sql
race C7b; echo "  esperado: A=unmatched; B espera, registra el QR y reevalúa; sale_status:paid"
echo "  venta: $(sale_status "$S")"

echo
echo "Archivos de trabajo en: $TMP"
