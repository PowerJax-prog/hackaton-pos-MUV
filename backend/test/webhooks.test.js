"use strict";

// node --test test/webhooks.test.js
// POST /api/webhooks/pey con firmas reales de Standard Webhooks (SDK oficial) y Supabase SIMULADO.
// Sin red, sin pey, sin base de datos real.

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { Webhook } = require("standardwebhooks");

const { createWebhookVerifier, WebhookConfigError } = require("../src/integrations/pey/verifyWebhook");
const { createWebhookService, buildRpcArgs } = require("../src/services/webhook.service");
const { createWebhooksRouter } = require("../src/routes/webhooks.routes");
const { notFoundHandler, errorHandler } = require("../src/lib/errors");
const { fakeSupabase, captureLogger } = require("./helpers/fake-supabase");

const SECRET = `whsec_${Buffer.from("secreto-de-prueba-no-real-0123456789").toString("base64")}`;
const OTHER_SECRET = `whsec_${Buffer.from("otro-secreto-de-prueba-no-real-99").toString("base64")}`;
const BANK_TEXT = "CLABE-012345678901234567";

function event(overrides = {}) {
    return {
        amount: 0.01,
        apiKeyId: "key-1",
        bankAccountId: "01BANKACCOUNT",
        codiQrId: "35e620e334",
        concept: "Venta 000080",
        datePaid: 1790724818,
        metadata: { clabe: BANK_TEXT, trackingKey: "TRK123", externalMetadata: { orderId: "x" } },
        numRef: "80",
        transactionId: "01M3QR8H0RH0XBCKYYD242YXNV",
        type: "codi.qr.payment_received",
        ...overrides,
    };
}

// Firma un cuerpo con el SDK oficial.
function signed(body, { secret = SECRET, id = "msg_001", timestamp = new Date() } = {}) {
    const raw = typeof body === "string" ? body : JSON.stringify(body);
    const sig = new Webhook(secret).sign(id, timestamp, raw);
    return {
        raw,
        headers: {
            "content-type": "application/json",
            "webhook-id": id,
            "webhook-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
            "webhook-signature": sig,
        },
    };
}

let server;
let base;
let logger;
const clients = [];
const state = { rpc: {}, secret: SECRET };

test.before(async () => {
    logger = captureLogger();
    const warns = [];
    logger.warn = (...a) => { warns.push(JSON.stringify(a)); logger.lines.push(JSON.stringify(a)); };
    const originalError = console.error;
    console.error = () => {};
    test.after(() => { console.error = originalError; });

    const app = express();
    // Igual que index.js: el webhook va ANTES de express.json().
    app.use("/api/webhooks", createWebhooksRouter({
        getVerifier: () => createWebhookVerifier(state.secret),
        webhookService: createWebhookService({
            getClient: () => {
                const c = fakeSupabase({ rpc: state.rpc });
                clients.push(c);
                return c;
            },
            logger,
        }),
        logger,
    }));
    app.use(express.json());
    app.use(notFoundHandler);
    app.use(errorHandler);
    await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

test.beforeEach(() => {
    state.secret = SECRET;
    state.rpc = { process_codi_webhook: () => ({ data: { outcome: "applied" }, error: null }) };
    clients.length = 0;
    logger.lines.length = 0;
});

const send = (raw, headers) => fetch(`${base}/api/webhooks/pey`, { method: "POST", headers, body: raw });

function rpcCalls() {
    return clients.flatMap((c) => c.calls).filter((c) => c.name === "process_codi_webhook");
}

// -----------------------------------------------------------------------------
// Firma y encabezados
// -----------------------------------------------------------------------------

test("firma válida: 200, llama a process_codi_webhook con la firma verificada por el SERVIDOR", async () => {
    const { raw, headers } = signed(event());
    const res = await send(raw, headers);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { received: true, outcome: "applied" });

    const calls = rpcCalls();
    assert.equal(calls.length, 1);
    const a = calls[0].args;
    assert.equal(a.p_provider_event_id, "01M3QR8H0RH0XBCKYYD242YXNV", "transactionId");
    assert.equal(a.p_event_type, "codi.qr.payment_received");
    assert.equal(a.p_codi_qr_id, "35e620e334");
    assert.equal(a.p_amount_cents, 1, "0.01 pesos = 1 centavo");
    assert.equal(a.p_paid_at, "2026-09-29T23:33:38.000Z");
    assert.equal(a.p_signature_verified, true);
    assert.equal(a.p_payload.webhookId, "msg_001", "webhook-id como id de entrega");
    assert.deepEqual(Object.keys(a).sort(), [
        "p_amount_cents", "p_codi_qr_id", "p_event_type", "p_paid_at", "p_payload",
        "p_provider_event_id", "p_signature_verified",
    ]);
});

test("firma con otro secreto -> 400 y NO se toca la base", async () => {
    const { raw, headers } = signed(event(), { secret: OTHER_SECRET });
    const res = await send(raw, headers);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, "WEBHOOK_SIGNATURE_INVALID");
    assert.equal(rpcCalls().length, 0);
});

