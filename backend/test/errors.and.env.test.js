"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { AppError, errors, errorHandler } = require("../src/lib/errors");
const { loadPaymentConfig, assertSafePeyBaseUrl } = require("../src/config/env");

function fakeRes() {
    return {
        headersSent: false,
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
}

function runHandler(err) {
    const res = fakeRes();
    let nextCalled = false;
    errorHandler(err, {}, res, () => {
        nextCalled = true;
    });
    return { res, nextCalled };
}

// Captura console.error sin imprimir nada durante la prueba.
function captureConsoleError(fn) {
    const original = console.error;
    const logged = [];
    console.error = (...args) => logged.push(args);
    try {
        fn();
    } finally {
        console.error = original;
    }
    return logged;
}

test("AppError se serializa con el formato único { error: { code, message } }", () => {
    const { res } = runHandler(errors.notFound("PRODUCT_NOT_FOUND", "No existe producto."));
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, {
        error: { code: "PRODUCT_NOT_FOUND", message: "No existe producto." },
    });
});

test("validación incluye details cuando se proporcionan", () => {
    const { res } = runHandler(errors.validation("Datos inválidos.", { field: "quantity" }));
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, "VALIDATION_ERROR");
    assert.deepEqual(res.body.error.details, { field: "quantity" });
});

test("JSON mal formado responde 400 INVALID_JSON", () => {
    const err = Object.assign(new SyntaxError("Unexpected token"), {
        type: "entity.parse.failed",
        status: 400,
    });
    const { res } = runHandler(err);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, "INVALID_JSON");
});

test("error inesperado responde 500 sin exponer detalles en la respuesta", () => {
    const logged = captureConsoleError(() => {
        const { res } = runHandler(new Error("connection string postgres://secret"));
        assert.equal(res.statusCode, 500);
        assert.equal(res.body.error.code, "INTERNAL_ERROR");
        assert.ok(!JSON.stringify(res.body).includes("secret"));
    });
    assert.equal(logged.length, 1);
});

test("el registro de error inesperado no incluye el mensaje interno", () => {
    const logged = captureConsoleError(() => {
        runHandler(new Error("postgres://usuario:clave@host/db"));
    });
    const text = JSON.stringify(logged);
    assert.ok(!text.includes("postgres://"), "no debe registrar el mensaje");
    assert.ok(!text.includes("clave"), "no debe registrar credenciales");
    assert.deepEqual(logged[0][1], { name: "Error" });
});

test("si la respuesta ya se envió, delega a next", () => {
    const res = fakeRes();
    res.headersSent = true;
    let received = null;
    errorHandler(new AppError(400, "X", "y"), {}, res, (e) => {
        received = e;
    });
    assert.ok(received instanceof AppError);
});

// ---- Configuración de pagos ----

test("loadPaymentConfig aplica valores por defecto (900 s, https, sin loopback)", () => {
    const config = loadPaymentConfig({ CODI_API_KEY: "k" });
    assert.equal(config.peyBaseUrl, "https://api.pey.mx");
    assert.equal(config.peyTimeoutMs, 10000);
    assert.equal(config.paymentExpirationSeconds, 900);
    assert.equal(config.peyAllowInsecureLoopback, false);
    assert.equal(config.maxSaleTotalCents, null);
    assert.equal(config.peyApiKey, "k");
});

test("expiración: 0 se rechaza; 1 a 359 se rechazan; 360 y mayores se aceptan", () => {
    assert.throws(() => loadPaymentConfig({ PAYMENT_EXPIRATION_SECONDS: "0" }), />= 360/);
    assert.throws(() => loadPaymentConfig({ PAYMENT_EXPIRATION_SECONDS: "100" }), />= 360/);
    assert.throws(() => loadPaymentConfig({ PAYMENT_EXPIRATION_SECONDS: "359" }), />= 360/);
    assert.throws(() => loadPaymentConfig({ PAYMENT_EXPIRATION_SECONDS: "900.5" }), /entero/);
    assert.equal(loadPaymentConfig({ PAYMENT_EXPIRATION_SECONDS: "360" }).paymentExpirationSeconds, 360);
    assert.equal(loadPaymentConfig({ PAYMENT_EXPIRATION_SECONDS: "1800" }).paymentExpirationSeconds, 1800);
});

test("PEY_API_BASE_URL con http se rechaza al cargar la configuración", () => {
    assert.throws(() => loadPaymentConfig({ PEY_API_BASE_URL: "http://api.pey.mx" }), /https/);
});

test("http en loopback solo con PEY_ALLOW_INSECURE_LOOPBACK=true", () => {
    assert.throws(() => loadPaymentConfig({ PEY_API_BASE_URL: "http://localhost:3000" }), /https/);
    const config = loadPaymentConfig({
        PEY_API_BASE_URL: "http://localhost:3000",
        PEY_ALLOW_INSECURE_LOOPBACK: "true",
    });
    assert.equal(config.peyBaseUrl, "http://localhost:3000");
    assert.equal(config.peyAllowInsecureLoopback, true);
});

test("PEY_ALLOW_INSECURE_LOOPBACK solo acepta 'true' o 'false'", () => {
    assert.throws(() => loadPaymentConfig({ PEY_ALLOW_INSECURE_LOOPBACK: "yes" }), /true|false/);
    assert.throws(() => loadPaymentConfig({ PEY_ALLOW_INSECURE_LOOPBACK: "1" }), /true|false/);
    assert.equal(loadPaymentConfig({ PEY_ALLOW_INSECURE_LOOPBACK: "false" }).peyAllowInsecureLoopback, false);
});

test("loadPaymentConfig quita barras finales de la URL base", () => {
    const config = loadPaymentConfig({ PEY_API_BASE_URL: "https://api.pey.mx///" });
    assert.equal(config.peyBaseUrl, "https://api.pey.mx");
});

test("assertSafePeyBaseUrl rechaza credenciales, query y fragmento", () => {
    for (const url of ["https://u:p@api.pey.mx", "https://api.pey.mx/?x=1", "https://api.pey.mx/#a"]) {
        assert.throws(() => assertSafePeyBaseUrl(url), /credenciales|query|fragmento/, url);
    }
});

test("assertSafePeyBaseUrl: loopback con http solo si allowInsecureLoopback es true (no otro valor truthy)", () => {
    assert.throws(() => assertSafePeyBaseUrl("http://127.0.0.1:3000", { allowInsecureLoopback: "true" }));
    assert.equal(
        assertSafePeyBaseUrl("http://127.0.0.1:3000", { allowInsecureLoopback: true }),
        "http://127.0.0.1:3000"
    );
});

// ---- package.json ----

test("package.json declara Node.js 24 como versión mínima", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
    assert.equal(pkg.engines.node, ">=24");
});
