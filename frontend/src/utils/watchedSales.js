// Seguimiento recuperable de ventas con QR emitido. Cerrar el modal o cancelar en caja NO invalida el QR
// (no existe endpoint de cancelación): hasta que venza, el cliente aún puede pagarlo, y el contrato permite
// expired → paid (pago tardío). Estas ventas se consultan con GET /api/sales/:id hasta que se resuelven.
// Puro: el almacenamiento vive en userStorage.js.

/** Margen tras expiresAt para pagos tardíos (el banco/pey puede notificar con retraso). */
export const LATE_WINDOW_MS = 15 * 60 * 1000
export const MAX_WATCHED = 10

/** Agrega (o actualiza) una venta a vigilar. `sale.expiresAt` es la del backend. */
export function addWatched(list, sale, now = Date.now()) {
  if (!sale?.id) return list
  const expires = Date.parse(sale.expiresAt)
  const until = (Number.isNaN(expires) ? now : expires) + LATE_WINDOW_MS
  const entry = { id: sale.id, folio: sale.folio ?? null, totalCents: sale.totalCents ?? null, until }
  const rest = list.filter((w) => w.id !== sale.id)
  return [entry, ...rest].slice(0, MAX_WATCHED)
}

export const removeWatched = (list, id) => list.filter((w) => w.id !== id)

/** Quita las entradas cuya ventana terminó. */
export const pruneWatched = (list, now = Date.now()) => list.filter((w) => w.until > now)

export function sanitizeWatched(raw, now = Date.now()) {
  if (!Array.isArray(raw)) return []
  return pruneWatched(
    raw.filter((w) => w && typeof w.id === 'string' && Number.isFinite(w.until)).slice(0, MAX_WATCHED),
    now,
  )
}

/**
 * Qué hacer con una venta vigilada según su estado actual en el servidor:
 *  'paid' → avisar y dejar de vigilar · 'done' → ya no hay nada que esperar · 'keep' → seguir consultando.
 */
export function classifyWatched(sale, entry, now = Date.now()) {
  if (sale?.status === 'paid') return 'paid'
  if (now >= entry.until) return 'done'
  return 'keep'
}
