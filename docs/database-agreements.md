# Acuerdos de base de datos (Supabase / PostgreSQL)

Para: Martín (Supabase, productos, migraciones SQL). De: Ulisses (ventas y pagos).
Versión: v0.3 — **borrador de migración validado en PostgreSQL 18 local; NO ejecutado en Supabase.** Requiere aprobación del equipo.

> **Prevalencia.** La migración `database/002_sales_payments.sql` y su runbook (`docs/migration-002-runbook.md`) prevalecen sobre cualquier detalle de este documento. Las secciones 3 a 12 conservan el diseño original v0.2 como contexto; las diferencias aplicadas están en la sección 0.

---

## 0. Decisiones aplicadas en v0.3 (prevalecen sobre las secciones siguientes)

### 0.1 Base real de Supabase (resultados del diagnóstico)

`products`, `sales` y `sale_items` existen y están vacías (0 filas). `payments` y `payment_events` no existen. `sales.folio` es `identity ALWAYS` (secuencia `public.sales_folio_seq`, máximo por defecto de `bigint`). La migración 002 modifica `sales` y `sale_items` con `ALTER TABLE` y crea las tablas faltantes; no usa `DROP TABLE`, `TRUNCATE` ni `CASCADE` destructivos y **no modifica la migración 001**.

### 0.2 Decisiones

| Tema | Decisión v0.3 | Estado |
|---|---|---|
| Borrado lógico de productos | `products.active` (no `deleted_at`). Tabla de Martín, sin cambios. | Aplicada |
| Código de barras | 1 a 64 caracteres (no 8 a 14 dígitos). | Aplicada |
| Importes | `bigint` en ventas, líneas, pagos y eventos. Límite técnico: 2^53−1 centavos (entero seguro de JavaScript). | Aplicada |
| Límite de venta | `MAX_SALE_TOTAL_CENTS = 100000` ($1,000 MXN), **provisional**. `create_sale` lo **exige** (sin límite → `PX011`) y lo valida dentro de la transacción (`PX012`). El backend debe pasarlo siempre. | Provisional: verificar límites de pey |
| `sales.payment_reference` | Se conserva temporalmente como copia informativa. La fuente de verdad es `payments.reference`. | Retirarla: pendiente |
| JSON de las RPC | `snake_case` (entrada y salida, incluida la evidencia de conciliación). | Aplicada; contrato externo pendiente de Verónica |
| Permisos de `products` | No se modifican. | Pendiente de coordinar con Martín |
| Ubicación | `database/002_sales_payments.sql` (no `database/migrations/`). | Aplicada |
| Folio y `numRef` | `folio` queda limitado a 9 999 999 con `ALTER COLUMN folio SET MAXVALUE`. `numRef` = folio sin ceros a la izquierda (≤ 7 dígitos). `reference` = `PAY-` + folio de 6 dígitos + `-` + n.º de intento. | Aplicada |

### 0.3 Orden de bloqueo y concurrencia

Orden global: **bloqueo asesor por `codi_qr_id` → ventas → pagos → eventos.**

- `process_codi_webhook`, `finish_payment` y `resolve_uncertain_payment` toman `pg_advisory_xact_lock` sobre el `codi_qr_id` antes de cualquier otro bloqueo. Esto evita el caso en que un webhook llega mientras el QR se está vinculando y el evento quedaba `unmatched` para siempre.
- `process_codi_webhook` ya no inserta el evento antes de bloquear la venta: primero bloquea la venta (si el QR ya está registrado) y luego inserta.
- `finish_payment` y `resolve_uncertain_payment` reevalúan los eventos `unmatched` del QR con `reapply_unmatched_events` (función interna).

### 0.4 Identificador de transacción de pey

- `payment_events.provider_event_id` = `transactionId` del webhook. Es la clave primaria.
- Mismo `transactionId` → `duplicate` (no cambia nada). `transactionId` distinto para el mismo QR → pago real adicional: `extra_payment` (se registra, la venta no cambia, requiere revisión humana).
- **Documentación oficial de pey (leída el 12-dic-2026):** cada pago envía su propio evento con un `transactionId` distinto; un QR se puede pagar más de una vez hasta que expira. **No dice** si un reintento de la misma notificación conserva el mismo `transactionId`, ni la política de reintentos, ni los nombres de los headers de firma. El header `webhook-id` se describe como clave de idempotencia, pero tampoco se indica si se repite entre reintentos.
- **Consecuencia segura:** si un reintento llegara con otro `transactionId`, el sistema lo registra como `extra_payment` y **nunca vuelve a aplicar el pago ni cambia la venta**. El peor caso es un falso aviso de revisión, no un cobro doble. El backend debe guardar `webhook-id` en `payload` para auditar y confirmar el comportamiento real desde los *Webhook Logs* de pey.

### 0.5 Unicidad de `codi_qr_id` en `finish_payment`

Si pey devolviera un `codi_qr_id` que ya pertenece a otro pago, `finish_payment` **no lanza excepción**: deja el intento en `creating`, lo marca `needs_reconciliation = true`, `last_error_code = 'QR_ID_CONFLICT'` y devuelve `{"ok": false, "code": "QR_ID_CONFLICT"}`. `reserve_payment` responde entonces `PX006` y **no se crea otro QR** hasta conciliar. El backend debe tratar cualquier error inesperado de `finish_payment` como resultado incierto y llamar a `fail_payment(..., 'unknown', ...)`.

