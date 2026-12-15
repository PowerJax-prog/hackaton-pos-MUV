"use strict";

// Servicio de cobro CoDi (Ulisses): genera el QR de una venta pendiente.
//
// Flujo (docs/api-contract.md §2.4, docs/database-agreements.md):
//   1. reserve_payment  -> la BASE DE DATOS valida la venta, bloquea intentos paralelos y
//                          devuelve el importe. También reutiliza un QR vigente.
//   2. pey createCodiQr -> UNA sola llamada, sin reintentos.
//   3. finish_payment   -> guarda el QR (intento pasa a "active").
//      fail_payment     -> rechazo seguro (not_created -> error) o resultado incierto
//                          (unknown -> queda "creating" marcado para conciliación).
//
// Reglas de seguridad:
//   - El importe sale SOLO de reserve_payment (payments.amount_cents). Esta función no
//     recibe ningún importe del navegador.
//   - Esta ruta NUNCA marca una venta como pagada: solo el webhook verificado lo hará.
//   - Un resultado incierto bloquea nuevos intentos (la RPC responde PX006) y jamás se
//     reintenta de forma automática.
//   - Ningún mensaje de PostgreSQL, de pey ni claves llegan al cliente o a los logs.

const { AppError, errors } = require("../lib/errors");
const { PeyError } = require("../integrations/pey/pey.client");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function internalError() {
    return new AppError(500, "INTERNAL_ERROR", "Error interno del servidor.");
}

// SQLSTATE de reserve_payment / finish_payment / fail_payment -> API.
// PX011 y PX009 indican un defecto nuestro (los datos los fija el servidor): 500.
const SQLSTATE_TO_ERROR = {
    PX002: () => errors.notFound("SALE_NOT_FOUND", "No existe una venta con ese identificador."),
    PX003: () => errors.conflict("SALE_NOT_PENDING", "La venta ya no está pendiente."),
    PX004: () => errors.conflict("SALE_EXPIRED", "La venta venció. Crea una venta nueva para cobrar."),
    PX005: () => errors.conflict("PAYMENT_IN_PROGRESS", "Ya se está generando el cobro de esta venta."),
    PX006: () =>
        errors.conflict("PAYMENT_PENDING_RECONCILIATION", "Un intento de cobro anterior tiene resultado incierto."),
    PX008: () =>
        errors.conflict("PAYMENT_STATE_CONFLICT", "El estado del cobro cambió. Consulta la venta antes de continuar."),
};

// Respaldo: mensajes-constante exactos de la migración (nunca texto libre de PostgreSQL).
const MESSAGE_TO_SQLSTATE = {
    SALE_NOT_FOUND: "PX002",
    SALE_NOT_PENDING: "PX003",
    SALE_EXPIRED: "PX004",
    PAYMENT_IN_PROGRESS: "PX005",
    PAYMENT_PENDING_RECONCILIATION: "PX006",
    PAYMENT_STATE_CONFLICT: "PX008",
};

function dbCode(dbError) {
    let code = dbError && typeof dbError.code === "string" ? dbError.code : "";
    if (!SQLSTATE_TO_ERROR[code] && dbError && typeof dbError.message === "string") {
        code = MESSAGE_TO_SQLSTATE[dbError.message] || code;
    }
    return code;
}

