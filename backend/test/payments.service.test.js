"use strict";

// node --test test/payments.service.test.js
// Servicio y ruta POST /api/sales/:id/payment con Supabase y pey SIMULADOS.
// Ninguna prueba usa red real ni Supabase real.

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const { createPaymentsService } = require("../src/services/payments.service");
const { createSalesRouter } = require("../src/routes/sales.routes");
const { createPeyClient, PeyError } = require("../src/integrations/pey/pey.client");
const { notFoundHandler, errorHandler } = require("../src/lib/errors");
const { fakeSupabase, captureLogger, SALE_ID } = require("./helpers/fake-supabase");

const PAYMENT_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SECRET_DB_TEXT = 'relation "public.payments" violates constraint payments_secret_key';

function reserveNew(overrides = {}) {
    return {
        data: {
            ok: true, reused: false, payment_id: PAYMENT_ID, reference: "PAY-000079-1", num_ref: "79",
            amount_cents: 5000, expiration_seconds: 900, ...overrides,
        },
        error: null,
    };
}

function reserveReused(overrides = {}) {
    return {
        data: {
            ok: true, reused: true, payment_id: PAYMENT_ID, reference: "PAY-000079-1", num_ref: "79",
            amount_cents: 5000, codi_qr_id: "IDC-1", qr_string: "0002-QR", qr_image: "data:image/png;base64,AAA",
            expires_at: "2026-12-12T20:15:00.123456+00:00", ...overrides,
        },
        error: null,
    };
}

function finishOk(overrides = {}) {
    return {
        data: {
            ok: true, payment_id: PAYMENT_ID, status: "active", sale_status: "pending", codi_qr_id: "IDC-1",
            qr_string: "0002-QR", qr_image: "data:image/png;base64,AAA",
            expires_at: "2026-12-12T20:15:00+00:00", reapplied: 0, ...overrides,
        },
        error: null,
    };
}

function dbError(code, message = SECRET_DB_TEXT) {
    return { data: null, error: { code, message, details: "detalle interno", hint: "pista interna" } };
}

function fakePey(impl) {
    const calls = [];
    return {
        calls,
        createCodiQr: async (input) => {
            calls.push(input);
            return impl(input);
        },
    };
}

const goodQr = { codiQrId: "IDC-1", qrString: "0002-QR", qrImage: "data:image/png;base64,AAA" };

function peyFail(outcome, code = "PEY_X") {
    return new PeyError({ outcome, code, message: "mensaje interno de pey con detalle" });
}

function names(client) {
    return client.calls.map((c) => c.name);
}

function build({ rpc, pey, getPeyClient, bankAccountId } = {}) {
    const logger = captureLogger();
    const client = fakeSupabase({ rpc });
    const service = createPaymentsService({
        getClient: () => client,
        getPeyClient: getPeyClient || (() => pey),
        expirationSeconds: 900,
        bankAccountId,
        logger,
    });
    return { service, client, logger };
}

async function rejects(promise, status, code) {
    await assert.rejects(promise, (err) => {
        assert.equal(err.status, status, `status ${err.status} ${err.code}`);
        assert.equal(err.code, code);
        return true;
    });
}

// -----------------------------------------------------------------------------
// Camino feliz
// -----------------------------------------------------------------------------

test("QR nuevo: importe sale de reserve_payment, orden reserve -> pey -> finish, respuesta del contrato", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({
        pey,
        rpc: { reserve_payment: () => reserveNew(), finish_payment: () => finishOk() },
    });

    const { created, body } = await service.createPayment(SALE_ID);

    assert.equal(created, true);
    assert.deepEqual(body, {
        saleId: SALE_ID,
        status: "pending",
        payment: {
            reference: "PAY-000079-1", provider: "pey", method: "CODI", codiQrId: "IDC-1", amountCents: 5000,
            qrString: "0002-QR", qrImage: "data:image/png;base64,AAA", expiresAt: "2026-12-12T20:15:00.000Z",
        },
    });
    assert.deepEqual(names(client), ["reserve_payment", "finish_payment"]);
    assert.deepEqual(client.calls[0].args, { p_sale_id: SALE_ID, p_expiration_seconds: 900 });
    assert.deepEqual(client.calls[1].args, {
        p_payment_id: PAYMENT_ID, p_codi_qr_id: "IDC-1", p_qr_string: "0002-QR", p_qr_image: "data:image/png;base64,AAA",
    });
    assert.equal(pey.calls.length, 1);
    assert.deepEqual(pey.calls[0], {
        amountCents: 5000, concept: "Venta 000079", expirationSeconds: 900, numRef: "79",
        metadata: { saleId: SALE_ID, folio: "000079" },
    });
});