### 0.6 Eventos tardíos y ventas vencidas

| Situación | Resultado |
|---|---|
| Pago antes del vencimiento, procesado después de que venció el QR (job aún no corrió) | `applied`, `was_late = false`. |
| Pago después del vencimiento, venta `pending` | `applied`, `was_late = true`. |
| Venta `expired` + pago válido | `applied`, `was_late = true`, venta `paid`. |
| Venta `expired` + monto incorrecto | `mismatch`; la venta sigue `expired`; el evento queda enlazado para revisión. |
| Venta `paid` + otro `transactionId` | `extra_payment`. |
| Mismo `transactionId` repetido | `duplicate`. |

`was_late` significa "se aplicó cuando la venta o el QR ya habían vencido". Los eventos `mismatch`, `extra_payment` y `unmatched` requieren revisión humana: ver `database/diagnostics/002_review_queue.sql`.

### 0.7 Diferencias de firma frente a v0.2

- `create_sale(p_customer jsonb, p_items jsonb, p_max_total_cents bigint)`: el límite es obligatorio y es `bigint`.
- `process_codi_webhook(..., p_amount_cents bigint, ...)`: `bigint` en lugar de `integer`.
- `finish_payment` devuelve además `ok`, `sale_status` y `reapplied`, y puede devolver `{"ok": false, "code": "QR_ID_CONFLICT"}`.
- Las funciones de trigger son `forbid_sales_money_change` y `forbid_payment_money_change` (antes una sola `forbid_money_change`).
- Nueva función interna `reapply_unmatched_events(text)`.
- Claves JSON en `snake_case` (`sale_id`, `total_cents`, `payment_id`, `codi_qr_id`, `amount_cents`, `provider_event_id`, `lookup_verified`, `qr_string`...).

### 0.8 Pendiente de integración (backend)

- `backend/src/config/env.js` y `docs/api-contract.md` (v0.2) todavía tratan `MAX_SALE_TOTAL_CENTS` como opcional. Con la migración 002 el backend debe tratarlo como **obligatorio** (o usar 100000 por defecto) y pasarlo en cada llamada a `create_sale`.
- El contrato externo (camelCase en v0.2) sigue pendiente de confirmar con Verónica: la propuesta es snake_case.
- Mapear los `errcode` `PXnnn` a HTTP (sección 7.11) y verificar con una llamada real que `supabase-js` los expone en `error.code`.

---

Martín escribe y ejecuta las migraciones de productos; las de ventas y pagos están en `database/002_sales_payments.sql` (Ulisses), pendientes de su revisión. Este documento define lo que el backend necesita.

---

## 1. Principios

1. **Dinero:** enteros en centavos (`integer`, `> 0` o `>= 0` según el campo). Ningún importe se calcula en el navegador ni se confía en el que envía la aplicación para el total.
2. **Precios:** `create_sale` lee el precio de `products` dentro de la transacción. El backend no pasa precios.
3. **Vencimiento:** un QR vence por tiempo, pero **el vencimiento no decide por sí solo que un intento falló**. Un intento `creating` nunca cambia a `error` ni a `expired` por tiempo.
4. **Pagos tardíos:** un pago verificado que llega después del vencimiento se aplica si coincide con el QR y el monto.
5. **Errores de negocio:** las funciones lanzan excepciones con código `PXnnn` (sección 7.11), salvo un caso documentado en `reserve_payment` (sección 7.2). Una excepción revierte toda la transacción.
6. **Clave de servicio:** solo el backend ejecuta las funciones, con `service_role`. Ningún rol `anon` o `authenticated` tiene acceso.

---

## 2. Convenciones

- `gen_random_uuid()` (incluido en PostgreSQL 13 y en Supabase). No se requiere extensión adicional.
- `timestamptz` en UTC para todas las fechas.
- Nombres de columnas en `snake_case`. La API traduce a `camelCase`.
- Todas las funciones: `language plpgsql`, `security definer`, `set search_path = ''`. Dentro de ellas, todos los nombres van calificados como `public.nombre`.

---

## 3. Tabla `products` (Martín)

```sql
create table public.products (
  id           uuid primary key default gen_random_uuid(),
  barcode      text not null unique check (barcode ~ '^[0-9]{8,14}$'),
  name         text not null check (char_length(name) between 1 and 120),
  price_cents  integer not null check (price_cents between 0 and 10000000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
```

- Borrado lógico con `deleted_at`. Un producto dado de baja no aparece en el escáner ni se puede vender, pero sus ventas anteriores siguen válidas.
- `barcode` es único también para productos dados de baja. Confirmar si se prefiere reutilizarlo.

---

## 4. Secuencia de folio

```sql
create sequence public.sale_folio_seq
  as bigint start with 1 increment by 1 minvalue 1 maxvalue 9999999 no cycle;
```

- El folio es un número de hasta 7 dígitos. Se muestra con 6 dígitos mínimo (`000123`).
- El mismo número se usa como `numRef` del QR (`^[0-9]{1,7}$`). El límite `maxvalue 9999999` coincide con ese formato.
- Si se agotan los folios, `nextval` falla. Es un límite aceptable para la demo; cualquier cambio exige revisar `numRef`.
- Los huecos son normales: `nextval` no se revierte si la transacción falla.

---

## 5. Tablas de ventas y pagos (Ulisses)

### 5.1 `sales`

