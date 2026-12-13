"use strict";

// DIAGNÓSTICO TEMPORAL de la IP del cliente detrás de proxies (Render). Solo se activa con
// PROXY_DEBUG=true y solo se monta en GET /api/auth/me, DESPUÉS de autenticar al cajero.
//
// Escribe UNA línea en los logs del servidor con exactamente estos campos y nada más (ni
// tokens, ni cookies, ni otros encabezados). NO modifica la respuesta HTTP. Los encabezados
// los controla el cliente: se recortan y se limpian de caracteres de control antes de
// registrarlos (evita inyectar líneas falsas en el log). Quitar este módulo al terminar.

const MAX_LEN = 500;

function clean(value) {
    if (value === undefined) {
        return null;
    }
    const text = Array.isArray(value) ? value.join(", ") : String(value);
    // eslint-disable-next-line no-control-regex
    return text.replace(/[\u0000-\u001f\u007f]/g, "?").slice(0, MAX_LEN);
}

function createProxyDebug({ app, logger = console } = {}) {
    return function proxyDebug(req, res, next) {
        try {
            const h = req.headers;
            logger.log("[proxy-debug] " + JSON.stringify({
                "req.ip": clean(req.ip),
                "req.ips": (req.ips || []).map(clean),
                "req.socket.remoteAddress": clean(req.socket && req.socket.remoteAddress),
                "x-forwarded-for": clean(h["x-forwarded-for"]),
                "cf-connecting-ip": clean(h["cf-connecting-ip"]),
                "x-real-ip": clean(h["x-real-ip"]),
                "true-client-ip": clean(h["true-client-ip"]),
                "trust proxy": clean(app.get("trust proxy")),
            }));
        } catch {
            // El diagnóstico jamás debe romper la solicitud.
        }
        next();
    };
}

module.exports = { createProxyDebug };
