"use strict";

// GET /api/payment-alerts  (autenticado; ver app.js). Solo lectura.
// Query opcional: limit (1-100, 50 por defecto), since (ISO 8601 con zona; usar Z o %2B).

const express = require("express");

function createPaymentAlertsRouter({ paymentAlertsService } = {}) {
    if (!paymentAlertsService || typeof paymentAlertsService.listAlerts !== "function") {
        throw new TypeError("createPaymentAlertsRouter requiere un paymentAlertsService con listAlerts");
    }
    const router = express.Router();
    router.get("/", async (req, res) => {
        const result = await paymentAlertsService.listAlerts(req.query);
        res.set("Cache-Control", "no-store");
        res.json(result);
    });
    return router;
}

module.exports = { createPaymentAlertsRouter };