```sql
create table public.sales (
  id              uuid primary key default gen_random_uuid(),
  folio           bigint not null unique default nextval('public.sale_folio_seq'),
  status          text not null default 'pending'
                  check (status in ('pending', 'paid', 'expired')),
  total_cents     integer not null check (total_cents > 0),
  currency        text not null default 'MXN' check (currency = 'MXN'),
  customer_name   text check (char_length(customer_name) between 1 and 100),
  customer_email  text check (char_length(customer_email) <= 254),
  customer_phone  text check (customer_phone ~ '^[0-9]{10}$'),
  paid_at         timestamptz,
  expired_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint sales_paid_consistency
    check ((status = 'paid') = (paid_at is not null)),
  constraint sales_expired_consistency
    check (status <> 'expired' or expired_at is not null)
);

create index sales_status_idx on public.sales (status);
```

- `expired_at` se conserva aunque la venta pase después a `paid` por un pago tardío. Por eso la restricción de vencimiento no compara igualdad.
- Los datos del cliente son opcionales y se usan solo para el recibo. Nunca se devuelven por la API.

### 5.2 `sale_items`

```sql
create table public.sale_items (
  id               uuid primary key default gen_random_uuid(),
  sale_id          uuid not null references public.sales (id) on delete restrict,
  product_id       uuid not null references public.products (id),
  product_name     text not null,
  quantity         integer not null check (quantity between 1 and 99),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  subtotal_cents   integer not null check (subtotal_cents = quantity * unit_price_cents),
  constraint sale_items_one_line_per_product unique (sale_id, product_id)
);
```

- `unique (sale_id, product_id)` cubre también las búsquedas por `sale_id`; no hace falta otro índice.
- `product_name` y `unit_price_cents` son copias del momento de la venta.
- La igualdad entre `sales.total_cents` y la suma de `subtotal_cents` la garantiza `create_sale` dentro de la misma transacción.

### 5.3 `payments`

```sql
create table public.payments (
  id                   uuid primary key default gen_random_uuid(),
  sale_id              uuid not null references public.sales (id) on delete restrict,
  reference            text not null unique
                       check (reference ~ '^PAY-[0-9]{6,7}-[0-9]+$'),
  num_ref              text not null check (num_ref ~ '^[0-9]{1,7}$'),
  status               text not null
                       check (status in ('creating', 'active', 'expired', 'paid', 'error')),
  amount_cents         integer not null check (amount_cents > 0),
  expiration_seconds   integer not null check (expiration_seconds >= 360),
  requested_at         timestamptz not null,
  codi_qr_id           text unique,
  qr_string            text,
  qr_image             text,
  expires_at           timestamptz,
  paid_at              timestamptz,
  needs_reconciliation boolean not null default false,
  reconciliation_reason text check (reconciliation_reason in ('unknown_result', 'stale_creating')),
  last_error_code      text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint payments_reconciliation_consistency
    check (needs_reconciliation = (reconciliation_reason is not null)),
  constraint payments_reconciliation_only_creating
    check (not needs_reconciliation or status = 'creating'),
  constraint payments_creating_fields
    check (status <> 'creating' or codi_qr_id is null),
  constraint payments_qr_fields
    check (status not in ('active', 'expired', 'paid') or (codi_qr_id is not null and expires_at is not null)),
  constraint payments_paid_fields
    check (status <> 'paid' or (codi_qr_id is not null and paid_at is not null and needs_reconciliation = false)),
  constraint payments_error_fields
    check (status <> 'error' or (codi_qr_id is null and needs_reconciliation = false))
);

-- Un solo intento abierto por venta: evita QR duplicados por doble clic o reintentos.
create unique index payments_one_open_per_sale
  on public.payments (sale_id)
  where status in ('creating', 'active');

create index payments_sale_id_idx on public.payments (sale_id, created_at);

-- Para expirar QR vencidos sin recorrer toda la tabla.
create index payments_active_expiry_idx
  on public.payments (expires_at)
  where status = 'active';

-- Para marcar intentos pendientes de conciliación.
create index payments_creating_requested_idx
  on public.payments (requested_at)
  where status = 'creating';
```

Notas:

- `reference` se forma así: `'PAY-' || folio con 6 dígitos || '-' || n`, donde `n` es el número de intento de esa venta (empieza en 1).
- `num_ref` es el folio sin ceros a la izquierda. Como una venta vencida no admite QR nuevo (sección 7.2), en la práctica una venta tiene un solo intento con QR. La columna se mantiene por si se permite reintento después de un `error`.
- `expires_at = requested_at + expiration_seconds`. `requested_at` es el instante que el backend registra **antes** de llamar a pey, así que el vencimiento queda del lado conservador.
- `qr_image` puede ser grande (base64 PNG). Solo se usa para mostrar el mismo QR al recargar la caja.

### 5.4 `payment_events`

Registro de cada notificación verificada de pey. Sirve para distinguir duplicados, pagos adicionales, pagos tardíos y eventos sin pago asociado.

