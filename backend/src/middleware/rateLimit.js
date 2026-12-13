"use strict";

// Límite de solicitudes en memoria, ventana fija. Suficiente para UNA instancia (Render, MVP).
// Con varias instancias cada una cuenta por separado; migrar a un almacén compartido si se escala.
//
// key(req): función que devuelve la clave (IP, usuario, usuario+venta...). Si devuelve falsy
// no se limita esa solicitud. Las IP solo son fiables con "trust proxy" bien configurado.

const MAX_TRACKED_KEYS = 10000;

function createRateLimiter({ name, windowMs, max, key, now = Date.now }) {
    if (!name || !Number.isInteger(windowMs) || windowMs <= 0 || !Number.isInteger(max) || max <= 0
        || typeof key !== "function") {
        throw new TypeError("createRateLimiter requiere name, windowMs, max y key");
    }
    const hits = new Map();

    function prune(current) {
        for (const [k, entry] of hits) {
            if (current - entry.start >= windowMs) {
                hits.delete(k);
            }
        }
    }

    function limiter(req, res, next) {
        const k = key(req);
        if (!k) {
            return next();
        }
        const current = now();
        if (hits.size >= MAX_TRACKED_KEYS) {
            prune(current);
        }
        const entry = hits.get(k);
        if (!entry || current - entry.start >= windowMs) {
            hits.set(k, { start: current, count: 1 });
            return next();
        }
        entry.count += 1;
        if (entry.count > max) {
            const retryAfter = Math.max(1, Math.ceil((entry.start + windowMs - current) / 1000));
            res.set("Retry-After", String(retryAfter));
            return res.status(429).json({
                error: { code: "RATE_LIMITED", message: "Demasiadas solicitudes. Espera un momento e intenta de nuevo." },
            });
        }
        return next();
    }
    limiter.reset = () => hits.clear();
    limiter.limiterName = name;
    return limiter;
}

const byIp = (req) => `ip:${req.ip}`;
const byUser = (req) => (req.user ? `user:${req.user.id}` : null);
const byUserAndSale = (req) => (req.user ? `user:${req.user.id}:sale:${String(req.params.id).toLowerCase()}` : null);

module.exports = { createRateLimiter, byIp, byUser, byUserAndSale };
