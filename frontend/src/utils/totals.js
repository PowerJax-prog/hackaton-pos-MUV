// Comparación del ticket local con la venta que calculó el backend (precios vigentes en la BD).
// El servidor manda: el QR no se genera hasta que el cajero revise un importe distinto.

export const cartTotal = (items) => items.reduce((acc, it) => acc + it.priceCents * it.quantity, 0)

/**
 * @returns {{ status: 'match' } | { status: 'repriced', items, localCents, serverCents } | { status: 'mismatch', localCents, serverCents }}
 *  - match: mismos importes, se puede generar el QR.
 *  - repriced: el servidor usó otros precios; `items` trae el ticket con los precios del servidor (coincide con su total).
 *  - mismatch: no se pudo explicar la diferencia (producto ausente, etc.); hay que rehacer la venta.
 */
export function reconcileTotals(items, sale) {
  const localCents = cartTotal(items)
  const serverCents = sale.totalCents
  if (localCents === serverCents) return { status: 'match' }
  const prices = new Map(sale.items.map((it) => [it.productId, it.unitPriceCents]))
  const updated = items.map((it) => (prices.has(it.id) ? { ...it, priceCents: prices.get(it.id) } : it))
  if (cartTotal(updated) === serverCents) return { status: 'repriced', items: updated, localCents, serverCents }
  return { status: 'mismatch', localCents, serverCents }
}