```sql
create table public.payment_events (
  provider_event_id  text primary key check (char_length(provider_event_id) between 1 and 64),
  event_type         text not null,
  codi_qr_id         text,
  amount_cents       integer check (amount_cents is null or amount_cents > 0),
  paid_at            timestamptz,
  payment_id         uuid references public.payments (id) on delete restrict,
  sale_id            uuid references public.sales (id) on delete restrict,
  outcome            text not null
                     check (outcome in ('applied', 'extra_payment', 'mismatch', 'unmatched', 'ignored')),
  was_late           boolean not null default false,
  signature_verified boolean not null check (signature_verified = true),
  payload            jsonb,
  received_at        timestamptz not null default now(),

  constraint payment_events_codi_fields
    check (event_type <> 'codi.qr.payment_received'
           or (codi_qr_id is not null and amount_cents is not null and paid_at is not null)),
  constraint payment_events_applied_links
    check (outcome <> 'applied' or (payment_id is not null and sale_id is not null)),
  constraint payment_events_late_only_applied
    check (was_late = false or outcome = 'applied')
);

create index payment_events_unmatched_idx
  on public.payment_events (codi_qr_id)
  where outcome = 'unmatched';

create index payment_events_payment_idx on public.payment_events (payment_id);
```

- `provider_event_id` es el `transactionId` de pey para eventos `codi.qr.payment_received`. Es la clave de idempotencia.
- `payload` guarda solo los campos necesarios del evento (`numRef`, `metadata.saleId`, `datePaid`, `apiKeyId`). Sin datos personales.

---

## 6. Triggers

```sql
-- updated_at automático
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger products_set_updated_at before update on public.products
  for each row execute function public.set_updated_at();
create trigger sales_set_updated_at before update on public.sales
  for each row execute function public.set_updated_at();
create trigger payments_set_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

-- Montos y folios no cambian después de crearse
create or replace function public.forbid_money_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'sales' and (new.total_cents <> old.total_cents or new.folio <> old.folio) then
    raise exception 'MONEY_IMMUTABLE' using errcode = 'PX013';
  end if;
  if tg_table_name = 'payments' and (new.amount_cents <> old.amount_cents
       or new.num_ref <> old.num_ref or new.reference <> old.reference) then
    raise exception 'MONEY_IMMUTABLE' using errcode = 'PX013';
  end if;
  return new;
end $$;

create trigger sales_money_immutable before update on public.sales
  for each row execute function public.forbid_money_change();
create trigger payments_money_immutable before update on public.payments
  for each row execute function public.forbid_money_change();

-- Sin borrados en tablas de ventas, pagos y eventos
create or replace function public.forbid_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'DELETE_NOT_ALLOWED' using errcode = 'PX014';
end $$;

create trigger sales_no_delete before delete on public.sales
  for each row execute function public.forbid_delete();
create trigger sale_items_no_delete before delete on public.sale_items
  for each row execute function public.forbid_delete();
create trigger payments_no_delete before delete on public.payments
  for each row execute function public.forbid_delete();
create trigger payment_events_no_delete before delete on public.payment_events
  for each row execute function public.forbid_delete();
```

- `payment_events` no tiene trigger de inmutabilidad completo: el backend solo actualiza `outcome`, `was_late`, `payment_id` y `sale_id` mediante `apply_codi_event`. Si Martín quiere reforzarlo, puede añadir un trigger que bloquee cambios en `payload`, `amount_cents`, `paid_at` y `codi_qr_id`.

---

## 7. Funciones RPC

Todas las firmas se listan con sus tipos. Todas se crean con:

```sql
language plpgsql security definer set search_path = ''
```

### 7.1 `create_sale`

```sql
create or replace function public.create_sale(
  p_customer        jsonb,            -- {"name"?, "email"?, "phone"?} o null
  p_items           jsonb,            -- [{"productId": uuid, "quantity": integer}, ...]
  p_max_total_cents integer default null
) returns jsonb
```

Comportamiento, en una sola transacción:

1. Valida que `p_items` sea un arreglo de 1 a 50 elementos. Si no, lanza `PX011`.
2. Agrupa por `productId` y suma `quantity`. Cada cantidad total debe estar entre 1 y 99. Si no, lanza `PX011`.
3. Para cada producto, lee `name` y `price_cents` con `FOR SHARE` (impide cambios de precio hasta confirmar). Si no existe o está dado de baja, lanza `PX001`.
4. Calcula el total con `bigint`. Debe estar entre 1 y 2147483647. Si supera `p_max_total_cents` (cuando no es nulo), lanza `PX012`.
5. Inserta `sales` (status `pending`, folio por defecto) y las líneas de `sale_items` con el precio leído.
6. Devuelve:

```json
{
  "saleId": "8f3c…",
  "folio": "000123",
  "status": "pending",
  "totalCents": 15000,
  "currency": "MXN",
  "createdAt": "2026-12-11T18:00:00Z",
  "items": [{ "productId": "…", "name": "Cafe 250 g", "quantity": 2, "unitPriceCents": 7500, "subtotalCents": 15000 }]
}
```

Los parámetros `p_lines` y `p_items` redundantes de la versión anterior se eliminan: solo existe `p_items`.

### 7.2 `reserve_payment`

```sql
create or replace function public.reserve_payment(
  p_sale_id            uuid,
  p_expiration_seconds integer        -- >= 360, lo envía el backend desde PAYMENT_EXPIRATION_SECONDS
) returns jsonb
```

Bloquea la venta con `FOR UPDATE` y decide:

