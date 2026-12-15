"use strict";

// node --test test/sales.service.test.js   (Supabase SIMULADO; no prueba la base de datos real)

const test = require("node:test");
const assert = require("node:assert/strict");

const { createSalesService } = require("../src/services/sales.service");
const { loadSalesConfig, parseMaxSaleTotalCents } = require("../src/config/env");
const { AppError } = require("../src/lib/errors");
const { fakeSupabase, captureLogger, rpcSale, saleRow, SALE_ID, PRODUCT_A, PRODUCT_B } = require("./helpers/fake-supabase");

const LIMIT = 100000;

function build(clientOptions, extra = {}) {
    const client = fakeSupabase(clientOptions);
    const logger = captureLogger();
    const service = createSalesService({ getClient: () => client, maxSaleTotalCents: LIMIT, logger, ...extra });
    return { client, logger, service };
}

async function rejects(promise, status, code) {
    await assert.rejects(promise, (err) => {
        assert.ok(err instanceof AppError, `se esperaba AppError, llegó ${err && err.name}`);
        assert.equal(err.status, status);
        assert.equal(err.code, code);
        return true;
    });
}

const okRpc = { create_sale: () => ({ data: rpcSale(), error: null }) };
const validBody = { items: [{ productId: PRODUCT_A, quantity: 2 }] };

// ---------------------------------------------------------------------------
// Configuración: MAX_SALE_TOTAL_CENTS obligatorio
// ---------------------------------------------------------------------------

test("loadSalesConfig: obligatorio; acepta enteros positivos y rechaza el resto", () => {
    assert.deepEqual(loadSalesConfig({ MAX_SALE_TOTAL_CENTS: "100000" }), { maxSaleTotalCents: 100000 });
    for (const env of [{}, { MAX_SALE_TOTAL_CENTS: "" }, { MAX_SALE_TOTAL_CENTS: "   " }]) {
        assert.throws(() => loadSalesConfig(env), /Falta MAX_SALE_TOTAL_CENTS/);
    }
    for (const bad of ["0", "-5", "1.5", "1e5", "abc", "100 000", "99999999999999999", "0x10"]) {
        assert.throws(() => loadSalesConfig({ MAX_SALE_TOTAL_CENTS: bad }), /entero de centavos > 0/, bad);
    }
});

test("el servicio no se puede crear sin un límite válido", () => {
    for (const bad of [undefined, null, "", 0, -1, 1.5, "abc", NaN, Infinity]) {
        assert.throws(() => createSalesService({ getClient: () => ({}), maxSaleTotalCents: bad }), /MAX_SALE_TOTAL_CENTS/, String(bad));
    }
    assert.throws(() => createSalesService({ getClient: () => ({}) }), /MAX_SALE_TOTAL_CENTS/);
    assert.equal(parseMaxSaleTotalCents(100000), 100000);
});

// ---------------------------------------------------------------------------
// POST: creación
// ---------------------------------------------------------------------------

test("createSale: llama a create_sale con el límite y devuelve el contrato en camelCase", async () => {
    const { client, service } = build({ rpc: okRpc });
    const sale = await service.createSale({
        items: [{ productId: PRODUCT_A, quantity: 2 }],
        customer: { name: "Juan", email: "juan@example.com", phone: "5512345678" },
    });

    assert.equal(client.calls.length, 1);
    assert.equal(client.calls[0].name, "create_sale");
    assert.equal(client.calls[0].args.p_max_total_cents, LIMIT);
    assert.deepEqual(client.calls[0].args.p_items, [{ productId: PRODUCT_A, quantity: 2 }]);
    assert.deepEqual(client.calls[0].args.p_customer, { name: "Juan", email: "juan@example.com", phone: "5512345678" });

    assert.deepEqual(sale, {
        id: SALE_ID,
        folio: "000123",
        status: "pending",
        totalCents: 15000,
        currency: "MXN",
        items: [{ productId: PRODUCT_A, name: "Cafe 250 g", quantity: 2, unitPriceCents: 7500, subtotalCents: 15000 }],
        createdAt: "2026-12-11T18:00:00.123Z",
    });
});