test("cuerpo alterado después de firmar -> 400", async () => {
    const { raw, headers } = signed(event());
    const res = await send(raw.replace("0.01", "9999"), headers);
    assert.equal(res.status, 400);
    assert.equal(rpcCalls().length, 0);
});

test("espacios añadidos al cuerpo (re-serializado) invalidan la firma", async () => {
    const { raw, headers } = signed(event());
    const res = await send(JSON.stringify(JSON.parse(raw), null, 2), headers);
    assert.equal(res.status, 400);
});

for (const missing of ["webhook-id", "webhook-timestamp", "webhook-signature"]) {
    test(`sin encabezado ${missing} -> 400`, async () => {
        const { raw, headers } = signed(event());
        delete headers[missing];
        const res = await send(raw, headers);
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error.code, "WEBHOOK_SIGNATURE_INVALID");
        assert.equal(rpcCalls().length, 0);
    });
}

test("webhook-id distinto al firmado -> 400", async () => {
    const { raw, headers } = signed(event());
    headers["webhook-id"] = "msg_otro";
    assert.equal((await send(raw, headers)).status, 400);
});

test("marca de tiempo vieja (repetición) -> 400", async () => {
    const old = new Date(Date.now() - 60 * 60 * 1000);
    const { raw, headers } = signed(event(), { timestamp: old });
    assert.equal((await send(raw, headers)).status, 400);
    assert.equal(rpcCalls().length, 0);
});

test("marca de tiempo futura -> 400", async () => {
    const future = new Date(Date.now() + 60 * 60 * 1000);
    const { raw, headers } = signed(event(), { timestamp: future });
    assert.equal((await send(raw, headers)).status, 400);
});

test("firma con basura / sin encabezados / cuerpo vacío -> 400", async () => {
    const { raw, headers } = signed(event());
    assert.equal((await send(raw, { ...headers, "webhook-signature": "v1,AAAA" })).status, 400);
    assert.equal((await send(raw, { "content-type": "application/json" })).status, 400);
    assert.equal((await send("", headers)).status, 400);
    assert.equal(rpcCalls().length, 0);
});

test("signature_verified enviado en el cuerpo/encabezado NO cambia nada: sin firma sigue siendo 400", async () => {
    const body = { ...event(), signature_verified: true, signatureVerified: true };
    const res = await send(JSON.stringify(body), {
        "content-type": "application/json", "signature_verified": "true", "x-signature-verified": "true",
    });
    assert.equal(res.status, 400);
    assert.equal(rpcCalls().length, 0);
});

test("con firma válida, un signature_verified del cuerpo se ignora: la RPC recibe true por el servidor", async () => {
    const { raw, headers } = signed({ ...event(), signature_verified: false });
    assert.equal((await send(raw, headers)).status, 200);
    assert.equal(rpcCalls()[0].args.p_signature_verified, true);
    assert.ok(!("signature_verified" in rpcCalls()[0].args.p_payload));
});

test("sin PEY_WEBHOOK_SECRET -> 503 y no se procesa nada (pey reintentará)", async () => {
    state.secret = "";
    const { raw, headers } = signed(event());
    const res = await send(raw, headers);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, "WEBHOOK_NOT_CONFIGURED");
    assert.equal(rpcCalls().length, 0);
});

test("secreto con formato inválido -> 503", async () => {
    state.secret = "whsec_%%%no-base64%%%";
    const { raw, headers } = signed(event());
    assert.equal((await send(raw, headers)).status, 503);
});

