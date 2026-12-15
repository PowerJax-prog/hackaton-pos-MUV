// Cliente HTTP del POS según docs/api-contract.md (v0.2).
// VITE_API_URL ya incluye "/api"; las rutas NO lo repiten.
// Solo variables públicas: nunca colocar claves de pey/Supabase privilegiadas en el frontend.
// Dinero: la API y todo el estado del frontend usan enteros en centavos; se convierte a pesos solo al mostrar.
// Autenticación: cada petición lleva `Authorization: Bearer <access_token>` de Supabase (docs/auth-setup.md §4).
import { normalizeAlerts } from '../utils/alerts'
import { normalizePaymentSummary } from '../utils/paymentSummary'
import { toImageSrc } from '../utils/qrImage'
import { parseRetryAfterMs } from '../utils/retry'
import { API_URL } from './config'
import { expireSession, getAccessToken, notifyForbidden } from './supabase'

export { toImageSrc }

/**
 * Tiempo máximo por petición. Render Free puede tardar hasta ~60 s en despertar tras 15 min
 * de inactividad, así que el límite general lo cubre con margen.
 */
export const REQUEST_TIMEOUT_MS = 75_000

/** Límites del contrato para prevalidar antes de enviar (§2.3). */
export const MAX_SALE_LINES = 50
export const MAX_SALE_TOTAL_CENTS = 100_000 // PROVISIONAL en el contrato: $1,000.00 MXN

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, details = null, retryAfterMs = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.retryAfterMs = retryAfterMs // de Retry-After (429/503); null si el servidor no lo envió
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
  PAYMENT_STATE_CONFLICT: 'El estado del cobro cambió. Verifica el estado de la venta.',
  UNAUTHENTICATED: 'Tu sesión venció. Inicia sesión de nuevo.',
  FORBIDDEN: 'Tu usuario no tiene acceso a la caja.',
  AUTH_NOT_CONFIGURED: 'El servidor aún no tiene configurado el inicio de sesión.',
  AUTH_UNAVAILABLE: 'El servicio de inicio de sesión no responde. Intenta de nuevo en unos segundos.',
  TIMEOUT: 'El servidor tardó demasiado en responder. Intenta de nuevo; no se duplicará el cobro.',
  CONFIG_ERROR: 'Falta configurar VITE_API_URL en el despliegue.',
}

/** Une la señal externa (opcional) con un límite de tiempo propio. */
function withTimeout(external, ms) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, ms)
  const forward = () => controller.abort()
  if (external?.aborted) controller.abort()
  else external?.addEventListener('abort', forward, { once: true })
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    done: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', forward)
    },
  }
}

async function request(path, { method = 'GET', signal, timeoutMs = REQUEST_TIMEOUT_MS, query } = {}, body) {
  if (!API_URL) throw new ApiError(CODE_MESSAGES.CONFIG_ERROR, { code: 'CONFIG_ERROR' })

  const token = await getAccessToken()
  if (!token) {
    await expireSession()
    throw new ApiError(CODE_MESSAGES.UNAUTHENTICATED, { status: 401, code: 'UNAUTHENTICATED' })
  }

  const limit = withTimeout(signal, timeoutMs)
  let res
  let text
  try {
    const qs = query ? `?${new URLSearchParams(query)}` : ''
    res = await fetch(`${API_URL}${path}${qs}`, {
      method,
      signal: limit.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    text = await res.text()
  } catch (err) {
    if (limit.timedOut()) throw new ApiError(CODE_MESSAGES.TIMEOUT, { code: 'TIMEOUT' })
    if (err?.name === 'AbortError') throw err
    throw new ApiError('No se pudo conectar con el servidor. Revisa tu conexión.', { code: 'NETWORK_ERROR' })
  } finally {
    limit.done()
  }

  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null // p. ej. página HTML de Render (502/503) mientras despierta el servicio
    }
  }

  if (!res.ok) {
    // Contrato: { error: { code, message, details? } }. Se tolera { error: "mensaje" } mientras se alinean los servicios.
    const err = data?.error
    const code = typeof err === 'object' && err ? err.code ?? null : null
    const serverMsg = typeof err === 'object' && err ? err.message : typeof err === 'string' ? err : null

    if (res.status === 401) {
      // Token inválido o vencido: cerrar sesión; la app vuelve al login.
      await expireSession()
      throw new ApiError(CODE_MESSAGES.UNAUTHENTICATED, { status: 401, code: code ?? 'UNAUTHENTICATED' })
    }
    if (res.status === 403) {
      // Usuario sin autorización (fuera de POS_ALLOWED_USER_IDS): la app muestra una pantalla con "Cerrar sesión".
      notifyForbidden()
      throw new ApiError(CODE_MESSAGES.FORBIDDEN, { status: 403, code: code ?? 'FORBIDDEN' })
    }
    const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'))
    if (res.status === 429) {
      const msg = retryAfterMs ? `Demasiadas solicitudes. Espera ${Math.ceil(retryAfterMs / 1000)} s.` : null
      throw new ApiError(msg || serverMsg || CODE_MESSAGES.RATE_LIMITED, { status: 429, code: code ?? 'RATE_LIMITED', retryAfterMs })
    }

    const fallback = CODE_MESSAGES[code] ?? (res.status >= 500 ? CODE_MESSAGES.INTERNAL_ERROR : `Error ${res.status}`)
    throw new ApiError(serverMsg || fallback, { status: res.status, code, details: err?.details ?? null, retryAfterMs })
  }
  return data
}

