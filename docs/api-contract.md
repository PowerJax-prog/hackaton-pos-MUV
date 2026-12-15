# Contrato de API — Hackathon POS

Estado: **v0.3 — integrado en `integration/pos` (2026-12-14)**. Responsable: Ulisses (backend, ventas, pey/CoDi, webhooks).
Los detalles marcados como **PROVISIONAL** requieren aprobación de Martín (productos, Supabase) o Verónica (frontend, caja).
Los detalles marcados como **PENDIENTE** no están implementados todavía.

Este documento no contiene secretos. Las variables de entorno se describen solo por nombre.

---

## 1. Convenciones

- JSON en **camelCase**.
- Dinero en la API y en la base de datos: enteros en **centavos MXN** (`priceCents`, `totalCents`, `unitPriceCents`, `amountCents`). El backend convierte a pesos decimales solo al llamar a pey (`150.00`).
- Fechas: ISO 8601 en UTC (`2026-12-11T18:00:00Z`). El frontend las muestra en la zona horaria local.
- IDs: UUID. `folio` es una cadena de 6 dígitos. `reference` tiene formato `PAY-000123-1`.
- Rutas en inglés, según CLAUDE.md.
- El navegador **nunca** envía precios ni totales. El servidor calcula todo a partir de `productId` y `quantity`.
- Base: `/api`. `GET /api/health` no cambia.
- **Datos personales:** la API no devuelve datos del cliente (nombre, email, teléfono) en ninguna respuesta. El cliente los captura en el frontend y los usa para compartir el recibo.

### Formato de error

```json
{
  "error": {
    "code": "PRODUCT_NOT_FOUND",
    "message": "No existe producto con ese código de barras.",
    "details": {}
  }
}
```

`details` es opcional. Nunca incluye trazas, claves, cuerpos de pey ni mensajes internos de la base de datos.

### Códigos HTTP y códigos de error

| HTTP | Código | Cuándo |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Entrada inválida (campos, tipos, rangos, total fuera de límite). |
| 400 | `INVALID_JSON` | Cuerpo JSON mal formado. |
| 400 | `WEBHOOK_SIGNATURE_INVALID` | Firma de webhook inválida o ausente. **PROVISIONAL** (ver §6.4). |
| 404 | `NOT_FOUND` | Ruta inexistente. |
| 404 | `PRODUCT_NOT_FOUND` | Código de barras o `productId` inexistente. |
| 404 | `SALE_NOT_FOUND` | `saleId` inexistente. |
| 409 | `PRODUCT_BARCODE_EXISTS` | Código de barras ya registrado. **PROVISIONAL** (Martín). |
| 409 | `SALE_NOT_PENDING` | La venta ya está pagada. |
| 409 | `SALE_EXPIRED` | La venta venció. Para cobrar, crear una venta nueva. |
| 409 | `PAYMENT_IN_PROGRESS` | Ya se está generando el QR de esta venta. Consultar `GET` y no reintentar de inmediato. |
| 409 | `PAYMENT_PENDING_RECONCILIATION` | Un intento anterior tuvo resultado incierto. No se crea otro QR hasta conciliar. |
| 413 | `BAD_REQUEST` | Cuerpo demasiado grande. |
| 429 | `RATE_LIMITED` | Demasiadas solicitudes (límites de §1.9). Incluye `Retry-After`; el frontend lo respeta. **Implementado** (los productos de Martín devuelven 429 con `{ "error": "texto" }`). |
| 500 | `INTERNAL_ERROR` | Error no controlado. Sin detalles al cliente. |
| 502 | `PAYMENT_PROVIDER_ERROR` | pey rechazó la solicitud con un código que garantiza que **no se creó QR**. |
| 503 | `PAYMENT_PROVIDER_UNAVAILABLE` | Resultado incierto: timeout, error de red, 5xx o respuesta incompleta de pey. El QR pudo crearse. |

---

## 1.9 Autenticación y límites (**implementado**)

Todas las rutas de `/api/products`, `/api/sales` (incluido `/payment`) y `/api/auth` exigen sesión del cajero:

```
Authorization: Bearer <access_token de Supabase Auth>
```

| Ruta | Acceso |
|---|---|
| `GET /api/health` | Público. |
| `POST /api/webhooks/pey` | Sin sesión; autenticado por firma Standard Webhooks (§6). |
| `GET /api/auth/me` | Sesión. Devuelve `{ "user": { "id": "…" } }` (comprobar sesión). **No** devuelve la IP del cliente: `req.ip` se usa solo en los límites de solicitudes. |
| `/api/products/*`, `/api/sales/*` | Sesión y usuario en `POS_ALLOWED_USER_IDS`. |

Errores (formato `{ "error": { "code", "message" } }`):

| HTTP | Código | Significado |
|---|---|---|
| 401 | `UNAUTHENTICATED` | Token ausente, mal formado, inválido, vencido o revocado. Incluye `WWW-Authenticate: Bearer`. |
| 403 | `FORBIDDEN` | Token válido pero usuario fuera de la lista blanca (o sesión anónima). |
| 429 | `RATE_LIMITED` | Demasiadas solicitudes. Incluye `Retry-After` (segundos). |
| 503 | `AUTH_NOT_CONFIGURED` | Falta `SUPABASE_URL`, `SUPABASE_ANON_KEY` o `POS_ALLOWED_USER_IDS`: las rutas protegidas quedan **bloqueadas**. |
| 503 | `AUTH_UNAVAILABLE` | Supabase Auth no respondió; no se concede acceso. El frontend puede reintentar. |

Límites por minuto (en memoria, una instancia): 600 por IP antes de autenticar; 300 por cajero; 30 ventas nuevas por cajero; **6 solicitudes de QR por cajero y 3 por cajero y venta**; alertas de pago 30 por cajero; webhook 600 por IP. Los errores de productos (módulo de Martín) conservan su formato propio `{ "error": "texto" }`, sin `detail`. El router de productos mantiene además su límite interno de escrituras.

