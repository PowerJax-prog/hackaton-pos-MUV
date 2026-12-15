"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { centsToPesos, pesosToCents, assertCents } = require("../src/lib/money");

test("centavos a pesos con dos decimales exactos", () => {
    assert.equal(centsToPesos(0), 0);
    assert.equal(centsToPesos(5), 0.05);
    assert.equal(centsToPesos(15000), 150);
    assert.equal(centsToPesos(1999), 19.99);
    assert.equal(centsToPesos(10001), 100.01);
});

test("centsToPesos rechaza valores que no son enteros de centavos", () => {
    assert.throws(() => centsToPesos(10.5), TypeError);
    assert.throws(() => centsToPesos(-1), TypeError);
    assert.throws(() => centsToPesos("100"), TypeError);
});

test("pesos a centavos desde número o cadena", () => {
    assert.equal(pesosToCents(150), 15000);
    assert.equal(pesosToCents(19.99), 1999);
    assert.equal(pesosToCents("150.50"), 15050);
    assert.equal(pesosToCents("150"), 15000);
    assert.equal(pesosToCents("0.01"), 1);
});

test("pesosToCents rechaza más de dos decimales en vez de redondear", () => {
    assert.throws(() => pesosToCents(19.999), TypeError);
    assert.throws(() => pesosToCents("19.999"), TypeError);
});

test("pesosToCents rechaza formatos inválidos", () => {
    for (const value of ["", "abc", "-5", "1,000.00", "1e3", NaN, Infinity, null, undefined]) {
        assert.throws(() => pesosToCents(value), TypeError, String(value));
    }
});

test("assertCents acepta enteros seguros >= 0", () => {
    assert.equal(assertCents(0), 0);
    assert.equal(assertCents(15000), 15000);
    assert.throws(() => assertCents(1.5), TypeError);
});
