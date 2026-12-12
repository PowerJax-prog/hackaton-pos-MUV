// node --test test/products.test.js   (usa un Supabase falso en memoria; NO prueba la BD real)
const test = require("node:test");
const assert = require("node:assert");
const express = require("express");

class Q {
  constructor(rows, counter) { this.rows = rows; this.c = counter; this.f = []; this.op = "select"; this.mode = null; }
  select() { return this; }
  insert(v) { this.op = "insert"; this.v = v; return this; }
  update(v) { this.op = "update"; this.v = v; return this; }
  eq(c, v) { this.f.push([c, v]); return this; }
  maybeSingle() { this.mode = "maybe"; return this; }
  single() { this.mode = "single"; return this; }
  then(ok, ko) { return Promise.resolve(this.run()).then(ok, ko); }
  run() {
    const match = this.rows.filter((r) => this.f.every(([c, v]) => r[c] === v));
    if (this.op === "insert") {
      if (this.rows.some((r) => r.barcode === this.v.barcode)) return { data: null, error: { code: "23505", message: "dup" } };
      const row = { id: String(++this.c.n), active: true, ...this.v };
      this.rows.push(row);
      return { data: row, error: null };
    }
    if (this.op === "update") {
      if (!match.length) return { data: null, error: null };
      Object.assign(match[0], this.v);
      return { data: match[0], error: null };
    }
    return { data: match[0] ?? null, error: null };
  }
}
const rows = [], counter = { n: 0 };
const fake = { from: () => new Q(rows, counter) };
const path = require.resolve("../supabase");
require.cache[path] = { id: path, filename: path, loaded: true, exports: { getSupabase: () => fake } };

let server, base;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/products", require("../routes/products"));
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}/api/products`;
});
test.after(() => server.close());

const call = (p, method = "GET", body) =>
  fetch(base + p, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, body: await r.json() }));

test("flujo completo", async () => {
  assert.equal((await call("/barcode/7501055300075")).status, 404);

  const c = await call("/", "POST", { barcode: " 7501055300075 ", name: "Refresco 600ml", price_cents: 1800 });
  assert.equal(c.status, 201);
  assert.equal(c.body.barcode, "7501055300075");

  assert.equal((await call("/", "POST", { barcode: "7501055300075", name: "X", price_cents: 100 })).status, 409);
  assert.equal((await call("/barcode/7501055300075")).body.price_cents, 1800);

  assert.equal((await call(`/${c.body.id}`, "PUT", { price_cents: 2000 })).body.price_cents, 2000);

  assert.equal((await call(`/${c.body.id}`, "DELETE")).status, 200);
  assert.equal((await call("/barcode/7501055300075")).status, 404);
  assert.equal((await call(`/${c.body.id}`, "DELETE")).status, 404);

  const r = await call("/", "POST", { barcode: "7501055300075", name: "Refresco nuevo", price_cents: 2200 });
  assert.equal(r.status, 201); // reactivado
  assert.equal(r.body.name, "Refresco nuevo");
});

test("validación", async () => {
  for (const body of [
    {}, { barcode: "1", name: "a", price_cents: 12.5 }, { barcode: "1", name: "a", price_cents: 0 },
    { barcode: "1", name: " ", price_cents: 10 }, { barcode: 123, name: "a", price_cents: 10 },
    { barcode: "1", name: "a", price_cents: "10" },
  ]) assert.equal((await call("/", "POST", body)).status, 400, JSON.stringify(body));
  assert.equal((await call("/1", "PUT", {})).status, 400);
});
