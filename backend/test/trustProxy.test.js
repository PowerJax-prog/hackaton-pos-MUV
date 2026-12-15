"use strict";

// Cadena de proxies de Render verificada manualmente: TRUST_PROXY_HOPS=3 devuelve la IP pública
// real. Aquí se simula esa cadena (el socket de la prueba hace de último salto) y se comprueba
// qué ocurre con encabezados falsificados y con rutas MÁS CORTAS (red privada de Render).
//
// Modelo de Express con N saltos: se confía en el socket y en las N-1 últimas entradas de
// X-Forwarded-For; req.ip es la siguiente hacia la izquierda (o la más a la izquierda si hay menos).

const test = require("node:test");
const { after } = test;
const assert = require("node:assert/strict");
const express = require("express");
const { createApp } = require("../src/app");

const CLIENT = "203.0.113.5";
const EDGE = "172.68.0.1";   // salto intermedio (p. ej. borde)
const INNER = "10.0.0.2";    // salto interno
const FULL_CHAIN = `${CLIENT}, ${EDGE}, ${INNER}`; // socket = tercer salto

const GOOD = "tok-cashier";

async function start({ hops, limits } = {}) {
    const authConfig = { trustProxyHops: hops, allowedUserIds: new Set(), configured: true };
    const app = createApp({
        authConfig,
        limits,
        requireAuth: (req, res, next) => {
            if (req.headers.authorization !== `Bearer ${GOOD}`) {
                return res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
            }
            req.user = { id: "11111111-1111-4111-8111-111111111111" };
            next();
        },
        // Sonda solo de pruebas: /api/auth/me ya no devuelve la IP, pero req.ip debe seguir verificándose.
        productsRouter: express.Router().get("/_ip", (req, res) => res.json({ ip: req.ip })),
        salesService: { createSale: async () => ({}), getSale: async () => ({}) },
        paymentsService: { createPayment: async () => ({}) },
        webhooksRouter: express.Router(),
    });
    const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    const url = `http://127.0.0.1:${server.address().port}`;
    return {
        ip: async (headers = {}) => (await (await fetch(url + "/api/products/_ip", {
            headers: { Authorization: `Bearer ${GOOD}`, ...headers },
        })).json()).ip,
        me: (headers = {}) => fetch(url + "/api/auth/me", { headers: { Authorization: `Bearer ${GOOD}`, ...headers } }),
        hit: (headers = {}) => fetch(url + "/api/auth/me", { headers: { Authorization: "Bearer mala", ...headers } }),
        close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
    };
}

async function withServer(opts, fn) {
    const h = await start(opts);
    try { await fn(h); } finally { await h.close(); }
}

test("3 saltos: la cadena completa devuelve la IP pública del cliente", () =>
    withServer({ hops: 3 }, async (h) => {
        assert.equal(await h.ip({ "X-Forwarded-For": FULL_CHAIN }), CLIENT);
    }));

test("3 saltos: valores falsificados (uno o varios) al inicio de X-Forwarded-For no cambian req.ip", () =>
    withServer({ hops: 3 }, async (h) => {
        assert.equal(await h.ip({ "X-Forwarded-For": `6.6.6.6, ${FULL_CHAIN}` }), CLIENT);
        assert.equal(await h.ip({ "X-Forwarded-For": `6.6.6.6, 7.7.7.7, 8.8.8.8, ${FULL_CHAIN}` }), CLIENT);
    }));

test("3 saltos: CF-Connecting-IP, True-Client-IP y X-Real-IP se ignoran por completo", () =>
    withServer({ hops: 3 }, async (h) => {
        const ip = await h.ip({
            "X-Forwarded-For": FULL_CHAIN,
            "CF-Connecting-IP": "7.7.7.7", "True-Client-IP": "5.5.5.5", "X-Real-IP": "8.8.8.8",
        });
        assert.equal(ip, CLIENT);
    }));

test("3 saltos: el límite por IP no se evade rotando valores falsificados (ruta pública)", () =>
    withServer({ hops: 3, limits: { ipPerMinute: 2 } }, async (h) => {
        const hit = (spoof) => h.hit({ "X-Forwarded-For": `${spoof}, ${FULL_CHAIN}` });
        assert.equal((await hit("1.1.1.1")).status, 401);
        assert.equal((await hit("2.2.2.2")).status, 401);
        assert.equal((await hit("3.3.3.3")).status, 429); // sigue contando contra CLIENT
    }));

test("3 saltos: dos clientes distintos tienen contadores distintos (no comparten la IP del proxy)", () =>
    withServer({ hops: 3, limits: { ipPerMinute: 1 } }, async (h) => {
        const chain = (c) => `${c}, ${EDGE}, ${INNER}`;
        assert.equal((await h.hit({ "X-Forwarded-For": chain("203.0.113.5") })).status, 401);
        assert.equal((await h.hit({ "X-Forwarded-For": chain("203.0.113.6") })).status, 401);
        assert.equal((await h.hit({ "X-Forwarded-For": chain("203.0.113.5") })).status, 429);
    }));

// --- Rutas con MENOS intermediarios (p. ej. red privada de Render): riesgo conocido ----------

test("3 saltos, ruta sin encabezado: req.ip es la IP del socket, no falsificable", () =>
    withServer({ hops: 3 }, async (h) => {
        assert.equal(await h.ip(), "127.0.0.1");
    }));

