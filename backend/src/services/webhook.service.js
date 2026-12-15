"use strict";

// Servicio de webhooks de pey. Recibe un evento YA VERIFICADO (firma comprobada por
// verifyWebhook.js) y lo registra/aplica con la RPC process_codi_webhook.
//
// Reglas:
//   - p_signature_verified lo fija este código en true; nunca viene del cuerpo HTTP.
//   - provider_event_id = transactionId (docs/database-agreements.md). Un reenvío del mismo
//     pago tiene el mismo transactionId -> "duplicate". Un pago adicional real tiene otro.
//     Eventos sin transactionId (otros tipos) usan webhook-id.
//   - El importe se convierte de pesos a centavos con money.js (rechaza más de 2 decimales).
//   - Se guarda un payload MÍNIMO: sin metadata de pey (CLABE, clave de rastreo, banco).
//   - Los logs solo llevan códigos y el resultado; nunca el cuerpo, el secreto ni datos bancarios.
//   - Un fallo de persistencia lanza 503 para que pey reintente (no se responde 200).

const { AppError, errors } = require("../lib/errors");
const { pesosToCents } = require("../lib/money");

const CODI_EVENT = "codi.qr.payment_received";
const MAX_ID_LENGTH = 64;
// Resultados de la RPC que se aceptan; cualquier otro valor se trata como error de persistencia.
const KNOWN_OUTCOMES = new Set(["applied", "duplicate", "extra_payment", "mismatch", "unmatched", "ignored"]);

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidPayload(reason) {
    return new AppError(400, "WEBHOOK_PAYLOAD_INVALID", "El evento no tiene el formato esperado.", { reason });
}

function validId(value) {
    return typeof value === "string" && value.length >= 1 && value.length <= MAX_ID_LENGTH;
}

function persistenceUnavailable() {
    return new AppError(503, "WEBHOOK_TEMPORARILY_UNAVAILABLE", "No se pudo registrar el evento; reintenta.");
}

// Convierte el evento verificado en argumentos de process_codi_webhook.
function buildRpcArgs(event, webhookId) {
    if (!isPlainObject(event) || typeof event.type !== "string" || event.type.length === 0
        || event.type.length > 100) {
        throw invalidPayload("type");
    }

    if (event.type !== CODI_EVENT) {
        // Otro tipo de evento: solo se registra como "ignored", identificado por webhook-id.
        if (!validId(webhookId)) {
            throw invalidPayload("webhook-id");
        }
        return {
            p_provider_event_id: webhookId,
            p_event_type: event.type,
            p_codi_qr_id: null,
            p_amount_cents: null,
            p_paid_at: null,
            p_payload: { type: event.type, webhookId },
            p_signature_verified: true,
        };
    }

    if (!validId(event.transactionId)) {
        throw invalidPayload("transactionId");
    }
    if (!validId(event.codiQrId)) {
        throw invalidPayload("codiQrId");
    }
    let amountCents;
    try {
        amountCents = pesosToCents(event.amount);
    } catch {
        throw invalidPayload("amount");
    }
    if (amountCents < 1) {
        throw invalidPayload("amount");
    }
    if (!Number.isSafeInteger(event.datePaid) || event.datePaid <= 0) {
        throw invalidPayload("datePaid");
    }
    const paidAt = new Date(event.datePaid * 1000);
    if (Number.isNaN(paidAt.getTime())) {
        throw invalidPayload("datePaid");
    }

    return {
        p_provider_event_id: event.transactionId,
        p_event_type: CODI_EVENT,
        p_codi_qr_id: event.codiQrId,
        p_amount_cents: amountCents,
        p_paid_at: paidAt.toISOString(),
        p_payload: {
            type: CODI_EVENT,
            webhookId: webhookId || null,
            transactionId: event.transactionId,
            codiQrId: event.codiQrId,
            numRef: typeof event.numRef === "string" ? event.numRef.slice(0, 32) : null,
            amount: event.amount,
            datePaid: event.datePaid,
        },
        p_signature_verified: true,
    };
}

// expectedApiKeyId / expectedBankAccountId (opcionales): defensa en profundidad. La firma ya prueba
// que el evento viene del webhook de NUESTRA API key; si se configuran, además se rechaza un
// evento cuyo apiKeyId difiera, o cuyo bankAccountId (solo presente si lo enviamos al crear el
// QR) esté presente y difiera. Un valor mal configurado BLOQUEA confirmaciones reales: dejar
// sin definir salvo que se haya copiado del portal de pey.
function checkSource(event, { expectedApiKeyId, expectedBankAccountId }) {
    if (expectedApiKeyId && event.apiKeyId !== expectedApiKeyId) {
        throw new AppError(400, "WEBHOOK_SOURCE_MISMATCH", "El evento no corresponde a esta cuenta.", { reason: "apiKeyId" });
    }
    if (expectedBankAccountId && event.bankAccountId !== undefined && event.bankAccountId !== expectedBankAccountId) {
        throw new AppError(400, "WEBHOOK_SOURCE_MISMATCH", "El evento no corresponde a esta cuenta.", { reason: "bankAccountId" });
    }
}

function createWebhookService({ getClient, logger = console, expectedApiKeyId = null, expectedBankAccountId = null } = {}) {
    if (typeof getClient !== "function") {
        throw new TypeError("createWebhookService requiere getClient");
    }

    // event: objeto JSON ya verificado. webhookId: encabezado webhook-id (ya verificado).
    async function processEvent(event, webhookId) {
        const args = buildRpcArgs(event, webhookId);
        if (event.type === CODI_EVENT) {
            try {
                checkSource(event, { expectedApiKeyId, expectedBankAccountId });
            } catch (err) {
                logger.error("[webhook] evento firmado de otra cuenta rechazado", { reason: err.details && err.details.reason });
                throw err;
            }
        }

        let result;
        try {
            result = await getClient().rpc("process_codi_webhook", args);
        } catch {
            logger.error("[webhook] fallo al llamar a process_codi_webhook", { code: "sin_codigo" });
            throw persistenceUnavailable();
        }

        if (result.error) {
            const code = typeof result.error.code === "string" && /^(PX[0-9]{3}|PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(result.error.code)
                ? result.error.code
                : "sin_codigo";
            logger.error("[webhook] process_codi_webhook devolvió error", { code });
            throw persistenceUnavailable();
        }

        const outcome = result.data && result.data.outcome;
        if (typeof outcome !== "string" || !KNOWN_OUTCOMES.has(outcome)) {
            logger.error("[webhook] resultado inesperado de process_codi_webhook", { code: "OUTCOME_UNKNOWN" });
            throw persistenceUnavailable();
        }

        // Resultados que requieren revisión humana: se avisan sin datos sensibles.
        if (outcome === "mismatch" || outcome === "extra_payment" || outcome === "unmatched") {
            logger.warn(`[webhook] evento ${outcome}: requiere revisión`, { outcome });
        }
        return { outcome };
    }

    return { processEvent };
}

module.exports = { createWebhookService, buildRpcArgs, CODI_EVENT };
