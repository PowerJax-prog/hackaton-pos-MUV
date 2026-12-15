"use strict";

// node --test test/auth.test.js
// Autenticación (Supabase Auth simulado), autorización por lista blanca, límites de solicitudes,
// trust proxy, mantenimiento de pagos estancados y verificación de origen del webhook.
// Sin red, sin Supabase real, sin pey.

const test = require("node:test");
const assert = require("node:assert/strict");

// Supabase privilegiado simulado para el router de productos de Martín (misma técnica que products.test.js).
const supabasePath = require.resolve("../supabase");
const productsDb = { error: null };
require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
        getSupabase: () => ({
            from: () => {
                const q = {
                    select: () => q, eq: () => q, insert: () => q, update: () => q,
                    maybeSingle: () => q, single: () => q,
                    then: (ok, ko) => Promise.resolve(
                        productsDb.error ? { data: null, error: productsDb.error } : { data: null, error: null }
                    ).then(ok, ko),
                };
                return q;
            },
        }),
    },
};

const { Webhook } = require("standardwebhooks");
const { createApp } = require("../src/app");
const { createAuthMiddleware, createAuthClient } = require("../src/middleware/auth");
const { createRateLimiter } = require("../src/middleware/rateLimit");
const { createPaymentMaintenance } = require("../src/jobs/paymentMaintenance");
const { createWebhooksRouter } = require("../src/routes/webhooks.routes");
const { createWebhookService } = require("../src/services/webhook.service");
const { createWebhookVerifier } = require("../src/integrations/pey/verifyWebhook");
const { loadAuthConfig, parseAllowedUserIds, parseTrustProxyHops } = require("../src/config/env");
const { fakeSupabase, captureLogger, SALE_ID } = require("./helpers/fake-supabase");

const CASHIER = "11111111-1111-4111-8111-111111111111";
const CASHIER_2 = "22222222-2222-4222-8222-222222222222";
const STRANGER = "99999999-9999-4999-8999-999999999999";
const ANON = "88888888-8888-4888-8888-888888888888";

const TOKENS = {
    "tok-cashier": { user: { id: CASHIER } },
    "tok-cashier2": { user: { id: CASHIER_2 } },
    "tok-stranger": { user: { id: STRANGER } },
    "tok-anon": { user: { id: ANON, is_anonymous: true } },
    "tok-cashier-upper": { user: { id: CASHIER.toUpperCase() } },
};

function fakeAuthClient(behavior) {
    const seen = [];
    return {
        seen,
        auth: {
            getUser: async (token) => {
                seen.push(token);
                if (behavior) return behavior(token);
                const hit = TOKENS[token];
                return hit
                    ? { data: hit, error: null }
                    : { data: { user: null }, error: { status: 401, message: "invalid JWT: secreto-interno" } };
            },
        },
    };
}

function cfg(overrides = {}) {
    return {
        supabaseUrl: "https://x.supabase.co", anonKey: "anon-key-no-real",
        allowedUserIds: new Set([CASHIER, CASHIER_2]), configured: true, trustProxyHops: 0,
        expectedPeyApiKeyId: null, ...overrides,
    };
}

const WH_SECRET = `whsec_${Buffer.from("secreto-de-prueba-no-real-0123456789").toString("base64")}`;

// Arma la app COMPLETA (como index.js) con servicios espía.
async function harness({ authConfig = cfg(), authBehavior, limits, now } = {}) {
    const logger = captureLogger();
    logger.warn = (...a) => logger.lines.push(JSON.stringify(a));
    const authClient = fakeAuthClient(authBehavior);
    const calls = { createSale: 0, getSale: 0, createPayment: 0, webhookRpc: 0, alerts: 0 };
    const salesService = {
        createSale: async () => { calls.createSale += 1; return { id: SALE_ID }; },
        getSale: async () => { calls.getSale += 1; return { id: SALE_ID }; },
    };
    const paymentsService = {
        createPayment: async () => { calls.createPayment += 1; return { created: true, body: { saleId: SALE_ID } }; },
    };
    const paymentAlertsService = {
        listAlerts: async () => { calls.alerts += 1; return { alerts: [], count: 0 }; },
    };
    const webhookClient = fakeSupabase({
        rpc: { process_codi_webhook: () => { calls.webhookRpc += 1; return { data: { outcome: "applied" }, error: null }; } },
    });
    const app = createApp({
        authConfig,
        requireAuth: createAuthMiddleware({ authConfig, getAuthClient: () => authClient, logger }),
        productsRouter: (() => {
            // Sonda solo de pruebas para req.ip (GET /api/auth/me ya no lo devuelve).
            const r = require("express").Router();
            r.get("/_ip", (req, res) => res.json({ ip: req.ip }));
            r.use(require("../routes/products"));
            return r;
        })(),
        salesService,
        paymentsService,
        paymentAlertsService,
        webhooksRouter: createWebhooksRouter({
            getVerifier: () => createWebhookVerifier(WH_SECRET),
            webhookService: createWebhookService({ getClient: () => webhookClient, logger }),
            logger,
        }),
        limits,
        now,
    });
    const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (path, { method = "GET", token, headers = {}, body, raw } = {}) => fetch(base + path, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...headers,
        },
        body: raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { call, calls, logger, authClient, close: () => new Promise((r) => server.close(r)) };
}

