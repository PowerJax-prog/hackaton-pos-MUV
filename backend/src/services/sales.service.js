"use strict";

// Servicio de ventas (Ulisses). Crea ventas pendientes y las consulta.
//
// Capas y nombres:
//   - API externa (contrato docs/api-contract.md): camelCase (productId, totalCents, ...).
//   - Supabase / PostgreSQL (RPC y tablas): snake_case (product_id, total_cents, ...).
//   Este módulo es el ÚNICO que traduce entre ambos.
//
// Reglas de seguridad:
//   - Los precios y totales salen SIEMPRE de la base de datos (la RPC create_sale los lee
//     dentro de la transacción). Nada que envíe el navegador se usa como importe.
//   - El límite MAX_SALE_TOTAL_CENTS es obligatorio y se pasa en cada llamada a create_sale.
//   - Los datos del cliente se envían a la RPC pero NUNCA se devuelven ni se leen de vuelta.
//   - Los mensajes de PostgreSQL / PostgREST nunca llegan al cliente ni a los logs.

const { AppError, errors } = require("../lib/errors");
const { parseMaxSaleTotalCents } = require("../config/env");
const { buildPaymentSummary } = require("../lib/paymentSummary");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_PATTERN = /^[0-9]{10}$/;

const MAX_ITEMS = 50;
const MAX_QUANTITY = 99;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;

// -----------------------------------------------------------------------------
// Errores
// -----------------------------------------------------------------------------

function internalError() {
    return new AppError(500, "INTERNAL_ERROR", "Error interno del servidor.");
}

// SQLSTATE personalizados de la migración 002 (docs/database-agreements.md) -> API.
// Solo se listan los que pueden surgir en ventas; cualquier otro se trata como error interno.
const SQLSTATE_TO_ERROR = {
    PX001: () => errors.notFound("PRODUCT_NOT_FOUND", "Uno o más productos no existen o están dados de baja."),
    PX002: () => errors.notFound("SALE_NOT_FOUND", "No existe una venta con ese identificador."),
    PX003: () => errors.conflict("SALE_NOT_PENDING", "La venta ya no está pendiente."),
    PX004: () => errors.conflict("SALE_EXPIRED", "La venta venció. Crea una venta nueva para cobrar."),
    PX005: () => errors.conflict("PAYMENT_IN_PROGRESS", "Ya se está generando el cobro de esta venta."),
    PX006: () =>
        errors.conflict("PAYMENT_PENDING_RECONCILIATION", "Un intento de cobro anterior tiene resultado incierto."),
    PX011: () => errors.validation("Los datos de la venta no son válidos."),
    PX012: (ctx) =>
        errors.validation("El total de la venta supera el límite permitido.", {
            reason: "SALE_TOTAL_EXCEEDED",
            maxTotalCents: ctx.maxSaleTotalCents,
        }),
};

// Respaldo: mensajes-constante que la propia migración usa como texto de cada excepción.
// Solo se aceptan coincidencias EXACTAS; así nunca se interpreta texto libre de PostgreSQL.
const MESSAGE_TO_SQLSTATE = {
    PRODUCT_NOT_FOUND: "PX001",
    SALE_NOT_FOUND: "PX002",
    SALE_NOT_PENDING: "PX003",
    SALE_EXPIRED: "PX004",
    PAYMENT_IN_PROGRESS: "PX005",
    PAYMENT_PENDING_RECONCILIATION: "PX006",
    VALIDATION_ERROR: "PX011",
    SALE_TOTAL_EXCEEDED: "PX012",
};

// Traduce un error devuelto por supabase-js ({ code, message, details, hint }).
// Nunca copia message/details/hint de la base de datos.
function translateDbError(dbError, operation, ctx, logger) {
    let code = dbError && typeof dbError.code === "string" ? dbError.code : "";
    if (!SQLSTATE_TO_ERROR[code] && dbError && typeof dbError.message === "string") {
        const fallback = MESSAGE_TO_SQLSTATE[dbError.message];
        if (fallback) {
            code = fallback;
        }
    }

    const factory = SQLSTATE_TO_ERROR[code];
    if (factory) {
        return factory(ctx);
    }

    // Se registra solo el código (identificador corto), nunca el mensaje.
    const safeCode = /^(PX[0-9]{3}|PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(code) ? code : "sin_codigo";
    logger.error(`[sales] fallo de base de datos en ${operation}`, { code: safeCode });
    return internalError();
}

// Cualquier excepción que no sea AppError (red, cliente sin configurar, bug) -> 500 sin detalles.
function toAppError(err, operation, logger) {
    if (err instanceof AppError) {
        return err;
    }
    logger.error(`[sales] error inesperado en ${operation}`, { name: err && err.name ? String(err.name) : "unknown" });
    return internalError();
}

// -----------------------------------------------------------------------------
// Validación de entrada (POST /api/sales)
// -----------------------------------------------------------------------------

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(message, field) {
    return errors.validation(message, { field });
}

function optionalText(value, field) {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value !== "string") {
        throw fail("Debe ser texto.", field);
    }
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
}