Todas las secciones de rutas de abajo se leen con esta autenticación añadida, salvo `/api/health` y el webhook.

---

## 2. Endpoints

| Método y ruta | Responsable | Descripción |
|---|---|---|
| `GET /api/health` | Ulisses | Existente. Sin cambios. |
| `GET /api/products` | Martín | Catálogo paginado con búsqueda y filtro de estado (§2.2d). |
| `GET /api/products/barcode/:barcode` | Martín | Consultar producto por código. |
| `POST /api/products` | Martín | Registrar producto. |
| `PUT /api/products/:id` | Martín | Editar producto. **Implementado por Martín; no estaba en la propuesta inicial.** |
| `DELETE /api/products/:id` | Martín | Desactivar producto (no borra). **Implementado por Martín; no estaba en la propuesta inicial.** |
| `POST /api/sales` | Ulisses | Crear venta pendiente. |
| `POST /api/sales/:id/payment` | Ulisses | Generar QR CoDi para la venta. |
| `GET /api/sales/:id` | Ulisses | Consultar estado de la venta (sondeo desde caja). |
| `POST /api/webhooks/pey` | Ulisses | Recibir notificaciones de pey. **Implementado** (§2.6; pendiente de prueba con pago real). |

### 2.1 `GET /api/products/barcode/:barcode` — PROVISIONAL (Martín)

Respuesta 200:

```json
{
  "id": "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70",
  "barcode": "7501055363124",
  "name": "Cafe 250 g",
  "priceCents": 7500
}
```

Errores: 404 `PRODUCT_NOT_FOUND`. `barcode`: de 8 a 14 dígitos (**PROVISIONAL**).

### 2.2 `POST /api/products` — PROVISIONAL (Martín)

Entrada: `{ "barcode": "7501055363124", "name": "Cafe 250 g", "priceCents": 7500 }`

Reglas: `name` de 1 a 120 caracteres; `priceCents` entero de 0 a 10000000 (**PROVISIONAL**).

Respuesta 201: mismo objeto que §2.1. Errores: 400 `VALIDATION_ERROR`, 409 `PRODUCT_BARCODE_EXISTS`.

### 2.2b Productos: implementación real integrada (Martín, `backend/routes/products.js`)

> **Estado:** código integrado el 2026-12-12 desde `origin/feature/productos-scanner` (commit `594bdb1`).
> §2.1 y §2.2 siguen siendo la **propuesta de contrato externo** (camelCase y errores con `code`). Esta sección
> documenta lo que el servidor devuelve **hoy**. El formato externo **no se ha cambiado**: está pendiente de confirmar con Verónica (ver §2.2c).

Producto devuelto: `{ "id": "<uuid>", "barcode": "...", "name": "...", "price_cents": 7500 }`. La consulta por código y el alta/edición devuelven solo productos activos; el listado `GET /api/products` (§2.2d) añade `active`.

| Método | Ruta | Cuerpo | Respuestas reales |
|---|---|---|---|
| GET | `/api/products/barcode/:barcode` | — | 200 producto · 400 `{error}` código inválido · 404 `{error}` no existe o desactivado |
| POST | `/api/products` | `{ barcode, name, price_cents }` | 201 producto · 400 · 409 código duplicado · 429 límite · si el código pertenece a un producto desactivado, **lo reactiva** y responde 201 |
| PUT | `/api/products/:id` | cualquiera de `barcode`, `name`, `price_cents` | 200 producto · 400 (incluye `id` inválido y "Nada que actualizar") · 404 · 409 · 429 |
| DELETE | `/api/products/:id` | — | 200 `{ "ok": true }` (desactiva, no borra) · 400 · 404 · 429 |

Reglas reales: `barcode` de 1 a 64 caracteres (se recorta, texto libre); `name` de 1 a 120; `price_cents` entero de 1 a 100 000 000.
Errores: `{ "error": "mensaje" }` (sin `code`). En 500 por base de datos: `{ "error": "Error de base de datos" }` (el mensaje de Supabase ya **no** se devuelve; solo se registra el código SQLSTATE).
Las rutas exigen sesión de cajero (§1.9): sin token → 401 y fuera de la lista blanca → 403, con el formato `{ "error": { "code", "message" } }` del middleware de autenticación (distinto del de productos).
Las escrituras (POST, PUT, DELETE) tienen un límite de 60 por minuto por IP, en memoria, además de los límites generales de §1.9.

### 2.2d `GET /api/products` — catálogo persistente (IMPLEMENTADO)

Lista los productos de Supabase para que la pantalla Productos no dependa de lo escaneado en la sesión.
Misma autenticación (§1.9) y mismos límites generales que el resto de `/api/products`; es de solo lectura.

Parámetros de query (todos opcionales):

| Parámetro | Valores | Por defecto |
|---|---|---|
| `q` | Texto de hasta 64 caracteres; coincidencia parcial, sin distinguir mayúsculas, en `name` **o** `barcode`. Los caracteres `, ( ) * % _ \ "` se reemplazan por espacio. | sin filtro |
| `status` | `active` · `inactive` · `all` | `active` |
| `limit` | entero 1 a 100 | 25 |
| `offset` | entero 0 a 100 000 | 0 |

Respuesta 200 (orden por `name` y luego `id`, estable entre páginas):

```json
{
  "products": [{ "id": "<uuid>", "barcode": "7501055300075", "name": "Refresco 600ml", "price_cents": 1800, "active": true }],
  "total": 57,
  "limit": 25,
  "offset": 0
}
```