const originalConsoleError = console.error;
test.before(() => { console.error = () => {}; });
test.after(() => { console.error = originalConsoleError; });

const PROTECTED = [
    ["GET", "/api/auth/me"],
    ["GET", "/api/products/barcode/123"],
    ["POST", "/api/products", { barcode: "1", name: "x", price_cents: 100 }],
    ["PUT", "/api/products/abc", { price_cents: 100 }],
    ["DELETE", "/api/products/abc"],
    ["POST", "/api/sales", { items: [] }],
    ["GET", `/api/sales/${SALE_ID}`],
    ["POST", `/api/sales/${SALE_ID}/payment`],
    ["GET", "/api/payment-alerts"],
];

// -----------------------------------------------------------------------------
// Rutas públicas y protegidas
// -----------------------------------------------------------------------------

test("/api/health es público", async () => {
    const h = await harness();
    try {
        assert.equal((await h.call("/api/health")).status, 200);
    } finally { await h.close(); }
});

test("TODAS las rutas protegidas responden 401 sin token y no llegan a ningún servicio", async () => {
    const h = await harness();
    try {
        for (const [method, path, body] of PROTECTED) {
            const res = await h.call(path, { method, body });
            assert.equal(res.status, 401, `${method} ${path}`);
            assert.equal((await res.json()).error.code, "UNAUTHENTICATED");
            assert.match(res.headers.get("www-authenticate"), /^Bearer/);
        }
        assert.deepEqual(h.calls, { createSale: 0, getSale: 0, createPayment: 0, webhookRpc: 0, alerts: 0 });
        assert.equal(h.authClient.seen.length, 0, "sin token no se consulta a Supabase Auth");
    } finally { await h.close(); }
});

test("rutas inexistentes dentro de /api/products|sales también exigen sesión", async () => {
    const h = await harness();
    try {
        assert.equal((await h.call("/api/sales/x/y/z")).status, 401);
        assert.equal((await h.call("/api/products/a/b/c", { method: "PATCH" })).status, 401);
    } finally { await h.close(); }
});

test("cabeceras Authorization mal formadas -> 401", async () => {
    const h = await harness();
    try {
        for (const value of ["tok-cashier", "Basic dXNlcjpwYXNz", "Bearer", "Bearer ", "Bearer a b", "Bearer tok-cashier extra",
            "bearer tok-cashier", `Bearer ${"a".repeat(5000)}`, "Bearer tok<script>"]) {
            const res = await h.call("/api/auth/me", { headers: { Authorization: value } });
            assert.equal(res.status, 401, value.slice(0, 30));
        }
        assert.equal(h.authClient.seen.length, 0);
    } finally { await h.close(); }
});

test("token inválido o vencido -> 401 sin filtrar el mensaje de Supabase", async () => {
    const h = await harness();
    try {
        const res = await h.call("/api/auth/me", { token: "tok-falso" });
        assert.equal(res.status, 401);
        const text = JSON.stringify(await res.json());
        assert.ok(!text.includes("secreto-interno") && !text.includes("JWT"));
        assert.ok(!h.logger.lines.join("\n").includes("secreto-interno"));
    } finally { await h.close(); }
});

