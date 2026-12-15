"use strict";

// node --test test/paymentSummary.test.js
// paymentSummary en GET /api/sales/:id y GET /api/payment-alerts. Supabase SIMULADO:
// verifica la lógica de cálculo y el formato, no la base de datos real.

const test = require("node:test");
const assert = require("node:assert/strict");

const { buildPaymentSummary } = require("../src/lib/paymentSummary");
const { createSalesService } = require("../src/services/sales.service");
const { createPaymentAlertsService } = require("../src/services/paymentAlerts.service");
const { AppError } = require("../src/lib/errors");
const { fakeSupabase, captureLogger, saleRow, SALE_ID } = require("./helpers/fake-supabase");

const ev = (id, outcome, amount, extra = {}) => ({ provider_event_id: id, outcome, amount_cents: amount, was_late: false, ...extra });
const PAID_PAYMENT = { status: "paid", expires_at: "2026-12-11T18:06:00+00:00", created_at: "2026-12-11T18:00:05+00:00", needs_reconciliation: false };

function buildSales(row) {
    const client = fakeSupabase({ sale: row });
    const logger = captureLogger();
    return { client, logger, service: createSalesService({ getClient: () => client, maxSaleTotalCents: 100000, logger }) };
}

// ---------------------------------------------------------------------------
// Cálculo puro
// ---------------------------------------------------------------------------

test("sin eventos: todo en cero y sin revisión", () => {
    for (const input of [{ events: [], payments: [] }, { events: undefined, payments: undefined }, { events: null, payments: null }]) {
        assert.deepEqual(buildPaymentSummary(input), {
            receivedCents: 0, extraPaymentCents: 0, extraPaymentCount: 0,
            mismatchedPaymentCents: 0, mismatchedPaymentCount: 0,
            paidLate: false, pendingReconciliationCount: 0, requiresReview: false,
        });
    }
});

test("un pago aplicado: se recibió el importe y NO requiere revisión", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "applied", 1)], payments: [] });
    assert.equal(s.receivedCents, 1);
    assert.equal(s.extraPaymentCount, 0);
    assert.equal(s.requiresReview, false);
});

test("pago aplicado + pago adicional (dos transactionId): suma ambos y pide revisión", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "applied", 1), ev("T2", "extra_payment", 1)], payments: [] });
    assert.equal(s.receivedCents, 2);
    assert.equal(s.extraPaymentCents, 1);
    assert.equal(s.extraPaymentCount, 1);
    assert.equal(s.requiresReview, true);
});

test("varios pagos adicionales con importes distintos se acumulan por separado", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "applied", 500), ev("T2", "extra_payment", 500), ev("T3", "extra_payment", 500)], payments: [] });
    assert.deepEqual([s.receivedCents, s.extraPaymentCents, s.extraPaymentCount], [1500, 1000, 2]);
});

test("notificación duplicada (mismo transactionId) NO se cuenta dos veces", () => {
    const s = buildPaymentSummary({
        events: [ev("T1", "applied", 100), ev("T2", "extra_payment", 100), ev("T2", "extra_payment", 100), ev("T1", "applied", 100)],
        payments: [],
    });
    assert.equal(s.receivedCents, 200);
    assert.equal(s.extraPaymentCount, 1);
});

test("importe incorrecto: se informa aparte, NO suma a lo recibido ni al pago adicional", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "applied", 1000), ev("T2", "mismatch", 250)], payments: [] });
    assert.equal(s.receivedCents, 1000);
    assert.equal(s.extraPaymentCents, 0);
    assert.equal(s.mismatchedPaymentCents, 250);
    assert.equal(s.mismatchedPaymentCount, 1);
    assert.equal(s.requiresReview, true);
});

test("pago tardío: se marca paidLate pero por sí solo NO requiere revisión", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "applied", 100, { was_late: true })], payments: [] });
    assert.equal(s.paidLate, true);
    assert.equal(s.receivedCents, 100);
    assert.equal(s.requiresReview, false);
});

test("was_late solo cuenta en pagos aplicados; en un extra_payment no se interpreta como tardío", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "applied", 100), ev("T2", "extra_payment", 100, { was_late: true })], payments: [] });
    assert.equal(s.paidLate, false);
});

