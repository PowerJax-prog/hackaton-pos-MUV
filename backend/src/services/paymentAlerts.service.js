"use strict";

// Alertas de cobros que requieren revisión (GET /api/payment-alerts).
//
// Sirve para consultar pagos adicionales y otras anomalías AUNQUE el cajero haya cerrado la
// pantalla de cobro: todo sale de la base de datos, no del estado del navegador.
//
// Cuatro tipos, nunca mezclados:
//   extra_payment          pago verificado de importe correcto sobre una venta ya pagada
//   amount_mismatch        pago verificado con importe distinto al de la venta (la venta no cambió)
//   unmatched_payment      pago verificado sin QR conocido; no pertenece a ninguna venta (aún)
//   pending_reconciliation intento de QR con resultado incierto (se resuelve con evidencia)
//
// Solo lectura. No se devuelve payload, codiQrId, referencias de pago, datos del cliente ni
// datos bancarios. `transactionId` es el identificador de operación de pey (sirve para ubicar
// el pago en el portal); no es un dato de cuenta.

const { AppError, errors } = require("../lib/errors");

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

const EVENT_OUTCOME_TO_TYPE = {
    extra_payment: "extra_payment",
    mismatch: "amount_mismatch",
    unmatched: "unmatched_payment",
};

function internalError() {
    return new AppError(500, "INTERNAL_ERROR", "Error interno del servidor.");
}

function parseQuery(query) {
    const q = query && typeof query === "object" ? query : {};

    let limit = DEFAULT_LIMIT;
    if (q.limit !== undefined) {
        if (typeof q.limit !== "string" || !/^[0-9]{1,3}$/.test(q.limit) || Number(q.limit) < 1 || Number(q.limit) > MAX_LIMIT) {
            throw errors.validation(`limit debe ser un entero de 1 a ${MAX_LIMIT}.`, { field: "limit" });
        }
        limit = Number(q.limit);
    }

    let since = null;
    if (q.since !== undefined) {
        if (typeof q.since !== "string" || !ISO_PATTERN.test(q.since) || Number.isNaN(new Date(q.since).getTime())) {
            throw errors.validation("since debe ser una fecha ISO 8601 con zona horaria.", { field: "since" });
        }
        since = new Date(q.since).toISOString();
    }
    return { limit, since };
}

function cents(value) {
    const n = typeof value === "string" && /^[0-9]{1,16}$/.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(n) || n < 0) {
        throw internalError();
    }
    return n;
}

function iso(value) {
    const d = new Date(value);
    if (value === null || value === undefined || Number.isNaN(d.getTime())) {
        throw internalError();
    }
    return d.toISOString();
}

function folio(sale) {
    if (!sale || sale.folio === null || sale.folio === undefined) {
        return null;
    }
    const f = String(sale.folio);
    if (!/^[0-9]+$/.test(f)) {
        throw internalError();
    }
    return f.padStart(6, "0");
}

function saleRef(row) {
    // PostgREST devuelve el embebido como objeto (relación muchos a uno) o null.
    const sale = row.sales && typeof row.sales === "object" && !Array.isArray(row.sales) ? row.sales : null;
    return {
        saleId: typeof row.sale_id === "string" ? row.sale_id : null,
        folio: folio(sale),
        saleTotalCents: sale && sale.total_cents !== undefined && sale.total_cents !== null ? cents(sale.total_cents) : null,
    };
}

function mapEvent(row) {
    const type = EVENT_OUTCOME_TO_TYPE[row && row.outcome];
    if (!type) {
        throw internalError();
    }
    return {
        type,
        ...saleRef(row),
        amountCents: cents(row.amount_cents),
        transactionId: String(row.provider_event_id),
        paidAt: iso(row.paid_at),
        detectedAt: iso(row.received_at),
    };
}

function mapPendingPayment(row) {
    return {
        type: "pending_reconciliation",
        ...saleRef(row),
        amountCents: cents(row.amount_cents),
        transactionId: null,
        paidAt: null,
        detectedAt: iso(row.requested_at),
    };
}

function defaultGetClient() {
    return require("../../supabase").getSupabase();
}

function createPaymentAlertsService({ getClient = defaultGetClient, logger = console, now = () => new Date() } = {}) {
    function dbFailure(operation, error) {
        const code = error && typeof error.code === "string" && /^(PX[0-9]{3}|PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(error.code)
            ? error.code : "sin_codigo";
        logger.error(`[payment-alerts] fallo de base de datos en ${operation}`, { code });
        return internalError();
    }

    async function listAlerts(query) {
        const { limit, since } = parseQuery(query);
        try {
            const client = getClient();

            let events = client
                .from("payment_events")
                .select("provider_event_id, outcome, amount_cents, paid_at, received_at, sale_id, sales(folio, total_cents)")
                .in("outcome", Object.keys(EVENT_OUTCOME_TO_TYPE))
                .order("received_at", { ascending: false })
                .limit(limit + 1);
            let pending = client
                .from("payments")
                .select("sale_id, amount_cents, requested_at, sales(folio, total_cents)")
                .eq("needs_reconciliation", true)
                .order("requested_at", { ascending: false })
                .limit(limit + 1);
            if (since) {
                events = events.gte("received_at", since);
                pending = pending.gte("requested_at", since);
            }

            const [eventsResult, pendingResult] = await Promise.all([events, pending]);
            if (eventsResult.error) {
                throw dbFailure("payment_events", eventsResult.error);
            }
            if (pendingResult.error) {
                throw dbFailure("payments", pendingResult.error);
            }

            const eventRows = Array.isArray(eventsResult.data) ? eventsResult.data : [];
            const pendingRows = Array.isArray(pendingResult.data) ? pendingResult.data : [];

            // Dedupe por transactionId (la BD ya lo garantiza; defensa ante consultas repetidas).
            const seen = new Set();
            const mapped = [
                ...eventRows.filter((r) => !seen.has(r.provider_event_id) && seen.add(r.provider_event_id)).map(mapEvent),
                ...pendingRows.map(mapPendingPayment),
            ].sort((a, b) => (a.detectedAt < b.detectedAt ? 1 : a.detectedAt > b.detectedAt ? -1 : 0));

            const truncated = mapped.length > limit;
            const alerts = mapped.slice(0, limit);
            const counts = { extra_payment: 0, amount_mismatch: 0, unmatched_payment: 0, pending_reconciliation: 0 };
            for (const a of alerts) {
                counts[a.type] += 1;
            }
            return { alerts, count: alerts.length, counts, truncated, generatedAt: now().toISOString() };
        } catch (err) {
            if (err instanceof AppError) {
                throw err;
            }
            logger.error("[payment-alerts] error inesperado", { name: err && err.name ? String(err.name) : "unknown" });
            throw internalError();
        }
    }

    return { listAlerts };
}

module.exports = { createPaymentAlertsService, parseQuery };