test("el cuerpo no pasó por express.json(): firma válida con JSON no canónico funciona", async () => {
    const raw = '{ "type":"codi.qr.payment_received",\n  "transactionId":"T1","codiQrId":"Q1","amount":1.5,"datePaid":1790724818 }';
    const { headers } = signed(raw);
    assert.equal((await send(raw, headers)).status, 200);
    assert.equal(rpcCalls()[0].args.p_amount_cents, 150);
});

// -----------------------------------------------------------------------------
// Resultados del evento
// -----------------------------------------------------------------------------

for (const outcome of ["applied", "duplicate", "extra_payment", "mismatch", "unmatched", "ignored"]) {
    test(`resultado ${outcome} -> 200`, async () => {
        state.rpc.process_codi_webhook = () => ({ data: { outcome, sale_id: "x", was_late: outcome === "applied" }, error: null });
        const { raw, headers } = signed(event());
        const res = await send(raw, headers);
        assert.equal(res.status, 200);
        assert.equal((await res.json()).outcome, outcome);
    });
}

test("evento duplicado (mismo transactionId, otra entrega) usa el mismo provider_event_id", async () => {
    const first = signed(event(), { id: "msg_A" });
    const second = signed(event(), { id: "msg_B" });
    await send(first.raw, first.headers);
    await send(second.raw, second.headers);
    const ids = rpcCalls().map((c) => c.args.p_provider_event_id);
    assert.deepEqual(ids, ["01M3QR8H0RH0XBCKYYD242YXNV", "01M3QR8H0RH0XBCKYYD242YXNV"]);
});

test("pago adicional (otro transactionId, mismo QR) se envía con otro provider_event_id", async () => {
    const a = signed(event(), { id: "msg_A" });
    const b = signed(event({ transactionId: "01M3QR8H0RH0XBCKYYD242YXNW" }), { id: "msg_B" });
    await send(a.raw, a.headers);
    await send(b.raw, b.headers);
    const ids = rpcCalls().map((c) => c.args.p_provider_event_id);
    assert.notEqual(ids[0], ids[1]);
});

test("otros tipos de evento se registran como ignored, con webhook-id como identificador", async () => {
    state.rpc.process_codi_webhook = () => ({ data: { outcome: "ignored" }, error: null });
    const { raw, headers } = signed({ type: "bank.account.updated", secretInfo: BANK_TEXT }, { id: "msg_other" });
    const res = await send(raw, headers);
    assert.equal(res.status, 200);
    const a = rpcCalls()[0].args;
    assert.equal(a.p_provider_event_id, "msg_other");
    assert.equal(a.p_codi_qr_id, null);
    assert.equal(a.p_amount_cents, null);
    assert.ok(!JSON.stringify(a).includes(BANK_TEXT));
});

test("el payload guardado NO contiene metadata bancaria ni bankAccountId", async () => {
    const { raw, headers } = signed(event());
    await send(raw, headers);
    const text = JSON.stringify(rpcCalls()[0].args);
    for (const secret of [BANK_TEXT, "TRK123", "01BANKACCOUNT", "key-1", "orderId"]) {
        assert.ok(!text.includes(secret), `no debe incluir ${secret}`);
    }
});

// -----------------------------------------------------------------------------
// Persistencia y validación del evento
// -----------------------------------------------------------------------------

test("error temporal de base -> 503 (no 200) sin filtrar mensajes", async () => {
    state.rpc.process_codi_webhook = () => ({
        data: null, error: { code: "57014", message: 'relation "public.payment_events" secret', details: "interno" },
    });
    const { raw, headers } = signed(event());
    const res = await send(raw, headers);
    assert.equal(res.status, 503);
    const text = JSON.stringify(await res.json());
    assert.ok(!text.includes("payment_events") && !text.includes("interno"));
    assert.ok(!logger.lines.join("\n").includes("payment_events"));
});

test("la RPC lanza excepción (red caída) -> 503", async () => {
    state.rpc.process_codi_webhook = () => { throw new Error("socket cerrado"); };
    const { raw, headers } = signed(event());
    assert.equal((await send(raw, headers)).status, 503);
});

test("PX007 de la RPC (firma no verificada) tampoco responde 200", async () => {
    state.rpc.process_codi_webhook = () => ({ data: null, error: { code: "PX007", message: "SIGNATURE_NOT_VERIFIED" } });
    const { raw, headers } = signed(event());
    assert.notEqual((await send(raw, headers)).status, 200);
});

