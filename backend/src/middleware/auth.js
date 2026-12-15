"use strict";

// Autenticación del cajero con Supabase Auth (JWT en Authorization: Bearer).
//
//   401 UNAUTHENTICATED  token ausente, mal formado, inválido, vencido o revocado
//   403 FORBIDDEN        token válido pero el usuario NO está en POS_ALLOWED_USER_IDS
//   503 AUTH_NOT_CONFIGURED  falta configuración -> las rutas protegidas se BLOQUEAN
//   503 AUTH_UNAVAILABLE     Supabase Auth no respondió (no se concede acceso)
//
// El token lo valida el servidor de Supabase Auth con el SDK oficial (auth.getUser). Se usa un
// cliente SEPARADO con la clave pública (anon): nunca el cliente privilegiado (service_role)
// ni se le asigna la sesión del cajero. Registrarse en Supabase NO da acceso: solo los UUID de
// la lista blanca pasan. Los tokens y los mensajes de Supabase nunca se registran.

const { createClient } = require("@supabase/supabase-js");
const { AppError } = require("../lib/errors");

const BEARER_PATTERN = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/;
const MAX_TOKEN_LENGTH = 4096;

function unauthenticated(res) {
    res.set("WWW-Authenticate", 'Bearer realm="pos"');
    return new AppError(401, "UNAUTHENTICATED", "Inicia sesión para continuar.");
}

// Cliente exclusivo para validar tokens. Sin sesión persistente ni renovación automática.
function createAuthClient({ supabaseUrl, anonKey }) {
    return createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
}

// authConfig: resultado de loadAuthConfig (configured exige URL, clave pública y lista no vacía).
// getAuthClient: () => cliente con auth.getUser (inyectable en pruebas).
function createAuthMiddleware({ authConfig, getAuthClient, logger = console } = {}) {
    if (!authConfig || !(authConfig.allowedUserIds instanceof Set)) {
        throw new TypeError("createAuthMiddleware requiere authConfig con allowedUserIds (Set)");
    }
    let client;
    const resolveClient = getAuthClient || (() => {
        client = client || createAuthClient(authConfig);
        return client;
    });

    return async function requireAuth(req, res, next) {
        // Falla cerrada: sin configuración completa nadie entra (ni con un token válido).
        if (!authConfig.configured) {
            logger.error("[auth] autenticación sin configurar: rutas protegidas bloqueadas");
            throw new AppError(503, "AUTH_NOT_CONFIGURED", "La autenticación no está configurada.");
        }

        const header = req.headers.authorization;
        const match = typeof header === "string" && header.length <= MAX_TOKEN_LENGTH + 7
            ? BEARER_PATTERN.exec(header)
            : null;
        if (!match) {
            throw unauthenticated(res);
        }

        let result;
        try {
            result = await resolveClient().auth.getUser(match[1]);
        } catch {
            logger.error("[auth] fallo al validar el token", { code: "EXCEPTION" });
            throw new AppError(503, "AUTH_UNAVAILABLE", "No se pudo validar la sesión. Intenta de nuevo.");
        }

        const { data, error } = result || {};
        if (error) {
            // 4xx de Supabase Auth = token inválido/vencido. Sin status o 5xx = indisponible.
            const status = Number.isInteger(error.status) ? error.status : 0;
            if (status >= 400 && status < 500) {
                throw unauthenticated(res);
            }
            logger.error("[auth] Supabase Auth no disponible", { code: status || "SIN_ESTADO" });
            throw new AppError(503, "AUTH_UNAVAILABLE", "No se pudo validar la sesión. Intenta de nuevo.");
        }

        const user = data && data.user;
        if (!user || typeof user.id !== "string") {
            throw unauthenticated(res);
        }
        // Las sesiones anónimas de Supabase también reciben un JWT válido: nunca son cajeros.
        if (user.is_anonymous === true || !authConfig.allowedUserIds.has(user.id.toLowerCase())) {
            throw new AppError(403, "FORBIDDEN", "Tu usuario no tiene acceso a este punto de venta.");
        }

        req.user = { id: user.id.toLowerCase() };
        next();
    };
}

module.exports = { createAuthMiddleware, createAuthClient };