test("usuario autenticado y autorizado accede (id normalizado a minúsculas)", async () => {
    const h = await harness();
    try {
        const res = await h.call("/api/auth/me", { token: "tok-cashier-upper" });
        assert.equal(res.status, 200);
        assert.equal((await res.json()).user.id, CASHIER);
        assert.equal((await h.call(`/api/sales/${SALE_ID}`, { token: "tok-cashier" })).status, 200);
        assert.equal((await h.call("/api/sales", { method: "POST", token: "tok-cashier", body: { items: [] } })).status, 201);
        assert.equal((await h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token: "tok-cashier" })).status, 201);
    } finally { await h.close(); }
});

test("usuario válido que NO está en la lista blanca -> 403 en todas las rutas protegidas", async () => {
    const h = await harness();
    try {
        for (const [method, path, body] of PROTECTED) {
            const res = await h.call(path, { method, body, token: "tok-stranger" });
            assert.equal(res.status, 403, `${method} ${path}`);
            assert.equal((await res.json()).error.code, "FORBIDDEN");
        }
        assert.deepEqual(h.calls, { createSale: 0, getSale: 0, createPayment: 0, webhookRpc: 0, alerts: 0 });
    } finally { await h.close(); }
});

test("sesión anónima de Supabase -> 403 aunque su id estuviera en la lista", async () => {
    const h = await harness({ authConfig: cfg({ allowedUserIds: new Set([ANON]) }) });
    try {
        assert.equal((await h.call("/api/auth/me", { token: "tok-anon" })).status, 403);
    } finally { await h.close(); }
});

test("Supabase Auth caído (500 / excepción / sin estado) -> 503 y NO se concede acceso", async () => {
    for (const behavior of [
        async () => ({ data: { user: null }, error: { status: 500, message: "boom" } }),
        async () => ({ data: { user: null }, error: { message: "fetch failed" } }),
        async () => { throw new Error("red caída"); },
    ]) {
        const h = await harness({ authBehavior: behavior });
        try {
            const res = await h.call("/api/sales", { method: "POST", token: "tok-cashier", body: { items: [] } });
            assert.equal(res.status, 503);
            assert.equal((await res.json()).error.code, "AUTH_UNAVAILABLE");
            assert.equal(h.calls.createSale, 0);
        } finally { await h.close(); }
    }
});

test("respuesta sin usuario -> 401", async () => {
    const h = await harness({ authBehavior: async () => ({ data: { user: null }, error: null }) });
    try {
        assert.equal((await h.call("/api/auth/me", { token: "x" })).status, 401);
    } finally { await h.close(); }
});

test("sin configuración de autenticación TODO lo protegido se bloquea (503), incluso con token válido", async () => {
    for (const authConfig of [
        cfg({ configured: false }),
        cfg({ configured: false, allowedUserIds: new Set() }),
    ]) {
        const h = await harness({ authConfig });
        try {
            for (const [method, path, body] of PROTECTED) {
                const res = await h.call(path, { method, body, token: "tok-cashier" });
                assert.equal(res.status, 503, `${method} ${path}`);
                assert.equal((await res.json()).error.code, "AUTH_NOT_CONFIGURED");
            }
            assert.equal(h.authClient.seen.length, 0);
            assert.equal((await h.call("/api/health")).status, 200, "health sigue público");
        } finally { await h.close(); }
    }
});

test("el token nunca aparece en los logs", async () => {
    const h = await harness({ authBehavior: async () => { throw new Error("tok-secreto-xyz"); } });
    try {
        await h.call("/api/auth/me", { token: "tok-secreto-xyz" });
        assert.ok(!h.logger.lines.join("\n").includes("tok-secreto-xyz"));
    } finally { await h.close(); }
});

test("preflight CORS (OPTIONS) funciona sin sesión; el origen externo no recibe permiso", async () => {
    const h = await harness();
    try {
        const res = await h.call("/api/sales", {
            method: "OPTIONS",
            headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
        });
        assert.equal(res.status, 204);
        assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:5173");
        const evil = await h.call("/api/sales", {
            method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
        });
        assert.notEqual(evil.headers.get("access-control-allow-origin"), "https://evil.example");
    } finally { await h.close(); }
});

test("un token de cajero no sustituye la firma del webhook", async () => {
    const h = await harness();
    try {
        const res = await h.call("/api/webhooks/pey", { method: "POST", token: "tok-cashier", body: { type: "codi.qr.payment_received" } });
        assert.equal(res.status, 400);
        assert.equal(h.calls.webhookRpc, 0);
    } finally { await h.close(); }
});