test("createSale: no devuelve datos del cliente ni campos internos", async () => {
    const { service } = build({ rpc: okRpc });
    const sale = await service.createSale({
        items: validBody.items,
        customer: { name: "Juan Pérez", email: "juan@example.com", phone: "5512345678" },
    });
    const text = JSON.stringify(sale);
    for (const secret of ["Juan", "juan@example.com", "5512345678", "customer", "sale_id", "total_cents", "payment_reference"]) {
        assert.ok(!text.includes(secret), `la respuesta no debe contener ${secret}`);
    }
});

test("createSale: sin cliente envía {} (no null: PostgREST lo convertiría en jsonb 'null')", async () => {
    const { client, service } = build({ rpc: okRpc });
    await service.createSale(validBody);
    assert.deepEqual(client.calls[0].args.p_customer, {});
    await service.createSale({ ...validBody, customer: null });
    assert.deepEqual(client.calls[1].args.p_customer, {});
});

test("createSale: el cliente se normaliza (recorta, omite vacíos, ignora campos desconocidos)", async () => {
    const { client, service } = build({ rpc: okRpc });
    await service.createSale({
        items: validBody.items,
        customer: { name: "  Ana  ", email: "", phone: null, role: "admin" },
    });
    assert.deepEqual(client.calls[0].args.p_customer, { name: "Ana" });
});

test("createSale: precios y totales enviados por el navegador se DESCARTAN", async () => {
    const { client, service } = build({ rpc: okRpc });
    await service.createSale({
        totalCents: 1,
        total: 1,
        status: "paid",
        items: [{ productId: PRODUCT_A, quantity: 2, priceCents: 1, unitPriceCents: 1, subtotalCents: 1, price: 0.01, name: "gratis" }],
    });
    const sent = JSON.stringify(client.calls[0].args);
    assert.deepEqual(client.calls[0].args.p_items, [{ productId: PRODUCT_A, quantity: 2 }]);
    for (const leaked of ["priceCents", "unitPriceCents", "subtotalCents", "totalCents", "gratis", "paid", "price"]) {
        assert.ok(!sent.includes(leaked), `no debe enviarse ${leaked}`);
    }
});

test("createSale: el total de la respuesta sale de la base de datos, no de la entrada", async () => {
    const { service } = build({ rpc: { create_sale: () => ({ data: rpcSale({ total_cents: 9999 }), error: null }) } });
    const sale = await service.createSale({ ...validBody, totalCents: 1 });
    assert.equal(sale.totalCents, 9999);
});

test("createSale: un productId en mayúsculas se normaliza a minúsculas", async () => {
    const { client, service } = build({ rpc: okRpc });
    await service.createSale({ items: [{ productId: PRODUCT_A.toUpperCase(), quantity: 1 }] });
    assert.equal(client.calls[0].args.p_items[0].productId, PRODUCT_A);
});

// ---------------------------------------------------------------------------
// POST: validación (no debe llegar a la base de datos)
// ---------------------------------------------------------------------------

