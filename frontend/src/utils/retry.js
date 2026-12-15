// Retry-After (RFC 9110): segundos enteros o fecha HTTP. Devuelve milisegundos acotados, o null si no es válido.
export const MIN_RETRY_MS = 1000
export const MAX_RETRY_MS = 5 * 60 * 1000

export function parseRetryAfterMs(value, now = Date.now()) {
  if (value == null || value === '') return null
  const text = String(value).trim()
  let ms
  if (/^\d+$/.test(text)) ms = Number(text) * 1000
  else {
    const date = Date.parse(text)
    if (Number.isNaN(date)) return null
    ms = date - now
  }
  return Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, ms))
}