function parseCustomer(raw) {
    if (raw === undefined || raw === null) {
        return {};
    }
    if (!isPlainObject(raw)) {
        throw fail("customer debe ser un objeto.", "customer");
    }

    const customer = {};
    const name = optionalText(raw.name, "customer.name");
    if (name !== null) {
        if (name.length > MAX_NAME_LENGTH) {
            throw fail(`name admite máximo ${MAX_NAME_LENGTH} caracteres.`, "customer.name");
        }
        customer.name = name;
    }
    const email = optionalText(raw.email, "customer.email");
    if (email !== null) {
        if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
            throw fail("email no tiene un formato válido.", "customer.email");
        }
        customer.email = email;
    }
    const phone = optionalText(raw.phone, "customer.phone");
    if (phone !== null) {
        if (!PHONE_PATTERN.test(phone)) {
            throw fail("phone debe tener 10 dígitos.", "customer.phone");
        }
        customer.phone = phone;
    }
    return customer;
}

// Devuelve solo { productId, quantity } por línea. Cualquier otro campo (precio, total,
// nombre...) se DESCARTA: el importe lo calcula la base de datos.
function parseItems(raw) {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_ITEMS) {
        throw fail(`items debe ser una lista de 1 a ${MAX_ITEMS} líneas.`, "items");
    }

    const merged = new Map();
    const lines = raw.map((item, index) => {
        const where = `items[${index}]`;
        if (!isPlainObject(item)) {
            throw fail("Cada línea debe ser un objeto.", where);
        }
        if (typeof item.productId !== "string" || !UUID_PATTERN.test(item.productId)) {
            throw fail("productId debe ser un UUID.", `${where}.productId`);
        }
        if (typeof item.quantity !== "number" || !Number.isInteger(item.quantity)
            || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
            throw fail(`quantity debe ser un entero de 1 a ${MAX_QUANTITY}.`, `${where}.quantity`);
        }
        const productId = item.productId.toLowerCase();
        const total = (merged.get(productId) || 0) + item.quantity;
        if (total > MAX_QUANTITY) {
            throw fail(`La cantidad total de un producto no puede superar ${MAX_QUANTITY}.`, `${where}.quantity`);
        }
        merged.set(productId, total);
        return { productId, quantity: item.quantity };
    });
    return lines;
}

function parseCreateSaleInput(body) {
    if (!isPlainObject(body)) {
        throw errors.validation("El cuerpo debe ser un objeto JSON.", { field: "body" });
    }
    return { items: parseItems(body.items), customer: parseCustomer(body.customer) };
}

// -----------------------------------------------------------------------------
// Mapeo de salida (snake_case de Supabase -> camelCase de la API)
// -----------------------------------------------------------------------------

function toCents(value) {
    const n = typeof value === "string" && /^[0-9]{1,16}$/.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(n) || n < 0) {
        throw internalError();
    }
    return n;
}

function toIso(value) {
    if (value === null || value === undefined) {
        return null;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw internalError();
    }
    return date.toISOString();
}

function toFolio(value) {
    const n = typeof value === "string" && /^[0-9]+$/.test(value) ? value : String(value);
    if (!/^[0-9]+$/.test(n)) {
        throw internalError();
    }
    return n.padStart(6, "0");
}

function mapItem(row) {
    if (!isPlainObject(row)) {
        throw internalError();
    }
    const quantity = toCents(row.quantity);
    const unitPriceCents = toCents(row.unit_price_cents);
    return {
        productId: String(row.product_id),
        name: String(row.product_name),
        quantity,
        unitPriceCents,
        subtotalCents: row.subtotal_cents === undefined || row.subtotal_cents === null
            ? quantity * unitPriceCents
            : toCents(row.subtotal_cents),
    };
}

// Respuesta de create_sale -> cuerpo 201. Solo campos del contrato; el cliente nunca se devuelve.
function mapCreatedSale(rpcData) {
    if (!isPlainObject(rpcData) || !Array.isArray(rpcData.items)) {
        throw internalError();
    }
    return {
        id: String(rpcData.sale_id),
        folio: toFolio(rpcData.folio),
        status: String(rpcData.status),
        totalCents: toCents(rpcData.total_cents),
        currency: String(rpcData.currency),
        items: rpcData.items.map((line) => mapItem({
            product_id: line.product_id,
            product_name: line.product_name,
            quantity: line.quantity,
            unit_price_cents: line.unit_price_cents,
            subtotal_cents: line.subtotal_cents,
        })),
        createdAt: toIso(rpcData.created_at),
    };
}

