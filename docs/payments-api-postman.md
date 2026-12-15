# Pruebas manuales de `POST /api/sales/:id/payment` (Postman)

> **ADVERTENCIA — cobro real.** Con `CODI_API_KEY` real, este endpoint pide a pey un QR CoDi **verdadero**. Escanearlo y pagar desde un banco mueve dinero real. Ninguna prueba automatizada llama a pey. **No ejecutes los pasos 2 en adelante sin la aprobación expresa del responsable (Ulisses) y sin confirmar el monto mínimo permitido por pey.** El webhook ya existe (`docs/webhooks-pey.md`): si pey tiene configurada la URL pública, un pago real marcará la venta como `paid`; en local, sin URL pública, seguirá `pending`.

> **Autenticación:** desde la implementación de `docs/auth-setup.md`, todas las peticiones de este documento requieren `Authorization: Bearer {{accessToken}}` (obtén el token como se explica allí). Sin él responden `401`.

## 1. Requisitos

- Backend local: `cd backend && npm run dev` (puerto 3000), con `MAX_SALE_TOTAL_CENTS`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y migraciones 001 y 002 aplicadas.
- Para el flujo con pey real: `CODI_API_KEY` en `backend/.env`. Sin ella, el endpoint responde `503` y **no** crea ningún intento (prueba segura, caso A).
- Variable de Postman `baseUrl = http://localhost:3000` y `saleId` = el `id` devuelto por `POST /api/sales`.

## 2. Casos

| # | Petición | Resultado esperado |
|---|---|---|
| A | `POST {{baseUrl}}/api/sales/{{saleId}}/payment` **sin `CODI_API_KEY`** | `503` `PAYMENT_PROVIDER_UNAVAILABLE`. No se crea intento. **Seguro: no toca pey.** |
| B | `POST {{baseUrl}}/api/sales/abc/payment` | `400` `VALIDATION_ERROR`, `details.field = "id"`. |
| C | `POST` con un UUID inexistente | `404` `SALE_NOT_FOUND` (requiere `CODI_API_KEY` configurada; la reserva ocurre en la BD, no llama a pey). |
| D | `POST {{baseUrl}}/api/sales/{{saleId}}/payment` (**cobro real**, con aprobación) | `201` con `payment.qrString`, `payment.qrImage`, `payment.expiresAt`. `amountCents` = total de la venta (p. ej. `5000`). |
| E | Repetir D mientras el QR siga vigente (o doble clic) | `200` con el **mismo** `codiQrId` y `reference`. No crea otro cobro. |
| F | `GET {{baseUrl}}/api/sales/{{saleId}}` tras D | `status: "pending"`, `paymentStatus: "active"`, `expiresAt` presente. **No** `paid`. |
| G | Tras vencer el QR (`expiresAt`) y consultar `GET` | `status: "expired"`; un nuevo `POST` → `409` `SALE_EXPIRED`. |
| H | `POST` con intento incierto previo (timeout/5xx de pey) | `409` `PAYMENT_IN_PROGRESS` o `PAYMENT_PENDING_RECONCILIATION`. **No** se genera otro QR hasta conciliar. |
| I | `POST` sobre venta ya pagada | `409` `SALE_NOT_PENDING`. |

### Ejemplo de respuesta 201 / 200

```json
{
  "saleId": "f502726b-1336-4fd1-8b4a-1288cec90b5c",
  "status": "pending",
  "payment": {
    "reference": "PAY-000079-1",
    "provider": "pey",
    "method": "CODI",
    "codiQrId": "IDC-…",
    "amountCents": 5000,
    "qrString": "00020101021…",
    "qrImage": "data:image/png;base64,iVBORw0KGgo…",
    "expiresAt": "2026-12-12T20:15:00.000Z"
  }
}
```

### Ejemplos de error

```json
{ "error": { "code": "PAYMENT_PENDING_RECONCILIATION", "message": "Un intento de cobro anterior tiene resultado incierto." } }
{ "error": { "code": "PAYMENT_PROVIDER_UNAVAILABLE", "message": "No se pudo confirmar la generación del QR. No generes otro cobro: consulta la venta o contacta a soporte." } }
{ "error": { "code": "PAYMENT_PROVIDER_ERROR", "message": "El proveedor de pagos rechazó la solicitud. No se generó ningún QR." } }
```

## 3. Comprobaciones de seguridad

- **Importe manipulado:** `POST` con cuerpo `{ "amountCents": 1, "totalCents": 1, "amount": 0.01 }`. El `amountCents` de la respuesta debe seguir siendo el total de la venta.
- Ninguna respuesta de error contiene claves, mensajes de PostgreSQL ni cuerpos de pey.
- `Cache-Control: no-store` en las respuestas exitosas.

## 4. cURL

```bash
curl -s -X POST http://localhost:3000/api/sales/<ID_DE_LA_VENTA>/payment
```

## 5. Si el resultado es `503` tras haber configurado la clave

No repitas el `POST`. El intento pudo haberse creado en pey. Revisa el panel de pey y consulta `GET /api/sales/:id` (`paymentStatus: "pending_confirmation"` indica intento incierto). La conciliación se resuelve con `resolve_uncertain_payment` (ver `docs/migration-002-runbook.md`).