// -----------------------------------------------------------------------------
// Webhook independiente de la sesión
// -----------------------------------------------------------------------------

function signedEvent(body, id = "msg_1") {
    const raw = JSON.stringify(body);
    const ts = new Date();
    return {
        raw,
        headers: {
            "content-type": "application/json", "webhook-id": id,
            "webhook-timestamp": String(Math.floor(ts.getTime() / 1000)),
            "webhook-signature": new Webhook(WH_SECRET).sign(id, ts, raw),
        },
    };
}
const codiEvent = (o = {}) => ({
    type: "codi.qr.payment_received", amount: 0.01, codiQrId: "35e620e334", transactionId: "T1",
    datePaid: 1790724818, apiKeyId: "key-1", numRef: "80", ...o,
});

test("el webhook con firma válida funciona SIN sesión de cajero", async () => {
    const h = await harness();
    try {
        const { raw, headers } = signedEvent(codiEvent());
        const res = await h.call("/api/webhooks/pey", { method: "POST", headers, raw });
        assert.equal(res.status, 200);
        assert.equal(h.calls.webhookRpc, 1);
    } finally { await h.close(); }
});

test("el webhook sin firma sigue respondiendo 400 (no 401)", async () => {
    const h = await harness();
    try {
        const res = await h.call("/api/webhooks/pey", { method: "POST", body: codiEvent() });
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error.code, "WEBHOOK_SIGNATURE_INVALID");
    } finally { await h.close(); }
});

function sourceService(expected) {
    const client = fakeSupabase({ rpc: { process_codi_webhook: () => ({ data: { outcome: "applied" }, error: null }) } });
    const logger = captureLogger();
    return { client, logger, service: createWebhookService({ getClient: () => client, logger, ...expected }) };
}

test("apiKeyId distinto al esperado -> 400 WEBHOOK_SOURCE_MISMATCH sin tocar la base", async () => {
    const { service, client } = sourceService({ expectedApiKeyId: "key-esperada" });
    await assert.rejects(service.processEvent(codiEvent({ apiKeyId: "otra" }), "m"), (e) => e.status === 400 && e.code === "WEBHOOK_SOURCE_MISMATCH");
    await assert.rejects(service.processEvent(codiEvent({ apiKeyId: undefined }), "m"), (e) => e.code === "WEBHOOK_SOURCE_MISMATCH");
    assert.equal(client.calls.length, 0);
    assert.equal((await service.processEvent(codiEvent({ apiKeyId: "key-esperada" }), "m")).outcome, "applied");
});

test("bankAccountId presente y distinto -> rechazado; ausente o igual -> aceptado", async () => {
    const { service } = sourceService({ expectedBankAccountId: "BANK1" });
    await assert.rejects(service.processEvent(codiEvent({ bankAccountId: "BANK2" }), "m"), (e) => e.code === "WEBHOOK_SOURCE_MISMATCH");
    assert.equal((await service.processEvent(codiEvent({ bankAccountId: "BANK1" }), "m")).outcome, "applied");
    assert.equal((await service.processEvent(codiEvent({ transactionId: "T2" }), "m")).outcome, "applied");
});

test("sin valores esperados configurados no se valida el origen (la firma ya autentica)", async () => {
    const { service } = sourceService({});
    assert.equal((await service.processEvent(codiEvent({ apiKeyId: "cualquiera", bankAccountId: "x" }), "m")).outcome, "applied");
});

test("el rechazo por origen no registra identificadores bancarios", async () => {
    const { service, logger } = sourceService({ expectedApiKeyId: "key-esperada" });
    await assert.rejects(service.processEvent(codiEvent({ apiKeyId: "key-secreta-ajena" }), "m"));
    assert.ok(!logger.lines.join("\n").includes("key-secreta-ajena"));
});

// -----------------------------------------------------------------------------
// Límites de solicitudes
// -----------------------------------------------------------------------------

