# Runbook: migración 002 (ventas y pagos)

Responsable: Ulisses. Revisión requerida: Martín (Supabase, productos) y el equipo.
Estado: **borrador validado en PostgreSQL 18 local. NO ejecutada en Supabase.**
Archivo: `database/002_sales_payments.sql` (no modifica la migración 001 ni los permisos de `products`).

> No ejecutar nada de este documento en el proyecto real de Supabase sin la aprobación del equipo.
> Los scripts de pruebas hacen `COMMIT` de datos de prueba y **nunca** deben apuntar al proyecto real.

---

## 1. Qué cambia

| Objeto | Cambio |
|---|---|
| `sales` | `status` admite `expired`. Nuevas columnas `expired_at`, `currency`, `updated_at`. `total_cents` entre 1 y 2^53−1. Validaciones de cliente (nombre ≤100, email ≤254, teléfono 10 dígitos). `folio` limitado a 9 999 999. |
| `sale_items` | `unit_price_cents` pasa a `bigint`. Nueva `subtotal_cents`. `quantity` entre 1 y 99. Una línea por producto y venta. La FK a `sales` pasa de `CASCADE` a `RESTRICT`. |
| Nuevas tablas | `payments`, `payment_events`. |
| Funciones | 8 RPC expuestas a `service_role` y 6 internas (ver `docs/database-agreements.md`, sección 0). |
| Seguridad | RLS en las 5 tablas; sin acceso para `anon`/`authenticated`/`PUBLIC` a funciones y a las tablas de ventas y pagos. |
| Triggers | `updated_at`, importes inmutables (PX013), borrado prohibido (PX014). |

No hay `DROP TABLE`, `TRUNCATE` ni `CASCADE` destructivos. La migración es **atómica**: todo va en un solo `BEGIN … COMMIT`; si cualquier sentencia falla, no se aplica nada (verificado, ver sección 6).

**Privilegios (revisión PG17/Supabase):** en Supabase `anon` y `authenticated` traen por defecto `TRUNCATE`, `REFERENCES`, `TRIGGER` y (PG17) `MAINTAIN`. La migración hace `REVOKE ALL` sobre `sales`, `sale_items`, `payments` y `payment_events` a `PUBLIC`, `anon` y `authenticated`, y a `service_role` le quita `TRUNCATE`, `REFERENCES`, `TRIGGER` y `MAINTAIN` (conserva SELECT/INSERT/UPDATE/DELETE). `products` no se toca.

## 2. Resultados del diagnóstico real de Supabase (reportados)

`products`, `sales` y `sale_items` con 0 filas; `payments` y `payment_events` no existen; `sales.folio` es identity `ALWAYS`, secuencia `public.sales_folio_seq`, máximo `9223372036854775807`. Compatible con la migración (la base local se construyó con la misma definición de 001).

**No se reportaron** y conviene confirmar antes de ejecutar (consultas 6 a 17 de `database/diagnostics/002_pre_check.sql`): nombres reales de restricciones, que la FK de `sale_items.sale_id` sea `CASCADE`, triggers existentes (esperado: solo `trg_products_updated`), ausencia de funciones en `public` con los nombres de la migración, privilegios y roles. La migración busca los `CHECK` y la FK por contenido, no por nombre, así que no depende de los nombres automáticos.

## 3. Paso A — Preflight en Supabase (solo lectura)

Ejecutar `database/diagnostics/002_pre_check.sql` en el SQL Editor y revisar:

| Consulta | Esperado | Si no coincide |
|---|---|---|
| 1 y 18 | 3 tablas, 0 filas | Detenerse: hay datos; revisar con Martín |
| 2 | `payments` y `payment_events` = null | Detenerse: ya existen |
| 4 | `attidentity` = `a` o `d` | Detenerse: la migración se detendría sola |
| 5 | `last_value` bajo (< 9 999 999) | Detenerse |
| 11 | Ninguna función con los nombres de la migración | Revisar |
| 15 | Existen `service_role`, `anon`, `authenticated` | Detenerse |
| 17 | PostgreSQL 13 o superior | Detenerse |

## 4. Paso B — Probar en una base de pruebas

### Opción 1: proyecto de Supabase de pruebas (recomendado)
Crear un proyecto nuevo y desechable. En su SQL Editor, en este orden: `001_products_sales.sql` (de `origin/feature/productos-scanner`), `002_sales_payments.sql`, `database/diagnostics/002_post_check.sql` (todo debe decir `OK`) y **`database/tests/002_sales_payments.supabase.test.sql`** (las mismas 27 pruebas en un único bloque `DO`; el SQL Editor no conserva la sesión entre sentencias, por lo que `002_sales_payments.test.sql` con `BEGIN`/`ROLLBACK` no funciona ahí). Se pega completo y se ejecuta una vez; termina SIEMPRE con un error intencional que revierte los datos: `RESULTADO PX900: 27 de 27 pruebas OK` indica que todo pasó, `PX901` lista las que fallaron.