test("3 saltos, ruta más corta: un llamador directo CON 3 valores controla req.ip (RIESGO DOCUMENTADO)", () =>
    withServer({ hops: 3 }, async (h) => {
        // Si un cliente alcanza el backend sin pasar por los 2 proxies exteriores, su encabezado
        // entero es suyo. Esto documenta el riesgo; ver docs/auth-setup.md sección 5.
        assert.equal(await h.ip({ "X-Forwarded-For": "6.6.6.6, 7.7.7.7, 8.8.8.8" }), "6.6.6.6");
    }));

test("3 saltos, ruta más corta: rotar el valor evade el límite por IP (RIESGO DOCUMENTADO)", () =>
    withServer({ hops: 3, limits: { ipPerMinute: 1 } }, async (h) => {
        const hit = (s) => h.hit({ "X-Forwarded-For": `${s}, 9.9.9.9, 9.9.9.8` });
        assert.equal((await hit("1.1.1.1")).status, 401);
        assert.equal((await hit("2.2.2.2")).status, 401); // sin 429: el límite por IP no aplica
    }));

test("3 saltos, ruta más corta: los límites por cajero NO dependen de la IP y siguen vigentes", () =>
    withServer({ hops: 3, limits: { userPerMinute: 2 } }, async (h) => {
        const me = (s) => h.me({ "X-Forwarded-For": `${s}, 9.9.9.9, 9.9.9.8` });
        assert.equal((await me("1.1.1.1")).status, 200);
        assert.equal((await me("2.2.2.2")).status, 200);
        assert.equal((await me("3.3.3.3")).status, 429); // otra IP falsa, mismo cajero: se limita
    }));

test("con 1 salto la cadena de 3 devolvería un salto interno, no el cliente (por qué 1 no sirve en Render)", () =>
    withServer({ hops: 1 }, async (h) => {
        assert.equal(await h.ip({ "X-Forwarded-For": FULL_CHAIN }), INNER);
    }));

// --- Política fail closed de la configuración (config/env.js) --------------------------------

const { parseTrustProxyHops, loadAuthConfig } = require("../src/config/env");

test("local (sin RENDER): vacío o ausente => 0 por defecto", () => {
    assert.equal(parseTrustProxyHops(undefined, {}), 0);
    assert.equal(parseTrustProxyHops("", {}), 0);
    assert.equal(parseTrustProxyHops("  ", { RENDER: "false" }), 0);
    assert.equal(loadAuthConfig({}).trustProxyHops, 0);
});

test("Render (RENDER=true): ausente, vacía o solo espacios => error claro, no se adivina un valor", () => {
    for (const raw of [undefined, "", "   "]) {
        assert.throws(() => parseTrustProxyHops(raw, { RENDER: "true" }), /TRUST_PROXY_HOPS es obligatoria en Render/);
    }
    assert.throws(() => loadAuthConfig({ RENDER: "true" }), /TRUST_PROXY_HOPS es obligatoria/);
    assert.throws(() => loadAuthConfig({ RENDER: "true", TRUST_PROXY_HOPS: "" }), /TRUST_PROXY_HOPS es obligatoria/);
});

test("Render: valor inválido => error (incluye true, negativos, decimales, texto y más de 9)", () => {
    for (const bad of ["true", "false", "-1", "1.5", "abc", "10", "1,2", "0x3", "3 3", "loopback", "10.0.0.0/8"]) {
        assert.throws(() => parseTrustProxyHops(bad, { RENDER: "true" }), /TRUST_PROXY_HOPS debe ser un entero de 0 a 9/, bad);
        assert.throws(() => parseTrustProxyHops(bad, {}), /TRUST_PROXY_HOPS debe ser un entero de 0 a 9/, bad);
    }
});

test("Render: TRUST_PROXY_HOPS=3 (configuración documentada) se acepta; el valor explícito manda", () => {
    assert.equal(parseTrustProxyHops("3", { RENDER: "true" }), 3);
    assert.equal(loadAuthConfig({ RENDER: "true", TRUST_PROXY_HOPS: " 3 " }).trustProxyHops, 3);
    assert.equal(parseTrustProxyHops("0", { RENDER: "true" }), 0); // explícito (index.js lo advierte)
});

test("el arranque (index.js) se detiene con código 1 en Render sin TRUST_PROXY_HOPS", () => {
    const { spawnSync } = require("node:child_process");
    const path = require("node:path");
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, RENDER: "true", MAX_SALE_TOTAL_CENTS: "100000" };
    // cwd temporal vacío: dotenv busca ./.env en el cwd, así que NO carga el .env real del backend.
    const emptyDir = require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "pos-trust-"));
    const run = (extra) => spawnSync(process.execPath, [path.join(__dirname, "..", "index.js")], {
        env: { ...env, ...extra, PORT: "0" }, encoding: "utf8", timeout: 15000, cwd: emptyDir,
    });
    after(() => require("node:fs").rmSync(emptyDir, { recursive: true, force: true }));
    for (const extra of [{}, { TRUST_PROXY_HOPS: "" }, { TRUST_PROXY_HOPS: "true" }]) {
        const r = run(extra);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /Configuración inválida: TRUST_PROXY_HOPS/);
    }
});