test("generación de QR: la solicitud 7 del minuto responde 429 con Retry-After y NO llama al servicio", async () => {
    const h = await harness({ limits: { paymentPerSalePerMinute: 100 } });
    try {
        for (let i = 0; i < 6; i += 1) {
            assert.equal((await h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token: "tok-cashier" })).status, 201);
        }
        const res = await h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token: "tok-cashier" });
        assert.equal(res.status, 429);
        assert.equal((await res.json()).error.code, "RATE_LIMITED");
        assert.ok(Number(res.headers.get("retry-after")) >= 1);
        assert.equal(h.calls.createPayment, 6);
    } finally { await h.close(); }
});

test("límite de QR por venta: la 4.ª solicitud para la misma venta se limita; otra venta no", async () => {
    const h = await harness();
    try {
        for (let i = 0; i < 3; i += 1) {
            assert.equal((await h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token: "tok-cashier" })).status, 201);
        }
        assert.equal((await h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token: "tok-cashier" })).status, 429);
        assert.equal((await h.call(`/api/sales/${SALE_ID.toUpperCase()}/payment`, { method: "POST", token: "tok-cashier" })).status, 429, "mayúsculas no evaden el límite");
        assert.equal((await h.call("/api/sales/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/payment", { method: "POST", token: "tok-cashier" })).status, 201);
    } finally { await h.close(); }
});

test("los límites son por cajero: agotar el de uno no afecta al otro", async () => {
    const h = await harness({ limits: { paymentPerMinute: 2, paymentPerSalePerMinute: 100 } });
    try {
        const pay = (token) => h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token });
        assert.equal((await pay("tok-cashier")).status, 201);
        assert.equal((await pay("tok-cashier")).status, 201);
        assert.equal((await pay("tok-cashier")).status, 429);
        assert.equal((await pay("tok-cashier2")).status, 201);
    } finally { await h.close(); }
});

test("la ventana se reinicia con el tiempo", async () => {
    let t = 1_000_000;
    const h = await harness({ limits: { paymentPerMinute: 1, paymentPerSalePerMinute: 100 }, now: () => t });
    try {
        const pay = () => h.call(`/api/sales/${SALE_ID}/payment`, { method: "POST", token: "tok-cashier" });
        assert.equal((await pay()).status, 201);
        assert.equal((await pay()).status, 429);
        t += 61_000;
        assert.equal((await pay()).status, 201);
    } finally { await h.close(); }
});

test("límite por IP antes de autenticar: acota las llamadas a Supabase Auth", async () => {
    const h = await harness({ limits: { ipPerMinute: 3 } });
    try {
        for (let i = 0; i < 3; i += 1) {
            assert.equal((await h.call("/api/auth/me", { token: "tok-falso" })).status, 401);
        }
        const res = await h.call("/api/auth/me", { token: "tok-falso" });
        assert.equal(res.status, 429);
        assert.equal(h.authClient.seen.length, 3);
        assert.equal((await h.call("/api/health")).status, 200, "health no se limita");
    } finally { await h.close(); }
});

test("límite de consultas de alertas de pago por cajero", async () => {
    const h = await harness({ limits: { alertsPerMinute: 2 } });
    try {
        const get = () => h.call("/api/payment-alerts", { token: "tok-cashier" });
        assert.equal((await get()).status, 200);
        assert.equal((await get()).status, 200);
        assert.equal((await get()).status, 429);
        assert.equal(h.calls.alerts, 2);
    } finally { await h.close(); }
});

test("límite de creación de ventas por cajero", async () => {
    const h = await harness({ limits: { createSalePerMinute: 2 } });
    try {
        const create = () => h.call("/api/sales", { method: "POST", token: "tok-cashier", body: { items: [] } });
        assert.equal((await create()).status, 201);
        assert.equal((await create()).status, 201);
        assert.equal((await create()).status, 429);
        assert.equal(h.calls.createSale, 2);
    } finally { await h.close(); }
});

test("límite del webhook por IP", async () => {
    const h = await harness({ limits: { webhookIpPerMinute: 2 } });
    try {
        for (let i = 0; i < 2; i += 1) {
            assert.equal((await h.call("/api/webhooks/pey", { method: "POST", body: {} })).status, 400);
        }
        assert.equal((await h.call("/api/webhooks/pey", { method: "POST", body: {} })).status, 429);
    } finally { await h.close(); }
});