`total` es el número de coincidencias (no de la página). Parámetros inválidos → 400 `{ "error": "..." }`. No se devuelven otras columnas.
Un producto desactivado puede reactivarse con `POST /api/products` y el mismo código (§2.2b).
Pruebas: `backend/test/products.test.js` (Supabase simulado; no prueba el orden/collation ni `ilike` reales de PostgreSQL).

### 2.2c Diferencias pendientes de aprobación del equipo (productos)

Nada de esto se ha cambiado unilateralmente. Responsables propuestos entre paréntesis.

| # | Tema | Propuesta §2.1/§2.2 (Ulisses) | Implementación real (Martín) | Decisión pendiente |
|---|---|---|---|---|
| 1 | Nombre del campo de precio | `priceCents` | `price_cents` | Un solo formato externo para productos **y** ventas (Verónica confirma; hay un acuerdo preliminar de snake_case en la base de datos y las RPC). |
| 2 | Formato de error | `{ "error": { "code", "message" } }` (§1) | `{ "error": "mensaje" }` | Unificar con Verónica; el frontend de productos de Martín ya consume el formato actual. |
| 3 | Códigos de error | `PRODUCT_NOT_FOUND`, `PRODUCT_BARCODE_EXISTS`, `VALIDATION_ERROR` | No hay `code` | Igual que el punto 2. |
| 4 | Validación de `barcode` | 8 a 14 dígitos (provisional) | 1 a 64 caracteres | Se acordó 1–64 en la base de datos; falta actualizar §2.1. |
| 5 | Rango de precio | 0 a 10 000 000 (provisional) | 1 a 100 000 000 | La base de datos exige `unit_price_cents > 0` al vender: **precio 0 no es vendible**. |
| 6 | Precio vs límite de venta | — | Un producto puede costar hasta $1 000 000 | `MAX_SALE_TOTAL_CENTS=100000` ($1 000) es provisional: un producto de más de $1 000 no se podría vender en la demo. |
| 7 | Endpoints extra | No existían | `PUT /:id` y `DELETE /:id` (desactiva) | Aprobar o retirar; están fuera del MVP mínimo. |
| 8 | Reactivar con POST | `409 PRODUCT_BARCODE_EXISTS` si existe | Si el producto está desactivado, 201 y lo reactiva con los datos nuevos | Aprobar el comportamiento. |
| 9 | Identificador de venta | `productId` en `POST /api/sales` | El producto expone `id` | Compatible: `productId` = `id`. |

**Estado de integración (2026-12-14, `integration/pos`):**

- El frontend usa `price_cents` y el error de texto `{ "error": "mensaje" }` tal cual (`frontend/src/services/api.js` normaliza a `priceCents` internamente y entiende ambos formatos de error). Filas 1–3: **no se cambió el formato externo**; el contrato de ventas y pagos sigue en camelCase.
- Fila 7: `PUT /:id` y `DELETE /:id` **se usan** en la pantalla «Productos» del frontend (editar y desactivar). Fila 8: el alta con un código desactivado lo reactiva y el frontend lo trata como alta normal.
- Fila 6: el formulario de producto avisa si el precio supera `MAX_SALE_TOTAL_CENTS` (se puede guardar, pero no vender).
- No existe un listado de productos: la pantalla permite consultar por código y muestra los productos vistos o registrados en la sesión.

**Riesgos de seguridad del módulo de productos (estado actual):**
1. ~~Sin autenticación~~ **Resuelto:** `/api/products` exige sesión y usuario autorizado (§1.9). Sigue sin haber roles: cualquier cajero autorizado puede cambiar precios (ver `docs/auth-setup.md`).
2. ~~Límite por `req.ip` sin `trust proxy`~~ **Resuelto:** `app.set("trust proxy", TRUST_PROXY_HOPS)` en `src/app.js` (Render = 3, obligatorio con `RENDER=true`).
3. ~~500 con `detail`~~ **Resuelto:** ya no se devuelve el mensaje de Supabase.
4. **Abierto (bajo):** el mapa en memoria del límite de escrituras no elimina entradas viejas.
5. Un producto puede cambiar de precio entre el escaneo y la venta. Es seguro para el cobro (`create_sale` toma el precio vigente y lo congela en `sale_items`) y el frontend lo hace visible: si `totalCents` de la venta difiere del ticket, **no genera el QR** hasta que el cajero revise el importe (§9).

### 2.4 `POST /api/sales/:id/payment`

Sin cuerpo. Genera el QR CoDi de la venta.

**Reglas de idempotencia y vigencia:**

1. Si la venta tiene un pago **vigente** (estado `active` y `expiresAt` posterior a ahora), responde **200** con ese mismo QR. No crea otro.
2. Si la venta está `pending` y no tiene pago abierto, reserva el intento, llama a pey y responde **201**.
3. Si un intento está `creating` sin resultado conocido, responde **409 `PAYMENT_IN_PROGRESS`** (solicitud en curso) o **409 `PAYMENT_PENDING_RECONCILIATION`** (resultado incierto marcado para conciliación).
4. Si la venta está `expired`, responde **409 `SALE_EXPIRED`**. No se genera un QR nuevo para una venta vencida.
5. Si pey respondió con un rechazo que garantiza que no se creó QR (`not_created`), el intento queda `error` y la venta sigue `pending`. Un nuevo `POST` puede reintentar.
6. **No hay reintentos automáticos** del backend hacia pey. El frontend tampoco debe reintentar automáticamente tras un 503; debe consultar `GET /api/sales/:id`.

Respuesta 201 (o 200 si se reutiliza):

```json
{
  "saleId": "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
  "status": "pending",
  "payment": {
    "reference": "PAY-000123-1",
    "provider": "pey",
    "method": "CODI",
    "codiQrId": "IDC-…",
    "amountCents": 15000,
    "qrString": "00020101021…",
    "qrImage": "data:image/png;base64,iVBORw0KGgo…",
    "expiresAt": "2026-12-11T18:15:00Z"
  }
}
```