| Situación | Resultado |
|---|---|
| Venta inexistente | Lanza `PX002`. |
| Venta `paid` | Lanza `PX003`. |
| Venta `expired` | Lanza `PX004`. |
| Hay pago `creating` con `needs_reconciliation` | Lanza `PX006`. |
| Hay pago `creating` sin marca | Lanza `PX005` (solicitud en curso). |
| Hay pago `active` con `expires_at > now()` | Devuelve `{"ok": true, "reused": true, …datos del QR}`. No crea nada. |
| Hay pago `active` con `expires_at <= now()` | **Caso especial:** expira el pago y la venta **en la misma transacción** y devuelve `{"ok": false, "code": "SALE_EXPIRED"}` **sin lanzar excepción**. Una excepción revertiría la expiración. |
| No hay pago abierto | Inserta un pago `creating` (`amount_cents = sales.total_cents`, `requested_at = now()`, `expiration_seconds = p_expiration_seconds`) y devuelve `{"ok": true, "reused": false, "paymentId", "reference", "numRef", "amountCents", "requestedAt", "expirationSeconds"}`. |

El backend trata `{"ok": false}` como HTTP 409 `SALE_EXPIRED`.

Garantía contra duplicados: el bloqueo de la venta serializa los intentos concurrentes, y el índice `payments_one_open_per_sale` lo respalda.

### 7.3 `finish_payment`

```sql
create or replace function public.finish_payment(
  p_payment_id uuid,
  p_codi_qr_id text,
  p_qr_string  text,
  p_qr_image   text
) returns jsonb
```

- Bloquea el pago con `FOR UPDATE`.
- Solo actúa si `status = 'creating'` y `needs_reconciliation = false`. Si no, lanza `PX008`.
- Pasa a `active`, guarda los datos del QR y calcula `expires_at = requested_at + expiration_seconds`.
- Devuelve `{"paymentId", "status": "active", "codiQrId", "qrString", "qrImage", "expiresAt"}`.
- No bloquea la venta: ningún pago cambia el estado de la venta aquí.

### 7.4 `fail_payment`

```sql
create or replace function public.fail_payment(
  p_payment_id uuid,
  p_outcome    text,     -- 'not_created' | 'unknown'
  p_error_code text
) returns jsonb
```

- Solo actúa si `status = 'creating'` y `needs_reconciliation = false`. Si no, lanza `PX008`.
- `not_created`: pasa a `error`, con `last_error_code = p_error_code`. La venta sigue `pending` y puede intentar otro pago.
- `unknown`: **no cambia el estado**. Deja `creating` con `needs_reconciliation = true` y `reconciliation_reason = 'unknown_result'`. Bloquea nuevos intentos hasta conciliar.
- Otro valor de `p_outcome`: lanza `PX011`.
- Nunca marca `error` por tiempo.

### 7.5 `mark_stale_creating_payments`

```sql
create or replace function public.mark_stale_creating_payments(
  p_older_than interval default interval '2 minutes'
) returns integer
```

- Marca `needs_reconciliation = true` y `reconciliation_reason = 'stale_creating'` a los pagos `creating` sin marca y con `requested_at` anterior a `now() - p_older_than`.
- **No cambia `status`.** Solo marca para revisión.
- Devuelve el número de filas marcadas.
- `p_older_than` (2 minutos) debe superar el timeout de pey (`PEY_TIMEOUT_MS`, por defecto 10 s) con margen.

### 7.6 `expire_stale_payments`

```sql
create or replace function public.expire_stale_payments(
  p_sale_id uuid default null     -- null = todas; con valor = solo esa venta
) returns jsonb
```

Orden de bloqueo: primero ventas, luego pagos.

```sql
-- 1. Bloquear ventas afectadas (orden: sales -> payments)
perform 1
  from public.sales s
 where (p_sale_id is null or s.id = p_sale_id)
   and s.id in (select p.sale_id from public.payments p
                 where p.status = 'active' and p.expires_at <= now())
 order by s.id
   for update;

-- 2. Expirar pagos y, si la venta no tiene otro QR vigente, la venta
with expired as (
  update public.payments p
     set status = 'expired', updated_at = now()
   where p.status = 'active'
     and p.expires_at <= now()
     and (p_sale_id is null or p.sale_id = p_sale_id)
  returning p.sale_id
), touched as (
  update public.sales s
     set status = 'expired', expired_at = now(), updated_at = now()
   where s.status = 'pending'
     and s.id in (select e.sale_id from expired e)
     and not exists (
           select 1 from public.payments p
            where p.sale_id = s.id and p.status = 'active' and p.expires_at > now())
  returning s.id
)
select (select count(*) from expired), (select count(*) from touched);
-- devuelve {"paymentsExpired": n, "salesExpired": m}
```

- Una venta sin QR no se toca (no aparece en `expired`).
- Expirar un QR no impide que un pago verificado llegue después (sección 10).
- Se ejecuta desde el backend cada 30 segundos y en `GET /api/sales/:id` con el id de la venta.

### 7.7 `process_codi_webhook`

```sql
create or replace function public.process_codi_webhook(
  p_provider_event_id text,
  p_event_type        text,
  p_codi_qr_id        text,
  p_amount_cents      integer,
  p_paid_at           timestamptz,
  p_payload           jsonb,
  p_signature_verified boolean
) returns jsonb
```

Punto de entrada de los webhooks. Solo lo llama el backend **después** de verificar la firma.

1. Si `p_signature_verified` no es `true`, lanza `PX007`. Nada se registra.
2. Inserta el evento con `on conflict (provider_event_id) do nothing`.
   - Si no insertó fila: **duplicado**. Devuelve `{"outcome": "duplicate"}`. No cambia nada.
   - Si `event_type` no es `codi.qr.payment_received`, el evento se registra como `ignored`.
   - Si lo es, se registra como `unmatched` y se continúa.
