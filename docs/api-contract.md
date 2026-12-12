# Contrato de API

Dinero siempre en **centavos enteros** (`price_cents`). Errores: `{ "error": "mensaje" }`.

## Productos (Martín — `backend/routes/products.js`)

Producto: `{ id, barcode, name, price_cents }`. Solo se listan productos activos.

| Método | Ruta | Cuerpo | Respuestas |
|---|---|---|---|
| GET | `/api/products/barcode/:barcode` | — | 200 producto · 404 no existe/desactivado · 400 código inválido |
| POST | `/api/products` | `{ barcode, name, price_cents }` | 201 producto · 400 validación · 409 código duplicado · 429 límite |
| PUT | `/api/products/:id` | cualquiera de `barcode`, `name`, `price_cents` | 200 producto · 400 · 404 · 409 |
| DELETE | `/api/products/:id` | — | 200 `{ ok: true }` (desactiva, no borra) · 404 |

Reglas: `barcode` 1–64 caracteres (se recorta); `name` 1–120; `price_cents` entero 1–100 000 000.
Si se hace POST con el código de un producto desactivado, se reactiva con los datos nuevos.
Las escrituras tienen límite de 60 por minuto por IP (en Render requiere `app.set("trust proxy", 1)`).

## Ventas y pagos (Ulisses)

Pendiente de documentar: `POST /api/sales`, `POST /api/sales/:id/payment`, `GET /api/sales/:id`, `POST /api/webhooks/pey`.
Tablas disponibles: `sales` (`status`: `pending`/`paid`, `payment_reference` única) y `sale_items`
(`unit_price_cents` y `product_name` se copian al vender). Ver `database/001_products_sales.sql`.