Solicitud que el backend envía a pey (ver §5): `amount` en pesos; `concept` = `Venta <folio>` (máximo 40 caracteres); `expiration` = `PAYMENT_EXPIRATION_SECONDS` (360 por defecto, mínimo 360, nunca 0); `numRef` = folio numérico sin ceros a la izquierda; `generateImage` = true; `metadata` = `{ "saleId": "…", "folio": "…" }`. No se envían datos personales.

Errores:

| HTTP | Código | Significado |
|---|---|---|
| 404 | `SALE_NOT_FOUND` | Venta inexistente. |
| 409 | `SALE_NOT_PENDING` | Venta ya pagada. |
| 409 | `SALE_EXPIRED` | Venta vencida. |
| 409 | `PAYMENT_IN_PROGRESS` | Solicitud en curso. |
| 409 | `PAYMENT_PENDING_RECONCILIATION` | Resultado incierto pendiente de conciliación. |
| 409 | `PAYMENT_STATE_CONFLICT` | El estado del cobro cambió durante la solicitud (RPC `PX008`). Consultar `GET /api/sales/:id`. |
| 400 | `VALIDATION_ERROR` | `id` que no es UUID (`details.field = "id"`). |
| 502 | `PAYMENT_PROVIDER_ERROR` | pey rechazó la solicitud. **No se creó QR.** |
| 503 | `PAYMENT_PROVIDER_UNAVAILABLE` | Resultado incierto. El intento queda marcado para conciliación. **No se crea otro QR automáticamente.** |
| 503 | `PAYMENT_PROVIDER_UNAVAILABLE` | También se usa si falta `CODI_API_KEY` (no se crea ningún intento) y si pey creó el QR pero no pudo guardarse (`finish_payment` falló o `QR_ID_CONFLICT`): el intento queda marcado para conciliación. |
| 500 | `INTERNAL_ERROR` | Fallo de base de datos o defecto local; sin detalles. |

**Implementado** en `backend/src/services/payments.service.js` y `backend/src/routes/sales.routes.js` (ver `docs/payments-api-postman.md`). Detalles:

- Respuestas con `Cache-Control: no-store`. El cuerpo de la petición se ignora: el importe sale de `reserve_payment` (`payments.amount_cents`).
- Orden: `reserve_payment` → una sola llamada a pey → `finish_payment`. Rechazo seguro → `fail_payment('not_created')` (502). Resultado incierto → `fail_payment('unknown')` (503). Error al guardar el QR → `fail_payment('unknown', 'FINISH_PAYMENT_FAILED')` (503). Ningún paso se reintenta automáticamente.
- Un fallo del propio `fail_payment` se registra (solo códigos) y la respuesta es igual; el intento queda `creating` y `reserve_payment` lo bloquea (`PX005`, luego `PX006` al marcarlo `mark_stale_creating_payments`).
- Esta ruta nunca marca la venta como pagada; solo lo hará el webhook verificado (pendiente).

### 2.5 `GET /api/sales/:id`

Respuesta 200:

```json
{
  "id": "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
  "folio": "000123",
  "status": "pending",
  "totalCents": 15000,
  "currency": "MXN",
  "items": [
    { "productId": "5b1e0c2a-…", "name": "Cafe 250 g", "quantity": 2, "unitPriceCents": 7500, "subtotalCents": 15000 }
  ],
  "paymentStatus": "active",
  "paymentSummary": {
    "receivedCents": 0,
    "extraPaymentCents": 0,
    "extraPaymentCount": 0,
    "mismatchedPaymentCents": 0,
    "mismatchedPaymentCount": 0,
    "paidLate": false,
    "pendingReconciliationCount": 0,
    "requiresReview": false
  },
  "paidAt": null,
  "expiresAt": "2026-12-11T18:06:00Z",
  "createdAt": "2026-12-11T18:00:00Z"
}
```

Reglas:

- No expone datos del cliente, IDs internos de pago, `metadata`, datos de pey ni notas de conciliación.
- `paymentStatus` (valores externos):

| Valor | Significado interno |
|---|---|
| `none` | Sin pago, o último intento con rechazo (`error`). |
| `pending_confirmation` | Intento `creating` (en curso o pendiente de conciliación). |
| `active` | QR vigente. |
| `expired` | QR venció sin pago verificado. |
| `paid` | Pago verificado. |

- `paymentSummary` (**campo nuevo, compatible**; el resto de la respuesta no cambia). Se calcula solo con eventos de pey de firma verificada guardados en la base de datos (`payment_events`) y con `payments.needs_reconciliation`; nunca con datos del navegador. Cada situación se cuenta por separado:

| Campo | Significado |
|---|---|
| `receivedCents` | Suma de pagos verificados **de importe correcto**: el que liquidó la venta (`applied`) más los adicionales (`extra_payment`). |
| `extraPaymentCents` / `extraPaymentCount` | Parte de lo anterior que es **excedente**: pagos verificados sobre una venta que ya estaba `paid`. |
| `mismatchedPaymentCents` / `mismatchedPaymentCount` | Pagos verificados con **importe distinto** al de la venta (`mismatch`). **No** suman a `receivedCents` ni a `extraPayment*`; la venta no cambia. |
| `paidLate` | `true` si el pago que liquidó la venta llegó después del vencimiento. Informativo: **no** activa `requiresReview`. |
| `pendingReconciliationCount` | Intentos de QR con resultado incierto (`needs_reconciliation`). Aún no se sabe si hubo cobro. |
| `requiresReview` | `true` si `extraPaymentCount > 0`, `mismatchedPaymentCount > 0` o `pendingReconciliationCount > 0`. |

  Reglas: `totalCents` y `status` **nunca cambian** por un pago adicional; el excedente solo aparece aquí. Un mismo `transactionId` se cuenta una vez (la base de datos lo tiene como clave primaria y el cálculo lo deduplica de nuevo). Los eventos sin QR conocido (`unmatched`) no pertenecen a ninguna venta y solo se ven en `GET /api/payment-alerts` (§2.5b). Por seguridad no se devuelven `transactionId`, `payload`, `codiQrId` ni datos bancarios. Si un importe guardado fuese inválido, la respuesta es 500 `INTERNAL_ERROR` en lugar de un resumen engañoso. **No hay devoluciones automáticas**: `requiresReview` solo avisa; el reembolso se decide y ejecuta fuera del sistema.