3. Llama a `apply_codi_event` dentro de la misma transacción.

### 7.8 `apply_codi_event` (interna)

Aplica un evento ya registrado. No se concede a `service_role`; solo la llaman `process_codi_webhook` y `resolve_uncertain_payment`.

Orden de bloqueo: **ventas, luego pagos**.

```text
1. Leer el evento. Si no existe: PX010.
2. Si no es codi.qr.payment_received: devolver su outcome (ignored).
3. Buscar el pago por codi_qr_id. Si no existe: el evento queda unmatched. Devolver unmatched.
4. Bloquear la venta (FOR UPDATE).
5. Bloquear el pago por codi_qr_id (FOR UPDATE).
6. Decidir el resultado:
   a. amount_cents del evento <> payments.amount_cents
      o payments.amount_cents <> sales.total_cents            -> mismatch
   b. sales.status = 'paid'                                   -> extra_payment
   c. sales.status en (pending, expired)
      y payments.status en (active, expired)                  -> applied
      · was_late = (sales.status = 'expired')
                   o (paid_at del evento > payments.expires_at)
      · payments: status = paid, paid_at = paid_at del evento
      · sales: status = paid, paid_at = paid_at del evento
   d. cualquier otro caso                                     -> unmatched
7. Actualizar payment_events: outcome, was_late, payment_id, sale_id.
8. Devolver {outcome, saleId, paymentId, wasLate}.
```

Firma:

```sql
create or replace function public.apply_codi_event(p_provider_event_id text)
returns jsonb
```

### 7.9 `resolve_uncertain_payment`

```sql
create or replace function public.resolve_uncertain_payment(
  p_payment_id uuid,
  p_evidence   jsonb
) returns jsonb
```

Resuelve un intento `creating` con `needs_reconciliation = true`. **Solo con evidencia verificable.** Nunca por tiempo, ni porque pey no encontró el QR (ese resultado no se considera evidencia hasta confirmar que pey lo devuelve de forma autoritativa; sección 5.2 de `api-contract.md`).

`p_evidence` tiene esta forma:

```json
{
  "source": "verified_webhook",
  "providerEventId": "01J…",
  "codiQrId": "IDC-…",
  "amountCents": 15000,
  "numRef": "123",
  "saleId": "8f3c…"
}
```

o, para una consulta a pey:

```json
{
  "source": "provider_lookup",
  "lookupVerified": "true",
  "codiQrId": "IDC-…",
  "qrString": "00020101…",
  "amountCents": 15000,
  "numRef": "123",
  "saleId": "8f3c…"
}
```

Orden de bloqueo: ventas, luego pagos. Pasos:

1. Lee `sale_id` del pago. Si no existe, lanza `PX009`.
2. Bloquea la venta; bloquea el pago.
3. Exige `status = 'creating'` y `needs_reconciliation = true`. Si no, lanza `PX008`.
4. Valida la evidencia. Cualquier fallo lanza `PX010`:
   - `codiQrId` presente, y no usado por otro pago (`payments.codi_qr_id` es único).
   - `amountCents` igual a `payments.amount_cents`.
   - `numRef` igual a `payments.num_ref`, y `saleId` igual a `payments.sale_id`.
   - Si `source = 'verified_webhook'`: existe un evento con ese `providerEventId`, `signature_verified = true`, mismo `codi_qr_id` y mismo monto, sin `payment_id` (es decir, `unmatched`).
   - Si `source = 'provider_lookup'`: `lookupVerified = "true"` y `qrString` presente. El backend verifica la respuesta de pey antes de llamar a esta función. **La base de datos confía en esa bandera solo porque la llama el backend con clave de servicio.**
   - Cualquier otro `source`: `PX010`.
5. Pasa el pago a `active` con `codi_qr_id`, `qr_string`, `expires_at = requested_at + expiration_seconds`, y limpia `needs_reconciliation` y `reconciliation_reason`.
6. Reevalúa todos los eventos `unmatched` con ese `codi_qr_id` (incluido el que originó la resolución) con `apply_codi_event`, en orden de `received_at`. Así un pago ya recibido se aplica con las mismas reglas de siempre.
7. Devuelve `{"resolved": true, "reapplied": n}`.

Lo que **no** hace: no marca la venta como pagada por sí misma. Solo vincula el QR; la aplicación del pago la hace `apply_codi_event`.

### 7.10 Permisos de las funciones

| Función | Llamada desde |
|---|---|
| `create_sale`, `reserve_payment`, `finish_payment`, `fail_payment`, `mark_stale_creating_payments`, `expire_stale_payments`, `process_codi_webhook`, `resolve_uncertain_payment` | Backend con `service_role` |
| `apply_codi_event`, `set_updated_at`, `forbid_money_change`, `forbid_delete` | Solo el propietario de la base de datos (triggers y funciones internas) |

### 7.11 Códigos de error (`SQLSTATE` personalizado)

