"use strict";

// Mantenimiento de intentos de pago estancados.
// Llama periódicamente a mark_stale_creating_payments: SOLO marca para conciliación
// (needs_reconciliation) los intentos "creating" con más de 2 minutos. NUNCA cambia su estado
// ni libera el cobro: un intento incierto sigue bloqueando nuevos QR (PX006) hasta que se
// resuelva con evidencia verificable (resolve_uncertain_payment). Es idempotente y seguro con
// varias instancias. Los errores se registran solo con su código.

const DEFAULT_INTERVAL_MS = 60000;
const DEFAULT_OLDER_THAN = "2 minutes";

function createPaymentMaintenance({
    getClient,
    intervalMs = DEFAULT_INTERVAL_MS,
    olderThan = DEFAULT_OLDER_THAN,
    logger = console,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
} = {}) {
    if (typeof getClient !== "function") {
        throw new TypeError("createPaymentMaintenance requiere getClient");
    }
    let timer = null;
    let running = false;

    async function runOnce() {
        if (running) {
            return { skipped: true };
        }
        running = true;
        try {
            const { data, error } = await getClient().rpc("mark_stale_creating_payments", { p_older_than: olderThan });
            if (error) {
                const code = typeof error.code === "string" && /^(PX[0-9]{3}|PGRST[0-9]{3}|[0-9A-Z]{5})$/.test(error.code)
                    ? error.code : "sin_codigo";
                logger.error("[maintenance] mark_stale_creating_payments falló", { code });
                return { ok: false };
            }
            const marked = Number.isInteger(data) ? data : 0;
            if (marked > 0) {
                logger.warn("[maintenance] intentos de pago marcados para conciliación", { marked });
            }
            return { ok: true, marked };
        } catch {
            logger.error("[maintenance] mark_stale_creating_payments falló", { code: "EXCEPTION" });
            return { ok: false };
        } finally {
            running = false;
        }
    }

    function start() {
        if (timer) {
            return;
        }
        timer = setIntervalFn(() => { runOnce(); }, intervalMs);
        if (timer && typeof timer.unref === "function") {
            timer.unref(); // no mantiene vivo el proceso
        }
        runOnce(); // también tras un reinicio
    }

    function stop() {
        if (timer) {
            clearIntervalFn(timer);
            timer = null;
        }
    }

    return { start, stop, runOnce };
}

module.exports = { createPaymentMaintenance };
