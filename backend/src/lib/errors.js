"use strict";

// Errores de API con formato único: { error: { code, message, details? } }.

class AppError extends Error {
    constructor(status, code, message, details) {
        super(message);
        this.name = "AppError";
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

const errors = {
    validation: (message, details) => new AppError(400, "VALIDATION_ERROR", message, details),
    notFound: (code, message) => new AppError(404, code, message),
    conflict: (code, message) => new AppError(409, code, message),
    providerError: (message) => new AppError(502, "PAYMENT_PROVIDER_ERROR", message),
    providerUnavailable: (message) =>
        new AppError(503, "PAYMENT_PROVIDER_UNAVAILABLE", message),
};

function notFoundHandler(req, res) {
    res.status(404).json({
        error: { code: "NOT_FOUND", message: "Ruta no encontrada." },
    });
}

// Middleware de error de Express (cuatro argumentos). No se monta todavía en index.js.
function errorHandler(err, req, res, next) {
    if (res.headersSent) {
        return next(err);
    }

    if (err instanceof AppError) {
        const body = { code: err.code, message: err.message };
        if (err.details !== undefined) {
            body.details = err.details;
        }
        return res.status(err.status).json({ error: body });
    }

    // Errores de body-parser (JSON mal formado, cuerpo demasiado grande, etc.).
    if (err && err.type === "entity.parse.failed") {
        return res.status(400).json({
            error: { code: "INVALID_JSON", message: "El cuerpo de la petición no es JSON válido." },
        });
    }
    if (err && typeof err.status === "number" && err.status >= 400 && err.status < 500) {
        return res.status(err.status).json({
            error: { code: "BAD_REQUEST", message: "Petición inválida." },
        });
    }

    // Error inesperado: no exponer detalles al cliente ni mensajes internos en logs.
    // Solo se registra el tipo para diagnóstico; el mensaje puede contener datos sensibles.
    console.error("Error no controlado", { name: err && err.name ? String(err.name) : "unknown" });
    return res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "Error interno del servidor." },
    });
}

module.exports = {
    AppError,
    errors,
    notFoundHandler,
    errorHandler,
};
