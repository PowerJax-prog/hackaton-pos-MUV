"use strict";

// Lectura y validación de variables de entorno del módulo de pagos.
// No lee backend/.env por sí mismo: index.js ya carga dotenv.

const DEFAULTS = {
    PEY_API_BASE_URL: "https://api.pey.mx",
    PEY_TIMEOUT_MS: "10000",
    PAYMENT_EXPIRATION_SECONDS: "360",
};

// Mínimo que acepta pey cuando se envía expiración. Nuestro POS no usa QR sin vencimiento.
const MIN_QR_EXPIRATION_SECONDS = 360;
const DEFAULT_QR_EXPIRATION_SECONDS = 360;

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

// Configuración de ventas. MAX_SALE_TOTAL_CENTS es OBLIGATORIO: la función SQL create_sale
// exige un límite en cada llamada, y el backend nunca debe crear una venta sin límite.
// Provisional para la demo: 100000 (= $1,000 MXN). Verificar contra los límites de pey.
function loadSalesConfig(env = process.env) {
    const raw = env.MAX_SALE_TOTAL_CENTS;
    if (raw === undefined || String(raw).trim() === "") {
        throw new Error("Falta MAX_SALE_TOTAL_CENTS en backend/.env (entero en centavos; demo: 100000)");
    }
    return { maxSaleTotalCents: parseMaxSaleTotalCents(raw) };
}

// Acepta número o cadena de solo dígitos; rechaza decimales, notación científica y valores <= 0.
function parseMaxSaleTotalCents(raw) {
    const text = typeof raw === "number" ? String(raw) : String(raw).trim();
    const value = /^[0-9]{1,16}$/.test(text) ? Number(text) : NaN;
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error("MAX_SALE_TOTAL_CENTS debe ser un entero de centavos > 0");
    }
    return value;
}

// -----------------------------------------------------------------------------
// Autenticación del cajero (Supabase Auth) y seguridad básica
// -----------------------------------------------------------------------------

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "uuid1, uuid2" -> Set en minúsculas. Un valor mal formado es un error de configuración
// (mejor fallar al arrancar que ignorar en silencio a un usuario o aceptar basura).
function parseAllowedUserIds(raw) {
    const ids = new Set();
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return ids;
    }
    for (const part of String(raw).split(",")) {
        const id = part.trim();
        if (id === "") {
            continue;
        }
        if (!UUID_PATTERN.test(id)) {
            throw new Error("POS_ALLOWED_USER_IDS debe ser una lista de UUID separados por comas");
        }
        ids.add(id.toLowerCase());
    }
    return ids;
}

// Número de proxies de confianza delante del backend. Render (infraestructura actual) = 3,
// verificado manualmente; ver docs/auth-setup.md sección 5.
// Política FAIL CLOSED: si RENDER=true (lo define la plataforma) la variable es OBLIGATORIA y
// debe ser válida; si falta o está vacía NO se adivina un valor (un número equivocado vuelve inútiles
// o falsificables los límites por IP) y el arranque se detiene. En local el valor por defecto es 0
// (req.ip es la conexión directa).
function parseTrustProxyHops(raw, env = process.env) {
    if (raw === undefined || String(raw).trim() === "") {
        if (env.RENDER === "true") {
            throw new Error(
                "TRUST_PROXY_HOPS es obligatoria en Render (RENDER=true): definela explicitamente "
                + "(3 para la infraestructura actual; ver docs/auth-setup.md seccion 5)"
            );
        }
        return 0;
    }
    const text = String(raw).trim();
    const hops = /^[0-9]$/.test(text) ? Number(text) : NaN;
    if (!Number.isInteger(hops)) {
        throw new Error("TRUST_PROXY_HOPS debe ser un entero de 0 a 9");
    }
    return hops;
}

// No lanza si faltan SUPABASE_URL / SUPABASE_ANON_KEY / POS_ALLOWED_USER_IDS: devuelve
// configured=false y las rutas protegidas responden 503 (fallan cerradas). Solo lanza si un
// valor presente está mal formado.
function loadAuthConfig(env = process.env) {
    const allowedUserIds = parseAllowedUserIds(env.POS_ALLOWED_USER_IDS);
    const supabaseUrl = env.SUPABASE_URL || "";
    // Clave pública (anon / publishable). NUNCA la service_role.
    const anonKey = env.SUPABASE_ANON_KEY || "";
    return {
        supabaseUrl,
        anonKey,
        allowedUserIds,
        configured: Boolean(supabaseUrl && anonKey && allowedUserIds.size > 0),
        trustProxyHops: parseTrustProxyHops(env.TRUST_PROXY_HOPS, env),
        // Opcionales: si se definen, el webhook rechaza eventos de otra API key / cuenta.
        expectedPeyApiKeyId: env.PEY_API_KEY_ID || null,
    };
}

function parseBoolean(value, defaultValue, name) {
    if (value === undefined || value === "") {
        return defaultValue;
    }
    if (value === "true") return true;
    if (value === "false") return false;
    throw new Error(`${name} debe ser "true" o "false"`);
}

module.exports = {
    loadPaymentConfig,
    loadSalesConfig,
    loadAuthConfig,
    parseAllowedUserIds,
    parseTrustProxyHops,
    parseBoolean,
    parseMaxSaleTotalCents,
    assertSafePeyBaseUrl,
    MIN_QR_EXPIRATION_SECONDS,
    DEFAULT_QR_EXPIRATION_SECONDS,
};
