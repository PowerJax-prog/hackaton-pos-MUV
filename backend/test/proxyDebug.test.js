"use strict";

// Diagnóstico temporal PROXY_DEBUG: solo logs, solo tras autenticar, sin filtrar nada.

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createProxyDebug } = require("../src/middleware/proxyDebug");
const { createApp } = require("../src/app");
const { loadAuthConfig } = require("../src/config/env");

const CASHIER = "11111111-1111-4111-8111-111111111111";

async function appWith({ proxyDebug, hops = 1, authOk = true }) {
    const lines = [];
    const logger = { log: (...a) => lines.push(a.join(" ")), error() {}, warn() {} };
    const authConfig = { trustProxyHops: hops, allowedUserIds: new Set([CASHIER]), configured: true };
    const app = createApp({
        authConfig,
        proxyDebug,
        logger,
        requireAuth: (req, res, next) => {
            if (!authOk) return res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
            req.user = { id: CASHIER };
            next();
        },
        productsRouter: express.Router(),
        salesService: { createSale: async () => ({}), getSale: async () => ({}) },
        paymentsService: { createPayment: async () => ({}) },
        webhooksRouter: express.Router(),
    });
    const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    return { lines, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) };
}

test("apagado por defecto: no registra nada", async () => {
    const h = await appWith({ proxyDebug: false });
    await fetch(h.url + "/api/auth/me", { headers: { "X-Forwarded-For": "1.2.3.4" } });
    assert.equal(h.lines.length, 0);
    await h.close();
});

test("PROXY_DEBUG: registra solo los campos pedidos, sin tokens ni otros encabezados", async () => {
    const h = await appWith({ proxyDebug: true, hops: 1 });
    const res = await fetch(h.url + "/api/auth/me", {
        headers: {
            "X-Forwarded-For": "6.6.6.6, 9.9.9.9",
            "CF-Connecting-IP": "7.7.7.7",
            "X-Real-IP": "8.8.8.8",
            "True-Client-IP": "5.5.5.5",
            Authorization: "Bearer SECRET-TOKEN",
            Cookie: "sid=SECRET-COOKIE",
            "X-Otro": "SECRET-OTRO",
        },
    });
    assert.equal(res.status, 200);
    assert.equal(h.lines.length, 1);
    const line = h.lines[0];
    assert.ok(!/SECRET/.test(line), "no debe filtrar tokens, cookies ni otros encabezados");
    const data = JSON.parse(line.replace("[proxy-debug] ", ""));
    assert.deepEqual(Object.keys(data).sort(), [
        "cf-connecting-ip", "req.ip", "req.ips", "req.socket.remoteAddress",
        "trust proxy", "true-client-ip", "x-forwarded-for", "x-real-ip",
    ].sort());
    assert.equal(data["x-forwarded-for"], "6.6.6.6, 9.9.9.9");
    assert.equal(data["cf-connecting-ip"], "7.7.7.7");
    assert.equal(data["x-real-ip"], "8.8.8.8");
    assert.equal(data["true-client-ip"], "5.5.5.5");
    assert.equal(data["trust proxy"], "1");
    assert.equal(data["req.ip"], "9.9.9.9"); // con 1 salto, la última entrada de XFF
    assert.deepEqual(data["req.ips"], ["9.9.9.9"]);
    assert.equal(data["req.socket.remoteAddress"], "127.0.0.1");
    await h.close();
});

test("la respuesta HTTP no incluye la cadena de proxies ni cambia de forma", async () => {
    const h = await appWith({ proxyDebug: true });
    const res = await fetch(h.url + "/api/auth/me", { headers: { "X-Forwarded-For": "6.6.6.6, 9.9.9.9" } });
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ["ip", "user"]);
    assert.ok(!JSON.stringify(body).includes("6.6.6.6"));
    await h.close();
});

test("sin autenticación no se registra nada", async () => {
    const h = await appWith({ proxyDebug: true, authOk: false });
    const res = await fetch(h.url + "/api/auth/me", { headers: { "X-Forwarded-For": "6.6.6.6" } });
    assert.equal(res.status, 401);
    assert.equal(h.lines.length, 0);
    await h.close();
});

test("un encabezado con caracteres de control no puede inyectar líneas en el log", () => {
    const lines = [];
    const mw = createProxyDebug({ app: { get: () => 1 }, logger: { log: (m) => lines.push(m) } });
    mw({ ip: "1.1.1.1", ips: [], socket: { remoteAddress: "10.0.0.1" }, headers: { "x-real-ip": "a\nFALSO\r" + "x".repeat(900) } }, {}, () => {});
    assert.equal(lines.length, 1);
    assert.ok(!/[\r\n]/.test(lines[0]));
    assert.ok(lines[0].length < 1500);
});

test("PROXY_DEBUG se lee como booleano estricto y está apagado por defecto", () => {
    assert.equal(loadAuthConfig({}).proxyDebug, false);
    assert.equal(loadAuthConfig({ PROXY_DEBUG: "true" }).proxyDebug, true);
    assert.throws(() => loadAuthConfig({ PROXY_DEBUG: "si" }), /PROXY_DEBUG/);
});