- Antes de responder, la consulta ejecuta el vencimiento de **esa** venta (ver §3.3), para que el estado no quede atrasado si el proceso de fondo no ha corrido.
- Frontend: sondeo cada 3 segundos mientras `status` sea `pending`; detener en `paid` o `expired`.
- `createdAt` se añadió (campo nuevo, compatible) para que el recibo muestre la fecha. **Pendiente de confirmar con Verónica.**
- La respuesta lleva `Cache-Control: no-store`.
- Errores: 400 `VALIDATION_ERROR` (`id` que no es UUID), 404 `SALE_NOT_FOUND`, 500 `INTERNAL_ERROR`.
- **Implementado** (ver `docs/sales-api-postman.md`). Las fechas salen en ISO 8601 UTC con milisegundos (`2026-12-11T18:00:00.000Z`).

### 2.5b `GET /api/payment-alerts` — IMPLEMENTADO

Consulta cobros que requieren revisión **aunque el cajero haya cerrado la pantalla de cobro**: todo sale de la base de datos. Solo lectura, misma autenticación (sesión + lista blanca) y `Cache-Control: no-store`. Límite: 30 por minuto por cajero.

Query opcional: `limit` (1 a 100, por defecto 50) y `since` (ISO 8601 con zona; usar `Z` o codificar `+` como `%2B`) sobre la fecha en que se detectó la alerta.

```json
{
  "alerts": [
    {
      "type": "extra_payment",
      "saleId": "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
      "folio": "000079",
      "saleTotalCents": 1,
      "amountCents": 1,
      "transactionId": "…",
      "paidAt": "2026-12-13T19:00:00.000Z",
      "detectedAt": "2026-12-13T19:05:00.000Z"
    }
  ],
  "count": 1,
  "counts": { "extra_payment": 1, "amount_mismatch": 0, "unmatched_payment": 0, "pending_reconciliation": 0 },
  "truncated": false,
  "generatedAt": "2026-12-13T20:00:00.000Z"
}
```

| `type` | Qué es | `saleId` / `folio` |
|---|---|---|
| `extra_payment` | Pago verificado de importe correcto sobre una venta ya pagada. | Sí |
| `amount_mismatch` | Pago verificado con importe distinto; la venta no cambió. | Sí |
| `unmatched_payment` | Pago verificado sin QR conocido. | `null` |
| `pending_reconciliation` | Intento de QR con resultado incierto; `transactionId` y `paidAt` son `null`. | Sí |

Más recientes primero. `truncated: true` indica que hay más que `limit`. `transactionId` es el identificador de operación de pey (sirve para ubicar el pago en el portal); no se devuelve ningún dato de cuenta, `payload`, `codiQrId` ni datos del cliente. Errores: 400 `VALIDATION_ERROR` (`limit` o `since` inválidos), 401, 403, 429, 500.

**Limitación actual:** no existe aún "marcar como revisada": una alerta permanece mientras exista el evento. Ver §8.

### 2.6 `POST /api/webhooks/pey` — IMPLEMENTADO (pendiente de prueba real)

Además: 400 `WEBHOOK_SOURCE_MISMATCH` si se configuró `PEY_API_KEY_ID` / `PEY_BANK_ACCOUNT_ID` y el evento firmado trae otro valor.

Ver §6 y `docs/webhooks-pey.md` (configuración en el portal y Render). Respuestas: 200 (con `outcome`), 400 `WEBHOOK_SIGNATURE_INVALID`, 400 `WEBHOOK_PAYLOAD_INVALID`, 503 `WEBHOOK_TEMPORARILY_UNAVAILABLE`, 503 `WEBHOOK_NOT_CONFIGURED`. Requiere cuerpo sin procesar y verificación de firma antes de cualquier cambio de estado.

---

## 3. Estados y vencimientos

### 3.1 Venta (`sales.status`)

| Estado | Significado | Transiciones permitidas |
|---|---|---|
| `pending` | Creada y sin pago verificado. Incluye ventas sin QR, que **no vencen por tiempo**. | → `paid` (pago verificado). → `expired` (su QR venció sin pago). |
| `paid` | Pago verificado. | Estado final. Pagos adicionales no cambian el estado. |
| `expired` | Su QR venció sin pago. | → `paid` **solo** si llega una notificación verificada de pago válido para ese QR (pago tardío). |

`cancelled` queda **pospuesto**.

### 3.2 Pago (`payments.status`)

| Estado | Significado |
|---|---|
| `creating` | Intento reservado antes de llamar a pey. Nunca vence por tiempo. |
| `active` | pey creó el QR. Se guarda `codiQrId`, `qrString`, `expiresAt`. |
| `expired` | `expiresAt` llegó sin pago verificado. **No bloquea** la aplicación de un pago tardío verificado. |
| `paid` | Pago verificado. |
| `error` | pey rechazó la solicitud (`not_created`). No se creó QR. |

**QR vigente:** `status = 'active'`, `codiQrId` presente y `expiresAt > now()` según el reloj de la base de datos. Solo un QR vigente permite respuesta 200 en §2.4.

