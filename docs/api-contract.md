# Contrato de API — Hackathon POS

Estado: **borrador (v0.2)**. Responsable: Ulisses (backend, ventas, pey/CoDi, webhooks).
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
| 429 | `RATE_LIMITED` | Demasiadas solicitudes. **PENDIENTE de implementación**: no existe todavía esta protección. |
| 500 | `INTERNAL_ERROR` | Error no controlado. Sin detalles al cliente. |
| 502 | `PAYMENT_PROVIDER_ERROR` | pey rechazó la solicitud con un código que garantiza que **no se creó QR**. |
| 503 | `PAYMENT_PROVIDER_UNAVAILABLE` | Resultado incierto: timeout, error de red, 5xx o respuesta incompleta de pey. El QR pudo crearse. |

---

## 2. Endpoints

| Método y ruta | Responsable | Descripción |
|---|---|---|
| `GET /api/health` | Ulisses | Existente. Sin cambios. |
| `GET /api/products/barcode/:barcode` | Martín | Consultar producto por código. |
| `POST /api/products` | Martín | Registrar producto. |
| `PUT /api/products/:id` | Martín | Editar producto. **Implementado por Martín; no estaba en la propuesta inicial.** |
| `DELETE /api/products/:id` | Martín | Desactivar producto (no borra). **Implementado por Martín; no estaba en la propuesta inicial.** |
| `POST /api/sales` | Ulisses | Crear venta pendiente. |
| `POST /api/sales/:id/payment` | Ulisses | Generar QR CoDi para la venta. |
| `GET /api/sales/:id` | Ulisses | Consultar estado de la venta (sondeo desde caja). |
| `POST /api/webhooks/pey` | Ulisses | Recibir notificaciones de pey. **PENDIENTE.** |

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

Producto devuelto: `{ "id": "<uuid>", "barcode": "...", "name": "...", "price_cents": 7500 }`. Solo se listan productos activos.

| Método | Ruta | Cuerpo | Respuestas reales |
|---|---|---|---|
| GET | `/api/products/barcode/:barcode` | — | 200 producto · 400 `{error}` código inválido · 404 `{error}` no existe o desactivado |
| POST | `/api/products` | `{ barcode, name, price_cents }` | 201 producto · 400 · 409 código duplicado · 429 límite · si el código pertenece a un producto desactivado, **lo reactiva** y responde 201 |
| PUT | `/api/products/:id` | cualquiera de `barcode`, `name`, `price_cents` | 200 producto · 400 (incluye `id` inválido y "Nada que actualizar") · 404 · 409 · 429 |
| DELETE | `/api/products/:id` | — | 200 `{ "ok": true }` (desactiva, no borra) · 400 · 404 · 429 |

Reglas reales: `barcode` de 1 a 64 caracteres (se recorta, texto libre); `name` de 1 a 120; `price_cents` entero de 1 a 100 000 000.
Errores: `{ "error": "mensaje" }` (sin `code`). En 500 por base de datos: `{ "error": "Error de base de datos", "detail": "<mensaje de Supabase>" }` (ver riesgos en §2.2c).
Las escrituras (POST, PUT, DELETE) tienen un límite de 60 por minuto por IP, en memoria.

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

**Riesgos de seguridad del módulo de productos (reportados, sin corregir; módulo de Martín):**
1. `POST`, `PUT` y `DELETE` no tienen autenticación: cualquiera que alcance el backend puede crear, editar o desactivar productos (incluido cambiar precios). CORS no sustituye la autenticación.
2. El límite de 60/min usa `req.ip` y `backend/index.js` **no** configura `trust proxy`. Detrás de Render, todos los clientes compartirían la IP del proxy: un solo cliente puede agotar el límite de todos (denegación del servicio de escritura), o el límite no distingue a nadie.
3. Los 500 de base de datos devuelven `detail: error.message` de Supabase al cliente (filtra nombres de tablas, restricciones y mensajes internos).
4. El mapa en memoria del límite nunca elimina entradas viejas (crecimiento sin límite con IPs distintas).
5. Un producto puede cambiar de precio entre el escaneo y la venta. Es seguro para el cobro: `create_sale` toma el precio vigente en el servidor y lo congela en `sale_items`.

### 2.3 `POST /api/sales`

Entrada:

```json
{
  "items": [
    { "productId": "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70", "quantity": 2 }
  ],
  "customer": { "name": "Juan", "email": "juan@example.com", "phone": "5512345678" }
}
```

Reglas de validación:

