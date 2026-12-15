"use strict";

// node --test test/sales.routes.test.js
// Pruebas HTTP reales (servidor Express en puerto efímero) con Supabase SIMULADO.
// Verifican códigos HTTP, formato de error único y que no se filtre nada interno.

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const { createSalesRouter } = require("../src/routes/sales.routes");
const { createSalesService } = require("../src/services/sales.service");
const { notFoundHandler, errorHandler } = require("../src/lib/errors");
const { fakeSupabase, captureLogger, rpcSale, saleRow, SALE_ID, PRODUCT_A } = require("./helpers/fake-supabase");

let server;
let base;
let client;
let logger;

// Comportamiento configurable por prueba.
const state = { rpc: {}, sale: null, saleError: null };

test.before(async () => {
    logger = captureLogger();
    const originalError = console.error;
    console.error = () => {}; // errorHandler registra errores no controlados; se silencia en la prueba
    test.after(() => { console.error = originalError; });

    const app = express();
    app.use(express.json());
    app.get("/api/health", (req, res) => res.json({ status: "ok" }));
    app.use("/api/sales", createSalesRouter({
        salesService: createSalesService({
            getClient: () => {
                client = fakeSupabase(state);
                return client;
            },
            maxSaleTotalCents: 100000,
            logger,
        }),
    }));
    app.use(notFoundHandler);
    app.use(errorHandler);

    await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

test.beforeEach(() => {
    state.rpc = {
        create_sale: () => ({ data: rpcSale(), error: null }),
        expire_stale_payments: () => ({ data: { payments_expired: 0, sales_expired: 0 }, error: null }),
    };
    state.sale = saleRow();
    state.saleError = null;
    client = undefined;
});

async function post(body, { raw = false } = {}) {
    const res = await fetch(`${base}/api/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw ? body : JSON.stringify(body),
    });
    return { res, json: await res.json() };
}

async function get(path) {
    const res = await fetch(`${base}${path}`);
    return { res, json: await res.json() };
}

test("POST /api/sales -> 201 con el contrato", async () => {
    const { res, json } = await post({ items: [{ productId: PRODUCT_A, quantity: 2 }] });
    assert.equal(res.status, 201);
    assert.match(res.headers.get("content-type"), /application\/json/);
    assert.equal(json.id, SALE_ID);
    assert.equal(json.folio, "000123");
    assert.equal(json.status, "pending");
    assert.equal(json.totalCents, 15000);
    assert.equal(json.currency, "MXN");
    assert.equal(json.items[0].unitPriceCents, 7500);
    assert.equal(json.items[0].subtotalCents, 15000);
    assert.ok(json.createdAt.endsWith("Z"));
    assert.equal(client.calls[0].args.p_max_total_cents, 100000);
});

test("POST /api/sales: total fuera del límite -> 400 VALIDATION_ERROR con el límite", async () => {
    state.rpc.create_sale = () => ({ data: null, error: { code: "PX012", message: "SALE_TOTAL_EXCEEDED" } });
    const { res, json } = await post({ items: [{ productId: PRODUCT_A, quantity: 99 }] });
    assert.equal(res.status, 400);
    assert.equal(json.error.code, "VALIDATION_ERROR");
    assert.deepEqual(json.error.details, { reason: "SALE_TOTAL_EXCEEDED", maxTotalCents: 100000 });
});

test("POST /api/sales: producto inexistente -> 404 PRODUCT_NOT_FOUND", async () => {
    state.rpc.create_sale = () => ({ data: null, error: { code: "PX001", message: "PRODUCT_NOT_FOUND" } });
    const { res, json } = await post({ items: [{ productId: PRODUCT_A, quantity: 1 }] });
    assert.equal(res.status, 404);
    assert.equal(json.error.code, "PRODUCT_NOT_FOUND");
});

test("POST /api/sales: validación -> 400 y formato { error: { code, message } }", async () => {
    const { res, json } = await post({ items: [] });
    assert.equal(res.status, 400);
    assert.equal(json.error.code, "VALIDATION_ERROR");
    assert.equal(typeof json.error.message, "string");
    assert.equal(client, undefined, "no debe tocar la base de datos");
});

test("POST /api/sales: JSON mal formado -> 400 INVALID_JSON", async () => {
    const { res, json } = await post("{ items: [", { raw: true });
    assert.equal(res.status, 400);
    assert.equal(json.error.code, "INVALID_JSON");
});

test("POST /api/sales: sin cuerpo -> 400 VALIDATION_ERROR", async () => {
    const res = await fetch(`${base}/api/sales`, { method: "POST" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, "VALIDATION_ERROR");
});

test("POST /api/sales: error de base de datos -> 500 genérico sin mensajes internos", async () => {
    state.rpc.create_sale = () => ({ data: null, error: { code: "23505", message: 'duplicate key "sales_folio_key" host=db.internal' } });
    const { res, json } = await post({ items: [{ productId: PRODUCT_A, quantity: 1 }] });
    assert.equal(res.status, 500);
    assert.deepEqual(Object.keys(json.error).sort(), ["code", "message"]);
    assert.equal(json.error.code, "INTERNAL_ERROR");
    assert.ok(!JSON.stringify(json).includes("sales_folio_key"));
    assert.ok(!JSON.stringify(json).includes("db.internal"));
});

test("GET /api/sales/:id -> 200 sin caché y sin datos personales", async () => {
    const { res, json } = await get(`/api/sales/${SALE_ID}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(json.id, SALE_ID);
    assert.equal(json.paymentStatus, "none");
    assert.equal(json.paidAt, null);
    assert.equal(json.expiresAt, null);
    const text = JSON.stringify(json);
    for (const secret of ["Juan", "juan@example.com", "5512345678", "customer", "payment_reference"]) {
        assert.ok(!text.includes(secret), secret);
    }
});

test("GET /api/sales/:id -> 404 SALE_NOT_FOUND", async () => {
    state.sale = null;
    const { res, json } = await get(`/api/sales/${SALE_ID}`);
    assert.equal(res.status, 404);
    assert.equal(json.error.code, "SALE_NOT_FOUND");
});

test("GET /api/sales/:id inválido -> 400 y no consulta la base de datos", async () => {
    const { res, json } = await get("/api/sales/no-es-uuid");
    assert.equal(res.status, 400);
    assert.equal(json.error.code, "VALIDATION_ERROR");
    assert.equal(client, undefined);
});

test("GET /api/sales/:id: error de lectura -> 500 genérico", async () => {
    state.saleError = { code: "42501", message: 'permission denied for table "sales"' };
    const { res, json } = await get(`/api/sales/${SALE_ID}`);
    assert.equal(res.status, 500);
    assert.equal(json.error.code, "INTERNAL_ERROR");
    assert.ok(!JSON.stringify(json).includes("permission denied"));
});

test("rutas inexistentes y métodos no soportados -> 404 NOT_FOUND en JSON", async () => {
    for (const [method, path] of [["GET", "/api/sales"], ["PUT", `/api/sales/${SALE_ID}`], ["DELETE", `/api/sales/${SALE_ID}`], ["GET", "/api/nada"]]) {
        const res = await fetch(`${base}${path}`, { method });
        assert.equal(res.status, 404, `${method} ${path}`);
        assert.equal((await res.json()).error.code, "NOT_FOUND");
    }
});

test("las rutas de ventas no interfieren con otras rutas", async () => {
    const { res, json } = await get("/api/health");
    assert.equal(res.status, 200);
    assert.equal(json.status, "ok");
});

test("createSalesRouter exige un servicio válido", () => {
    assert.throws(() => createSalesRouter({}), TypeError);
    assert.throws(() => createSalesRouter({ salesService: { createSale() {} } }), TypeError);
});