**Intento incierto:** `creating` con `needs_reconciliation = true`. Se marca cuando pey responde `unknown` (timeout, red, 5xx o respuesta incompleta).

### 3.3 Reglas de vencimiento (**no dependen solo del tiempo para el dinero**)

1. **Expiración de QR:** un job del backend (cada 30 segundos) y la consulta `GET` de una venta ejecutan `expire_stale_payments`. Ese proceso marca como `expired` los pagos `active` con `expiresAt <= now()`. Si la venta sigue `pending` y no tiene otro pago vigente, pasa a `expired`. Ambos cambios van en la misma transacción.
2. **Pagos tardíos:** expirar un QR **no rechaza** un pago verificado que llegue después. Si una notificación verificada coincide con el QR, la venta pasa de `expired` a `paid`, y el evento se marca `was_late = true`.
3. **Intentos inciertos:** un intento `creating` **nunca** pasa a `error` ni a `expired` por el paso del tiempo. Un job (cada 60 segundos) solo lo marca para conciliación (`needs_reconciliation`) si lleva más de 2 minutos sin resultado. El intento se resuelve únicamente con evidencia verificable (ver `docs/database-agreements.md`, §7.5).
4. **Ventas sin QR:** no vencen. Quedan `pending` hasta que se paguen. La cancelación queda pospuesta.

---

## 4. Validaciones y reglas de negocio

- Totales calculados solo en servidor, dentro de la transacción de creación.
- Monto del QR: `totalCents` debe ser mayor que 0 y coincidir con `payments.amount_cents` y con el total de la venta.
- Un solo intento abierto por venta (`creating` o `active`), garantizado por índice único parcial.
- Una venta `paid` no admite nuevos QR. Un pago adicional real se registra, no se aplica (§6.2).
- Límite opcional `MAX_SALE_TOTAL_CENTS` para evitar cobros involuntarios.

---

## 5. Integración con pey (verificada contra documentación oficial)

Fuentes:
- OpenAPI: https://docs.pey.mx/openapi.json
- Webhook CoDi QR: https://docs.pey.mx/docs/webhooks/codi/qr/
- Introducción a webhooks: https://docs.pey.mx/docs/webhooks/introduction/

### 5.1 Verificado

- URL base: `https://api.pey.mx`. No hay entorno de pruebas (la documentación dice "próximamente"). **Las pruebas usan producción con dinero real.**
- Autenticación: `Authorization: Bearer <API key>`.
- `POST /codi/qr`:
  - `amount`: número en **pesos MXN** (ej. `150.00`). Requerido. La documentación permite 0; nuestro POS no lo usa.
  - `concept`: máximo 40 caracteres.
  - `expiration`: entero en segundos. Nuestro POS exige **entre 360 y el valor configurado; nunca 0**.
  - `numRef`: cadena que cumple `^[0-9]{1,7}$`.
  - `generateImage`: booleano. Si es `true`, la respuesta incluye `qrImage` (PNG en base64).
  - `metadata`: máximo 50 claves; claves de hasta 40 caracteres; valores escalares de hasta 500 caracteres.
  - `bankAccountId`: opcional (ULID), debe estar `ACTIVE`.
  - Respuesta 201: `id` (IDC asignado por Banxico), `qrString`, `qrImage` (o `null`).
- Un QR puede pagarse **más de una vez** hasta que expire.
- Errores: cuerpo `{ "error": { "type", "requestId", … } }`. Tipos documentados: `INVALID_AMOUNT`, `INVALID_PARAMETER`, `INVALID_STATE`, `CALL_LIMIT_REACHED` (429), `SERVICE_UNAVAILABLE` (503), `INTERNAL_SERVER_ERROR` (500).
- Webhook `codi.qr.payment_received`: campos `amount`, `apiKeyId`, `bankAccountId`, `codiQrId`, `concept`, `datePaid` (Unix en segundos), `metadata`, `numRef`, `transactionId` (ULID, único por pago), `type`.
- Firma de webhooks: Standard Webhooks, con cuerpo sin procesar.

### 5.2 Pendiente de verificar antes de cobrar

1. Nombres exactos de los headers `webhook-timestamp` y `webhook-signature`, y formato del secreto `whsec_…`. En la documentación leída solo aparece `webhook-id` por nombre.
2. Política de reintentos de webhooks (no publicada). Probar con el servidor en frío de Render.
3. Si el secreto del webhook es por API key y cómo se configura en el portal. El dato proviene de una fuente de terceros.
4. Monto mínimo real en CoDi QR. Propuesta de prueba: 0.01 MXN, solo con autorización explícita.
5. Si pey acepta idempotencia por header en `POST /codi/qr`, y si existe cancelación de QR. No aparecen en la documentación leída.
6. **Consulta de estado de un QR** para conciliación. Endpoint probable: `GET /transaction/codi/qr/{id}`. Verificar, incluido si existe una respuesta **"no encontrado" autoritativa**. Sin esa confirmación, un QR no encontrado **no** se usa como evidencia de que no se creó.
7. Changelog "Introducción" y webhook de link de pago: no leídos.

### 5.3 Clasificación de resultados del cliente

El cliente (`backend/src/integrations/pey/pey.client.js`) no reintenta. Clasifica cada resultado con `outcome`:

| `outcome` | Casos | ¿Permite crear otro QR? |
|---|---|---|
| `not_sent` | Validación local, configuración, URL no HTTPS. No se llamó a pey. | Sí, tras corregir. |
| `not_created` | HTTP 400, 401, 403, 404, 422 o 429. | Sí, tras corregir la causa. |
| `unknown` | Timeout, error de red, redirección bloqueada, HTTP 5xx, cualquier otro código no listado (408, 409, 418, 502, etc.), o 2xx con cuerpo ilegible o incompleto. | **No.** Conciliar primero. |