function safeCode(code) {
    return /^(PX[0-9]{3}|PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(code) ? code : "sin_codigo";
}

function translateDbError(dbError, operation, logger) {
    const code = dbCode(dbError);
    if (SQLSTATE_TO_ERROR[code]) {
        return SQLSTATE_TO_ERROR[code]();
    }
    logger.error(`[payments] fallo de base de datos en ${operation}`, { code: safeCode(code) });
    return internalError();
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toIso(value) {
    const date = new Date(value);
    if (value === null || value === undefined || Number.isNaN(date.getTime())) {
        throw internalError();
    }
    return date.toISOString();
}

function toAmountCents(value) {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw internalError();
    }
    return value;
}

function providerUncertain() {
    return errors.providerUnavailable(
        "No se pudo confirmar la generación del QR. No generes otro cobro: consulta la venta o contacta a soporte."
    );
}

function providerRejected() {
    return errors.providerError("El proveedor de pagos rechazó la solicitud. No se generó ningún QR.");
}

function toResponse({ reference, amountCents, codiQrId, qrString, qrImage, expiresAt, saleId, saleStatus }) {
    return {
        saleId,
        status: saleStatus,
        payment: {
            reference,
            provider: "pey",
            method: "CODI",
            codiQrId,
            amountCents,
            qrString,
            qrImage: qrImage === undefined ? null : qrImage,
            expiresAt: toIso(expiresAt),
        },
    };
}

// getClient:     () => cliente Supabase (service_role). Perezoso.
// getPeyClient:  () => { createCodiQr }. Perezoso: lanza PeyError si falta CODI_API_KEY.
function createPaymentsService({
    getClient,
    getPeyClient,
    expirationSeconds,
    bankAccountId = null,
    logger = console,
} = {}) {
    if (typeof getClient !== "function" || typeof getPeyClient !== "function") {
        throw new TypeError("createPaymentsService requiere getClient y getPeyClient");
    }
    if (!Number.isInteger(expirationSeconds) || expirationSeconds < 360) {
        throw new TypeError("createPaymentsService requiere expirationSeconds entero >= 360");
    }

    // Marca el intento (best effort). Nunca lanza: si falla, el intento queda "creating" y el
    // job mark_stale_creating_payments lo marcará; mientras tanto reserve_payment lo bloquea.
    async function recordFailure(client, paymentId, outcome, errorCode) {
        try {
            const { error } = await client.rpc("fail_payment", {
                p_payment_id: paymentId,
                p_outcome: outcome,
                p_error_code: errorCode,
            });
            if (error) {
                logger.error("[payments] no se pudo registrar el resultado del intento", {
                    outcome,
                    code: safeCode(dbCode(error)),
                });
            }
        } catch {
            logger.error("[payments] no se pudo registrar el resultado del intento", { outcome, code: "sin_codigo" });
        }
    }

    async function createPayment(saleId) {
        if (typeof saleId !== "string" || !UUID_PATTERN.test(saleId)) {
            throw errors.validation("El identificador de venta no es válido.", { field: "id" });
        }
        const id = saleId.toLowerCase();

        try {
            // Configuración del proveedor ANTES de reservar: si falta la clave no se crea intento.
            let pey;
            try {
                pey = getPeyClient();
            } catch (err) {
                logger.error("[payments] pey no está configurado", {
                    code: err instanceof PeyError ? err.code : "sin_codigo",
                });
                throw errors.providerUnavailable("El cobro con CoDi no está disponible por ahora.");
            }

            const client = getClient();

            // 1. Reserva (la BD valida estado de la venta, concurrencia, QR vigente e importe).
            const reserved = await client.rpc("reserve_payment", {
                p_sale_id: id,
                p_expiration_seconds: expirationSeconds,
            });
            if (reserved.error) {
                throw translateDbError(reserved.error, "reserve_payment", logger);
            }
            const r = reserved.data;
            if (!isPlainObject(r)) {
                throw internalError();
            }
            if (r.ok === false) {
                if (r.code === "SALE_EXPIRED") {
                    throw SQLSTATE_TO_ERROR.PX004();
                }
                throw internalError();
            }
            if (r.ok !== true || typeof r.payment_id !== "string" || typeof r.reference !== "string") {
                throw internalError();
            }

            // 2a. QR vigente: se devuelve el mismo, sin llamar a pey.
            if (r.reused === true) {
                if (typeof r.codi_qr_id !== "string" || typeof r.qr_string !== "string") {
                    throw internalError();
                }
                return {
                    created: false,
                    body: toResponse({
                        saleId: id,
                        saleStatus: "pending",
                        reference: r.reference,
                        amountCents: toAmountCents(r.amount_cents),
                        codiQrId: r.codi_qr_id,
                        qrString: r.qr_string,
                        qrImage: r.qr_image,
                        expiresAt: r.expires_at,
                    }),
                };
            }

            // 2b. Intento nuevo. Importe = el que fijó la base de datos.
            const amountCents = toAmountCents(r.amount_cents);
            const paymentId = r.payment_id;
            const numRef = String(r.num_ref);
            const folio = numRef.padStart(6, "0");

            let qr;
            try {
                qr = await pey.createCodiQr({
                    amountCents,
                    concept: `Venta ${folio}`,
                    expirationSeconds,
                    numRef,
                    metadata: { saleId: id, folio },
                    ...(bankAccountId ? { bankAccountId } : {}),
                });
            } catch (err) {
                // Sin reintentos. Un error que no sea PeyError se trata como incierto.
                const outcome = err instanceof PeyError ? err.outcome : "unknown";
                const code = err instanceof PeyError ? err.code : "PEY_UNEXPECTED";
                logger.error("[payments] pey no devolvió un QR", { outcome, code });

                if (outcome === "not_created" || outcome === "not_sent") {
                    await recordFailure(client, paymentId, "not_created", code);
                    // not_sent = validación local/configuración (defecto nuestro), no del proveedor.
                    throw outcome === "not_sent" ? internalError() : providerRejected();
                }
                await recordFailure(client, paymentId, "unknown", code);
                throw providerUncertain();
            }

            // 3. Guardar el QR. Si falla aquí el QR EXISTE en pey: se marca para conciliación.
            let finished;
            try {
                finished = await client.rpc("finish_payment", {
                    p_payment_id: paymentId,
                    p_codi_qr_id: qr.codiQrId,
                    p_qr_string: qr.qrString,
                    p_qr_image: qr.qrImage,
                });
            } catch {
                finished = { data: null, error: { code: "" } };
            }
            if (finished.error) {
                logger.error("[payments] pey creó el QR pero no se pudo guardar", {
                    code: safeCode(dbCode(finished.error)),
                });
                await recordFailure(client, paymentId, "unknown", "FINISH_PAYMENT_FAILED");
                throw providerUncertain();
            }

            const f = finished.data;
            if (!isPlainObject(f) || f.ok !== true) {
                // QR_ID_CONFLICT: la BD ya dejó el intento marcado para conciliación.
                logger.error("[payments] finish_payment no confirmó el QR", {
                    code: isPlainObject(f) && f.code === "QR_ID_CONFLICT" ? "QR_ID_CONFLICT" : "sin_codigo",
                });
                if (!isPlainObject(f) || f.code !== "QR_ID_CONFLICT") {
                    await recordFailure(client, paymentId, "unknown", "FINISH_PAYMENT_BAD_RESULT");
                }
                throw providerUncertain();
            }

            return {
                created: true,
                body: toResponse({
                    saleId: id,
                    saleStatus: typeof f.sale_status === "string" ? f.sale_status : "pending",
                    reference: r.reference,
                    amountCents,
                    codiQrId: f.codi_qr_id,
                    qrString: f.qr_string,
                    qrImage: f.qr_image,
                    expiresAt: f.expires_at,
                }),
            };
        } catch (err) {
            if (err instanceof AppError) {
                throw err;
            }
            logger.error("[payments] error inesperado en createPayment", {
                name: err && err.name ? String(err.name) : "unknown",
            });
            throw internalError();
        }
    }

    return { createPayment };
}

module.exports = { createPaymentsService, translateDbError };