| `errcode` | Mensaje (`message`) | HTTP en la API |
|---|---|---|
| `PX001` | `PRODUCT_NOT_FOUND` | 404 |
| `PX002` | `SALE_NOT_FOUND` | 404 |
| `PX003` | `SALE_NOT_PENDING` | 409 |
| `PX004` | `SALE_EXPIRED` | 409 |
| `PX005` | `PAYMENT_IN_PROGRESS` | 409 |
| `PX006` | `PAYMENT_PENDING_RECONCILIATION` | 409 |
| `PX007` | `SIGNATURE_NOT_VERIFIED` | 400 (no debería llegar a la base) |
| `PX008` | `PAYMENT_STATE_CONFLICT` | 409 |
| `PX009` | `PAYMENT_NOT_FOUND` | 404 |
| `PX010` | `EVIDENCE_INVALID` | 409 (solo en conciliación) |
| `PX011` | `VALIDATION_ERROR` | 400 |
| `PX012` | `SALE_TOTAL_EXCEEDED` | 400 |
| `PX013` | `MONEY_IMMUTABLE` | 500 (bug) |
| `PX014` | `DELETE_NOT_ALLOWED` | 500 (bug) |

El backend lee `errcode` y `message` del error de PostgREST o `pg`. Nunca reenvía el mensaje SQL completo al cliente.

---

## 8. Transacciones: qué se hace junto y qué no

Regla general: **ninguna llamada HTTP a pey ocurre dentro de una transacción de base de datos.** El backend hace tres transacciones separadas alrededor de la llamada:

```text
Tx 1  reserve_payment          -> pago creating
      llamada a pey (sin transacción)
Tx 2  finish_payment           -> pago active          (si pey devolvió QR)
      o fail_payment not_created -> pago error         (si pey rechazó)
      o fail_payment unknown    -> creating + marca    (si el resultado es incierto)
```

| Operación | Dentro de una sola transacción |
|---|---|
| Crear venta | Leer precios, insertar `sales` y `sale_items`, asignar folio. |
| Reservar pago | Bloquear venta, revisar pagos abiertos, insertar pago `creating`. |
| Aplicar pago | Insertar evento, bloquear venta y pago, cambiar ambos, actualizar el evento. |
| Expirar | Bloquear ventas, expirar pagos, expirar ventas sin QR vigente. |
| Resolver incierto | Bloquear venta y pago, vincular QR, reevaluar eventos `unmatched`. |

**Orden de bloqueo global:** `sales` → `payments` → `payment_events`. Cualquier función que bloquee varias filas debe respetarlo. `finish_payment`, `fail_payment` y `mark_stale_creating_payments` solo bloquean pagos.

---

## 9. Vencimientos: cómo se ejecutan

| Mecanismo | Frecuencia | Qué hace |
|---|---|---|
| Job del backend | Cada 30 s | `expire_stale_payments()` |
| Job del backend | Cada 60 s | `mark_stale_creating_payments()` |
| `GET /api/sales/:id` | Por consulta | `expire_stale_payments(p_sale_id)` |
| `reserve_payment` | Por solicitud | Expira el QR vencido de esa venta en el mismo paso |
| `apply_codi_event` | Por evento | Aplica pagos tardíos aunque el QR ya esté `expired` |

Si el servicio de Render se suspende (plan gratuito), los jobs de fondo no corren. Por eso `GET` y `reserve_payment` también expiran lo que les toca, y los pagos tardíos no dependen de ningún job.

---

## 10. Pagos adicionales, webhooks repetidos y notificaciones tardías

| Caso | Cómo se identifica | Resultado | Acción |
|---|---|---|---|
| Webhook repetido (mismo `transactionId`) | Clave primaria de `payment_events` | `duplicate` | Ninguna. Responder 200. |
| Pago tardío válido (QR `expired`, venta `expired`) | Monto correcto, QR conocido, firma válida | `applied`, `was_late = true` | Venta a `paid`. |
| Pago tardío válido (QR `active`, `expires_at` ya pasó sin haber corrido el job) | `paid_at > expires_at` | `applied`, `was_late = true` | Venta a `paid`. |
| Pago adicional real (venta ya `paid`, otro `transactionId`) | Venta `paid` | `extra_payment` | Registrar. No cambiar la venta. Revisar devolución. |
| Monto distinto | `amount_cents` distinto | `mismatch` | Registrar. No cambiar la venta. Revisar. |
| Evento sin pago asociado (p. ej. intento `creating` cuyo QR aún no se guardó) | No hay `codi_qr_id` en `payments` | `unmatched` | Se reevalúa al resolver con `resolve_uncertain_payment`. |
| Evento de otro tipo | `event_type` distinto | `ignored` | Registrar. Responder 200. |
| Notificación con firma inválida | Verificación previa al SQL | No se registra | Responder 400. |

**Por qué un pago extra no reabre la venta:** la venta ya tiene un pago verificado. Aplicar otro cambiaría el monto cobrado sin que nadie lo decida. El caso queda registrado para revisión.

---

## 11. Permisos, RLS y `search_path`

```sql
-- RLS en todas las tablas, sin políticas: anon y authenticated no leen ni escriben.
alter table public.products       enable row level security;
alter table public.sales          enable row level security;
alter table public.sale_items     enable row level security;
alter table public.payments       enable row level security;
alter table public.payment_events enable row level security;

revoke all on public.sales, public.sale_items, public.payments, public.payment_events
  from anon, authenticated;

-- Funciones: nadie excepto service_role puede ejecutarlas.
revoke execute on all functions in schema public from public, anon, authenticated;
grant  execute on function public.create_sale(jsonb, jsonb, integer)           to service_role;
grant  execute on function public.reserve_payment(uuid, integer)               to service_role;
grant  execute on function public.finish_payment(uuid, text, text, text)       to service_role;
grant  execute on function public.fail_payment(uuid, text, text)               to service_role;
grant  execute on function public.mark_stale_creating_payments(interval)       to service_role;
grant  execute on function public.expire_stale_payments(uuid)                  to service_role;
grant  execute on function public.process_codi_webhook(text, text, text, integer, timestamptz, jsonb, boolean) to service_role;
grant  execute on function public.resolve_uncertain_payment(uuid, jsonb)       to service_role;
-- apply_codi_event no se concede a nadie fuera del propietario.
```

