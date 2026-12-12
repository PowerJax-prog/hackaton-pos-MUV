#!/usr/bin/env bash
# =============================================================================
# 002_stress.sh  —  Prueba de estrés de bloqueos con pgbench (busca deadlocks)
# =============================================================================
# SOLO para una base de datos de PRUEBA con 001 y 002 aplicadas. Hace COMMIT de datos de prueba.
# NUNCA ejecutar contra el proyecto real de Supabase.
#
# Uso:
#   CONFIRM_TEST_DB=yes PGHOST=localhost PGPORT=55432 PGUSER=postgres PGDATABASE=pos_test \
#     bash database/tests/002_stress.sh
# Variables opcionales: PSQL_BIN, PGBENCH_BIN (por defecto: psql y pgbench del PATH), CLIENTS (16), TX (150).
#
# 16 clientes disparan, sobre 20 ventas compartidas, webhooks repetidos (mismos y distintos
# transactionId), expiración global y expiración por venta. Al final se comprueban invariantes.
# Para ver deadlocks, revisar el log del servidor (buscar "deadlock detected").
# =============================================================================
set -u
PSQL="${PSQL_BIN:-psql}"; PGBENCH="${PGBENCH_BIN:-pgbench}"
CLIENTS="${CLIENTS:-16}"; TX="${TX:-150}"

if [ "${CONFIRM_TEST_DB:-}" != "yes" ]; then
  echo "Detenido: define CONFIRM_TEST_DB=yes para confirmar que la base ES de pruebas." >&2; exit 2
fi
case "${PGDATABASE:-}" in
  *test*|*prueba*|*scratch*) ;;
  *) echo "Detenido: PGDATABASE ('${PGDATABASE:-}') debe contener 'test', 'prueba' o 'scratch'." >&2; exit 2 ;;
esac

TMP="$(mktemp -d)"; cd "$TMP" || exit 1
Q() { "$PSQL" -X -q -t -A "$@" | tr -d '\r'; }
SUF=$(date +%s)

Q -c "insert into public.products (barcode,name,price_cents) values ('CONC-P','Concurrencia',1000) on conflict do nothing;"
Q -c "update public.products set price_cents = 1000 where barcode='CONC-P';"

cat > setup.sql <<EOF
do \$\$
declare pid uuid := (select id from public.products where barcode='CONC-P'); s uuid; p uuid; k int;
begin
  for k in 1..20 loop
    s := (public.create_sale(null, jsonb_build_array(jsonb_build_object('productId', pid, 'quantity', 1)), 100000)->>'sale_id')::uuid;
    p := (public.reserve_payment(s, 900)->>'payment_id')::uuid;
    perform public.finish_payment(p, 'IDC-H$SUF-' || k, 'qr', null);
    if k % 2 = 0 then update public.payments set expires_at = now() - interval '1 minute' where id = p; end if;
  end loop;
end \$\$;
EOF
"$PSQL" -X -q -v ON_ERROR_STOP=1 -f setup.sql || exit 1

cat > hot.sql <<EOF
\set k random(1,20)
\set t random(1,3)
select public.process_codi_webhook('TX-H$SUF-' || :k || '-' || :t, 'codi.qr.payment_received', 'IDC-H$SUF-' || :k, (select p.amount_cents from public.payments p where p.codi_qr_id = 'IDC-H$SUF-' || :k), now(), '{}'::jsonb, true);
select public.expire_stale_payments();
select public.expire_stale_payments((select p.sale_id from public.payments p where p.codi_qr_id = 'IDC-H$SUF-' || :k));
EOF

"$PGBENCH" -n -c "$CLIENTS" -j 4 -t "$TX" -f hot.sql 2>&1 | grep -E "clients|actually processed|failed|tps|latency average|ERROR|deadlock"

echo "== invariantes =="
echo "ventas calientes pagadas (esperado 20): $(Q -c "select count(distinct s.id) from public.sales s join public.payments p on p.sale_id=s.id where p.codi_qr_id like 'IDC-H$SUF-%' and s.status='paid';")"
echo "QR con más de un evento 'applied' (esperado 0): $(Q -c "select count(*) from (select codi_qr_id from public.payment_events where codi_qr_id like 'IDC-H$SUF-%' and outcome='applied' group by 1 having count(*)>1) x;")"
echo "eventos por resultado (esperado applied=20 y el resto extra_payment): $(Q -c "select outcome||'='||count(*) from public.payment_events where codi_qr_id like 'IDC-H$SUF-%' group by outcome order by 1;" | tr '\n' ' ')"
echo "eventos unmatched sin resolver (esperado 0): $(Q -c "select count(*) from public.payment_events where codi_qr_id like 'IDC-H$SUF-%' and outcome='unmatched';")"
echo "pagos paid con venta no paid (esperado 0): $(Q -c "select count(*) from public.payments p join public.sales s on s.id=p.sale_id where p.status='paid' and s.status<>'paid';")"
echo "Archivos de trabajo en: $TMP"
