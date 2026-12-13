# API de ventas: pruebas manuales con Postman (localhost)

Endpoints implementados (Ulisses, rama `feature/codi-backend`):

- `POST /api/sales` crea una venta **pendiente** (RPC `create_sale`).
- `GET /api/sales/:id` consulta la venta, sus productos y su estado.

No generan QR ni cobran: no llaman a pey. El contrato está en `docs/api-contract.md` (§2.3 y §2.5).

> **Solo localhost.** Estas rutas todavía **no tienen autenticación ni límite de solicitudes** (`RATE_LIMITED`).
> Cualquiera que alcance el backend podría crear ventas. Resolverlo antes de publicar en Render.

> **Autenticación:** desde la implementación de `docs/auth-setup.md`, todas las peticiones de este documento requieren `Authorization: Bearer {{accessToken}}` (obtén el token como se explica allí). Sin él responden `401`.

## 1. Requisitos

`backend/.env` (valores reales solo en tu archivo local; nunca en commits):

```
PORT=3000
FRONTEND_URL=http://localhost:5173
SUPABASE_URL=<URL del proyecto>
SUPABASE_SERVICE_ROLE_KEY=<clave service_role>
MAX_SALE_TOTAL_CENTS=100000
```

- **`MAX_SALE_TOTAL_CENTS` es obligatoria**: si falta o no es un entero > 0, el backend **no arranca** y lo dice en consola.
- Migraciones 001 y 002 aplicadas en tu proyecto de Supabase.

```bash
cd backend
npm ci
npm run dev        # http://localhost:3000
```

Comprobación: `GET http://localhost:3000/api/health` → `200 {"status":"ok","message":"API Hackaton POS funcionando"}`.

## 2. Configuración de Postman

Crea un *Environment* con estas variables:

| Variable | Valor inicial |
|---|---|
| `baseUrl` | `http://localhost:3000` |
| `productId` | (vacío; se llena sola en el paso 1) |
| `saleId` | (vacío; se llena sola en el paso 2) |

En todas las peticiones con cuerpo: `Body` → `raw` → `JSON` (Postman añade `Content-Type: application/json`).

## 3. Flujo feliz

### Paso 1. Registrar un producto (módulo de Martín)

`POST {{baseUrl}}/api/products`

```json
{
  "barcode": "PRUEBA-0001",
  "name": "Cafe 250 g",
  "price_cents": 1800
}
```

Respuesta `201` (el `id` será distinto):

```json
{ "id": "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70", "barcode": "PRUEBA-0001", "name": "Cafe 250 g", "price_cents": 1800 }
```

Pestaña **Tests** (guarda el id automáticamente):

```javascript
pm.environment.set("productId", pm.response.json().id);
```

Si el código ya existe responde `409`; usa otro `barcode` o copia el `id` de un producto existente.

### Paso 2. Crear la venta

`POST {{baseUrl}}/api/sales`

```json
{
  "items": [
    { "productId": "{{productId}}", "quantity": 2 }
  ],
  "customer": { "name": "Cliente de prueba", "email": "prueba@example.com", "phone": "5512345678" }
}
```

`customer` es opcional. Respuesta **`201`**:

```json
{
  "id": "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
  "folio": "000001",
  "status": "pending",
  "totalCents": 3600,
  "currency": "MXN",
  "items": [
    {
      "productId": "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70",
      "name": "Cafe 250 g",
      "quantity": 2,
      "unitPriceCents": 1800,
      "subtotalCents": 3600
    }
  ],
  "createdAt": "2026-12-12T19:00:00.123Z"
}
```

Qué comprobar:

- `totalCents` = `quantity × price_cents` del producto **registrado en la base de datos** (2 × 1800 = 3600).
- **No** aparecen `customer`, nombre, correo ni teléfono en la respuesta.
- `folio` es una cadena de 6 dígitos y sube de uno en uno.

Pestaña **Tests**:

```javascript
pm.environment.set("saleId", pm.response.json().id);
pm.test("201 y pendiente", () => {
  pm.response.to.have.status(201);
  pm.expect(pm.response.json().status).to.eql("pending");
});
```

### Paso 3. Consultar la venta

`GET {{baseUrl}}/api/sales/{{saleId}}` (sin cuerpo). Respuesta **`200`** (cabecera `Cache-Control: no-store`):

