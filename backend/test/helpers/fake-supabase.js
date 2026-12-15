"use strict";

// Supabase simulado para pruebas de ventas. NO prueba la base de datos real.
// Registra cada llamada (rpc y consultas) para poder verificar qué se envió.

const SALE_ID = "8f3c2d1e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const PRODUCT_A = "5b1e0c2a-7f3d-4c8e-9a10-2d6f8e4b1c70";
const PRODUCT_B = "11111111-2222-4333-8444-555555555555";

// Respuesta típica de la RPC create_sale (snake_case, como la devuelve PostgreSQL).
function rpcSale(overrides = {}) {
    return {
        sale_id: SALE_ID,
        folio: "000123",
        status: "pending",
        total_cents: 15000,
        currency: "MXN",
        created_at: "2026-12-11T18:00:00.123456+00:00",
        items: [
            { product_id: PRODUCT_A, product_name: "Cafe 250 g", quantity: 2, unit_price_cents: 7500, subtotal_cents: 15000 },
        ],
        ...overrides,
    };
}

// Fila de sales con sale_items y payments incrustados (lo que devuelve PostgREST).
// Incluye a propósito columnas de cliente: el servicio nunca debe devolverlas.
function saleRow(overrides = {}) {
    return {
        id: SALE_ID,
        folio: 123,
        status: "pending",
        total_cents: 15000,
        currency: "MXN",
        created_at: "2026-12-11T18:00:00+00:00",
        paid_at: null,
        customer_name: "Juan Pérez",
        customer_email: "juan@example.com",
        customer_phone: "5512345678",
        payment_reference: "123",
        sale_items: [
            { product_id: PRODUCT_A, product_name: "Cafe 250 g", quantity: 2, unit_price_cents: 7500, subtotal_cents: 15000 },
        ],
        payments: [],
        ...overrides,
    };
}

// rpc: { nombre: (args) => ({ data, error }) }
// sale / saleError: resultado de la consulta a "sales".
// tables (opcional): { nombre: { data, error } } para consultas que se esperan con `await` directo
// (listas, sin maybeSingle). Sin esta opción el comportamiento es el de siempre.
function fakeSupabase({ rpc = {}, sale = null, saleError = null, tables = null } = {}) {
    const calls = [];
    return {
        calls,
        rpc(name, args) {
            calls.push({ type: "rpc", name, args });
            const handler = rpc[name];
            return Promise.resolve(handler ? handler(args) : { data: null, error: null });
        },
        from(table) {
            const ops = [];
            const builder = new Proxy({}, {
                get(_target, prop) {
                    if (prop === "then") {
                        if (tables && tables[table]) {
                            return (resolve, reject) => {
                                calls.push({ type: "query", table, ops });
                                const r = tables[table];
                                return Promise.resolve({ data: r.data === undefined ? null : r.data, error: r.error || null })
                                    .then(resolve, reject);
                            };
                        }
                        return undefined; // no es thenable hasta maybeSingle()
                    }
                    if (prop === "maybeSingle") {
                        return () => {
                            calls.push({ type: "query", table, ops });
                            return Promise.resolve(saleError ? { data: null, error: saleError } : { data: sale, error: null });
                        };
                    }
                    return (...args) => {
                        ops.push([String(prop), ...args]);
                        return builder;
                    };
                },
            });
            return builder;
        },
    };
}

// Logger que captura lo que se registra, para comprobar que no se filtran datos internos.
function captureLogger() {
    const lines = [];
    return { lines, error: (...a) => lines.push(JSON.stringify(a)), warn: () => {}, log: () => {} };
}

module.exports = { fakeSupabase, captureLogger, rpcSale, saleRow, SALE_ID, PRODUCT_A, PRODUCT_B };