test("envía bankAccountId a pey solo si está configurado", async () => {
    const pey = fakePey(() => goodQr);
    const { service } = build({
        pey, bankAccountId: "bank-1",
        rpc: { reserve_payment: () => reserveNew(), finish_payment: () => finishOk() },
    });
    await service.createPayment(SALE_ID);
    assert.equal(pey.calls[0].bankAccountId, "bank-1");
});

test("el importe NO se toma de ningún dato externo: createPayment solo recibe el id", async () => {
    const pey = fakePey(() => goodQr);
    const { service } = build({
        pey,
        rpc: { reserve_payment: () => reserveNew({ amount_cents: 12345 }), finish_payment: () => finishOk() },
    });
    const { body } = await service.createPayment(SALE_ID, { amountCents: 1, totalCents: 1 });
    assert.equal(pey.calls[0].amountCents, 12345);
    assert.equal(body.payment.amountCents, 12345);
});

test("QR vigente: se reutiliza (created=false) sin llamar a pey ni a finish_payment", async () => {
    const pey = fakePey(() => { throw new Error("no debe llamarse"); });
    const { service, client } = build({ pey, rpc: { reserve_payment: () => reserveReused() } });

    const { created, body } = await service.createPayment(SALE_ID);

    assert.equal(created, false);
    assert.equal(body.payment.codiQrId, "IDC-1");
    assert.equal(body.payment.expiresAt, "2026-12-12T20:15:00.123Z");
    assert.equal(pey.calls.length, 0);
    assert.deepEqual(names(client), ["reserve_payment"]);
});

test("finish_payment que ya aplicó un pago adelantado refleja el estado de la venta", async () => {
    const pey = fakePey(() => goodQr);
    const { service } = build({
        pey,
        rpc: { reserve_payment: () => reserveNew(), finish_payment: () => finishOk({ status: "paid", sale_status: "paid" }) },
    });
    const { body } = await service.createPayment(SALE_ID);
    assert.equal(body.status, "paid");
});

// -----------------------------------------------------------------------------
// Validación de entrada y errores de la reserva
// -----------------------------------------------------------------------------

test("id que no es UUID -> 400 sin tocar base ni pey", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({ pey });
    await rejects(service.createPayment("abc"), 400, "VALIDATION_ERROR");
    await rejects(service.createPayment(undefined), 400, "VALIDATION_ERROR");
    assert.equal(client.calls.length, 0);
    assert.equal(pey.calls.length, 0);
});

for (const [sqlstate, status, code] of [
    ["PX002", 404, "SALE_NOT_FOUND"],
    ["PX003", 409, "SALE_NOT_PENDING"],
    ["PX004", 409, "SALE_EXPIRED"],
    ["PX005", 409, "PAYMENT_IN_PROGRESS"],
    ["PX006", 409, "PAYMENT_PENDING_RECONCILIATION"],
    ["PX008", 409, "PAYMENT_STATE_CONFLICT"],
]) {
    test(`reserve_payment ${sqlstate} -> ${status} ${code}, sin llamar a pey`, async () => {
        const pey = fakePey(() => goodQr);
        const { service, client } = build({ pey, rpc: { reserve_payment: () => dbError(sqlstate) } });
        await rejects(service.createPayment(SALE_ID), status, code);
        assert.equal(pey.calls.length, 0);
        assert.deepEqual(names(client), ["reserve_payment"]);
    });
}

