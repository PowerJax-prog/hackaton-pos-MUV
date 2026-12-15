"use strict";

// Verificación de la firma de webhooks de pey con el SDK oficial de Standard Webhooks
// (paquete npm "standardwebhooks"). pey firma con ese estándar (docs.pey.mx/docs/webhooks/introduction).
//
// - Recibe el cuerpo SIN PROCESAR (string) y los encabezados HTTP tal como llegaron.
// - Exige webhook-id, webhook-timestamp y webhook-signature (el SDK además rechaza marcas de
//   tiempo fuera de ±5 minutos, lo que limita los ataques de repetición).
// - Nunca incluye el secreto, el cuerpo ni la firma en los errores.

const { Webhook } = require("standardwebhooks");

const REQUIRED_HEADERS = ["webhook-id", "webhook-timestamp", "webhook-signature"];
const MAX_WEBHOOK_ID_LENGTH = 256;

class WebhookConfigError extends Error {
    constructor() {
        super("PEY_WEBHOOK_SECRET falta o no es válido");
        this.name = "WebhookConfigError";
    }
}

class WebhookSignatureError extends Error {
    constructor() {
        super("Firma de webhook no válida");
        this.name = "WebhookSignatureError";
    }
}

// Crea un verificador. El secreto se valida al crearlo (falla si falta o tiene formato inválido).
function createWebhookVerifier(secret) {
    if (typeof secret !== "string" || secret.trim() === "") {
        throw new WebhookConfigError();
    }
    let webhook;
    try {
        webhook = new Webhook(secret.trim());
    } catch {
        throw new WebhookConfigError();
    }

    // Devuelve { webhookId, event } o lanza WebhookSignatureError.
    return function verify(rawBody, headers) {
        if (typeof rawBody !== "string" || rawBody.length === 0 || !headers || typeof headers !== "object") {
            throw new WebhookSignatureError();
        }
        const picked = {};
        for (const name of REQUIRED_HEADERS) {
            const value = headers[name];
            if (typeof value !== "string" || value.trim() === "") {
                throw new WebhookSignatureError();
            }
            picked[name] = value;
        }
        if (picked["webhook-id"].length > MAX_WEBHOOK_ID_LENGTH) {
            throw new WebhookSignatureError();
        }

        let event;
        try {
            event = webhook.verify(rawBody, picked);
        } catch {
            throw new WebhookSignatureError();
        }
        return { webhookId: picked["webhook-id"], event };
    };
}

module.exports = { createWebhookVerifier, WebhookConfigError, WebhookSignatureError };
