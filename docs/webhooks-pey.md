# Webhook de pey (`POST /api/webhooks/pey`)

Fuentes oficiales: [introducción](https://docs.pey.mx/docs/webhooks/introduction/), [CoDi QR](https://docs.pey.mx/docs/webhooks/codi/qr/), [configurar webhooks](https://docs.pey.mx/docs/tutorials/getting-started/set-up-webhooks/).

## Cómo funciona

1. pey envía `POST` con el evento firmado con **Standard Webhooks** (encabezados `webhook-id`, `webhook-timestamp`, `webhook-signature`).
2. `index.js` monta la ruta **antes** de `express.json()`; la ruta usa `express.raw()` (límite 100 kb) porque la firma se calcula sobre los bytes exactos.
3. `src/integrations/pey/verifyWebhook.js` verifica con el SDK oficial (`standardwebhooks@1.4.2`) usando `PEY_WEBHOOK_SECRET`. El SDK rechaza marcas de tiempo fuera de ±5 min.
4. `src/services/webhook.service.js` convierte `amount` (pesos) a centavos con `money.js` y llama a la RPC `process_codi_webhook`:
   - `p_provider_event_id` = `transactionId` (los eventos de otro tipo usan `webhook-id`).
   - `p_signature_verified` = `true`, fijado por el servidor tras verificar. Nada del cuerpo lo influye.
   - `p_payload` = payload mínimo (sin `metadata` de pey: CLABE, clave de rastreo, banco).
5. La RPC aplica el evento y registra el resultado de forma atómica e idempotente.

## Respuestas

| HTTP | Código | Cuándo | ¿pey reintenta? |
|---|---|---|---|
| 200 | — | Evento registrado/aplicado. `outcome`: `applied`, `duplicate`, `extra_payment`, `mismatch`, `unmatched`, `ignored` | No |
| 400 | `WEBHOOK_SIGNATURE_INVALID` | Firma, encabezados o marca de tiempo inválidos. No se registra nada | No |
| 400 | `WEBHOOK_PAYLOAD_INVALID` | Firma válida, pero faltan/son inválidos `transactionId`, `codiQrId`, `amount`, `datePaid` | No (revisar manualmente) |
| 503 | `WEBHOOK_TEMPORARILY_UNAVAILABLE` | Falla de base de datos; el evento NO se guardó | Sí (si pey lo hace; su política no está publicada) |
| 503 | `WEBHOOK_NOT_CONFIGURED` | Falta `PEY_WEBHOOK_SECRET` o es inválido | Sí |

`mismatch`, `extra_payment` y `unmatched` responden 200 (el evento quedó guardado) y generan un aviso en el log **sin datos sensibles**; requieren revisión manual (ver `docs/migration-002-runbook.md`). Los pagos tardíos se aplican (`was_late = true`).

## Configurar en el portal de pey

1. Entra a https://portal.pey.mx/developers (sección Developer).
2. Ubica la API key que usa el backend (`CODI_API_KEY`). Cada API key tiene **un solo** webhook.
3. Pulsa el engrane de esa API key, escribe la URL `https://<tu-servicio>.onrender.com/api/webhooks/pey` y pulsa **Crear Webhook**.
4. Copia el **secreto** que se muestra (formato `whsec_…`). La documentación no dice si puede verse de nuevo; si lo pierdes, rótalo desde el mismo engrane.
5. En Render (Environment del Web Service) crea `PEY_WEBHOOK_SECRET` con ese valor. No lo pongas en el repositorio, en el frontend ni en `.env.example`. Reinicia el servicio.
6. Revisa las entregas en el engrane → **Webhook Logs** (payload enviado y respuesta de tu endpoint).

Local: pey necesita una URL pública HTTPS; para probar sin pagar usa las pruebas automatizadas (`npm test`).

## Instrucciones para Render

- Variables: `PEY_WEBHOOK_SECRET`, `CODI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MAX_SALE_TOTAL_CENTS`, `FRONTEND_URL`.
- Render gratuito se suspende por inactividad: el primer webhook desde arranque en frío puede tardar o agotar el tiempo de pey. **Probar y confirmar la política de reintentos de pey antes de la demo**; considerar un plan sin suspensión.
- Tras desplegar, ejecutar una prueba real de 1 centavo (con autorización del responsable) y confirmar en Webhook Logs una respuesta 200 y la venta en `paid`.

## No documentado por pey (pendiente de verificar)

Política de reintentos, tiempo de espera, códigos que considera éxito, si el secreto puede consultarse de nuevo, y representación de decimales en `amount` (nuestro conversor rechaza más de 2 decimales con 400 `WEBHOOK_PAYLOAD_INVALID`).

## `PEY_API_KEY_ID` y `PEY_BANK_ACCOUNT_ID`: qué hacen y cómo configurarlos

Ambas variables son **opcionales**. La firma del webhook (`PEY_WEBHOOK_SECRET`) ya prueba que el evento lo envió pey para tu cuenta; estas dos son defensa en profundidad. **Un valor incorrecto rechaza pagos reales** (400 `WEBHOOK_SOURCE_MISMATCH`, el pago no se aplica), así que ante la duda se dejan vacías. El código nunca las rellena solo.

| Variable | Dónde se usa | Efecto |
|---|---|---|
| `PEY_API_KEY_ID` | `webhook.service.js` (`checkSource`) | Si está definida, se rechaza todo evento cuyo `apiKeyId` sea distinto o falte. No se envía a pey. |
| `PEY_BANK_ACCOUNT_ID` | `payments.service.js` (se **envía** como `bankAccountId` al crear el QR) y `webhook.service.js` | Cambia a qué cuenta CoDi se abona. Debe ser un ULID de una cuenta `ACTIVE` (contrato §5). Además, si el evento trae `bankAccountId` y es distinto, se rechaza. |

### De dónde sacar los valores
No se pueden deducir del código ni inventar. Fuente: tu cuenta de pey, en el portal de desarrolladores (https://portal.pey.mx/developers, sección Developer, la misma de la API key y el webhook). **No está verificado** en qué pantalla exacta aparece cada identificador; si el portal no los muestra, pregunta a soporte de pey en lugar de adivinar.
- `PEY_API_KEY_ID`: el identificador (no el secreto) de la API key que usa `CODI_API_KEY`. Es el valor que pey enviará en el campo `apiKeyId` de cada evento.
- `PEY_BANK_ACCOUNT_ID`: el ULID de la cuenta bancaria CoDi donde quieres cobrar, en estado `ACTIVE`.

### Cómo comprobarlos antes de configurarlos
1. **Contrasta con un evento real firmado**: el valor correcto de `apiKeyId` es el que trae un webhook auténtico de tu cuenta (visible en el registro de entregas del portal de pey, si lo ofrece, o capturando uno con Postman/un receptor temporal). El backend no guarda `apiKeyId` ni `bankAccountId` en `payment_events`, por lo que no se pueden recuperar de la base de datos.
2. **Formato**: `PEY_BANK_ACCOUNT_ID` debe tener forma de ULID (26 caracteres alfanuméricos). Si pey rechaza el QR con `INVALID_PARAMETER`/`INVALID_STATE`, el identificador no existe o no está `ACTIVE`.
3. **Primero sin ellas**: haz el cobro de prueba con las variables vacías (con aprobación del responsable, monto mínimo permitido) y confirma que llega `paid`. Después define las variables en Render, reinicia y repite una prueba; si el pago deja de confirmarse, quita la variable de inmediato (revisa los logs por `WEBHOOK_SOURCE_MISMATCH`, que indica `reason: apiKeyId` o `bankAccountId`).
4. Nunca copies valores desde capturas o chats sin comprobarlos contra el portal.
