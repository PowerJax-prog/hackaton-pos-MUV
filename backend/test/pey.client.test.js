"use strict";

// Pruebas del cliente de pey con respuestas simuladas.
// Ninguna prueba usa red real: fetchImpl siempre es una función falsa.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPeyClient, buildCodiQrBody, PeyError } = require("../src/integrations/pey/pey.client");

const API_KEY = "test-key-no-real-0000";
const BASE_URL = "https://api.pey.mx";

function jsonResponse(status, body) {
    return new Response(body === undefined ? "" : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

// Respuesta cuyo cuerpo falla al leerse (conexión cortada a mitad de la transferencia).
function brokenBodyResponse(status) {
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => {
            throw new TypeError("terminated");
        },
    };
}

function validInput(overrides = {}) {
    return {
        amountCents: 15000,
        concept: "Venta 000123",
        expirationSeconds: 900,
        numRef: "123",
        metadata: { saleId: "8f3c", folio: "000123" },
        ...overrides,
    };
}

function fakeFetch(responder) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : undefined });
        return responder(calls.length);
    };
    fetchImpl.calls = calls;
    return fetchImpl;
}

const CREATED = {
    id: "IDC-TEST-1",
    qrString: "00020101...",
    qrImage: "iVBORw0KGgo=",
};

test("envía POST /codi/qr con Bearer, monto en pesos y campos verificados", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(201, CREATED));
    const client = createPeyClient({ apiKey: API_KEY, baseUrl: BASE_URL, fetchImpl });

    const result = await client.createCodiQr(validInput());

    assert.equal(fetchImpl.calls.length, 1);
    const [call] = fetchImpl.calls;
    assert.equal(call.url, "https://api.pey.mx/codi/qr");
    assert.equal(call.init.method, "POST");
    assert.equal(call.init.headers.Authorization, `Bearer ${API_KEY}`);
    assert.equal(call.body.amount, 150);
    assert.equal(typeof call.body.amount, "number");
    assert.equal(call.body.concept, "Venta 000123");
    assert.equal(call.body.expiration, 900);
    assert.equal(call.body.numRef, "123");
    assert.equal(call.body.generateImage, true);
    assert.deepEqual(call.body.metadata, { saleId: "8f3c", folio: "000123" });
    assert.equal("bankAccountId" in call.body, false);

    assert.deepEqual(result, {
        codiQrId: "IDC-TEST-1",
        qrString: "00020101...",
        qrImage: "iVBORw0KGgo=",
    });
});

test("fetch se llama con redirect: 'error' para no reenviar la clave a otro destino", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(201, CREATED));
    const client = createPeyClient({ apiKey: API_KEY, fetchImpl });
    await client.createCodiQr(validInput());
    assert.equal(fetchImpl.calls[0].init.redirect, "error");
});

test("convierte centavos a pesos sin errores de punto flotante", () => {
    assert.equal(buildCodiQrBody(validInput({ amountCents: 1999 })).amount, 19.99);
});

test("incluye bankAccountId cuando se configura", () => {
    const body = buildCodiQrBody(validInput({ bankAccountId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" }));
    assert.equal(body.bankAccountId, "01ARZ3NDEKTSV4RRFFQ69G5FAV");
});

test("acepta qrImage ausente sin fallar", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(201, { id: "IDC-2", qrString: "abc" }));
    const client = createPeyClient({ apiKey: API_KEY, fetchImpl });
    const result = await client.createCodiQr(validInput());
    assert.equal(result.qrImage, null);
});

test("entradas inválidas se rechazan sin llamar a pey (outcome not_sent)", async () => {
    const cases = [
        ["monto cero", { amountCents: 0 }],
        ["monto decimal", { amountCents: 10.5 }],
        ["monto negativo", { amountCents: -1 }],
        ["concepto vacío", { concept: "   " }],
        ["concepto de 41 caracteres", { concept: "a".repeat(41) }],
        ["expiración de 100 s", { expirationSeconds: 100 }],
        ["expiración 0 (QR sin vencimiento)", { expirationSeconds: 0 }],
        ["expiración omitida", { expirationSeconds: undefined }],
        ["expiración decimal", { expirationSeconds: 900.5 }],
        ["numRef con 8 dígitos", { numRef: "12345678" }],
        ["numRef con letras", { numRef: "A1" }],
        ["metadata con 51 claves", { metadata: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, i])) }],
        ["metadata con objeto anidado", { metadata: { a: { b: 1 } } }],
        ["metadata con texto de 501 caracteres", { metadata: { a: "x".repeat(501) } }],
        ["metadata con NaN", { metadata: { a: NaN } }],
        ["metadata con Infinity", { metadata: { a: Infinity } }],
        ["metadata con -Infinity", { metadata: { a: -Infinity } }],
        ["metadata con undefined", { metadata: { a: undefined } }],
    ];

    for (const [name, overrides] of cases) {
        const fetchImpl = fakeFetch(() => jsonResponse(201, CREATED));
        const client = createPeyClient({ apiKey: API_KEY, fetchImpl });
        await assert.rejects(
            client.createCodiQr(validInput(overrides)),
            (err) => {
                assert.ok(err instanceof PeyError, `${name}: debe ser PeyError`);
                assert.equal(err.outcome, "not_sent", name);
                return true;
            },
            name
        );
        assert.equal(fetchImpl.calls.length, 0, `${name}: no debe haber llamada de red`);
    }
});

