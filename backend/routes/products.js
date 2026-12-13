const express = require("express");
const { getSupabase } = require("../supabase");

const router = express.Router();
const PUBLIC_FIELDS = "id, barcode, name, price_cents";
const MAX_PRICE_CENTS = 100_000_000;

// --- Límite simple para escrituras (en memoria). Tras el proxy de Render requiere app.set("trust proxy", 1).
const WRITE_LIMIT = 60;
const WINDOW_MS = 60_000;
const hits = new Map();
function limitWrites(req, res, next) {
  const now = Date.now();
  const key = req.ip;
  const entry = hits.get(key);
  if (!entry || now - entry.start > WINDOW_MS) {
    hits.set(key, { start: now, count: 1 });
    return next();
  }
  if (++entry.count > WRITE_LIMIT) {
    return res.status(429).json({ error: "Demasiadas operaciones, intenta en un minuto" });
  }
  next();
}

// --- Validación
function parseBarcode(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= 64 ? s : null;
}

function parseProduct(body, { partial = false } = {}) {
  const out = {};
  const b = body || {};
  if (!partial || b.barcode !== undefined) {
    const barcode = parseBarcode(b.barcode);
    if (!barcode) return { error: "barcode requerido (1 a 64 caracteres)" };
    out.barcode = barcode;
  }
  if (!partial || b.name !== undefined) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 120) return { error: "name requerido (1 a 120 caracteres)" };
    out.name = name;
  }
  if (!partial || b.price_cents !== undefined) {
    if (!Number.isInteger(b.price_cents) || b.price_cents < 1 || b.price_cents > MAX_PRICE_CENTS) {
      return { error: "price_cents debe ser un entero positivo (centavos)" };
    }
    out.price_cents = b.price_cents;
  }
  if (partial && Object.keys(out).length === 0) return { error: "Nada que actualizar" };
  return { data: out };
}

// No se devuelve error.message de Supabase/PostgreSQL al cliente (puede revelar tablas o
// restricciones); solo se registra el código.
const fail = (res, error) => {
  console.error("[products] error de base de datos", { code: error && error.code });
  return res.status(500).json({ error: "Error de base de datos" });
};

// GET /api/products/barcode/:barcode
router.get("/barcode/:barcode", async (req, res) => {
  const barcode = parseBarcode(req.params.barcode);
  if (!barcode) return res.status(400).json({ error: "barcode inválido" });
  const { data, error } = await getSupabase()
    .from("products").select(PUBLIC_FIELDS)
    .eq("barcode", barcode).eq("active", true).maybeSingle();
  if (error) return fail(res, error);
  if (!data) return res.status(404).json({ error: "Producto no encontrado" });
  res.json(data);
});

// POST /api/products  { barcode, name, price_cents }
router.post("/", limitWrites, async (req, res) => {
  const { data: d, error: msg } = parseProduct(req.body);
  if (msg) return res.status(400).json({ error: msg });
  const db = getSupabase();

  const ins = await db.from("products").insert(d).select(PUBLIC_FIELDS).single();
  if (!ins.error) return res.status(201).json(ins.data);
  if (ins.error.code !== "23505") return fail(res, ins.error);

  // Código ya existente: si estaba desactivado, se reactiva con los datos nuevos.
  const prev = await db.from("products").select("id, active").eq("barcode", d.barcode).maybeSingle();
  if (prev.error) return fail(res, prev.error);
  if (prev.data && !prev.data.active) {
    const upd = await db.from("products").update({ ...d, active: true })
      .eq("id", prev.data.id).select(PUBLIC_FIELDS).single();
    if (upd.error) return fail(res, upd.error);
    return res.status(201).json(upd.data);
  }
  res.status(409).json({ error: "Ya existe un producto con ese código de barras" });
});

// PUT /api/products/:id  { barcode?, name?, price_cents? }
router.put("/:id", limitWrites, async (req, res) => {
  const { data: d, error: msg } = parseProduct(req.body, { partial: true });
  if (msg) return res.status(400).json({ error: msg });
  const { data, error } = await getSupabase()
    .from("products").update(d).eq("id", req.params.id).eq("active", true)
    .select(PUBLIC_FIELDS).maybeSingle();
  if (error) {
    return error.code === "23505"
      ? res.status(409).json({ error: "Ya existe un producto con ese código de barras" })
      : error.code === "22P02"
        ? res.status(400).json({ error: "id inválido" })
        : fail(res, error);
  }
  if (!data) return res.status(404).json({ error: "Producto no encontrado" });
  res.json(data);
});

// DELETE /api/products/:id  → desactiva (no borra; las ventas conservan su historial)
router.delete("/:id", limitWrites, async (req, res) => {
  const { data, error } = await getSupabase()
    .from("products").update({ active: false }).eq("id", req.params.id).eq("active", true)
    .select("id").maybeSingle();
  if (error) {
    return error.code === "22P02" ? res.status(400).json({ error: "id inválido" }) : fail(res, error);
  }
  if (!data) return res.status(404).json({ error: "Producto no encontrado" });
  res.json({ ok: true });
});

// Express 5 reenvía rechazos async aquí
router.use((err, _req, res, _next) => {
  console.error("[products] error no controlado", { name: err && err.name });
  res.status(500).json({ error: "Error interno" });
});

module.exports = router;