test("createSale: entradas inválidas -> 400 VALIDATION_ERROR sin llamar a la base de datos", async () => {
    const line = (o) => ({ items: [{ productId: PRODUCT_A, quantity: 1, ...o }] });
    const cases = {
        "sin cuerpo": undefined,
        "cuerpo null": null,
        "cuerpo arreglo": [],
        "cuerpo texto": "x",
        "sin items": {},
        "items objeto": { items: {} },
        "items vacío": { items: [] },
        "51 líneas": { items: Array.from({ length: 51 }, () => ({ productId: PRODUCT_A, quantity: 1 })) },
        "línea no objeto": { items: ["x"] },
        "línea null": { items: [null] },
        "productId faltante": { items: [{ quantity: 1 }] },
        "productId no uuid": line({ productId: "no-es-uuid" }),
        "productId número": line({ productId: 123 }),
        "cantidad 0": line({ quantity: 0 }),
        "cantidad 100": line({ quantity: 100 }),
        "cantidad negativa": line({ quantity: -1 }),
        "cantidad decimal": line({ quantity: 1.5 }),
        "cantidad texto": line({ quantity: "2" }),
        "cantidad null": line({ quantity: null }),
        "cantidad ausente": { items: [{ productId: PRODUCT_A }] },
        "cantidad NaN": line({ quantity: NaN }),
        "fusión supera 99": { items: [{ productId: PRODUCT_A, quantity: 60 }, { productId: PRODUCT_A, quantity: 60 }] },
        "customer texto": { ...validBody, customer: "Juan" },
        "customer arreglo": { ...validBody, customer: [] },
        "name muy largo": { ...validBody, customer: { name: "x".repeat(101) } },
        "name número": { ...validBody, customer: { name: 5 } },
        "email inválido": { ...validBody, customer: { email: "no-es-email" } },
        "email muy largo": { ...validBody, customer: { email: `${"a".repeat(250)}@x.com` } },
        "phone corto": { ...validBody, customer: { phone: "123" } },
        "phone con letras": { ...validBody, customer: { phone: "55123abcde" } },
        "phone 11 dígitos": { ...validBody, customer: { phone: "55123456789" } },
    };
    for (const [name, body] of Object.entries(cases)) {
        const { client, service } = build({ rpc: okRpc });
        await rejects(service.createSale(body), 400, "VALIDATION_ERROR");
        assert.equal(client.calls.length, 0, `${name}: no debe llamar a la base de datos`);
    }
});

test("createSale: acepta 50 líneas, cantidad 99 y 100 000 centavos de límite exacto", async () => {
    const { client, service } = build({ rpc: okRpc });
    const items = Array.from({ length: 50 }, (_, i) => ({ productId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, quantity: 99 }));
    await service.createSale({ items });
    assert.equal(client.calls[0].args.p_items.length, 50);
});

test("createSale: la validación indica el campo, nunca datos internos", async () => {
    const { service } = build({ rpc: okRpc });
    await assert.rejects(service.createSale({ items: [{ productId: PRODUCT_A, quantity: 0 }] }), (err) => {
        assert.deepEqual(err.details, { field: "items[0].quantity" });
        return true;
    });
});

// ---------------------------------------------------------------------------
// POST: traducción de errores SQLSTATE
// ---------------------------------------------------------------------------

const DB_NOISE = 'relation "public.products" violates constraint "products_price_cents_check" at schema.table';

test("createSale: SQLSTATE personalizados -> respuestas HTTP", async () => {
    const table = [
        ["PX001", 404, "PRODUCT_NOT_FOUND"],
        ["PX011", 400, "VALIDATION_ERROR"],
        ["PX012", 400, "VALIDATION_ERROR"],
        ["PX002", 404, "SALE_NOT_FOUND"],
        ["PX003", 409, "SALE_NOT_PENDING"],
        ["PX004", 409, "SALE_EXPIRED"],
        ["PX005", 409, "PAYMENT_IN_PROGRESS"],
        ["PX006", 409, "PAYMENT_PENDING_RECONCILIATION"],
    ];
    for (const [sqlstate, status, code] of table) {
        const { service } = build({ rpc: { create_sale: () => ({ data: null, error: { code: sqlstate, message: DB_NOISE, details: DB_NOISE, hint: DB_NOISE } }) } });
        await assert.rejects(service.createSale(validBody), (err) => {
            assert.equal(err.status, status, sqlstate);
            assert.equal(err.code, code, sqlstate);
            assert.ok(!JSON.stringify([err.message, err.details]).includes("products_price"), `${sqlstate}: filtra mensaje de PostgreSQL`);
            return true;
        });
    }
});