### Opción 2: PostgreSQL local (así se validó)
```bash
initdb -D ./pgdata -U postgres --auth=trust -E UTF8
pg_ctl -D ./pgdata -o "-p 55432" -l server.log -w start
export PGHOST=localhost PGPORT=55432 PGUSER=postgres
psql -d postgres -c "create database pos_test;"
psql -v ON_ERROR_STOP=1 -d pos_test -f database/tests/000_local_roles_setup.sql   # solo local: simula roles de Supabase
git show origin/feature/productos-scanner:database/001_products_sales.sql > /tmp/001.sql
psql -v ON_ERROR_STOP=1 -d pos_test -f /tmp/001.sql
psql -v ON_ERROR_STOP=1 -d pos_test -f database/002_sales_payments.sql
psql -v ON_ERROR_STOP=1 -d pos_test -f database/tests/002_sales_payments.test.sql   # 27 casos OK
psql -d pos_test -f database/diagnostics/002_post_check.sql                         # todo OK
CONFIRM_TEST_DB=yes PGDATABASE=pos_test bash database/tests/002_concurrency.sh      # C2..C7
CONFIRM_TEST_DB=yes PGDATABASE=pos_test bash database/tests/002_stress.sh           # estrés + invariantes
pg_ctl -D ./pgdata -m fast stop
```
`002_concurrency.sh` y `002_stress.sh` se niegan a correr sin `CONFIRM_TEST_DB=yes` o si `PGDATABASE` no contiene `test`, `prueba` o `scratch`.

## 5. Paso C — Condiciones para aprobar la ejecución real

- [ ] Martín revisó `002_sales_payments.sql` y confirmó que no choca con su trabajo.
- [ ] Paso A sin desviaciones; consultas 6 a 17 revisadas.
- [ ] Suite SQL: 27/27 OK. Verificación posterior: todo `OK`. Concurrencia y estrés sin errores ni deadlocks, en la base de pruebas.
- [ ] `MAX_SALE_TOTAL_CENTS` (hoy 100000, provisional) contrastado con los límites de pey.
- [ ] Decisión sobre el contrato externo (snake_case) acordada con Verónica.
- [ ] Decisión sobre permisos de `products` acordada con Martín (la migración no los toca).
- [ ] Aprobación explícita del responsable para ejecutar en el proyecto real.

## 6. Paso D — Ejecución en Supabase real (solo tras el Paso C)

1. Confirmar que se está en el **proyecto correcto** (nombre y URL) y que las tablas siguen vacías (consulta 18 del preflight).
2. Si el plan de Supabase ofrece copias de seguridad, crear una antes. Las tablas están vacías, así que el riesgo es bajo.
3. Abrir el SQL Editor, pegar **el archivo completo** `database/002_sales_payments.sql` (incluye su propio `BEGIN` y `COMMIT`) y ejecutarlo **una sola vez**.
   - Si falla, no se aplica nada. Leer el error, no reintentar a ciegas.
   - No volver a ejecutarlo si ya se aplicó: la segunda ejecución falla de forma inofensiva (la restricción ya existe) y no cambia nada.
4. Ejecutar `database/diagnostics/002_post_check.sql`: todas las filas deben decir `OK`. Guardar el resultado.
5. **No** hacer pruebas con datos reales en producción: los triggers prohíben borrar ventas, líneas, pagos y eventos, y las filas de prueba quedarían permanentes. Las pruebas funcionales se hacen en el proyecto de pruebas.

**Atomicidad verificada** (base local): con un error inyectado al final de la migración y otro a mitad, el esquema, las columnas, restricciones, funciones, privilegios, RLS, triggers, índices y el máximo de la secuencia quedaron idénticos (mismo hash). Una segunda ejecución sobre una migración ya aplicada falla sin cambiar nada.

## 7. Reversión

No hay script de reversión automático. Antes de ejecutar: si algo sale mal, la transacción ya revirtió todo. Después de ejecutar con éxito, revertir implica borrar objetos y hacer `ALTER` inversos; es una operación destructiva y requiere aprobación explícita. Con las tablas vacías es posible; con ventas reales no sin conservar los datos. Ulisses prepara un `002_rollback.sql` revisado si el equipo lo solicita.

## 8. Después de la migración (backend, pendiente)

- `backend/src/config/env.js` y `docs/api-contract.md` tratan `MAX_SALE_TOTAL_CENTS` como opcional; con la migración el backend debe pasarlo **siempre** a `create_sale`.
- Mapear los `errcode` `PXnnn` a HTTP y comprobar con una llamada real a RPC que `supabase-js` los expone en `error.code`.
- Guardar `webhook-id` y el `transactionId` en `payment_events.payload` para auditar reintentos reales de pey.
- Tratar cualquier error inesperado de `finish_payment` como resultado incierto (`fail_payment(..., 'unknown', ...)`), nunca como permiso para crear otro QR.
- Revisar periódicamente `database/diagnostics/002_review_queue.sql` (pagos con monto distinto, adicionales y sin pago asociado).

## 9. Riesgos que siguen abiertos

1. **Sin Supabase real**: la migración se validó en PostgreSQL 18 local con roles simulados. Pueden existir diferencias de la plataforma (extensiones, privilegios por defecto reales, `supabase-js`/PostgREST).
2. **Límites de pey sin verificar**: monto mínimo y máximo; el límite de 100000 centavos es provisional.
3. **Reintentos de pey sin documentar**: si no se reintenta, o se reintenta con otro `transactionId`, hay que probarlo con los *Webhook Logs* de pey antes de la demo.
4. **Falta consulta de estado de un QR**: sin ella, un intento incierto solo se concilia con un webhook verificado.
5. **Borrado prohibido**: los datos de prueba de cualquier demo quedan permanentes salvo intervención del propietario de la base.
6. **Jobs de expiración** dentro del servicio en Render gratuito: se duermen; `GET /api/sales/:id` y `reserve_payment` expiran lo que les toca, y los pagos tardíos no dependen de ningún job.
7. **Contrato externo** (snake_case) y permisos de `products` pendientes de coordinación.