test("reserve_payment responde por mensaje exacto si supabase-js no entrega el SQLSTATE", async () => {
    const pey = fakePey(() => goodQr);
    const { service } = build({
        pey,
        rpc: { reserve_payment: () => ({ data: null, error: { code: "", message: "PAYMENT_PENDING_RECONCILIATION" } }) },
    });
    await rejects(service.createPayment(SALE_ID), 409, "PAYMENT_PENDING_RECONCILIATION");
});

test("reserve_payment {ok:false, code:SALE_EXPIRED} (venta vencida al reservar) -> 409 SALE_EXPIRED", async () => {
    const pey = fakePey(() => goodQr);
    const { service } = build({
        pey, rpc: { reserve_payment: () => ({ data: { ok: false, code: "SALE_EXPIRED" }, error: null }) },
    });
    await rejects(service.createPayment(SALE_ID), 409, "SALE_EXPIRED");
    assert.equal(pey.calls.length, 0);
});

test("error de base desconocido -> 500 sin filtrar mensajes ni detalles", async () => {
    const pey = fakePey(() => goodQr);
    const { service, logger } = build({ pey, rpc: { reserve_payment: () => dbError("42P01") } });
    await assert.rejects(service.createPayment(SALE_ID), (err) => {
        assert.equal(err.status, 500);
        assert.equal(err.code, "INTERNAL_ERROR");
        assert.ok(!JSON.stringify(err).includes("payments_secret_key"));
        return true;
    });
    const logged = logger.lines.join("\n");
    assert.ok(logged.includes("42P01"));
    assert.ok(!logged.includes("payments_secret_key") && !logged.includes("detalle interno"));
});

test("respuesta inesperada de reserve_payment -> 500", async () => {
    const pey = fakePey(() => goodQr);
    for (const data of [null, "x", { ok: true }, { ok: false, code: "OTRO" }]) {
        const { service } = build({ pey, rpc: { reserve_payment: () => ({ data, error: null }) } });
        await rejects(service.createPayment(SALE_ID), 500, "INTERNAL_ERROR");
    }
    assert.equal(pey.calls.length, 0);
});

test("importe inválido en la reserva (0, negativo, decimal, texto) -> 500 sin llamar a pey", async () => {
    const pey = fakePey(() => goodQr);
    for (const amount of [0, -1, 10.5, "5000", null]) {
        const { service } = build({ pey, rpc: { reserve_payment: () => reserveNew({ amount_cents: amount }) } });
        await rejects(service.createPayment(SALE_ID), 500, "INTERNAL_ERROR");
    }
    assert.equal(pey.calls.length, 0);
});