Un fallo al leer el cuerpo de una respuesta 2xx se clasifica como `unknown`. Un fallo al leer el cuerpo de un 4xx sigue siendo `not_created` si el código HTTP está en la lista.

**Seguridad de la llamada:**

- `redirect: "error"`: una redirección no se sigue. La clave y el cobro no se reenvían a otro destino.
- URL base solo con `https://`. `http://` solo para loopback (`localhost`, `127.0.0.1`, `[::1]`) con `PEY_ALLOW_INSECURE_LOOPBACK=true`, y nunca con credenciales reales. Las URLs con credenciales, query o fragmento se rechazan.
- Los errores no incluyen `cause`, cuerpos de respuesta ni la clave.

---

## 6. Webhooks y conciliación (**webhook implementado; conciliación manual pendiente**)

### 6.1 Principios

- Responder 200 solo después de que el evento quede registrado y, si aplica, aplicado, en una misma transacción.
- Responder 5xx si falla la base de datos, para que pey pueda reintentar. La política de reintentos está pendiente de verificar (§5.2).
- Idempotente: el mismo evento no cambia el resultado dos veces.
- Nunca marcar `paid` por una acción del frontend, al generar el QR ni al escanearlo.
- Solo se aplica un evento cuya firma fue verificada antes de tocar la base de datos.

### 6.2 Resultados posibles de un evento verificado

| Resultado | Condición | Efecto | Respuesta |
|---|---|---|---|
| `applied` | Monto válido, QR de la venta, venta `pending` o `expired`. | Venta `paid`. `was_late = true` si llegó después del vencimiento. | 200 |
| `duplicate` | Mismo `transactionId` ya registrado. | Ninguno. | 200 |
| `extra_payment` | Monto válido y QR de una venta **ya `paid`**. Es un pago real adicional. | Se registra; no se reaplica. Requiere revisión y posible devolución. | 200 |
| `mismatch` | Monto distinto al de la venta o del pago. | Se registra; la venta no cambia. Requiere revisión. | 200 |
| `unmatched` | No hay pago con ese `codiQrId`. Puede ser un intento `creating` cuyo `codiQrId` aún no se registró. | Se registra; se reevalúa al conciliar. | 200 |
| `ignored` | Tipo de evento no usado (p. ej. `bank.account.updated`). | Se registra. | 200 |

**Duplicado frente a pago adicional:** un webhook repetido tiene el mismo `transactionId`. Un pago adicional real tiene un `transactionId` distinto, aunque sea para el mismo QR.

### 6.3 Verificación antes de aplicar

1. Firma válida (§5.2, punto 1). Si no es válida, responder 400 `WEBHOOK_SIGNATURE_INVALID` sin registrar nada.
2. `codiQrId` corresponde a un pago registrado.
3. `amount * 100` igual a `payments.amount_cents`, e igual a `sales.total_cents`.
4. Si se envió `bankAccountId`, debe coincidir con el configurado.
5. Cambio atómico dentro de una transacción (ver `docs/database-agreements.md`, §8).

### 6.4 Firma inválida

Responder 400 `WEBHOOK_SIGNATURE_INVALID`. **PROVISIONAL**: confirmar con pey si reintenta ante 400.

### 6.5 Conciliación

- Un intento `creating` se resuelve **solo con evidencia verificable**: un webhook con firma válida que coincida con `numRef`, `saleId` y monto, o una consulta a pey que devuelva el mismo QR (**PENDIENTE**: confirmar el endpoint, §5.2 punto 6).
- Sin evidencia, el intento permanece `creating` con `needs_reconciliation = true`, y la venta no se marca como fallida.
- Un QR `active` se concilia comparando con pey al vencer, como respaldo del webhook.

---

## 7. Configuración (`backend/.env.example`)

| Variable | Obligatoria | Descripción |
|---|---|---|
| `PORT` | No | Puerto del servidor. Por defecto 3000. |
| `FRONTEND_URL` | No | Origen permitido por CORS. |
| `CODI_API_KEY` | Sí (para cobros) | API key de pey. Solo en backend. |
| `PEY_API_BASE_URL` | No | Por defecto `https://api.pey.mx`. Debe ser `https`. |
| `PEY_ALLOW_INSECURE_LOOPBACK` | No | `true` solo para pruebas locales contra un simulador en loopback. Por defecto `false`. |
| `PEY_TIMEOUT_MS` | No | Timeout de llamadas a pey. Por defecto 10000. |
| `PEY_WEBHOOK_SECRET` | Sí (para webhooks) | Secreto de verificación de firma. Solo en backend. |
| `PEY_BANK_ACCOUNT_ID` | No | Cuenta bancaria CoDi opcional. |
| `PAYMENT_EXPIRATION_SECONDS` | No | Vencimiento del QR. Por defecto **360** (6 min; es también el mínimo). No se acepta 0. |
| `MAX_SALE_TOTAL_CENTS` | **Sí (obligatoria; el backend no arranca sin ella)** | Límite de total por venta, en centavos. **PROVISIONAL: 100000 ($1 000).** La función SQL `create_sale` lo exige; `env.js` aún lo trata como opcional y debe pasarlo siempre. |
| `SUPABASE_URL` | Sí | URL del proyecto Supabase. Solo backend. Usado por `backend/supabase.js` (Martín); compartido con ventas y pagos. |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Clave de servicio. Solo backend, nunca en frontend ni en commits. |
| `SUPABASE_ANON_KEY` | Sí (auth) | Clave pública del proyecto, solo para validar tokens de cajeros. Nunca la `service_role`. |
| `POS_ALLOWED_USER_IDS` | Sí (auth) | UUID de cajeros autorizados, separados por comas. Vacía = rutas protegidas bloqueadas. |
| `TRUST_PROXY_HOPS` | No | Proxies de confianza delante del backend. **Render = 3** (verificado). **Obligatoria con `RENDER=true`**: si falta, está vacía o es inválida el backend no arranca. Local = 0 por defecto. Ver `docs/auth-setup.md` sección 5. |
| `PAYMENT_MAINTENANCE_ENABLED` | No | `true` por defecto: job que marca intentos estancados para conciliación. |
| `PEY_API_KEY_ID` | No | Si se define, el webhook rechaza eventos con otro `apiKeyId`. |