test("intento pendiente de conciliación: contador propio y pide revisión, sin tocar importes", () => {
    const s = buildPaymentSummary({ events: [], payments: [{ needs_reconciliation: true }, { needs_reconciliation: false }, { status: "error" }] });
    assert.equal(s.pendingReconciliationCount, 1);
    assert.equal(s.receivedCents, 0);
    assert.equal(s.requiresReview, true);
});

test("eventos unmatched/ignored y salidas desconocidas no se cuentan en la venta", () => {
    const s = buildPaymentSummary({ events: [ev("T1", "unmatched", 100), ev("T2", "ignored", 100), ev("T3", "otra_cosa", 100)], payments: [] });
    assert.equal(s.receivedCents, 0);
    assert.equal(s.requiresReview, false);
});

test("filas basura se ignoran; importes inválidos o desbordados devuelven null (nunca un importe dudoso)", () => {
    assert.equal(buildPaymentSummary({ events: [null, 5, {}, { provider_event_id: 7 }], payments: [] }).receivedCents, 0);
    for (const amount of [-1, 1.5, "abc", null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
        assert.equal(buildPaymentSummary({ events: [ev("T1", "applied", amount)], payments: [] }), null, String(amount));
    }
    const big = Number.MAX_SAFE_INTEGER - 1;
    assert.equal(buildPaymentSummary({ events: [ev("T1", "applied", big), ev("T2", "extra_payment", big)], payments: [] }), null);
    assert.equal(buildPaymentSummary({ events: [ev("T1", "applied", "100")], payments: [] }).receivedCents, 100, "bigint como texto de PostgREST");
});

// ---------------------------------------------------------------------------
// GET /api/sales/:id
// ---------------------------------------------------------------------------

test("getSale pendiente: paymentSummary en cero y el contrato anterior intacto", async () => {
    const { service } = buildSales(saleRow({ payments: [{ status: "active", expires_at: "2026-12-11T18:06:00+00:00", created_at: "2026-12-11T18:00:05+00:00", needs_reconciliation: false }] }));
    const sale = await service.getSale(SALE_ID);
    assert.equal(sale.status, "pending");
    assert.equal(sale.paymentStatus, "active");
    assert.equal(sale.paymentSummary.receivedCents, 0);
    assert.equal(sale.paymentSummary.requiresReview, false);
    for (const key of ["id", "folio", "status", "totalCents", "currency", "items", "paymentStatus", "paidAt", "expiresAt", "createdAt"]) {
        assert.ok(key in sale, `se conserva ${key}`);
    }
});

test("getSale pagada con un solo pago: receivedCents = total y sin revisión", async () => {
    const { service } = buildSales(saleRow({
        status: "paid", total_cents: 1, paid_at: "2026-12-11T18:03:00+00:00", payments: [PAID_PAYMENT],
        payment_events: [ev("T1", "applied", 1)],
    }));
    const sale = await service.getSale(SALE_ID);
    assert.equal(sale.paymentStatus, "paid");
    assert.equal(sale.paymentSummary.receivedCents, 1);
    assert.equal(sale.paymentSummary.requiresReview, false);
});

test("getSale con pago adicional: totalCents NO cambia; el excedente sale en paymentSummary", async () => {
    const { service } = buildSales(saleRow({
        status: "paid", total_cents: 1, paid_at: "2026-12-11T18:03:00+00:00", payments: [PAID_PAYMENT],
        payment_events: [ev("T1", "applied", 1), ev("T2", "extra_payment", 1)],
    }));
    const sale = await service.getSale(SALE_ID);
    assert.equal(sale.totalCents, 1);
    assert.equal(sale.status, "paid");
    assert.deepEqual(
        [sale.paymentSummary.receivedCents, sale.paymentSummary.extraPaymentCents, sale.paymentSummary.extraPaymentCount, sale.paymentSummary.requiresReview],
        [2, 1, 1, true]
    );
});

test("getSale con notificación duplicada: no duplica el excedente", async () => {
    const { service } = buildSales(saleRow({
        status: "paid", total_cents: 1, paid_at: "2026-12-11T18:03:00+00:00", payments: [PAID_PAYMENT],
        payment_events: [ev("T1", "applied", 1), ev("T2", "extra_payment", 1), ev("T2", "extra_payment", 1)],
    }));
    assert.equal((await service.getSale(SALE_ID)).paymentSummary.extraPaymentCount, 1);
});

test("getSale: la consulta pide solo columnas seguras de payment_events (sin payload ni codi_qr_id)", async () => {
    const { client, service } = buildSales(saleRow());
    await service.getSale(SALE_ID);
    const select = client.calls[1].ops.find(([op]) => op === "select")[1];
    assert.match(select, /payment_events\(provider_event_id, outcome, amount_cents, was_late\)/);
    assert.match(select, /needs_reconciliation/);
    for (const forbidden of ["payload", "codi_qr_id", "qr_string", "customer", "payment_reference", "signature"]) {
        assert.ok(!select.includes(forbidden), `no debe pedir ${forbidden}`);
    }
});

test("getSale: la respuesta no filtra identificadores de pago, payload ni datos bancarios", async () => {
    const { service } = buildSales(saleRow({
        status: "paid", total_cents: 1, paid_at: "2026-12-11T18:03:00+00:00", payments: [PAID_PAYMENT],
        payment_events: [{ ...ev("TXN-SECRETO-1", "applied", 1), payload: { bankAccountId: "CLABE-SECRETA" }, codi_qr_id: "QR-INTERNO" }],
    }));
    const text = JSON.stringify(await service.getSale(SALE_ID));
    for (const secret of ["TXN-SECRETO", "CLABE", "QR-INTERNO", "payload", "bankAccount", "provider_event_id", "transactionId"]) {
        assert.ok(!text.includes(secret), `no debe contener ${secret}`);
    }
});

test("getSale: importe corrupto en un evento -> 500 genérico, no un resumen engañoso", async () => {
    const { service, logger } = buildSales(saleRow({ payment_events: [ev("T1", "applied", -5)] }));
    await assert.rejects(service.getSale(SALE_ID), (err) => err instanceof AppError && err.status === 500 && err.code === "INTERNAL_ERROR");
    assert.ok(!logger.lines.join("").includes("T1"));
});

// ---------------------------------------------------------------------------
// GET /api/payment-alerts
// ---------------------------------------------------------------------------

const NOW = new Date("2026-12-13T20:00:00.000Z");

function buildAlerts({ events = [], pending = [], eventsError = null, pendingError = null } = {}) {
    const client = fakeSupabase({ tables: {
        payment_events: { data: events, error: eventsError },
        payments: { data: pending, error: pendingError },
    } });
    const logger = captureLogger();
    return { client, logger, service: createPaymentAlertsService({ getClient: () => client, logger, now: () => NOW }) };
}

const eventRow = (id, outcome, amount, receivedAt, extra = {}) => ({
    provider_event_id: id, outcome, amount_cents: amount, paid_at: "2026-12-13T19:00:00+00:00",
    received_at: receivedAt, sale_id: SALE_ID, sales: { folio: 79, total_cents: 1 }, ...extra,
});

test("alertas: pago adicional, importe incorrecto, sin asociar y conciliación pendiente quedan distinguidos", async () => {
    const { service } = buildAlerts({
        events: [
            eventRow("T2", "extra_payment", 1, "2026-12-13T19:05:00+00:00"),
            eventRow("T3", "mismatch", 250, "2026-12-13T19:04:00+00:00"),
            eventRow("T4", "unmatched", 100, "2026-12-13T19:03:00+00:00", { sale_id: null, sales: null }),
        ],
        pending: [{ sale_id: SALE_ID, amount_cents: 1, requested_at: "2026-12-13T19:02:00+00:00", sales: { folio: 79, total_cents: 1 } }],
    });
    const r = await service.listAlerts({});
    assert.deepEqual(r.alerts.map((a) => a.type), ["extra_payment", "amount_mismatch", "unmatched_payment", "pending_reconciliation"]);
    assert.deepEqual(r.counts, { extra_payment: 1, amount_mismatch: 1, unmatched_payment: 1, pending_reconciliation: 1 });
    assert.equal(r.generatedAt, NOW.toISOString());
    assert.equal(r.truncated, false);
    assert.deepEqual(r.alerts[0], {
        type: "extra_payment", saleId: SALE_ID, folio: "000079", saleTotalCents: 1, amountCents: 1,
        transactionId: "T2", paidAt: "2026-12-13T19:00:00.000Z", detectedAt: "2026-12-13T19:05:00.000Z",
    });
    assert.equal(r.alerts[2].saleId, null);
    assert.equal(r.alerts[2].folio, null);
    assert.equal(r.alerts[3].transactionId, null);
});

test("alertas: sin anomalías -> lista vacía", async () => {
    const r = await buildAlerts().service.listAlerts({});
    assert.deepEqual([r.alerts, r.count, r.truncated], [[], 0, false]);
});

test("alertas: una notificación duplicada aparece una sola vez", async () => {
    const { service } = buildAlerts({ events: [eventRow("T2", "extra_payment", 1, "2026-12-13T19:05:00+00:00"), eventRow("T2", "extra_payment", 1, "2026-12-13T19:05:00+00:00")] });
    assert.equal((await service.listAlerts({})).count, 1);
});

test("alertas: limit recorta y marca truncated; pide limit+1 a la base de datos", async () => {
    const events = [1, 2, 3].map((n) => eventRow(`T${n}`, "extra_payment", 1, `2026-12-13T19:0${n}:00+00:00`));
    const { client, service } = buildAlerts({ events });
    const r = await service.listAlerts({ limit: "2" });
    assert.equal(r.count, 2);
    assert.equal(r.truncated, true);
    assert.deepEqual(r.alerts.map((a) => a.transactionId), ["T3", "T2"], "más recientes primero");
    assert.ok(client.calls.every((c) => c.ops.some(([op, n]) => op === "limit" && n === 3)));
});

test("alertas: since se normaliza y se aplica a ambas consultas", async () => {
    const { client, service } = buildAlerts();
    await service.listAlerts({ since: "2026-12-13T12:00:00-07:00" });
    for (const call of client.calls) {
        assert.ok(call.ops.some(([op, col, v]) => op === "gte" && v === "2026-12-13T19:00:00.000Z"), call.table);
    }
});

test("alertas: parámetros inválidos -> 400 sin tocar la base de datos", async () => {
    const bad = [{ limit: "0" }, { limit: "101" }, { limit: "abc" }, { limit: "1.5" }, { limit: ["1", "2"] }, { since: "ayer" }, { since: "2026-12-13" }, { since: "2026-13-45T00:00:00Z" }, { since: ["x"] }];
    for (const query of bad) {
        const { client, service } = buildAlerts();
        await assert.rejects(service.listAlerts(query), (err) => err instanceof AppError && err.status === 400 && err.code === "VALIDATION_ERROR", JSON.stringify(query));
        assert.equal(client.calls.length, 0);
    }
});

test("alertas: la consulta pide solo columnas seguras (sin payload, codi_qr_id, cliente ni referencias)", async () => {
    const { client, service } = buildAlerts();
    await service.listAlerts({});
    for (const call of client.calls) {
        const select = call.ops.find(([op]) => op === "select")[1];
        for (const forbidden of ["payload", "codi_qr_id", "qr_", "customer", "reference", "signature"]) {
            assert.ok(!select.includes(forbidden), `${call.table}: no debe pedir ${forbidden}`);
        }
    }
});

test("alertas: la respuesta no filtra datos bancarios aunque la fila los traiga", async () => {
    const { service } = buildAlerts({ events: [eventRow("T2", "extra_payment", 1, "2026-12-13T19:05:00+00:00", { payload: { account: "CLABE-SECRETA" }, codi_qr_id: "QR-INTERNO" })] });
    const text = JSON.stringify(await service.listAlerts({}));
    for (const secret of ["CLABE", "QR-INTERNO", "payload", "codi"]) {
        assert.ok(!text.includes(secret), secret);
    }
});

test("alertas: error de base de datos -> 500 genérico sin mensajes de PostgreSQL", async () => {
    for (const opts of [{ eventsError: { code: "42501", message: "permission denied for table payment_events host=db.interno" } }, { pendingError: { code: "XX000", message: "secreto" } }]) {
        const { service, logger } = buildAlerts(opts);
        await assert.rejects(service.listAlerts({}), (err) => err instanceof AppError && err.status === 500 && err.code === "INTERNAL_ERROR");
        const logged = logger.lines.join("");
        assert.ok(!logged.includes("permission denied") && !logged.includes("secreto") && !logged.includes("db.interno"));
    }
});

test("alertas: fila corrupta -> 500, no datos a medias", async () => {
    const { service } = buildAlerts({ events: [eventRow("T2", "extra_payment", -1, "2026-12-13T19:05:00+00:00")] });
    await assert.rejects(service.listAlerts({}), (err) => err instanceof AppError && err.status === 500);
});