test("resultado desconocido o vacío de la RPC -> 503", async () => {
    for (const data of [null, {}, { outcome: "paid" }, { outcome: 5 }]) {
        state.rpc.process_codi_webhook = () => ({ data, error: null });
        const { raw, headers } = signed(event());
        assert.equal((await send(raw, headers)).status, 503);
    }
});

for (const [label, overrides] of [
    ["sin transactionId", { transactionId: undefined }],
    ["transactionId demasiado largo", { transactionId: "T".repeat(65) }],
    ["sin codiQrId", { codiQrId: undefined }],
    ["amount cero", { amount: 0 }],
    ["amount negativo", { amount: -5 }],
    ["amount con más de 2 decimales", { amount: 1.239 }],
    ["amount texto", { amount: "abc" }],
    ["amount nulo", { amount: null }],
    ["sin datePaid", { datePaid: undefined }],
    ["datePaid decimal", { datePaid: 1.5 }],
    ["datePaid texto", { datePaid: "hoy" }],
]) {
    test(`evento firmado pero inválido (${label}) -> 400 WEBHOOK_PAYLOAD_INVALID sin tocar la base`, async () => {
        const { raw, headers } = signed(event(overrides));
        const res = await send(raw, headers);
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error.code, "WEBHOOK_PAYLOAD_INVALID");
        assert.equal(rpcCalls().length, 0);
    });
}

test("firma válida pero cuerpo que no es JSON -> 400", async () => {
    const { raw, headers } = signed("esto no es json");
    assert.equal((await send(raw, headers)).status, 400);
    assert.equal(rpcCalls().length, 0);
});

test("firma válida pero JSON que no es objeto -> 400", async () => {
    for (const body of ["[1,2]", "42", "null"]) {
        const { raw, headers } = signed(body);
        assert.equal((await send(raw, headers)).status, 400);
    }
});

test("cuerpo mayor al límite -> 4xx sin procesar", async () => {
    const { headers } = signed(event());
    const res = await send("x".repeat(200 * 1024), headers);
    assert.ok(res.status >= 400 && res.status < 500);
    assert.equal(rpcCalls().length, 0);
});

// -----------------------------------------------------------------------------
// Logs
// -----------------------------------------------------------------------------

test("los logs nunca contienen secreto, firma, cuerpo ni datos bancarios", async () => {
    const good = signed(event());
    await send(good.raw, good.headers);
    state.rpc.process_codi_webhook = () => ({ data: null, error: { code: "57014", message: BANK_TEXT } });
    await send(good.raw, good.headers);
    const bad = signed(event(), { secret: OTHER_SECRET });
    await send(bad.raw, bad.headers);
    state.rpc.process_codi_webhook = () => ({ data: { outcome: "mismatch" }, error: null });
    await send(good.raw, good.headers);

    const logged = logger.lines.join("\n");
    for (const forbidden of [SECRET, OTHER_SECRET, good.headers["webhook-signature"], BANK_TEXT, "TRK123", "01BANKACCOUNT", "0.01"]) {
        assert.ok(!logged.includes(forbidden), `el log no debe incluir ${forbidden}`);
    }
});

// -----------------------------------------------------------------------------
// Unidades
// -----------------------------------------------------------------------------

test("createWebhookVerifier exige secreto válido", () => {
    for (const bad of [undefined, null, "", "   ", 123]) {
        assert.throws(() => createWebhookVerifier(bad), WebhookConfigError);
    }
});

test("buildRpcArgs: 150 pesos -> 15000 centavos; 0.1 + decimales flotantes seguros", () => {
    assert.equal(buildRpcArgs(event({ amount: 150 }), "m").p_amount_cents, 15000);
    assert.equal(buildRpcArgs(event({ amount: 150.5 }), "m").p_amount_cents, 15050);
    assert.equal(buildRpcArgs(event({ amount: 0.07 }), "m").p_amount_cents, 7);
    assert.equal(buildRpcArgs(event({ amount: 19.99 }), "m").p_amount_cents, 1999);
});

test("createWebhookService exige getClient", () => {
    assert.throws(() => createWebhookService({}), TypeError);
});