test("createRateLimiter valida argumentos e ignora solicitudes sin clave", () => {
    assert.throws(() => createRateLimiter({ name: "x", windowMs: 0, max: 1, key: () => "a" }), TypeError);
    assert.throws(() => createRateLimiter({ name: "x", windowMs: 1000, max: 1 }), TypeError);
    const limiter = createRateLimiter({ name: "x", windowMs: 1000, max: 1, key: (r) => r.k });
    let passed = 0;
    const res = { set() {}, status() { return { json() {} }; } };
    for (let i = 0; i < 5; i += 1) limiter({ k: undefined }, res, () => { passed += 1; });
    assert.equal(passed, 5, "sin clave no se limita");
});

// -----------------------------------------------------------------------------
// trust proxy
// -----------------------------------------------------------------------------

test("trust proxy 0: X-Forwarded-For falsificado se ignora (local)", async () => {
    const h = await harness({ authConfig: cfg({ trustProxyHops: 0 }) });
    try {
        const res = await h.call("/api/products/_ip", { token: "tok-cashier", headers: { "X-Forwarded-For": "6.6.6.6" } });
        assert.ok(!(await res.json()).ip.includes("6.6.6.6"));
    } finally { await h.close(); }
});

test("GET /api/auth/me no expone la IP del cliente ni otros campos de la solicitud", async () => {
    const h = await harness({ authConfig: cfg({ trustProxyHops: 1 }) });
    try {
        const res = await h.call("/api/auth/me", { token: "tok-cashier", headers: { "X-Forwarded-For": "203.0.113.9" } });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.deepEqual(Object.keys(body), ["user"]);
        assert.deepEqual(Object.keys(body.user), ["id"]);
        assert.ok(!JSON.stringify(body).includes("203.0.113.9"));
    } finally { await h.close(); }
});

test("trust proxy 1 (Render): se usa la IP añadida por el proxy; un valor falsificado al inicio no sirve", async () => {
    const h = await harness({ authConfig: cfg({ trustProxyHops: 1 }) });
    try {
        const res = await h.call("/api/products/_ip", { token: "tok-cashier", headers: { "X-Forwarded-For": "6.6.6.6, 203.0.113.9" } });
        assert.equal((await res.json()).ip, "203.0.113.9");
    } finally { await h.close(); }
});

test("el límite por IP no se evade rotando X-Forwarded-For falsificados (trust proxy 1)", async () => {
    const h = await harness({ authConfig: cfg({ trustProxyHops: 1 }), limits: { ipPerMinute: 2 } });
    try {
        const hit = (spoof) => h.call("/api/auth/me", { token: "tok-falso", headers: { "X-Forwarded-For": `${spoof}, 203.0.113.9` } });
        assert.equal((await hit("1.1.1.1")).status, 401);
        assert.equal((await hit("2.2.2.2")).status, 401);
        assert.equal((await hit("3.3.3.3")).status, 429);
    } finally { await h.close(); }
});

// -----------------------------------------------------------------------------
// Configuración
// -----------------------------------------------------------------------------

test("parseAllowedUserIds: lista de UUID, normaliza, rechaza basura", () => {
    assert.deepEqual([...parseAllowedUserIds(` ${CASHIER.toUpperCase()} , ${CASHIER_2},, `)], [CASHIER, CASHIER_2]);
    assert.equal(parseAllowedUserIds("").size, 0);
    assert.equal(parseAllowedUserIds(undefined).size, 0);
    for (const bad of ["abc", `${CASHIER};${CASHIER_2}`, "*", "all", `${CASHIER},nope`]) {
        assert.throws(() => parseAllowedUserIds(bad), /POS_ALLOWED_USER_IDS/);
    }
});

test("parseTrustProxyHops: valor explícito, por defecto según RENDER, validación", () => {
    assert.equal(parseTrustProxyHops(undefined, {}), 0);
    assert.equal(parseTrustProxyHops("2", {}), 2);
    assert.equal(parseTrustProxyHops("0", { RENDER: "true" }), 0);
    for (const bad of ["-1", "x", "1.5", "10", "true"]) {
        assert.throws(() => parseTrustProxyHops(bad, {}), /TRUST_PROXY_HOPS/);
    }
});