test("expiración mínima 360 s es válida; 360 es el valor por defecto", () => {
    assert.equal(buildCodiQrBody(validInput({ expirationSeconds: 360 })).expiration, 360);
    assert.equal(buildCodiQrBody(validInput({ expirationSeconds: 900 })).expiration, 900);
});

test("sin API key no se crea el cliente", () => {
    assert.throws(
        () => createPeyClient({ apiKey: "", fetchImpl: fakeFetch(() => jsonResponse(201, CREATED)) }),
        (err) => err.outcome === "not_sent" && err.code === "PEY_NOT_CONFIGURED"
    );
});

// ---- URL base: HTTPS obligatorio ----

test("http sin loopback explícito se rechaza al crear el cliente", () => {
    const rejected = [
        "http://api.pey.mx",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ];
    for (const baseUrl of rejected) {
        assert.throws(
            () => createPeyClient({ apiKey: API_KEY, baseUrl, fetchImpl: fakeFetch(() => jsonResponse(201, CREATED)) }),
            (err) => err.outcome === "not_sent" && err.code === "PEY_CONFIG_INVALID",
            baseUrl
        );
    }
});

test("http en loopback solo funciona con allowInsecureLoopback explícito", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(201, CREATED));
    const client = createPeyClient({
        apiKey: API_KEY,
        baseUrl: "http://127.0.0.1:3000",
        allowInsecureLoopback: true,
        fetchImpl,
    });
    await client.createCodiQr(validInput());
    assert.equal(fetchImpl.calls[0].url, "http://127.0.0.1:3000/codi/qr");
});

test("allowInsecureLoopback no permite http hacia hosts que no son loopback", () => {
    assert.throws(
        () =>
            createPeyClient({
                apiKey: API_KEY,
                baseUrl: "http://api.pey.mx",
                allowInsecureLoopback: true,
                fetchImpl: fakeFetch(() => jsonResponse(201, CREATED)),
            }),
        (err) => err.code === "PEY_CONFIG_INVALID"
    );
});

test("URL base con credenciales, query o fragmento se rechaza aunque sea https", () => {
    for (const baseUrl of [
        "https://user:pass@api.pey.mx",
        "https://api.pey.mx?token=abc",
        "https://api.pey.mx#frag",
        "no-es-url",
    ]) {
        assert.throws(
            () => createPeyClient({ apiKey: API_KEY, baseUrl, fetchImpl: fakeFetch(() => jsonResponse(201, CREATED)) }),
            (err) => err.code === "PEY_CONFIG_INVALID",
            baseUrl
        );
    }
});

test("respeta baseUrl https sin barra final duplicada", async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(201, CREATED));
    const client = createPeyClient({ apiKey: API_KEY, baseUrl: "https://api.pey.mx/", fetchImpl });
    await client.createCodiQr(validInput());
    assert.equal(fetchImpl.calls[0].url, "https://api.pey.mx/codi/qr");
});

// ---- Clasificación de errores ----

test("4xx de pey: outcome not_created con tipo y requestId, sin la clave", async () => {
    const fetchImpl = fakeFetch(() =>
        jsonResponse(400, { error: { type: "INVALID_AMOUNT", requestId: "req-1", message: "x" } })
    );
    const client = createPeyClient({ apiKey: API_KEY, fetchImpl });

    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.equal(err.outcome, "not_created");
        assert.equal(err.code, "PEY_REJECTED");
        assert.equal(err.status, 400);
        assert.equal(err.peyErrorType, "INVALID_AMOUNT");
        assert.equal(err.requestId, "req-1");
        assert.ok(!err.message.includes(API_KEY));
        return true;
    });
});

test("401/403 se tratan como configuración, no como QR creado", async () => {
    for (const status of [401, 403]) {
        const client = createPeyClient({
            apiKey: API_KEY,
            fetchImpl: fakeFetch(() => jsonResponse(status, { error: { type: "UNAUTHORIZED" } })),
        });
        await assert.rejects(client.createCodiQr(validInput()), (err) => {
            assert.equal(err.outcome, "not_created");
            assert.equal(err.code, "PEY_AUTH_FAILED");
            return true;
        });
    }
});

