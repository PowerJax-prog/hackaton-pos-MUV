// Cliente HTTP del POS según docs/api-contract.md (v0.2).
// VITE_API_URL ya incluye "/api"; las rutas NO lo repiten.
// Solo variables públicas: nunca colocar claves de pey/Supabase en el frontend.
// Dinero: la API y todo el estado del frontend usan enteros en centavos; se convierte a pesos solo al mostrar.
const BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api').replace(/\/+$/, '')

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, details = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/** Mensajes para la caja por código de error del contrato (§1). */
const CODE_MESSAGES = {
  VALIDATION_ERROR: 'Los datos de la venta no son válidos.',
  INVALID_JSON: 'La solicitud no es válida.',
  NOT_FOUND: 'Ruta no encontrada en el servidor.',
  PRODUCT_NOT_FOUND: 'Producto no registrado.',
  SALE_NOT_FOUND: 'No se encontró la venta.',
  SALE_NOT_PENDING: 'Esta venta ya fue pagada.',
  SALE_EXPIRED: 'El cobro venció. Genera un cobro nuevo.',
  PAYMENT_IN_PROGRESS: 'El QR se está generando. Espera unos segundos y vuelve a intentar.',
  PAYMENT_PENDING_RECONCILIATION:
    'El banco no confirmó si se generó el QR. Espera unos segundos; no se creará un cobro duplicado.',
  BAD_REQUEST: 'La solicitud es demasiado grande.',
  RATE_LIMITED: 'Demasiadas solicitudes. Intenta de nuevo en unos segundos.',
  INTERNAL_ERROR: 'Error del servidor. Intenta de nuevo.',
  PAYMENT_PROVIDER_ERROR: 'El proveedor de pagos rechazó el cobro. Puedes intentarlo de nuevo.',
  PAYMENT_PROVIDER_UNAVAILABLE:
    'No se pudo confirmar si se generó el QR. Espera unos segundos antes de reintentar; no se creará un cobro duplicado.',
}

async function request(path, { method = 'GET', signal } = {}, body) {
  let res
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      signal,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError('No se pudo conectar con el servidor. Revisa tu conexión.')
  }

  const text = await res.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }

  if (!res.ok) {
    // Contrato: { error: { code, message, details? } }. Se tolera { error: "mensaje" } mientras se alinean los servicios.
    const err = data?.error
    const code = typeof err === 'object' && err ? err.code ?? null : null
    const serverMsg = typeof err === 'object' && err ? err.message : typeof err === 'string' ? err : null
    const fallback = CODE_MESSAGES[code] ?? (res.status >= 500 ? CODE_MESSAGES.INTERNAL_ERROR : `Error ${res.status}`)
    throw new ApiError(serverMsg || fallback, { status: res.status, code, details: err?.details ?? null })
  }
  return data
}

/* ---------- Conversión de dinero ---------- */

/** Valida un entero de centavos; lanza si la respuesta no lo cumple (nunca se asume 0). */
function cents(value, field) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0) throw new ApiError(`Respuesta inválida del servidor: ${field}.`)
  return n
}

/* ---------- Normalizadores (respuesta del contrato → estado del frontend) ---------- */

/** §2.1 → { id, barcode, name, priceCents } */
export function normalizeProduct(raw) {
  if (!raw?.id) throw new ApiError('Respuesta inválida del servidor: producto sin id.')
  return {
    id: raw.id,
    barcode: String(raw.barcode ?? ''),
    name: raw.name ?? 'Producto sin nombre',
    // TODO(Martín): el backend actual devuelve price_cents; el contrato fija priceCents.
    priceCents: cents(raw.priceCents ?? raw.price_cents, 'priceCents'),
  }
}

/** Cantidad por línea: entero de 1 a 99 (contrato §2.3). */
function quantityOf(value) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 99) throw new ApiError('Respuesta inválida del servidor: quantity.')
  return n
}

function normalizeSaleItem(raw) {
  const quantity = quantityOf(raw.quantity)
  const unitPriceCents = cents(raw.unitPriceCents, 'unitPriceCents')
  return {
    productId: raw.productId,
    name: raw.name ?? 'Producto',
    quantity,
    unitPriceCents,
    subtotalCents: raw.subtotalCents != null ? cents(raw.subtotalCents, 'subtotalCents') : unitPriceCents * quantity,
  }
}

