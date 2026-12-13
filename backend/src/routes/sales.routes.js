"use strict";

// Rutas de ventas (Ulisses). Montadas en index.js bajo /api/sales.
//   POST /api/sales      crea una venta pendiente (RPC create_sale)
//   GET  /api/sales/:id  consulta venta, productos y estado
//   POST /api/sales/:id/payment  genera (o reutiliza) el QR CoDi; solo si se inyecta paymentsService
//
// Express 5 reenvía los rechazos de handlers async al middleware de error (errorHandler de
// src/lib/errors.js, montado en index.js), que produce { error: { code, message } }.
//
// SEGURIDAD PENDIENTE (resolver ANTES de publicar el backend): estas rutas aún no tienen
// autenticación ni límite de solicitudes (RATE_LIMITED). Ver docs/api-contract.md.

const express = require("express");

// limits (opcional): middlewares de límite por ruta { createSale: [], getSale: [], payment: [] }.
function createSalesRouter({ salesService, paymentsService, limits = {} } = {}) {
    if (!salesService || typeof salesService.createSale !== "function" || typeof salesService.getSale !== "function") {
        throw new TypeError("createSalesRouter requiere un salesService con createSale y getSale");
    }

    const router = express.Router();

    router.post("/", ...(limits.createSale || []), async (req, res) => {
        const sale = await salesService.createSale(req.body);
        res.status(201).json(sale);
    });

    router.get("/:id", ...(limits.getSale || []), async (req, res) => {
        const sale = await salesService.getSale(req.params.id);
        // El estado cambia con el sondeo de caja: nunca debe quedar en caché.
        res.set("Cache-Control", "no-store");
        res.json(sale);
    });

    if (paymentsService) {
        if (typeof paymentsService.createPayment !== "function") {
            throw new TypeError("paymentsService debe tener createPayment");
        }
        router.post("/:id/payment", ...(limits.payment || []), async (req, res) => {
            // Sin cuerpo: el importe nunca viene del navegador. Datos del QR: no cachear.
            const { created, body } = await paymentsService.createPayment(req.params.id);
            res.set("Cache-Control", "no-store");
            res.status(created ? 201 : 200).json(body);
        });
    }

    return router;
}

module.exports = { createSalesRouter };
