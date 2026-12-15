"use strict";

// Ensamblado de la aplicación Express (sin escuchar puertos; así se prueba completa).
//
// Orden (importa):
//   1. Webhook de pey: ANTES de express.json() (necesita el cuerpo sin procesar). Su
//      autenticación es la firma Standard Webhooks, NO la sesión del cajero.
//   2. CORS (responde preflight OPTIONS antes de exigir sesión).
//   3. Autenticación + límites de /api/auth, /api/products, /api/sales y /api/payment-alerts, ANTES de express.json():
//      una solicitud sin sesión no obliga al servidor a procesar su cuerpo.
//   4. express.json() y rutas. /api/health es público.

const express = require("express");
const cors = require("cors");
const { notFoundHandler, errorHandler } = require("./lib/errors");
const { createRateLimiter, byIp, byUser, byUserAndSale } = require("./middleware/rateLimit");
const { createSalesRouter } = require("./routes/sales.routes");
const { createPaymentAlertsRouter } = require("./routes/paymentAlerts.routes");

const MINUTE = 60 * 1000;

// Límites por defecto (ventana de 1 minuto). El de pagos es el más estricto: cada QR es un cobro.
const DEFAULT_LIMITS = {
    ipPerMinute: 600,        // antes de autenticar: acota llamadas a Supabase Auth y abuso anónimo
    userPerMinute: 300,      // por cajero (el sondeo de caja usa ~20/min)
    createSalePerMinute: 30, // ventas nuevas por cajero
    paymentPerMinute: 6,     // solicitudes de QR por cajero
    paymentPerSalePerMinute: 3, // solicitudes de QR por cajero y venta
    alertsPerMinute: 30,     // consultas de alertas de pago por cajero
    webhookIpPerMinute: 600, // el webhook es servidor a servidor; cota amplia contra inundación
};

function createApp({
    authConfig,
    requireAuth,
    productsRouter,
    salesService,
    paymentsService,
    paymentAlertsService,
    webhooksRouter,
    frontendUrl = "http://localhost:5173",
    limits = {},
    now,
} = {}) {
    const cfg = { ...DEFAULT_LIMITS, ...limits };
    const make = (name, windowMs, max, key) => createRateLimiter({ name, windowMs, max, key, now });

    const ipLimiter = make("ip", MINUTE, cfg.ipPerMinute, byIp);
    const userLimiter = make("user", MINUTE, cfg.userPerMinute, byUser);
    const createSaleLimiter = make("create-sale", MINUTE, cfg.createSalePerMinute, byUser);
    const paymentUserLimiter = make("payment-user", MINUTE, cfg.paymentPerMinute, byUser);
    const paymentSaleLimiter = make("payment-sale", MINUTE, cfg.paymentPerSalePerMinute, byUserAndSale);
    const alertsLimiter = make("payment-alerts", MINUTE, cfg.alertsPerMinute, byUser);
    const webhookLimiter = make("webhook-ip", MINUTE, cfg.webhookIpPerMinute, byIp);

    const app = express();
    app.disable("x-powered-by");
    // Cuántos proxies hay delante (Render = 3, local = 0; ver TRUST_PROXY_HOPS). Imprescindible para que req.ip (y los límites
    // por IP) sea el cliente real y no la IP del proxy ni un valor falsificado en X-Forwarded-For.
    app.set("trust proxy", authConfig.trustProxyHops);

    app.use("/api/webhooks", webhookLimiter, webhooksRouter);

    app.use(cors({ origin: frontendUrl }));

    app.use(["/api/auth", "/api/products", "/api/sales", "/api/payment-alerts"], ipLimiter, requireAuth, userLimiter);

    app.use(express.json());

    app.get("/api/health", (req, res) => {
        res.json({ status: "ok", message: "API Hackaton POS funcionando" });
    });

    // Comprobar la sesión (frontend y Postman). No devuelve la IP: req.ip solo se usa internamente en los límites.
    app.get("/api/auth/me", (req, res) => {
        res.set("Cache-Control", "no-store");
        res.json({ user: { id: req.user.id } });
    });

    app.use("/api/products", productsRouter);
    app.use("/api/sales", createSalesRouter({
        salesService,
        paymentsService,
        limits: {
            createSale: [createSaleLimiter],
            payment: [paymentUserLimiter, paymentSaleLimiter],
        },
    }));

    if (paymentAlertsService) {
        app.use("/api/payment-alerts", alertsLimiter, createPaymentAlertsRouter({ paymentAlertsService }));
    }

    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
}

module.exports = { createApp, DEFAULT_LIMITS };