// Estado del último intento de pago -> valor externo (api-contract §2.5).
const PAYMENT_STATUS_MAP = {
    creating: "pending_confirmation",
    active: "active",
    expired: "expired",
    paid: "paid",
    error: "none",
};

function pickRelevantPayment(payments) {
    if (!Array.isArray(payments) || payments.length === 0) {
        return null;
    }
    const paid = payments.find((p) => p && p.status === "paid");
    if (paid) {
        return paid;
    }
    return payments.reduce((latest, current) =>
        (!latest || String(current.created_at) > String(latest.created_at) ? current : latest), null);
}

function mapSale(row) {
    if (!isPlainObject(row)) {
        throw internalError();
    }
    const payment = pickRelevantPayment(row.payments);
    // El estado de la venta manda: una venta pagada siempre muestra paymentStatus "paid".
    const paymentStatus = row.status === "paid"
        ? "paid"
        : (payment ? PAYMENT_STATUS_MAP[payment.status] || "none" : "none");
    const showsQr = payment && ["active", "expired", "paid"].includes(payment.status);
    // Solo de eventos verificados guardados en la base de datos (ver lib/paymentSummary.js).
    const paymentSummary = buildPaymentSummary({ events: row.payment_events, payments: row.payments });
    if (!paymentSummary) {
        throw internalError();
    }

    return {
        id: String(row.id),
        folio: toFolio(row.folio),
        status: String(row.status),
        totalCents: toCents(row.total_cents),
        currency: String(row.currency),
        items: (Array.isArray(row.sale_items) ? row.sale_items : []).map(mapItem),
        paymentStatus,
        paymentSummary,
        paidAt: toIso(row.paid_at),
        expiresAt: showsQr ? toIso(payment.expires_at) : null,
        createdAt: toIso(row.created_at),
    };
}

// -----------------------------------------------------------------------------
// Servicio
// -----------------------------------------------------------------------------

// Columnas pedidas explícitamente: customer_* y payment_reference NO se seleccionan nunca.
const SALE_SELECT = [
    "id", "folio", "status", "total_cents", "currency", "created_at", "paid_at",
    "sale_items(product_id, product_name, quantity, unit_price_cents, subtotal_cents)",
    "payments(status, expires_at, created_at, needs_reconciliation)",
    // Solo columnas necesarias para el resumen: nunca payload ni codi_qr_id.
    "payment_events(provider_event_id, outcome, amount_cents, was_late)",
].join(", ");

function defaultGetClient() {
    // Cliente de Martín (backend/supabase.js): perezoso; lanza si faltan las variables de entorno.
    return require("../../supabase").getSupabase();
}

function createSalesService({ getClient = defaultGetClient, maxSaleTotalCents, logger = console } = {}) {
    // Obligatorio: sin límite no se crea el servicio (y por tanto no se pueden crear ventas).
    const maxTotal = parseMaxSaleTotalCents(maxSaleTotalCents);
    const ctx = { maxSaleTotalCents: maxTotal };

    async function createSale(body) {
        const input = parseCreateSaleInput(body);
        try {
            const { data, error } = await getClient().rpc("create_sale", {
                p_customer: input.customer,
                p_items: input.items,
                p_max_total_cents: maxTotal,
            });
            if (error) {
                throw translateDbError(error, "create_sale", ctx, logger);
            }
            return mapCreatedSale(data);
        } catch (err) {
            throw toAppError(err, "create_sale", logger);
        }
    }

    async function getSale(id) {
        if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
            throw errors.validation("El identificador de venta no es válido.", { field: "id" });
        }
        try {
            const client = getClient();

            // §3.3 del contrato: vencer los QR de ESTA venta antes de leerla, para no devolver
            // un estado atrasado si el proceso de fondo no ha corrido.
            const expired = await client.rpc("expire_stale_payments", { p_sale_id: id.toLowerCase() });
            if (expired.error) {
                throw translateDbError(expired.error, "expire_stale_payments", ctx, logger);
            }

            const { data, error } = await client
                .from("sales")
                .select(SALE_SELECT)
                .eq("id", id.toLowerCase())
                .order("product_name", { referencedTable: "sale_items" })
                .order("product_id", { referencedTable: "sale_items" })
                .maybeSingle();
            if (error) {
                throw translateDbError(error, "get_sale", ctx, logger);
            }
            if (!data) {
                throw errors.notFound("SALE_NOT_FOUND", "No existe una venta con ese identificador.");
            }
            return mapSale(data);
        } catch (err) {
            throw toAppError(err, "get_sale", logger);
        }
    }

    return { createSale, getSale };
}

module.exports = {
    createSalesService,
    // Exportados para pruebas.
    parseCreateSaleInput,
    translateDbError,
    mapCreatedSale,
    mapSale,
};