- `items`: de 1 a 50 líneas. Un `productId` repetido se fusiona sumando `quantity`.
- `quantity`: entero de 1 a 99 por línea (después de fusionar).
- `customer` es opcional. Se almacena para el recibo, pero **no se devuelve**. `name` máximo 100 caracteres; `email` con formato válido; `phone` de 10 dígitos.
- Si el total supera `MAX_SALE_TOTAL_CENTS` (cuando está configurado), responde 400 `VALIDATION_ERROR`.

Respuesta 201:

```json
{
  "id": "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
  "folio": "000123",
  "status": "pending",
  "totalCents": 15000,
  "currency": "MXN",
  "items": [
    {
      "productId": "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70",
      "name": "Cafe 250 g",
      "quantity": 2,
      "unitPriceCents": 7500,
      "subtotalCents": 15000
    }
  ],
  "createdAt": "2026-12-11T18:00:00Z"
}
```

Notas:

- El precio unitario se lee de la base de datos dentro de la transacción de creación y se guarda en `sale_items`.
- Errores: 400 `VALIDATION_ERROR`, 404 `PRODUCT_NOT_FOUND` (cualquier `productId` inexistente o dado de baja).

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

Solicitud que el backend envía a pey (ver §5): `amount` en pesos; `concept` = `Venta <folio>` (máximo 40 caracteres); `expiration` = `PAYMENT_EXPIRATION_SECONDS` (900 por defecto, mínimo 360, nunca 0); `numRef` = folio numérico sin ceros a la izquierda; `generateImage` = true; `metadata` = `{ "saleId": "…", "folio": "…" }`. No se envían datos personales.

Errores:

| HTTP | Código | Significado |
|---|---|---|
| 404 | `SALE_NOT_FOUND` | Venta inexistente. |
| 409 | `SALE_NOT_PENDING` | Venta ya pagada. |
| 409 | `SALE_EXPIRED` | Venta vencida. |
| 409 | `PAYMENT_IN_PROGRESS` | Solicitud en curso. |
| 409 | `PAYMENT_PENDING_RECONCILIATION` | Resultado incierto pendiente de conciliación. |
| 502 | `PAYMENT_PROVIDER_ERROR` | pey rechazó la solicitud. **No se creó QR.** |
| 503 | `PAYMENT_PROVIDER_UNAVAILABLE` | Resultado incierto. El intento queda marcado para conciliación. **No se crea otro QR automáticamente.** |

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
  "paidAt": null,
  "expiresAt": "2026-12-11T18:15:00Z"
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

- Antes de responder, la consulta ejecuta el vencimiento de **esa** venta (ver §3.3), para que el estado no quede atrasado si el proceso de fondo no ha corrido.
- Frontend: sondeo cada 3 segundos mientras `status` sea `pending`; detener en `paid` o `expired`.
- Errores: 404 `SALE_NOT_FOUND`.

### 2.6 `POST /api/webhooks/pey` — PENDIENTE

Ver §6. No está implementado. Requiere cuerpo sin procesar y verificación de firma antes de cualquier cambio de estado.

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

## 6. Webhooks y conciliación (**PENDIENTE de implementación**)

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
| `PAYMENT_EXPIRATION_SECONDS` | No | Vencimiento del QR. Por defecto **900**. Mínimo **360**. No se acepta 0. |
| `MAX_SALE_TOTAL_CENTS` | Sí (para vender) | Límite de total por venta, en centavos. **PROVISIONAL: 100000 ($1 000).** La función SQL `create_sale` lo exige; `env.js` aún lo trata como opcional y debe pasarlo siempre. |
| `SUPABASE_URL` | Sí | URL del proyecto Supabase. Solo backend. Usado por `backend/supabase.js` (Martín); compartido con ventas y pagos. |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Clave de servicio. Solo backend, nunca en frontend ni en commits. |

---

## 8. Pendientes de integración

- **Martín:** revisar `database/002_sales_payments.sql` (no modifica sus permisos sobre `products`), aprobar las diferencias de §2.2c y corregir los riesgos de seguridad listados allí. Ver `docs/database-agreements.md`.
- **Verónica:** mostrar `paymentStatus` (incluido `pending_confirmation`), `qrImage`/`qrString`, sondeo cada 3 segundos, no reintentar automáticamente tras 503, formato de recibo.
- **Ulisses:** implementar ventas, pagos, webhooks y conciliación tras aprobar el esquema y verificar la firma oficial.
- **Todos:** decidir la protección `RATE_LIMITED` (PENDIENTE) y la política de CORS para la demo.
