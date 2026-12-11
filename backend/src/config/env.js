"use strict";

// Lectura y validación de variables de entorno del módulo de pagos.
// No lee backend/.env por sí mismo: index.js ya carga dotenv.

const DEFAULTS = {
    PEY_API_BASE_URL: "https://api.pey.mx",
    PEY_TIMEOUT_MS: "10000",
    PAYMENT_EXPIRATION_SECONDS: "900",
};

// Mínimo que acepta pey cuando se envía expiración. Nuestro POS no usa QR sin vencimiento.
const MIN_QR_EXPIRATION_SECONDS = 360;
const DEFAULT_QR_EXPIRATION_SECONDS = 900;

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Acepta https. Acepta http solo en loopback y solo con allowInsecureLoopback = true.
// Rechaza credenciales, query y fragmento en la URL base.
function assertSafePeyBaseUrl(rawUrl, { allowInsecureLoopback = false } = {}) {
    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error("La URL base de pey no es válida");
    }
    if (url.username || url.password) {
        throw new Error("La URL base de pey no debe incluir credenciales");
    }
    if (url.search || url.hash) {
        throw new Error("La URL base de pey no debe incluir query ni fragmento");
    }

    const isLoopback = LOOPBACK_HOSTNAMES.has(url.hostname);
    const httpsAllowed = url.protocol === "https:";
    const loopbackHttpAllowed = url.protocol === "http:" && isLoopback && allowInsecureLoopback === true;

    if (!httpsAllowed && !loopbackHttpAllowed) {
        throw new Error(
            "La URL base de pey debe usar https (http solo en loopback con PEY_ALLOW_INSECURE_LOOPBACK=true)"
        );
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

function parseBooleanFlag(value, name) {
    if (value === undefined || value === "" || value === "false") {
        return false;
    }
    if (value === "true") {
        return true;
    }
    throw new Error(`${name} debe ser "true" o "false"`);
}

function loadPaymentConfig(env = process.env) {
    const get = (name) => {
        const value = env[name];
        return value === undefined || value === "" ? DEFAULTS[name] : value;
    };

    const allowInsecureLoopback = parseBooleanFlag(env.PEY_ALLOW_INSECURE_LOOPBACK, "PEY_ALLOW_INSECURE_LOOPBACK");

    const expirationSeconds = Number(get("PAYMENT_EXPIRATION_SECONDS"));
    if (!Number.isInteger(expirationSeconds) || expirationSeconds < MIN_QR_EXPIRATION_SECONDS) {
        throw new Error(`PAYMENT_EXPIRATION_SECONDS debe ser un entero >= ${MIN_QR_EXPIRATION_SECONDS}`);
    }

    const timeoutMs = Number(get("PEY_TIMEOUT_MS"));
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
        throw new Error("PEY_TIMEOUT_MS debe ser un entero positivo");
    }

    const maxSaleTotalCents = env.MAX_SALE_TOTAL_CENTS ? Number(env.MAX_SALE_TOTAL_CENTS) : null;
    if (maxSaleTotalCents !== null && (!Number.isSafeInteger(maxSaleTotalCents) || maxSaleTotalCents <= 0)) {
        throw new Error("MAX_SALE_TOTAL_CENTS debe ser un entero de centavos > 0");
    }

    return {
        // La clave nunca se imprime ni se incluye en mensajes de error.
        peyApiKey: env.CODI_API_KEY || "",
        peyBaseUrl: assertSafePeyBaseUrl(get("PEY_API_BASE_URL"), { allowInsecureLoopback }),
        peyAllowInsecureLoopback: allowInsecureLoopback,
        peyTimeoutMs: timeoutMs,
        peyWebhookSecret: env.PEY_WEBHOOK_SECRET || "",
        peyBankAccountId: env.PEY_BANK_ACCOUNT_ID || null,
        paymentExpirationSeconds: expirationSeconds,
        maxSaleTotalCents,
    };
}

module.exports = {
    loadPaymentConfig,
    assertSafePeyBaseUrl,
    MIN_QR_EXPIRATION_SECONDS,
    DEFAULT_QR_EXPIRATION_SECONDS,
};