```json
{
  "id": "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
  "folio": "000001",
  "status": "pending",
  "totalCents": 3600,
  "currency": "MXN",
  "items": [
    { "productId": "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70", "name": "Cafe 250 g", "quantity": 2, "unitPriceCents": 1800, "subtotalCents": 3600 }
  ],
  "paymentStatus": "none",
  "paidAt": null,
  "expiresAt": null,
  "createdAt": "2026-12-12T19:00:00.123Z"
}
```

`paymentStatus` es `none` hasta que exista un intento de cobro (todavía no implementado).

## 4. Casos de error (todos con el formato `{ "error": { "code", "message", "details?" } }`)

| # | Petición | Respuesta esperada |
|---|---|---|
| 1 | `POST /api/sales` con `{ "items": [] }` | `400` `VALIDATION_ERROR`, `details.field = "items"` |
| 2 | `items[0].quantity = 0` (o `100`, `1.5`, `"2"`) | `400` `VALIDATION_ERROR`, `details.field = "items[0].quantity"` |
| 3 | `items[0].productId = "abc"` | `400` `VALIDATION_ERROR`, `details.field = "items[0].productId"` |
| 4 | `productId` válido pero inexistente, p. ej. `"11111111-2222-4333-8444-555555555555"` | `404` `PRODUCT_NOT_FOUND` |
| 5 | Un producto dado de baja (`DELETE /api/products/:id` y luego vender) | `404` `PRODUCT_NOT_FOUND` |
| 6 | Total sobre el límite: el producto de 1800 centavos con `quantity: 99` → 178 200 > 100 000 | `400` `VALIDATION_ERROR`, `details = { "reason": "SALE_TOTAL_EXCEEDED", "maxTotalCents": 100000 }` |
| 7 | El mismo producto dos veces (`quantity` 60 y 60) | `400` `VALIDATION_ERROR` (la fusión supera 99) |
| 8 | `customer.phone = "123"` o `customer.email = "no-es-correo"` | `400` `VALIDATION_ERROR`, `details.field = "customer.phone"` / `"customer.email"` |
| 9 | Cuerpo JSON mal formado, p. ej. `{ "items": [` | `400` `INVALID_JSON` |
| 10 | `GET /api/sales/abc` | `400` `VALIDATION_ERROR`, `details.field = "id"` |
| 11 | `GET /api/sales/00000000-0000-4000-8000-000000000000` | `404` `SALE_NOT_FOUND` |
| 12 | `GET /api/nada` | `404` `NOT_FOUND` |

Ejemplo del caso 6:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "El total de la venta supera el límite permitido.",
    "details": { "reason": "SALE_TOTAL_EXCEEDED", "maxTotalCents": 100000 }
  }
}
```

### Comprobaciones de seguridad (deben cumplirse)

- **Precio manipulado:** envía `{ "items": [{ "productId": "{{productId}}", "quantity": 2, "priceCents": 1, "unitPriceCents": 1 }], "totalCents": 1 }`. El total debe seguir siendo 3600: el servidor ignora esos campos.
- **Sin filtraciones:** ninguna respuesta de error contiene nombres de tablas, restricciones, mensajes de PostgreSQL ni rutas de archivos.
- **Cambio de precio:** si cambias el precio con `PUT /api/products/:id`, las ventas **ya creadas** conservan el precio con el que se vendieron; las nuevas usan el vigente.

## 5. Equivalentes con cURL

```bash
curl -s -X POST http://localhost:3000/api/sales \
  -H "Content-Type: application/json" \
  -d '{"items":[{"productId":"<ID_DEL_PRODUCTO>","quantity":2}]}'

curl -s http://localhost:3000/api/sales/<ID_DE_LA_VENTA>
```

## 6. Si algo no responde como se espera

| Síntoma | Causa probable |
|---|---|
| El backend se cierra al arrancar con `Falta MAX_SALE_TOTAL_CENTS` | Añade `MAX_SALE_TOTAL_CENTS=100000` a `backend/.env`. |
| `500 INTERNAL_ERROR` en toda venta | Faltan `SUPABASE_URL` o `SUPABASE_SERVICE_ROLE_KEY`, o las migraciones 001/002 no están aplicadas. La consola del backend registra solo el tipo de fallo (`PGRST202` = la función no existe), nunca el mensaje de la base de datos. |
| `500` solo al crear con un producto válido | Revisa en la consola el código de `[sales] fallo de base de datos`. |
| `404 PRODUCT_NOT_FOUND` con un producto recién creado | El `productId` es el `id` (UUID) del producto, **no** el código de barras. |