test("429 CALL_LIMIT_REACHED: outcome not_created y código de límite", async () => {
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: fakeFetch(() => jsonResponse(429, { error: { type: "CALL_LIMIT_REACHED" } })),
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.equal(err.outcome, "not_created");
        assert.equal(err.code, "PEY_RATE_LIMITED");
        return true;
    });
});

test("5xx de pey: outcome unknown, y se hace una sola llamada (sin reintentos)", async () => {
    for (const status of [500, 503]) {
        const fetchImpl = fakeFetch(() => jsonResponse(status, { error: { type: "SERVICE_UNAVAILABLE" } }));
        const client = createPeyClient({ apiKey: API_KEY, fetchImpl });
        await assert.rejects(client.createCodiQr(validInput()), (err) => {
            assert.equal(err.outcome, "unknown");
            assert.equal(err.code, "PEY_UNAVAILABLE");
            assert.equal(err.status, status);
            return true;
        });
        assert.equal(fetchImpl.calls.length, 1, `status ${status}: debe haber exactamente una llamada`);
    }
});

test("códigos no concluyentes (408, 409, 418, 502) se tratan como unknown", async () => {
    for (const status of [408, 409, 418, 502]) {
        const client = createPeyClient({
            apiKey: API_KEY,
            fetchImpl: fakeFetch(() => jsonResponse(status, { error: { type: "X" } })),
        });
        await assert.rejects(client.createCodiQr(validInput()), (err) => {
            assert.equal(err.outcome, "unknown", `status ${status}`);
            return true;
        });
    }
});

test("404 y 422 garantizan que no se creó QR (not_created)", async () => {
    for (const status of [404, 422]) {
        const client = createPeyClient({
            apiKey: API_KEY,
            fetchImpl: fakeFetch(() => jsonResponse(status, { error: { type: "X" } })),
        });
        await assert.rejects(client.createCodiQr(validInput()), (err) => {
            assert.equal(err.outcome, "not_created", `status ${status}`);
            return true;
        });
    }
});

test("timeout: outcome unknown con código PEY_TIMEOUT", async () => {
    const timeoutError = new Error("The operation was aborted due to timeout");
    timeoutError.name = "TimeoutError";
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: async () => {
            throw timeoutError;
        },
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.equal(err.outcome, "unknown");
        assert.equal(err.code, "PEY_TIMEOUT");
        return true;
    });
});

test("error de red: outcome unknown con código PEY_UNREACHABLE", async () => {
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: async () => {
            throw new TypeError("fetch failed");
        },
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.equal(err.outcome, "unknown");
        assert.equal(err.code, "PEY_UNREACHABLE");
        return true;
    });
});

test("2xx sin id o sin qrString: outcome unknown (el QR pudo crearse)", async () => {
    const bodies = [{ qrString: "abc" }, { id: "IDC-3" }, null];
    for (const body of bodies) {
        const client = createPeyClient({
            apiKey: API_KEY,
            fetchImpl: fakeFetch(() => jsonResponse(201, body ?? undefined)),
        });
        await assert.rejects(client.createCodiQr(validInput()), (err) => {
            assert.equal(err.outcome, "unknown");
            assert.equal(err.code, "PEY_BAD_RESPONSE");
            return true;
        });
    }
});

// ---- Casos corregidos en la auditoría ----

test("2xx cuyo cuerpo no se puede leer: outcome unknown (no TypeError sin clasificar)", async () => {
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: async () => brokenBodyResponse(201),
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.ok(err instanceof PeyError, "debe ser PeyError");
        assert.equal(err.outcome, "unknown");
        assert.equal(err.code, "PEY_BAD_RESPONSE");
        return true;
    });
});

test("4xx cuyo cuerpo no se puede leer: sigue siendo not_created por el código HTTP", async () => {
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: async () => brokenBodyResponse(400),
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.ok(err instanceof PeyError);
        assert.equal(err.outcome, "not_created");
        assert.equal(err.code, "PEY_REJECTED");
        return true;
    });
});

test("error de red y timeout no exponen cause ni datos internos", async () => {
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: async () => {
            throw new TypeError("fetch failed (interno con detalles)");
        },
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.equal("cause" in err, false, "no debe conservar cause");
        assert.ok(!err.message.includes("interno"), "el mensaje no reenvía el error original");
        assert.ok(!JSON.stringify(err).includes(API_KEY));
        return true;
    });
});

test("ningún PeyError lleva cause, aunque el error original tenga uno", async () => {
    const original = new Error("socket");
    original.cause = new Error("detalle de red");
    const client = createPeyClient({
        apiKey: API_KEY,
        fetchImpl: async () => {
            throw original;
        },
    });
    await assert.rejects(client.createCodiQr(validInput()), (err) => {
        assert.equal(err.cause, undefined);
        return true;
    });
});