/** Errores de sesión/permiso: no tiene sentido reintentar en automático. */
export const isAuthError = (err) => err?.status === 401 || err?.status === 403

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
    // El backend real devuelve price_cents (contrato §2.2b); se acepta también priceCents.
    priceCents: cents(raw.priceCents ?? raw.price_cents, 'priceCents'),
    active: raw.active !== false, // solo el listado lo envía; los demás endpoints devuelven activos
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

function normalizeSummaryOrFail(raw) {
  try {
    return normalizePaymentSummary(raw)
  } catch (err) {
    throw new ApiError(`Respuesta inválida del servidor: ${err.message}.`)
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
    paymentSummary: normalizeSummaryOrFail(raw.paymentSummary),
    createdAt: raw.createdAt ?? null,
    paidAt: raw.paidAt ?? null,
    expiresAt: raw.expiresAt ?? null,
  }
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

/** GET /sales/:id — sondeo de estado desde la caja. `timeoutMs` permite un límite más corto en el sondeo. */
export async function getSale(saleId, { signal, timeoutMs } = {}) {
  return normalizeSale(await request(`/sales/${encodeURIComponent(saleId)}`, { signal, timeoutMs }))
}

/* ---------- Productos (backend real: docs/api-contract.md §2.2b; errores { error: "texto" }) ---------- */

/** Producto → cuerpo del backend (price_cents en centavos enteros). Solo los campos presentes. */
function productBody({ barcode, name, priceCents }) {
  const body = {}
  if (barcode !== undefined) body.barcode = String(barcode).trim()
  if (name !== undefined) body.name = String(name).trim()
  if (priceCents !== undefined) body.price_cents = priceCents
  return body
}

/**
 * GET /products (contrato §2.2d): catálogo persistente paginado.
 * → { products: [{id, barcode, name, priceCents, active}], total, limit, offset }
 */
export async function listProducts({ q = '', status = 'active', limit = 25, offset = 0, signal } = {}) {
  const query = { status, limit: String(limit), offset: String(offset) }
  if (q.trim()) query.q = q.trim()
  const data = await request('/products', { signal, query })
  if (!Array.isArray(data?.products)) throw new ApiError('Respuesta inválida del servidor: listado de productos.')
  return {
    products: data.products.map(normalizeProduct),
    total: Number.isInteger(data.total) ? data.total : data.products.length,
    limit: data.limit ?? limit,
    offset: data.offset ?? offset,
  }
}

/** POST /products. Con un código desactivado el backend lo reactiva (201). 409 si ya existe activo. */
export async function createProduct(product) {
  return normalizeProduct(await request('/products', { method: 'POST' }, productBody(product)))
}

/** PUT /products/:id con cualquiera de barcode, name, priceCents. */
export async function updateProduct(id, changes) {
  return normalizeProduct(await request(`/products/${encodeURIComponent(id)}`, { method: 'PUT' }, productBody(changes)))
}

/** DELETE /products/:id: desactiva (las ventas conservan su historial). */
export async function deactivateProduct(id) {
  await request(`/products/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/* ---------- Alertas de pago (§2.5b) ---------- */

/** GET /payment-alerts → { alerts, truncated, generatedAt }. Máx. 30 por minuto por cajero. */
export async function getPaymentAlerts({ signal } = {}) {
  return normalizeAlerts(await request('/payment-alerts', { signal, timeoutMs: 15_000 }))
}
