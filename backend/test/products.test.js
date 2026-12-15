// node --test test/products.test.js   (usa un Supabase falso en memoria; NO prueba la BD real)
const test = require("node:test");
const assert = require("node:assert");
const express = require("express");

class Q {
  constructor(rows, counter) { this.rows = rows; this.c = counter; this.f = []; this.op = "select"; this.mode = null; }
  select(cols, opts) { this.cols = cols; this.count = opts && opts.count; return this; }
  or(expr) { this.orExpr = expr; return this; }
  order(col, { ascending = true } = {}) { (this.ord ||= []).push([col, ascending]); return this; }
  range(a, b) { this.rng = [a, b]; return this; }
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
    if (this.rng) { // listado paginado
      let list = match;
      if (this.orExpr) {
        // "name.ilike.*t*,barcode.ilike.*t*" → coincidencia parcial sin distinguir mayúsculas
        const t = this.orExpr.match(/name\.ilike\.\*(.*?)\*,/)[1].toLowerCase();
        this.lastOr = this.orExpr;
        list = list.filter((r) => r.name.toLowerCase().includes(t) || r.barcode.toLowerCase().includes(t));
      }
      for (const [col, asc] of [...(this.ord || [])].reverse()) {
        list = [...list].sort((x, y) => (x[col] < y[col] ? -1 : x[col] > y[col] ? 1 : 0) * (asc ? 1 : -1));
      }
      lastOrExpr = this.orExpr;
      return { data: list.slice(this.rng[0], this.rng[1] + 1).map((r) => Object.fromEntries(this.cols.split(",").map((c) => [c.trim(), r[c.trim()]]))), error: null, count: this.count ? list.length : null };
    }
    return { data: match[0] ?? null, error: null };
  }
}
let lastOrExpr;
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

test("GET /api/products: listado paginado, búsqueda, estado y validación", async () => {
  rows.length = 0;
  const add = (barcode, name, price_cents, active = true) => rows.push({ id: `L${rows.length}`, barcode, name, price_cents, active, secret: "no" });
  add("111", "Zucaritas", 5000);
  add("222", "Agua 1L", 1200);
  add("333", "Agua mineral", 1500);
  add("444", "Galletas", 900, false);
  for (let i = 0; i < 30; i++) add(`9${String(i).padStart(3, "0")}`, `Item ${String(i).padStart(2, "0")}`, 100 + i);

  // Por defecto: solo activos, ordenados por nombre, con los campos del contrato y sin extras.
  const first = await call("/?limit=3");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.products.map((p) => p.name), ["Agua 1L", "Agua mineral", "Item 00"]);
  assert.deepEqual(Object.keys(first.body.products[0]).sort(), ["active", "barcode", "id", "name", "price_cents"]);
  assert.equal(first.body.total, 33); // 34 filas, 1 inactiva
  assert.equal(first.body.limit, 3);
  assert.equal(first.body.offset, 0);

  // Paginación: la segunda página no repite la primera y la última queda corta.
  const second = await call("/?limit=3&offset=3");
  assert.equal(second.body.products.length, 3);
  assert.ok(second.body.products.every((p) => !first.body.products.some((f) => f.id === p.id)));
  assert.equal((await call("/?limit=10&offset=30")).body.products.length, 3);
  assert.equal((await call("/?limit=10&offset=90")).body.products.length, 0);

  // Búsqueda por nombre (sin distinguir mayúsculas) y por código.
  const byName = await call("/?q=AGUA");
  assert.deepEqual(byName.body.products.map((p) => p.barcode).sort(), ["222", "333"]);
  assert.equal(byName.body.total, 2);
  assert.deepEqual((await call("/?q=111")).body.products.map((p) => p.name), ["Zucaritas"]);

  // Estado: inactivos y todos.
  assert.deepEqual((await call("/?status=inactive")).body.products.map((p) => p.name), ["Galletas"]);
  assert.equal((await call("/?status=all")).body.total, 34);

  // La búsqueda por código existente sigue funcionando.
  assert.equal((await call("/barcode/111")).body.name, "Zucaritas");

  // Los caracteres de sintaxis del filtro no llegan a PostgREST.
  await call("/?q=" + encodeURIComponent("a),barcode.eq.1,(b"));
  assert.ok(!/[(),]/.test(lastOrExpr.replace(/,barcode\.ilike\./, "").replace(/^name\.ilike\./, "")));

  // Parámetros inválidos → 400.
  for (const bad of ["limit=0", "limit=101", "limit=abc", "limit=-1", "offset=-1", "offset=x", "status=todo", "q=" + "a".repeat(65)]) {
    assert.equal((await call("/?" + bad)).status, 400, bad);
  }
});
