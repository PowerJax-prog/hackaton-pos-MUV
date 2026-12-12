const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'

async function request(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(body.error || `Error ${res.status}`)
    err.status = res.status
    throw err
  }
  return body
}

/** Devuelve el producto o null si el código no está registrado. */
export async function getProductByBarcode(barcode) {
  try {
    return await request(`/products/barcode/${encodeURIComponent(barcode)}`)
  } catch (err) {
    if (err.status === 404) return null
    throw err
  }
}

/** product: { barcode, name, price_cents } */
export const createProduct = (product) =>
  request('/products', { method: 'POST', body: JSON.stringify(product) })

export const updateProduct = (id, changes) =>
  request(`/products/${id}`, { method: 'PUT', body: JSON.stringify(changes) })

export const deactivateProduct = (id) => request(`/products/${id}`, { method: 'DELETE' })

/** "18.50" -> 1850. Devuelve null si el formato no es válido. */
export function pesosToCents(text) {
  const t = String(text).trim()
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  const cents = Math.round(Number(t) * 100)
  return cents > 0 ? cents : null
}

export const formatPrice = (cents) =>
  (cents / 100).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
