"use strict";

// Resumen de cobros de una venta (GET /api/sales/:id -> paymentSummary).
//
// Fuente ÚNICA: filas de payment_events (webhooks con firma verificada, ya clasificados por la
// base de datos) y payments.needs_reconciliation. Nada viene del navegador ni de la
// configuración. Cada situación se cuenta por separado; no se mezclan:
//
//   applied        pago que liquidó la venta (importe correcto)          -> receivedCents
//   extra_payment  pago adicional de importe correcto, venta ya pagada   -> receivedCents + extra*
//   mismatch       importe distinto al de la venta                       -> mismatched*
//   (was_late)     pago aplicado después del vencimiento                 -> paidLate (informativo)
//   needs_reconciliation  intento de QR con resultado incierto           -> pendingReconciliationCount
//
// Los eventos `unmatched` (sin pago asociado) NO pertenecen a ninguna venta: solo aparecen en
// GET /api/payment-alerts. No se devuelve payload, codiQrId ni datos bancarios.
//
// Duplicados: provider_event_id (= transactionId de pey) es la clave primaria de payment_events,
// así que la base ya rechaza reenvíos. Aquí se deduplica otra vez por si la consulta repite filas.

function toSafeCents(value) {
    const n = typeof value === "string" && /^[0-9]{1,16}$/.test(value) ? Number(value) : value;
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// Suma segura: nunca pasa de Number.MAX_SAFE_INTEGER (devuelve null si ocurriera).
function safeAdd(a, b) {
    const sum = a + b;
    return Number.isSafeInteger(sum) ? sum : null;
}

function buildPaymentSummary({ events, payments }) {
    const seen = new Set();
    let receivedCents = 0;
    let extraPaymentCents = 0;
    let extraPaymentCount = 0;
    let mismatchedPaymentCents = 0;
    let mismatchedPaymentCount = 0;
    let paidLate = false;
    let invalid = false;

    for (const event of Array.isArray(events) ? events : []) {
        if (!event || typeof event !== "object" || typeof event.provider_event_id !== "string") {
            continue;
        }
        if (seen.has(event.provider_event_id)) {
            continue;
        }
        seen.add(event.provider_event_id);

        const cents = toSafeCents(event.amount_cents);
        if (cents === null) {
            invalid = true;
            continue;
        }

        if (event.outcome === "applied") {
            receivedCents = safeAdd(receivedCents, cents);
            paidLate = paidLate || event.was_late === true;
        } else if (event.outcome === "extra_payment") {
            receivedCents = safeAdd(receivedCents, cents);
            extraPaymentCents = safeAdd(extraPaymentCents, cents);
            extraPaymentCount += 1;
        } else if (event.outcome === "mismatch") {
            mismatchedPaymentCents = safeAdd(mismatchedPaymentCents, cents);
            mismatchedPaymentCount += 1;
        }
        if (receivedCents === null || extraPaymentCents === null || mismatchedPaymentCents === null) {
            invalid = true;
            break;
        }
    }
    if (invalid) {
        return null; // el servicio lo convierte en error interno: nunca se informan importes dudosos
    }

    const pendingReconciliationCount = (Array.isArray(payments) ? payments : [])
        .filter((p) => p && p.needs_reconciliation === true).length;

    return {
        receivedCents,
        extraPaymentCents,
        extraPaymentCount,
        mismatchedPaymentCents,
        mismatchedPaymentCount,
        paidLate,
        pendingReconciliationCount,
        requiresReview: extraPaymentCount > 0 || mismatchedPaymentCount > 0 || pendingReconciliationCount > 0,
    };
}

module.exports = { buildPaymentSummary };
