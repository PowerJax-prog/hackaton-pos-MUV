// Almacenamiento POR CAJERO (clave con el id de usuario de Supabase): un cajero nunca recupera el
// carrito, el QR ni los avisos de otro. El cierre de sesión VOLUNTARIO borra todo; un 401 (sesión vencida)
// conserva los datos para recuperar una venta pendiente al volver a entrar.
import { sanitizeWatched } from './watchedSales.js'

const PREFIX = 'pos.'
const CHECKOUT = 'checkout.v2'
const WATCH = 'watch.v1'
const SEEN = 'alerts-seen.v1'
const PAID_OFFSCREEN = 'paid-offscreen.v1'

const keyOf = (name, userId) => `${PREFIX}${name}.${userId}`

function read(store, name, userId, fallback) {
  if (!userId) return fallback
  try {
    const raw = store.getItem(keyOf(name, userId))
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function write(store, name, userId, value) {
  if (!userId) return
  try {
    store.setItem(keyOf(name, userId), JSON.stringify(value))
  } catch {
    // Almacenamiento lleno o bloqueado (modo privado): la caja sigue funcionando sin respaldo.
  }
}

const session = () => (typeof window !== 'undefined' ? window.sessionStorage : null)
const local = () => (typeof window !== 'undefined' ? window.localStorage : null)

/* Carrito y venta pendiente (pestaña actual). */
export const loadCheckoutData = (userId) => (session() ? read(session(), CHECKOUT, userId, null) : null)
export const saveCheckoutData = (userId, data) => session() && write(session(), CHECKOUT, userId, data)

/* Ventas con QR emitido que se siguen consultando (sobreviven a cerrar la pestaña). */
export const loadWatched = (userId) => (local() ? sanitizeWatched(read(local(), WATCH, userId, [])) : [])
export const saveWatched = (userId, list) => local() && write(local(), WATCH, userId, list)

/* Pagos detectados fuera de la pantalla de cobro, pendientes de revisar. */
export const loadPaidOffscreen = (userId) => (local() ? read(local(), PAID_OFFSCREEN, userId, []) : [])
export const savePaidOffscreen = (userId, list) => local() && write(local(), PAID_OFFSCREEN, userId, list)

/* Alertas marcadas como "vistas" en este dispositivo (no resuelve nada en el servidor). */
export const loadSeenAlerts = (userId) => new Set(local() ? read(local(), SEEN, userId, []) : [])
export const saveSeenAlerts = (userId, set) => local() && write(local(), SEEN, userId, [...set].slice(-500))

/** Cierre de sesión voluntario: borra todo lo del cajero. */
export function clearUserData(userId) {
  if (!userId) return
  for (const [store, names] of [
    [session(), [CHECKOUT]],
    [local(), [WATCH, SEEN, PAID_OFFSCREEN]],
  ]) {
    if (!store) continue
    for (const n of names) {
      try {
        store.removeItem(keyOf(n, userId))
      } catch {
        // sin acceso: nada que borrar
      }
    }
  }
  try {
    session()?.removeItem('pos.checkout.v1') // respaldo antiguo sin cajero
  } catch {
    // ignorar
  }
}

/* ---------- Carrito y venta pendiente: lectura validada ---------- */

/** { items, customerName, orderNumber, pending } o null si no hay respaldo válido de ESTE cajero. */
export function loadCheckout(userId) {
  const data = loadCheckoutData(userId)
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
}

export const saveCheckout = (userId, state) => saveCheckoutData(userId, state)
