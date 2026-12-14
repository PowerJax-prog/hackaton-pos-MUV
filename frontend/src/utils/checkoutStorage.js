// Respaldo del carrito y de la venta pendiente en sessionStorage (sobrevive a F5 / recarga en la misma pestaña).
// No guarda el token ni datos sensibles: solo productos, nombre opcional del cliente y la venta/QR vigentes.
const KEY = 'pos.checkout.v1'

/** Devuelve { items, customerName, orderNumber, pending } o null si no hay respaldo válido. */
export function loadCheckout() {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.items)) return null
    const items = data.items.filter(
      (it) => it?.id && Number.isInteger(it.priceCents) && Number.isInteger(it.quantity) && it.quantity >= 1 && it.quantity <= 99,
    )
    return {
      items,
      customerName: typeof data.customerName === 'string' ? data.customerName : '',
      orderNumber: Number.isInteger(data.orderNumber) && data.orderNumber > 0 ? data.orderNumber : 1,
      pending: data.pending?.sale?.id ? { sale: data.pending.sale, payment: data.pending.payment ?? null } : null,
    }
  } catch {
    return null
  }
}

export function saveCheckout(state) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // Almacenamiento lleno o bloqueado (modo privado): la caja sigue funcionando sin respaldo.
  }
}