test("sin CODI_API_KEY: 503 y NO se reserva ningún intento", async () => {
    const { service, client } = build({
        getPeyClient: () => { throw new PeyError({ outcome: "not_sent", code: "PEY_NOT_CONFIGURED", message: "Falta CODI_API_KEY" }); },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(client.calls.length, 0);
});

// -----------------------------------------------------------------------------
// Rechazos e inciertos de pey
// -----------------------------------------------------------------------------

test("pey not_created -> fail_payment(not_created), 502, sin finish_payment", async () => {
    const pey = fakePey(() => { throw peyFail("not_created", "PEY_REJECTED"); });
    const { service, client, logger } = build({
        pey, rpc: { reserve_payment: () => reserveNew(), fail_payment: () => ({ data: { status: "error" }, error: null }) },
    });
    await rejects(service.createPayment(SALE_ID), 502, "PAYMENT_PROVIDER_ERROR");
    assert.deepEqual(names(client), ["reserve_payment", "fail_payment"]);
    assert.deepEqual(client.calls[1].args, { p_payment_id: PAYMENT_ID, p_outcome: "not_created", p_error_code: "PEY_REJECTED" });
    assert.ok(!logger.lines.join("\n").includes("mensaje interno de pey"));
});

for (const code of ["PEY_TIMEOUT", "PEY_UNREACHABLE", "PEY_UNAVAILABLE", "PEY_BAD_RESPONSE", "PEY_UNCERTAIN_RESPONSE"]) {
    test(`pey incierto (${code}) -> fail_payment(unknown), 503, UNA sola llamada a pey`, async () => {
        const pey = fakePey(() => { throw peyFail("unknown", code); });
        const { service, client } = build({
            pey, rpc: { reserve_payment: () => reserveNew(), fail_payment: () => ({ data: { needs_reconciliation: true }, error: null }) },
        });
        await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
        assert.equal(pey.calls.length, 1, "sin reintentos automáticos");
        assert.deepEqual(client.calls[1].args, { p_payment_id: PAYMENT_ID, p_outcome: "unknown", p_error_code: code });
        assert.deepEqual(names(client), ["reserve_payment", "fail_payment"]);
    });
}

test("error inesperado (no PeyError) desde pey se trata como incierto", async () => {
    const pey = fakePey(() => { throw new TypeError("boom con datos internos"); });
    const { service, client } = build({
        pey, rpc: { reserve_payment: () => reserveNew(), fail_payment: () => ({ data: {}, error: null }) },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(client.calls[1].args.p_outcome, "unknown");
});

test("pey not_sent (entrada inválida, defecto local) -> 500 y el intento queda en error", async () => {
    const pey = fakePey(() => { throw peyFail("not_sent", "PEY_INPUT_INVALID"); });
    const { service, client } = build({
        pey, rpc: { reserve_payment: () => reserveNew(), fail_payment: () => ({ data: {}, error: null }) },
    });
    await rejects(service.createPayment(SALE_ID), 500, "INTERNAL_ERROR");
    assert.equal(client.calls[1].args.p_outcome, "not_created");
});

test("si fail_payment también falla, igual responde 503 sin reintentar pey", async () => {
    const pey = fakePey(() => { throw peyFail("unknown", "PEY_TIMEOUT"); });
    const { service, client, logger } = build({
        pey, rpc: { reserve_payment: () => reserveNew(), fail_payment: () => dbError("08006") },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(pey.calls.length, 1);
    assert.equal(client.calls.filter((c) => c.name === "fail_payment").length, 1, "sin reintentar fail_payment");
    assert.ok(!logger.lines.join("\n").includes("payments_secret_key"));
});

test("fail_payment que lanza excepción no escapa: 503", async () => {
    const pey = fakePey(() => { throw peyFail("unknown", "PEY_TIMEOUT"); });
    const { service } = build({
        pey,
        rpc: { reserve_payment: () => reserveNew(), fail_payment: () => { throw new Error("red caída"); } },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
});

// -----------------------------------------------------------------------------
// Errores al guardar el resultado de pey (el QR EXISTE en pey)
// -----------------------------------------------------------------------------

test("finish_payment con error de base: marca conciliación (unknown), 503, no repite pey", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({
        pey,
        rpc: {
            reserve_payment: () => reserveNew(),
            finish_payment: () => dbError("57014"),
            fail_payment: () => ({ data: { needs_reconciliation: true }, error: null }),
        },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(pey.calls.length, 1);
    assert.deepEqual(names(client), ["reserve_payment", "finish_payment", "fail_payment"]);
    assert.deepEqual(client.calls[2].args, {
        p_payment_id: PAYMENT_ID, p_outcome: "unknown", p_error_code: "FINISH_PAYMENT_FAILED",
    });
});

test("finish_payment que lanza excepción también marca conciliación", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({
        pey,
        rpc: {
            reserve_payment: () => reserveNew(),
            finish_payment: () => { throw new Error("socket cerrado"); },
            fail_payment: () => ({ data: {}, error: null }),
        },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.deepEqual(names(client), ["reserve_payment", "finish_payment", "fail_payment"]);
});

test("conflicto de unicidad del codi_qr_id (QR_ID_CONFLICT): 503 y NO se vuelve a marcar", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({
        pey,
        rpc: {
            reserve_payment: () => reserveNew(),
            finish_payment: () => ({ data: { ok: false, code: "QR_ID_CONFLICT", needs_reconciliation: true }, error: null }),
        },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.deepEqual(names(client), ["reserve_payment", "finish_payment"], "la RPC ya dejó la marca");
});

test("finish_payment con respuesta inesperada marca conciliación", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({
        pey,
        rpc: {
            reserve_payment: () => reserveNew(),
            finish_payment: () => ({ data: null, error: null }),
            fail_payment: () => ({ data: {}, error: null }),
        },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(client.calls[2].args.p_error_code, "FINISH_PAYMENT_BAD_RESULT");
});

test("el QR de una venta con intento incierto no se regenera: PX006 de la RPC bloquea y no llama a pey", async () => {
    const pey = fakePey(() => goodQr);
    const { service } = build({ pey, rpc: { reserve_payment: () => dbError("PX006") } });
    for (let i = 0; i < 3; i += 1) {
        await rejects(service.createPayment(SALE_ID), 409, "PAYMENT_PENDING_RECONCILIATION");
    }
    assert.equal(pey.calls.length, 0);
});

test("nunca se llama a una RPC que marque la venta como pagada", async () => {
    const pey = fakePey(() => goodQr);
    const { service, client } = build({
        pey, rpc: { reserve_payment: () => reserveNew(), finish_payment: () => finishOk() },
    });
    await service.createPayment(SALE_ID);
    const forbidden = ["process_codi_webhook", "apply_codi_event", "resolve_uncertain_payment", "reapply_unmatched_events"];
    assert.ok(!client.calls.some((c) => forbidden.includes(c.name)));
});

// -----------------------------------------------------------------------------
// Con el cliente de pey REAL y fetch simulado (verifica el cuerpo enviado a pey)
// -----------------------------------------------------------------------------

test("con el cliente real de pey: amount en pesos desde la BD y sin datos personales", async () => {
    const sent = [];
    const fetchImpl = async (url, init) => {
        sent.push({ url, init, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ id: "IDC-1", qrString: "0002-QR", qrImage: "data:image/png;base64,AAA" }), {
            status: 201, headers: { "Content-Type": "application/json" },
        });
    };
    const peyClient = createPeyClient({ apiKey: "test-key-no-real-0000", fetchImpl });
    const { service } = build({
        pey: peyClient,
        rpc: { reserve_payment: () => reserveNew({ amount_cents: 5050 }), finish_payment: () => finishOk() },
    });

    await service.createPayment(SALE_ID);

    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "https://api.pey.mx/codi/qr");
    assert.deepEqual(sent[0].body, {
        amount: 50.5, concept: "Venta 000079", expiration: 900, generateImage: true,
        numRef: "79", metadata: { saleId: SALE_ID, folio: "000079" },
    });
});

test("con el cliente real: respuesta 500 de pey -> 503 y una sola llamada HTTP", async () => {
    let hits = 0;
    const fetchImpl = async () => {
        hits += 1;
        return new Response("{}", { status: 500 });
    };
    const { service, client } = build({
        pey: createPeyClient({ apiKey: "test-key-no-real-0000", fetchImpl }),
        rpc: { reserve_payment: () => reserveNew(), fail_payment: () => ({ data: {}, error: null }) },
    });
    await rejects(service.createPayment(SALE_ID), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(hits, 1);
    assert.equal(client.calls[1].args.p_outcome, "unknown");
});

// -----------------------------------------------------------------------------
// Ruta HTTP
// -----------------------------------------------------------------------------

let server;
let base;
const http = { rpc: {}, pey: null };

test.describe("POST /api/sales/:id/payment (HTTP)", () => {
    test.before(async () => {
        const originalError = console.error;
        console.error = () => {};
        test.after(() => { console.error = originalError; });

        const app = express();
        app.use(express.json());
        app.use("/api/sales", createSalesRouter({
            salesService: { createSale: async () => ({}), getSale: async () => ({}) },
            paymentsService: createPaymentsService({
                getClient: () => fakeSupabase({ rpc: http.rpc }),
                getPeyClient: () => http.pey,
                expirationSeconds: 900,
                logger: captureLogger(),
            }),
        }));
        app.use(notFoundHandler);
        app.use(errorHandler);
        await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
        base = `http://127.0.0.1:${server.address().port}`;
    });

    test.after(() => new Promise((resolve) => server.close(resolve)));

    test.beforeEach(() => {
        http.pey = fakePey(() => goodQr);
        http.rpc = { reserve_payment: () => reserveNew(), finish_payment: () => finishOk() };
    });

    const post = (id, body) => fetch(`${base}/api/sales/${id}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });

    test("201 con QR nuevo y Cache-Control: no-store", async () => {
        const res = await post(SALE_ID);
        assert.equal(res.status, 201);
        assert.equal(res.headers.get("cache-control"), "no-store");
        const json = await res.json();
        assert.equal(json.payment.amountCents, 5000);
        assert.equal(json.payment.provider, "pey");
    });

    test("200 cuando se reutiliza un QR vigente", async () => {
        http.rpc.reserve_payment = () => reserveReused();
        const res = await post(SALE_ID);
        assert.equal(res.status, 200);
        assert.equal(http.pey.calls.length, 0);
    });

    test("importes enviados en el cuerpo se ignoran", async () => {
        const res = await post(SALE_ID, { amountCents: 1, totalCents: 1, amount: 0.01 });
        assert.equal(res.status, 201);
        assert.equal(http.pey.calls[0].amountCents, 5000);
        assert.equal((await res.json()).payment.amountCents, 5000);
    });

    test("400 con id inválido, 404 sin venta, 409 con intento incierto", async () => {
        assert.equal((await post("abc")).status, 400);

        http.rpc.reserve_payment = () => dbError("PX002");
        const r404 = await post(SALE_ID);
        assert.equal(r404.status, 404);
        assert.equal((await r404.json()).error.code, "SALE_NOT_FOUND");

        http.rpc.reserve_payment = () => dbError("PX006");
        const r409 = await post(SALE_ID);
        assert.equal(r409.status, 409);
        assert.equal((await r409.json()).error.code, "PAYMENT_PENDING_RECONCILIATION");
    });

    test("502 y 503 de pey, sin filtrar datos internos", async () => {
        http.rpc.fail_payment = () => ({ data: {}, error: null });

        http.pey = fakePey(() => { throw peyFail("not_created", "PEY_REJECTED"); });
        const r502 = await post(SALE_ID);
        assert.equal(r502.status, 502);

        http.pey = fakePey(() => { throw peyFail("unknown", "PEY_TIMEOUT"); });
        const r503 = await post(SALE_ID);
        assert.equal(r503.status, 503);
        const text = JSON.stringify(await r503.json());
        assert.ok(!text.includes("mensaje interno") && !text.includes("test-key"));
    });

    test("500 genérico ante fallo de base de datos", async () => {
        http.rpc.reserve_payment = () => dbError("42P01");
        const res = await post(SALE_ID);
        assert.equal(res.status, 500);
        const text = JSON.stringify(await res.json());
        assert.ok(!text.includes("payments_secret_key") && !text.includes("detalle interno"));
    });

    test("GET sobre la ruta de pago no existe (solo POST)", async () => {
        const res = await fetch(`${base}/api/sales/${SALE_ID}/payment`);
        assert.equal(res.status, 404);
    });
});

test("createSalesRouter sin paymentsService no expone la ruta de pago", async () => {
    const app = express();
    app.use("/api/sales", createSalesRouter({ salesService: { createSale: async () => ({}), getSale: async () => ({}) } }));
    app.use(notFoundHandler);
    const s = await new Promise((resolve) => { const x = app.listen(0, "127.0.0.1", () => resolve(x)); });
    try {
        const res = await fetch(`http://127.0.0.1:${s.address().port}/api/sales/${SALE_ID}/payment`, { method: "POST" });
        assert.equal(res.status, 404);
    } finally {
        await new Promise((resolve) => s.close(resolve));
    }
});
