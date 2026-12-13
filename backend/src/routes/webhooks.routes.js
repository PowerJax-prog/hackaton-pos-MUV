"use strict";

// POST /api/webhooks/pey  (montada en index.js ANTES de express.json()).
//
// La firma se calcula sobre los bytes exactos que envió pey, así que esta ruta usa su propio
// express.raw() y el cuerpo nunca pasa por express.json().
//
// Respuestas:
//   200 evento registrado/aplicado (incluye duplicado, pago adicional, importe distinto, etc.)
//   400 WEBHOOK_SIGNATURE_INVALID  firma o encabezados inválidos (no se registra nada)
//   400 WEBHOOK_PAYLOAD_INVALID    firma válida pero el evento no se puede interpretar
//   503 WEBHOOK_TEMPORARILY_UNAVAILABLE / WEBHOOK_NOT_CONFIGURED  pey debe reintentar
//
// Seguridad: sin autenticación de usuario (la firma ES la autenticación). Nunca se registra
// el cuerpo, el secreto ni la firma.

const express = require("express");
const { AppError } = require("../lib/errors");
const { WebhookSignatureError, WebhookConfigError } = require("../integrations/pey/verifyWebhook");

const MAX_BODY = "100kb";

// getVerifier: () => verify(rawBody, headers). Perezoso: lanza WebhookConfigError sin secreto.
function createWebhooksRouter({ getVerifier, webhookService, logger = console } = {}) {
    if (typeof getVerifier !== "function" || !webhookService || typeof webhookService.processEvent !== "function") {
        throw new TypeError("createWebhooksRouter requiere getVerifier y webhookService");
    }

    const router = express.Router();

    router.post("/pey", express.raw({ type: () => true, limit: MAX_BODY }), async (req, res) => {
        res.set("Cache-Control", "no-store");

        // Sin cuerpo crudo (p. ej. un parser anterior ya lo consumió) no se puede verificar.
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            throw new AppError(400, "WEBHOOK_SIGNATURE_INVALID", "Firma de webhook no válida.");
        }

        let verified;
        try {
            verified = getVerifier()(req.body.toString("utf8"), req.headers);
        } catch (err) {
            if (err instanceof WebhookConfigError) {
                logger.error("[webhook] PEY_WEBHOOK_SECRET falta o no es válido");
                throw new AppError(503, "WEBHOOK_NOT_CONFIGURED", "El webhook no está configurado.");
            }
            if (err instanceof WebhookSignatureError) {
                logger.warn("[webhook] firma inválida rechazada");
                throw new AppError(400, "WEBHOOK_SIGNATURE_INVALID", "Firma de webhook no válida.");
            }
            throw err;
        }

        const { outcome } = await webhookService.processEvent(verified.event, verified.webhookId);
        res.status(200).json({ received: true, outcome });
    });

    return router;
}

module.exports = { createWebhooksRouter };
