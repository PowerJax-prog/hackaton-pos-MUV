# Pagos adicionales y alertas de cobro (guía para el frontend)

Estado: **implementado en backend** (rama `feature/codi-backend`), probado con Supabase simulado. Contrato completo en `docs/api-contract.md` §2.5 y §2.5b.

## Qué problema resuelve

Un mismo QR CoDi puede pagarse más de una vez. El primer pago liquida la venta (`applied`). Los siguientes son pagos reales adicionales (`extra_payment`, con otro `transactionId`). La venta no cambia (sigue `paid`, mismo `totalCents`); el dinero extra solo debe verse como aviso para que el negocio lo devuelva **manualmente**. El sistema no hace devoluciones.

## 1. En la pantalla de cobro: `paymentSummary`

`GET /api/sales/:id` ahora incluye `paymentSummary`. Siga sondeando como hasta ahora (cada 3 s mientras `status` sea `pending`); cuando la venta esté `paid`, haga una última lectura y, si hay excedente, siga consultando unos segundos más (un pago adicional puede llegar después).

| Campo | Cómo mostrarlo |
|---|---|
| `requiresReview` | Si es `true`, mostrar un aviso visible que no se cierre solo. |
| `extraPaymentCount`, `extraPaymentCents` | «Se recibieron N pagos adicionales por $X». Dinero a devolver. |
| `mismatchedPaymentCount`, `mismatchedPaymentCents` | «Se recibió un pago por un importe distinto a la venta». **No** es excedente; mostrarlo aparte. |
| `pendingReconciliationCount` | «Un intento de cobro tiene resultado incierto; no vuelva a cobrar hasta revisar». |
| `paidLate` | Opcional, informativo: el pago llegó después de vencer el QR. No es una alerta. |
| `receivedCents` | Total recibido de importes correctos (venta + adicionales). |

Importes en centavos enteros. No sume ni reste por su cuenta para decidir el estado: el backend ya los separa. **No cambie el estado ni el total de la venta** por un pago adicional.

## 2. Después de cerrar la pantalla: `GET /api/payment-alerts`

Consulte al abrir caja y, como máximo, una vez por minuto mientras la caja esté abierta (límite del servidor: 30 por minuto por cajero). Cada alerta trae `type` (`extra_payment`, `amount_mismatch`, `unmatched_payment`, `pending_reconciliation`), `folio`, `amountCents`, `transactionId` y fechas. Muestre un contador con `counts` y la lista, con el tipo traducido a texto claro. `unmatched_payment` no tiene venta (`folio` nulo): es un cobro que el sistema no pudo asociar y debe revisarse con el portal de pey.

Hoy la lista es **histórica**: una alerta no desaparece al atenderla. Para no mostrar siempre un contador alto, use `since` con la fecha de la última revisión que guarde el frontend (por ejemplo en `localStorage`) hasta que exista el estado «revisada» (pendiente; requiere migración, ver abajo).

## 3. Privacidad

Ninguna de las dos respuestas incluye datos del cliente, cuentas bancarias, `payload` del webhook, `codiQrId` ni referencias internas de pago. `transactionId` es el identificador de operación de pey; trátelo como dato interno (no lo imprima en recibos para el cliente).

## 4. Decisiones de diseño

- **Fuente única:** eventos verificados de `payment_events` + `payments.needs_reconciliation`. `provider_event_id` (= `transactionId`) es clave primaria, así que un reenvío no se duplica; el cálculo deduplica otra vez.
- **Situaciones separadas:** excedente (`extra_payment`), importe incorrecto (`mismatch`), pago tardío (`was_late`, solo informativo), conciliación pendiente (intento incierto) y sin asociar (`unmatched`) tienen campos distintos y nunca se suman entre sí.
- **Sin migración:** la lectura usa las tablas existentes con `service_role`. No se modificó ninguna migración.
- **Un solo viaje a la base de datos** en `GET /api/sales/:id`: `payment_events` se incrusta en la consulta de `sales` (relación `payment_events.sale_id`).

## 5. Pendientes

1. **Estado «revisada»** (migración nueva, aún NO escrita): `reviewed_at`/`reviewed_by` en `payment_events`, una RPC `service_role` para marcarla y un endpoint `POST /api/payment-alerts/:transactionId/review`. Sin esto, las alertas no se pueden cerrar.
2. **Índice parcial** `payment_events (received_at) where outcome <> 'applied'` si la tabla crece (hoy el volumen del MVP no lo exige).
3. **Notificación activa** (correo/WhatsApp al dueño) no incluida; hoy el aviso es por consulta.
4. **Prueba real** del flujo con la API desde el frontend; las pruebas actuales usan Supabase simulado.
5. **Frontend integrado (2026-12-14):** `usePaymentAlerts` + campana «Avisos de pago» (consulta al abrir caja y cada 60 s con la pestaña visible, respeta `Retry-After`) y `paymentSummary` en el recibo. «Vista» es solo local. **Pagos tardíos:** esta API no los reporta cuando liquidan una venta; el frontend sigue las ventas con QR emitido hasta `expiresAt` + 15 min (`docs/api-contract.md` §9).