test("loadAuthConfig: configured solo con URL, clave pública y lista no vacía", () => {
    const base = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "k", POS_ALLOWED_USER_IDS: CASHIER };
    assert.equal(loadAuthConfig(base).configured, true);
    for (const missing of ["SUPABASE_URL", "SUPABASE_ANON_KEY", "POS_ALLOWED_USER_IDS"]) {
        assert.equal(loadAuthConfig({ ...base, [missing]: "" }).configured, false, missing);
    }
    assert.equal(loadAuthConfig({}).configured, false);
    assert.throws(() => loadAuthConfig({ ...base, POS_ALLOWED_USER_IDS: "no-uuid" }));
});

test("createAuthClient crea un cliente con la clave pública", () => {
    const client = createAuthClient({ supabaseUrl: "https://x.supabase.co", anonKey: "anon-key-no-real" });
    assert.equal(typeof client.auth.getUser, "function");
});

test("createAuthMiddleware exige authConfig con Set", () => {
    assert.throws(() => createAuthMiddleware({}), TypeError);
    assert.throws(() => createAuthMiddleware({ authConfig: { allowedUserIds: ["x"] } }), TypeError);
});

// -----------------------------------------------------------------------------
// Productos: sin mensajes internos de Supabase
// -----------------------------------------------------------------------------

test("productos: un error de base NO devuelve el mensaje de Supabase ni se registra", async () => {
    const h = await harness();
    const logged = [];
    console.error = (...a) => logged.push(JSON.stringify(a));
    try {
        productsDb.error = { code: "42501", message: 'permission denied for table "products" secreto-interno', details: "d", hint: "h" };
        const res = await h.call("/api/products/barcode/7501055300075", { token: "tok-cashier" });
        assert.equal(res.status, 500);
        const text = JSON.stringify(await res.json());
        assert.ok(!text.includes("secreto-interno") && !text.includes("permission denied") && !text.includes("detail"));
        assert.ok(!logged.join("\n").includes("secreto-interno"));
        assert.ok(logged.join("\n").includes("42501"));
    } finally {
        productsDb.error = null;
        console.error = () => {};
        await h.close();
    }
});

// -----------------------------------------------------------------------------
// Mantenimiento de pagos estancados
// -----------------------------------------------------------------------------

function maintenance(rpc) {
    const client = fakeSupabase({ rpc: { mark_stale_creating_payments: rpc } });
    const logger = captureLogger();
    logger.warn = (...a) => logger.lines.push(JSON.stringify(a));
    return { client, logger, job: createPaymentMaintenance({ getClient: () => client, logger }) };
}

test("mantenimiento: llama SOLO a mark_stale_creating_payments (no libera ni resuelve intentos)", async () => {
    const { job, client } = maintenance(() => ({ data: 2, error: null }));
    assert.deepEqual(await job.runOnce(), { ok: true, marked: 2 });
    assert.deepEqual(client.calls.map((c) => c.name), ["mark_stale_creating_payments"]);
    assert.deepEqual(client.calls[0].args, { p_older_than: "2 minutes" });
});

test("mantenimiento: errores y excepciones se registran solo con código y no detienen el proceso", async () => {
    const a = maintenance(() => ({ data: null, error: { code: "57014", message: "texto interno secreto" } }));
    assert.deepEqual(await a.job.runOnce(), { ok: false });
    assert.ok(!a.logger.lines.join("\n").includes("texto interno secreto"));
    const b = maintenance(() => { throw new Error("red"); });
    assert.deepEqual(await b.job.runOnce(), { ok: false });
});

test("mantenimiento: no se solapa y start/stop controlan el temporizador", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const client = { rpc: async () => { await gate; return { data: 0, error: null }; } };
    const timers = [];
    const job = createPaymentMaintenance({
        getClient: () => client, logger: captureLogger(),
        setIntervalFn: (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; },
        clearIntervalFn: (t) => { t.cleared = true; },
    });
    const first = job.runOnce();
    assert.deepEqual(await job.runOnce(), { skipped: true });
    release();
    await first;
    job.start();
    job.start();
    assert.equal(timers.length, 1, "start es idempotente");
    assert.equal(timers[0].ms, 60000);
    job.stop();
    assert.equal(timers[0].cleared, true);
});

test("mantenimiento: avisa cuando marca intentos (sin datos de venta)", async () => {
    const { job, logger } = maintenance(() => ({ data: 3, error: null }));
    await job.runOnce();
    assert.ok(logger.lines.join("\n").includes("marked"));
});

test("createPaymentMaintenance exige getClient", () => {
    assert.throws(() => createPaymentMaintenance({}), TypeError);
});
