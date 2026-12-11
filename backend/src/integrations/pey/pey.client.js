"use strict";

// Cliente mínimo de pey para CoDi QR.
// Verificado contra https://docs.pey.mx/openapi.json (POST /codi/qr).
// Autenticación: Authorization: Bearer <API key>. Montos en pesos MXN (número decimal).
// Este cliente NO reintenta: cada llamada crea como mucho un QR.

const { centsToPesos, assertCents } = require("../../lib/money");
const { assertSafePeyBaseUrl, MIN_QR_EXPIRATION_SECONDS } = require("../../config/env");

const CODI_QR_PATH = "/codi/qr";
const CONCEPT_MAX_LENGTH = 40;
const NUM_REF_PATTERN = /^[0-9]{1,7}$/;
const METADATA_MAX_KEYS = 50;
const METADATA_KEY_MAX_LENGTH = 40;
const METADATA_VALUE_MAX_LENGTH = 500;

// Códigos HTTP que, por sí solos, garantizan que pey NO creó el QR.
// Cualquier otro código no listado se trata como resultado incierto.
const NOT_CREATED_STATUSES = new Set([400, 401, 403, 404, 422, 429]);

// outcome indica si se puede actuar sin conciliar:
//  - "not_sent":    no se llamó a pey (validación local o configuración). No se creó nada.
//  - "not_created": pey respondió un código que garantiza que no creó el QR.
//  - "unknown":     el QR pudo crearse. NO generar otro QR; conciliar primero.
// El mensaje es seguro para registrar o mostrar. No incluye cuerpos, claves ni causas internas.
class PeyError extends Error {
    constructor({ outcome, code, message, status = null, peyErrorType = null, requestId = null }) {
        super(message);
        this.name = "PeyError";
        this.outcome = outcome;
        this.code = code;
        this.status = status;
        this.peyErrorType = peyErrorType;
        this.requestId = requestId;
    }
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidInput(message) {
    return new PeyError({ outcome: "not_sent", code: "PEY_INPUT_INVALID", message });
}

function validateMetadata(metadata) {
    if (!isPlainObject(metadata)) {
        throw invalidInput("metadata debe ser un objeto");
    }
    const entries = Object.entries(metadata);
    if (entries.length > METADATA_MAX_KEYS) {
        throw invalidInput(`metadata admite máximo ${METADATA_MAX_KEYS} claves`);
    }
    for (const [key, value] of entries) {
        if (key.length === 0 || key.length > METADATA_KEY_MAX_LENGTH) {
            throw invalidInput(`La clave de metadata excede ${METADATA_KEY_MAX_LENGTH} caracteres`);
        }
        const isScalar =
            value === null ||
            typeof value === "boolean" ||
            typeof value === "string" ||
            (typeof value === "number" && Number.isFinite(value));
        if (!isScalar) {
            throw invalidInput(`El valor de metadata "${key}" debe ser string, número finito, booleano o null`);
        }
        if (typeof value === "string" && value.length > METADATA_VALUE_MAX_LENGTH) {
            throw invalidInput(`El valor de metadata "${key}" excede ${METADATA_VALUE_MAX_LENGTH} caracteres`);
        }
    }
    return metadata;
}

// Valida y normaliza la entrada antes de cualquier llamada de red.
function buildCodiQrBody(input) {
    if (!isPlainObject(input)) {
        throw invalidInput("La entrada de createCodiQr debe ser un objeto");
    }

    const { amountCents, concept, expirationSeconds, numRef, metadata, bankAccountId } = input;

    try {
        assertCents(amountCents);
    } catch (err) {
        throw invalidInput(err.message);
    }
    if (amountCents === 0) {
        throw invalidInput("amountCents debe ser mayor que 0");
    }

    if (typeof concept !== "string" || concept.trim().length === 0) {
        throw invalidInput("concept es obligatorio");
    }
    if (concept.length > CONCEPT_MAX_LENGTH) {
        throw invalidInput(`concept admite máximo ${CONCEPT_MAX_LENGTH} caracteres`);
    }

    // Sin valor por defecto y sin 0: nuestro POS siempre crea QR con vencimiento.
    if (!Number.isInteger(expirationSeconds) || expirationSeconds < MIN_QR_EXPIRATION_SECONDS) {
        throw invalidInput(`expirationSeconds debe ser un entero >= ${MIN_QR_EXPIRATION_SECONDS}`);
    }

    if (numRef !== undefined && (typeof numRef !== "string" || !NUM_REF_PATTERN.test(numRef))) {
        throw invalidInput("numRef debe ser una cadena de 1 a 7 dígitos");
    }

    const body = {
        amount: centsToPesos(amountCents),
        concept,
        expiration: expirationSeconds,
        generateImage: true,
    };
    if (numRef !== undefined) {
        body.numRef = numRef;
    }
    if (metadata !== undefined) {
        body.metadata = validateMetadata(metadata);
    }
    if (bankAccountId !== undefined && bankAccountId !== null) {
        if (typeof bankAccountId !== "string" || bankAccountId.length === 0) {
            throw invalidInput("bankAccountId debe ser una cadena no vacía");
        }
        body.bankAccountId = bankAccountId;
    }
    return body;
}

// Lee y parsea el cuerpo. Nunca lanza: devuelve readable=false si la lectura falla.
async function readBody(response) {
    let text;
    try {
        text = await response.text();
    } catch {
        return { readable: false, payload: null };
    }
    if (!text) {
        return { readable: true, payload: null };
    }
    try {
        return { readable: true, payload: JSON.parse(text) };
    } catch {
        return { readable: true, payload: null };
    }
}

function providerDetails(payload) {
    const peyError = isPlainObject(payload) && isPlainObject(payload.error) ? payload.error : {};
    return {
        peyErrorType: typeof peyError.type === "string" ? peyError.type : null,
        requestId: typeof peyError.requestId === "string" ? peyError.requestId : null,
    };
}

function classifyHttpFailure(status, payload) {
    const details = providerDetails(payload);

    if (status === 401 || status === 403) {
        return new PeyError({
            ...details,
            status,
            outcome: "not_created",
            code: "PEY_AUTH_FAILED",
            message: "pey rechazó la autenticación; revisar CODI_API_KEY",
        });
    }
    if (status === 429) {
        return new PeyError({
            ...details,
            status,
            outcome: "not_created",
            code: "PEY_RATE_LIMITED",
            message: "pey limitó las solicitudes; intentar más tarde",
        });
    }
    if (NOT_CREATED_STATUSES.has(status)) {
        return new PeyError({
            ...details,
            status,
            outcome: "not_created",
            code: "PEY_REJECTED",
            message: `pey rechazó la solicitud (${status}); no se creó QR`,
        });
    }
    if (status >= 500) {
        return new PeyError({
            ...details,
            status,
            outcome: "unknown",
            code: "PEY_UNAVAILABLE",
            message: `pey respondió ${status}; el resultado es incierto`,
        });
    }
    // 1xx, 3xx, 408, 409 y otros 4xx no garantizan que pey no haya procesado la solicitud.
    return new PeyError({
        ...details,
        status,
        outcome: "unknown",
        code: "PEY_UNCERTAIN_RESPONSE",
        message: `pey respondió ${status}; el resultado es incierto`,
    });
}

function parseCreatedQr(payload) {
    if (!isPlainObject(payload) || typeof payload.id !== "string" || payload.id.length === 0) {
        throw new PeyError({
            outcome: "unknown",
            code: "PEY_BAD_RESPONSE",
            message: "La respuesta de pey no incluye id; el QR pudo crearse",
        });
    }
    if (typeof payload.qrString !== "string" || payload.qrString.length === 0) {
        throw new PeyError({
            outcome: "unknown",
            code: "PEY_BAD_RESPONSE",
            message: "La respuesta de pey no incluye qrString; el QR pudo crearse",
        });
    }
    return {
        codiQrId: payload.id,
        qrString: payload.qrString,
        qrImage: typeof payload.qrImage === "string" ? payload.qrImage : null,
    };
}

function createPeyClient({
    apiKey,
    baseUrl = "https://api.pey.mx",
    timeoutMs = 10000,
    allowInsecureLoopback = false,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (typeof apiKey !== "string" || apiKey.length === 0) {
        throw new PeyError({
            outcome: "not_sent",
            code: "PEY_NOT_CONFIGURED",
            message: "Falta CODI_API_KEY",
        });
    }

    let safeBaseUrl;
    try {
        safeBaseUrl = assertSafePeyBaseUrl(baseUrl, { allowInsecureLoopback });
    } catch (err) {
        throw new PeyError({ outcome: "not_sent", code: "PEY_CONFIG_INVALID", message: err.message });
    }

    if (typeof fetchImpl !== "function") {
        throw new TypeError("fetchImpl debe ser una función fetch");
    }

    const url = `${safeBaseUrl}${CODI_QR_PATH}`;

    async function createCodiQr(input) {
        const body = buildCodiQrBody(input);

        let response;
        try {
            response = await fetchImpl(url, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
                body: JSON.stringify(body),
                // Una redirección reenviaría la clave y el cobro a otro destino: se trata como error.
                redirect: "error",
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (err) {
            const timedOut = err && (err.name === "TimeoutError" || err.name === "AbortError");
            throw new PeyError({
                outcome: "unknown",
                code: timedOut ? "PEY_TIMEOUT" : "PEY_UNREACHABLE",
                message: timedOut
                    ? "pey no respondió a tiempo; el resultado es incierto"
                    : "No se pudo completar la conexión con pey; el resultado es incierto",
            });
        }

        const { readable, payload } = await readBody(response);

        if (!response.ok) {
            throw classifyHttpFailure(response.status, payload);
        }
        if (!readable) {
            throw new PeyError({
                outcome: "unknown",
                code: "PEY_BAD_RESPONSE",
                message: "No se pudo leer la respuesta de pey; el QR pudo crearse",
            });
        }
        return parseCreatedQr(payload);
    }

    return { createCodiQr };
}

module.exports = {
    createPeyClient,
    buildCodiQrBody,
    PeyError,
};