/** §2.3 / §2.5 → venta. No contiene datos del cliente (la API nunca los devuelve). */
export function normalizeSale(raw) {
  if (!raw?.id) throw new ApiError('Respuesta inválida del servidor: venta sin id.')
  return {
    id: raw.id,
    folio: raw.folio ?? null,
    status: raw.status ?? 'pending', // pending | paid | expired
    paymentStatus: raw.paymentStatus ?? 'none', // none | pending_confirmation | active | expired | paid
    totalCents: cents(raw.totalCents, 'totalCents'),
    currency: raw.currency ?? 'MXN',
    items: Array.isArray(raw.items) ? raw.items.map(normalizeSaleItem) : [],
    createdAt: raw.createdAt ?? null,
    paidAt: raw.paidAt ?? null,
    expiresAt: raw.expiresAt ?? null,
  }
}

/**
 * qrImage → src de <img>. Acepta data URI, base64 sin prefijo (PNG de pey) o URL http(s).
 * Si no es válido devuelve null y el modal dibuja el QR desde qrString en el cliente.
 */
export function toImageSrc(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const s = value.trim()
  if (s.startsWith('data:image/')) return s
  if (/^https?:\/\/\S+$/i.test(s)) return s
  // Base64 sin prefijo data:
  if (/^[A-Za-z0-9+/=\s]{100,}$/.test(s)) return `data:image/png;base64,${s.replace(/\s/g, '')}`
  return null
}

/** §2.4 → { saleId, saleStatus, reference, amountCents, qrSrc, qrString, expiresAt } */
export function normalizePayment(raw) {
  const p = raw?.payment
  if (!p) throw new ApiError('Respuesta inválida del servidor: cobro sin datos de pago.')
  return {
    saleId: raw.saleId,
    saleStatus: raw.status ?? 'pending',
    reference: p.reference ?? null,
    codiQrId: p.codiQrId ?? null,
    amountCents: cents(p.amountCents, 'amountCents'),
    qrSrc: toImageSrc(p.qrImage),
    qrString: typeof p.qrString === 'string' && p.qrString.trim() ? p.qrString.trim() : null,
    expiresAt: p.expiresAt ?? null,
  }
}

/**
 * Errores con resultado incierto al generar el QR (§2.4 reglas 3 y 6): no se reintenta en automático;
 * la caja consulta GET /sales/:id ("Verificar estado") o descarta la venta y crea otra.
 */
export const UNCERTAIN_PAYMENT_CODES = ['PAYMENT_PENDING_RECONCILIATION', 'PAYMENT_IN_PROGRESS', 'PAYMENT_PROVIDER_UNAVAILABLE']
export const isUncertainPaymentError = (err) => UNCERTAIN_PAYMENT_CODES.includes(err?.code)

export const isPaid = (sale) => sale?.status === 'paid'
export const isExpired = (sale) => sale?.status === 'expired'

/* ---------- Endpoints (§2) ---------- */

/** GET /products/barcode/:barcode */
export async function getProductByBarcode(barcode, { signal } = {}) {
  const code = String(barcode).trim()
  try {
    return normalizeProduct(await request(`/products/barcode/${encodeURIComponent(code)}`, { signal }))
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      throw new ApiError(`No existe un producto con el código ${code}.`, { status: 404, code: 'PRODUCT_NOT_FOUND' })
    }
    throw err
  }
}

/**
 * POST /sales. Solo se envían productId y quantity; el servidor calcula precios y total.
 * El nombre del cliente se queda en el estado del frontend (solo para el recibo compartido).
 */
export async function createSale(items) {
  const body = { items: items.map((it) => ({ productId: it.id, quantity: it.quantity })) }
  return normalizeSale(await request('/sales', { method: 'POST' }, body))
}

/** POST /sales/:id/payment (sin cuerpo). 201 crea el QR; 200 reutiliza el vigente. Nunca se reintenta automáticamente. */
export async function requestCodiPayment(saleId) {
  return normalizePayment(await request(`/sales/${encodeURIComponent(saleId)}/payment`, { method: 'POST' }))
}

/** GET /sales/:id — sondeo de estado desde la caja. */
export async function getSale(saleId, { signal } = {}) {
  return normalizeSale(await request(`/sales/${encodeURIComponent(saleId)}`, { signal }))
}