test("createSale: PX012 informa el límite aplicado (dato de configuración, no interno)", async () => {
    const { service } = build({ rpc: { create_sale: () => ({ data: null, error: { code: "PX012", message: "SALE_TOTAL_EXCEEDED" } }) } });
    await assert.rejects(service.createSale(validBody), (err) => {
        assert.equal(err.status, 400);
        assert.deepEqual(err.details, { reason: "SALE_TOTAL_EXCEEDED", maxTotalCents: LIMIT });
        return true;
    });
});

test("createSale: respaldo por mensaje-constante exacto si el código no llega", async () => {
    const cases = { PRODUCT_NOT_FOUND: [404, "PRODUCT_NOT_FOUND"], VALIDATION_ERROR: [400, "VALIDATION_ERROR"], SALE_TOTAL_EXCEEDED: [400, "VALIDATION_ERROR"] };
    for (const [message, [status, code]] of Object.entries(cases)) {
        const { service } = build({ rpc: { create_sale: () => ({ data: null, error: { code: "", message } }) } });
        await rejects(service.createSale(validBody), status, code);
    }
    // Texto libre que solo CONTIENE la palabra no se interpreta.
    const { service } = build({ rpc: { create_sale: () => ({ data: null, error: { code: "", message: "algo PRODUCT_NOT_FOUND raro" } }) } });
    await rejects(service.createSale(validBody), 500, "INTERNAL_ERROR");
});

test("createSale: errores desconocidos, de red o del cliente -> 500 sin filtrar nada", async () => {
    const secretish = "password=hunter2 host=db.internal.example";
    const variants = {
        "SQLSTATE estándar": () => ({ data: null, error: { code: "23505", message: `duplicate key ${secretish}` } }),
        "PostgREST no encontró la función": () => ({ data: null, error: { code: "PGRST202", message: `no function ${secretish}` } }),
        "PX007 no aplicable": () => ({ data: null, error: { code: "PX007", message: secretish } }),
        "PX013 inmutable": () => ({ data: null, error: { code: "PX013", message: secretish } }),
        "sin código": () => ({ data: null, error: { message: `fetch failed ${secretish}` } }),
        "RPC lanza": () => { throw new TypeError(`fetch failed ${secretish}`); },
        "respuesta vacía": () => ({ data: null, error: null }),
        "respuesta sin items": () => ({ data: { sale_id: SALE_ID }, error: null }),
        "total no entero": () => ({ data: rpcSale({ total_cents: 1.5 }), error: null }),
        "fecha inválida": () => ({ data: rpcSale({ created_at: "no-es-fecha" }), error: null }),
    };
    for (const [name, handler] of Object.entries(variants)) {
        const { service, logger } = build({ rpc: { create_sale: handler } });
        await assert.rejects(service.createSale(validBody), (err) => {
            assert.ok(err instanceof AppError, name);
            assert.equal(err.status, 500, name);
            assert.equal(err.code, "INTERNAL_ERROR", name);
            assert.ok(!JSON.stringify([err.message, err.details]).includes("hunter2"), name);
            return true;
        });
        assert.ok(!logger.lines.join("\n").includes("hunter2"), `${name}: el log no debe contener el mensaje original`);
    }
});

