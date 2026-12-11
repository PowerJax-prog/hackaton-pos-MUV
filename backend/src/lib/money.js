"use strict";

// Dinero interno: enteros en centavos (MXN). Nunca se suman floats.
// pey recibe montos en pesos como número decimal (ej. 150.00).

const PESO_PATTERN = /^\d+(\.\d{1,2})?$/;

function isCents(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function assertCents(value, name = "amountCents") {
    if (!isCents(value)) {
        throw new TypeError(`${name} debe ser un entero de centavos >= 0`);
    }
    return value;
}

// 15000 -> 150 (número con hasta dos decimales, sin errores de punto flotante)
function centsToPesos(cents) {
    assertCents(cents);
    const pesos = Math.floor(cents / 100);
    const remainder = cents % 100;
    return Number(`${pesos}.${String(remainder).padStart(2, "0")}`);
}

// 150 o "150.50" -> 15050. Rechaza más de dos decimales en lugar de redondear.
function pesosToCents(pesos) {
    let text;
    if (typeof pesos === "number") {
        if (!Number.isFinite(pesos) || pesos < 0) {
            throw new TypeError("El monto debe ser un número >= 0");
        }
        const scaled = pesos * 100;
        if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
            throw new TypeError("El monto no puede tener más de dos decimales");
        }
        text = pesos.toFixed(2);
    } else if (typeof pesos === "string") {
        text = pesos;
    } else {
        throw new TypeError("El monto debe ser número o cadena");
    }

    if (!PESO_PATTERN.test(text)) {
        throw new TypeError("Formato de monto inválido");
    }
    const [whole, fraction = ""] = text.split(".");
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(cents)) {
        throw new RangeError("Monto fuera de rango");
    }
    return cents;
}

module.exports = {
    isCents,
    assertCents,
    centsToPesos,
    pesosToCents,
};