- `service_role` omite RLS en Supabase. Por eso RLS sin políticas basta: el backend sigue funcionando y el resto de roles no tiene acceso.
- Todas las funciones usan `set search_path = ''` y nombres calificados. Así una función no puede resolver a un objeto de otro esquema.
- Las funciones de productos (lectura por `barcode` y `id`, alta) las define Martín. Si el escáner va a leer productos directo desde Supabase en el frontend, hay que decidirlo antes: **la recomendación es que pase por la API**, para no exponer precios en una política de lectura pública.

---

## 12. Índices y restricciones (resumen)

| Tabla | Índice o restricción | Propósito |
|---|---|---|
| `products` | `unique (barcode)` | Búsqueda por escáner. |
| `sales` | `unique (folio)` | Folio único. |
| `sales` | `index (status)` | Expiración y reportes simples. |
| `sale_items` | `unique (sale_id, product_id)` | Una línea por producto. |
| `payments` | `unique (reference)` | Referencia única. |
| `payments` | `unique (codi_qr_id)` | Un QR, un pago. |
| `payments` | `unique parcial (sale_id) where status in (creating, active)` | Un intento abierto por venta. |
| `payments` | `index (sale_id, created_at)` | Historial por venta. |
| `payments` | `index parcial (expires_at) where status = active` | Expiración eficiente. |
| `payments` | `index parcial (requested_at) where status = creating` | Marcado de intentos pendientes. |
| `payment_events` | `pk (provider_event_id)` | Idempotencia de webhooks. |
| `payment_events` | `index parcial (codi_qr_id) where outcome = unmatched` | Reevaluación al conciliar. |

---

## 13. Pruebas requeridas antes de aceptar el esquema

Ejecutar en una base de datos de prueba (no en producción). Cada caso debe ser un script SQL o una prueba automatizada.

1. **Folio:** dos ventas consecutivas obtienen folios consecutivos. Al llegar a `9999999` la siguiente falla.
2. **Precio:** `create_sale` usa el precio vigente. Si un `UPDATE` de precio espera en otra transacción, la venta no se confirma con un precio intermedio.
3. **Cantidades:** `productId` repetido se fusiona; total de línea > 99 falla con `PX011`.
4. **Un intento abierto:** insertar dos pagos `creating` para la misma venta: el segundo falla por el índice parcial.
5. **Reserva con QR vigente:** `reserve_payment` devuelve `reused = true` y no inserta nada.
6. **Reserva con QR vencido:** `reserve_payment` devuelve `ok = false`, y el pago queda `expired` y la venta `expired` (no se revierte).
7. **Evento duplicado:** `process_codi_webhook` con el mismo `provider_event_id` dos veces: la segunda devuelve `duplicate`, y no cambia nada.
8. **Monto distinto:** `mismatch`, la venta sigue `pending`.
9. **Pago tardío:** venta `expired`, pago `expired`, evento válido: `applied` con `was_late = true`, venta `paid`.
10. **Pago adicional:** venta `paid`, otro evento válido: `extra_payment`, venta sin cambios.
11. **Intento incierto:** `fail_payment(..., 'unknown')` deja `creating` con marca. `reserve_payment` lanza `PX006`. `mark_stale_creating_payments` no cambia `status`.
12. **Conciliación sin evidencia:** `resolve_uncertain_payment` con evidencia de monto distinto lanza `PX010`, y el pago sigue igual.
13. **Conciliación con evidencia:** se vincula el QR, se reevalúan los eventos `unmatched` y el pago queda `paid` si corresponde.
14. **Check constraints:** `status = 'paid'` con `paid_at` nulo falla. `status = 'active'` sin `expires_at` falla. `expiration_seconds = 0` falla.
15. **Permisos:** una sesión `authenticated` no puede ejecutar `create_sale` ni leer `payments`.
16. **Borrado:** `delete` sobre `sales` o `payments` falla con `PX014`.
17. **Concurrencia:** dos llamadas simultáneas a `reserve_payment` para la misma venta: una crea el pago, la otra recibe `PX005`.

---

## 14. Preguntas abiertas

Para Martín:

1. ¿Confirmas el esquema de `products` (§3), incluido el borrado lógico y la unicidad de `barcode` también para productos dados de baja?
2. ¿Quién ejecuta las migraciones y en qué orden? Propuesta: `products` y la secuencia primero; luego `sales`, `sale_items`, `payments`, `payment_events`; después funciones y triggers.
3. ¿Usas `@supabase/supabase-js` para productos? Las funciones de ventas se llaman con `.rpc(...)`, sin depender de `pg`.
4. ¿Confirmas que el escáner consulta productos a través de la API y no directo desde Supabase (§11)?

Para Ulisses (pendientes con pey):

5. Confirmar el endpoint de consulta de un QR y si devuelve "no encontrado" de forma autoritativa (`api-contract.md`, §5.2, punto 6). Sin esto, la conciliación solo puede resolverse con un webhook verificado.
6. Confirmar la política de reintentos de webhooks, para saber cuánto tiempo puede tardar un pago tardío en llegar.