test("createSale: cliente Supabase sin configurar -> 500 sin revelar variables ni valores", async () => {
    const logger = captureLogger();
    const service = createSalesService({
        getClient: () => { throw new Error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en backend/.env"); },
        maxSaleTotalCents: LIMIT,
        logger,
    });
    await assert.rejects(service.createSale(validBody), (err) => {
        assert.equal(err.status, 500);
        assert.equal(err.code, "INTERNAL_ERROR");
        assert.ok(!err.message.includes("SUPABASE"));
        return true;
    });
    assert.ok(!logger.lines.join("\n").includes("SUPABASE"));
});

// ---------------------------------------------------------------------------
// GET: consulta
// ---------------------------------------------------------------------------

test("getSale: vence los QR de ESA venta antes de leerla y devuelve el contrato", async () => {
    const { client, service } = build({
        rpc: { expire_stale_payments: () => ({ data: { payments_expired: 0, sales_expired: 0 }, error: null }) },
        sale: saleRow({ payments: [{ status: "active", expires_at: "2026-12-11T18:15:00+00:00", created_at: "2026-12-11T18:00:05+00:00" }] }),
    });
    const sale = await service.getSale(SALE_ID);

    assert.equal(client.calls[0].type, "rpc");
    assert.equal(client.calls[0].name, "expire_stale_payments");
    assert.deepEqual(client.calls[0].args, { p_sale_id: SALE_ID });
    assert.equal(client.calls[1].type, "query");
    assert.equal(client.calls[1].table, "sales");

    assert.deepEqual(sale, {
        id: SALE_ID,
        folio: "000123",
        status: "pending",
        totalCents: 15000,
        currency: "MXN",
        items: [{ productId: PRODUCT_A, name: "Cafe 250 g", quantity: 2, unitPriceCents: 7500, subtotalCents: 15000 }],
        paymentStatus: "active",
        paymentSummary: {
            receivedCents: 0, extraPaymentCents: 0, extraPaymentCount: 0,
            mismatchedPaymentCents: 0, mismatchedPaymentCount: 0,
            paidLate: false, pendingReconciliationCount: 0, requiresReview: false,
        },
        paidAt: null,
        expiresAt: "2026-12-11T18:15:00.000Z",
        createdAt: "2026-12-11T18:00:00.000Z",
    });
});

test("getSale: no pide ni devuelve datos personales ni referencias internas", async () => {
    const { client, service } = build({ rpc: {}, sale: saleRow() });
    const sale = await service.getSale(SALE_ID);

    const select = client.calls[1].ops.find(([op]) => op === "select")[1];
    for (const column of ["customer", "payment_reference", "metadata", "codi", "qr_"]) {
        assert.ok(!select.includes(column), `la consulta no debe pedir ${column}`);
    }
    const text = JSON.stringify(sale);
    for (const secret of ["Juan", "juan@example.com", "5512345678", "customer", "payment_reference"]) {
        assert.ok(!text.includes(secret), `la respuesta no debe contener ${secret}`);
    }
});

test("getSale: paymentStatus según el último intento", async () => {
    const at = (status, t = "2026-12-11T18:00:05+00:00") => ({ status, expires_at: "2026-12-11T18:15:00+00:00", created_at: t });
    const cases = [
        ["sin pagos", [], "none"],
        ["creating", [at("creating")], "pending_confirmation"],
        ["active", [at("active")], "active"],
        ["expired", [at("expired")], "expired"],
        ["error", [at("error")], "none"],
        ["el más reciente manda", [at("error", "2026-12-11T18:00:01+00:00"), at("active", "2026-12-11T18:05:00+00:00")], "active"],
        ["un pago paid manda sobre intentos posteriores", [at("paid", "2026-12-11T18:00:01+00:00"), at("error", "2026-12-11T18:09:00+00:00")], "paid"],
    ];
    for (const [name, payments, expected] of cases) {
        const { service } = build({ sale: saleRow({ payments }) });
        assert.equal((await service.getSale(SALE_ID)).paymentStatus, expected, name);
    }
});

test("getSale: venta pagada -> paymentStatus paid, paidAt y expiresAt del pago", async () => {
    const { service } = build({
        sale: saleRow({
            status: "paid",
            paid_at: "2026-12-11T18:03:00+00:00",
            payments: [{ status: "paid", expires_at: "2026-12-11T18:15:00+00:00", created_at: "2026-12-11T18:00:05+00:00" }],
        }),
    });
    const sale = await service.getSale(SALE_ID);
    assert.equal(sale.status, "paid");
    assert.equal(sale.paymentStatus, "paid");
    assert.equal(sale.paidAt, "2026-12-11T18:03:00.000Z");
    assert.equal(sale.expiresAt, "2026-12-11T18:15:00.000Z");
});

test("getSale: estados pending/expired sin QR no muestran expiresAt de intentos fallidos", async () => {
    const { service } = build({
        sale: saleRow({ status: "expired", payments: [{ status: "error", expires_at: "2026-12-11T18:15:00+00:00", created_at: "2026-12-11T18:00:05+00:00" }] }),
    });
    const sale = await service.getSale(SALE_ID);
    assert.equal(sale.status, "expired");
    assert.equal(sale.paymentStatus, "none");
    assert.equal(sale.expiresAt, null);
});

test("getSale: sin subtotal guardado lo calcula; sin líneas devuelve lista vacía", async () => {
    const row = saleRow({ sale_items: [{ product_id: PRODUCT_B, product_name: "Pan", quantity: 3, unit_price_cents: 1000 }] });
    const { service } = build({ sale: row });
    assert.equal((await service.getSale(SALE_ID)).items[0].subtotalCents, 3000);
    const empty = build({ sale: saleRow({ sale_items: null }) });
    assert.deepEqual((await empty.service.getSale(SALE_ID)).items, []);
});

test("getSale: id inválido -> 400 sin llamar a la base de datos", async () => {
    for (const bad of ["abc", "", "123", `${SALE_ID}x`, "'; drop table sales;--", undefined, null, 5]) {
        const { client, service } = build({ sale: saleRow() });
        await rejects(service.getSale(bad), 400, "VALIDATION_ERROR");
        assert.equal(client.calls.length, 0);
    }
});

test("getSale: venta inexistente -> 404 SALE_NOT_FOUND", async () => {
    const { service } = build({ sale: null });
    await rejects(service.getSale(SALE_ID), 404, "SALE_NOT_FOUND");
});

test("getSale: mayúsculas en el id se normalizan", async () => {
    const { client, service } = build({ sale: saleRow() });
    await service.getSale(SALE_ID.toUpperCase());
    assert.equal(client.calls[0].args.p_sale_id, SALE_ID);
});

test("getSale: si falla el vencimiento NO se devuelve un estado posiblemente atrasado", async () => {
    const { client, service, logger } = build({
        rpc: { expire_stale_payments: () => ({ data: null, error: { code: "XX000", message: "boom internal.table" } }) },
        sale: saleRow(),
    });
    await rejects(service.getSale(SALE_ID), 500, "INTERNAL_ERROR");
    assert.equal(client.calls.filter((c) => c.type === "query").length, 0);
    assert.ok(!logger.lines.join("\n").includes("internal.table"));
});

test("getSale: error al leer -> 500 sin filtrar el mensaje de PostgreSQL", async () => {
    const { service, logger } = build({ sale: null, saleError: { code: "42501", message: 'permission denied for table "sales"' } });
    await assert.rejects(service.getSale(SALE_ID), (err) => {
        assert.equal(err.status, 500);
        assert.ok(!JSON.stringify([err.message, err.details]).includes("permission denied"));
        return true;
    });
    assert.ok(!logger.lines.join("\n").includes("permission denied"));
});

test("getSale: filas corruptas -> 500, no datos a medias", async () => {
    for (const row of [saleRow({ total_cents: -5 }), saleRow({ created_at: "no-es-fecha" }), saleRow({ folio: "abc" })]) {
        const { service } = build({ sale: row });
        await rejects(service.getSale(SALE_ID), 500, "INTERNAL_ERROR");
    }
});

test("getSale: ordena las líneas de forma determinista y consulta solo la tabla sales", async () => {
    const { client, service } = build({ sale: saleRow() });
    await service.getSale(SALE_ID);
    const query = client.calls[1];
    assert.equal(query.table, "sales");
    assert.deepEqual(query.ops.filter(([op]) => op === "eq")[0], ["eq", "id", SALE_ID]);
    assert.ok(query.ops.some(([op, col]) => op === "order" && col === "product_name"));
});