---

## 8. Pendientes de integración

- **Martín:** revisar `database/002_sales_payments.sql` (no modifica sus permisos sobre `products`). Ver `docs/database-agreements.md`.
- **Ulisses (opcional, mejora):** endpoint para **cancelar/invalidar** un QR emitido. Hoy no existe: cancelar en caja solo libera el ticket y el QR sigue siendo pagable hasta vencer (§9).
- **Pendiente (requiere migración nueva, no incluida):** estado «revisada» para alertas (`reviewed_at`/`reviewed_by` en `payment_events` y una RPC para marcarlas) e índice parcial sobre `payment_events (received_at) where outcome <> 'applied'`. Sin esto la lista de alertas es histórica y «vista» es solo un estado local del dispositivo. Ver `docs/payment-alerts.md`.
- **Todos:** prueba real de extremo a extremo con un pago CoDi (importe mínimo por confirmar), incluido un pago tardío, un pago repetido y un arranque en frío de Render.
- **Roles:** no existen roles de administrador y cajero. Cualquier usuario de `POS_ALLOWED_USER_IDS` puede cobrar **y** crear, editar o desactivar productos (cambiar precios). Fuera del MVP; documentado en `docs/auth-setup.md`.

---

## 9. Cliente del frontend (`frontend/src/services/api.js`) — compatibilidad

Todas las peticiones salen de `services/api.js` (cliente único) con `Authorization: Bearer <access_token de Supabase>` y un tiempo máximo de 75 s (arranque en frío de Render).

| Código | Qué hace el frontend |
|---|---|
| 401 | Cierra la sesión local (`expireSession`) y vuelve al login. El carrito y la venta pendiente de ese cajero se conservan y se recuperan al volver a entrar. |
| 403 | Pantalla «Sin acceso a la caja» con **Cerrar sesión** (usuario fuera de `POS_ALLOWED_USER_IDS`). |
| 429 | Muestra el mensaje con los segundos de `Retry-After`. El sondeo de cobro, el de alertas y el seguimiento de ventas esperan ese tiempo (mínimo 1 s, máximo 5 min) antes de reintentar. |
| 409 `PAYMENT_PENDING_RECONCILIATION`, `PAYMENT_IN_PROGRESS`; 503 `PAYMENT_PROVIDER_UNAVAILABLE` | Resultado **incierto**: nunca se reintenta solo ni se crea otro cobro. Ofrece «Verificar estado» (consulta `GET /sales/:id`) o descartar la venta (que sigue en seguimiento). |
| 502 `PAYMENT_PROVIDER_ERROR` | No se creó QR; el cajero puede reintentar. |
| 400, 404, 409 de productos | Se muestra el texto `error` del backend. |

**Ventas.** `POST /sales` envía solo `{ items: [{ productId, quantity }] }` (máx. 50 líneas, 1–99 por línea). Tras crear la venta (o recuperar una pendiente) el frontend compara `totalCents` con el ticket: si no coinciden **no genera el QR**, actualiza los precios del ticket con los de la venta (`items[].unitPriceCents`) y exige pulsar «Cobrar» de nuevo tras revisar. Una sola solicitud de cobro a la vez (guarda síncrona contra doble clic).

**QR.** `qrImage` acepta data URI, Base64 **sin prefijo** (PNG `iVBOR…` o JPEG `/9j/…`) o URL `https`; si falta o no carga, el QR se dibuja en el navegador a partir de `qrString`. El QR se **oculta** al confirmarse el pago, al llegar a `expiresAt` (el del backend, 360 s) o al pasar a `expired`.

**Cerrar el modal no invalida el QR** (no hay cancelación en el backend). El frontend lo dice explícitamente y mantiene la venta en **seguimiento**: la consulta con `GET /sales/:id` cada ~20 s (solo pestaña visible, respetando `Retry-After`) hasta `expiresAt` + 15 min, guardada en `localStorage` por cajero. Si se paga (también un pago tardío, `expired → paid`), abre el recibo si es la venta del ticket actual o la registra en «Avisos de pago». **`GET /api/payment-alerts` no informa de un pago tardío que liquida una venta** (solo de excedentes, importes distintos, pagos sin venta e intentos por conciliar), por eso este seguimiento vive en el cliente. Más allá de la ventana de 15 min un pago tardío solo se vería en el portal de pey.

**Resumen y alertas.** `paymentSummary` (§2.5) se conserva y se muestra en el recibo (excedente, importe distinto, conciliación pendiente; `paidLate` informativo). `GET /payment-alerts` se consulta al abrir la caja y cada 60 s (solo con la pestaña visible; mínimo 30 s entre lecturas), se muestra en la campana del encabezado y no se imprime ningún dato bancario. **No se imprime `transactionId` ni la referencia interna** en lo que se comparte con el cliente. «Marcar como vista» es local al dispositivo y así se rotula; el servidor sigue conservando la alerta.

**Recibo.** Se genera solo con `status === "paid"` de `GET /sales/:id`; folio, artículos, importes y fecha (`paidAt`) son los del backend. Nunca se rellenan con precios locales.

**Sesión.** Cerrar sesión voluntariamente borra carrito, venta pendiente, seguimiento y avisos de ese cajero; los datos se guardan con el id de usuario, de modo que otro cajero no los recupera.
