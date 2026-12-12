const mxn = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })

// Dinero: todo el estado usa enteros en centavos (contrato §1). Solo se convierte a pesos al mostrar.
// Se valida que sea un entero antes de formatear; un valor inválido se muestra como "—" (nunca como $0.00).
export const isCents = (value) => Number.isInteger(value)
export const centsToPesos = (cents) => Number(cents) / 100
export const formatCents = (cents) => (isCents(cents) ? mxn.format(cents / 100) : '—')

/** "18.50" | 18.5 → 1850. Devuelve null si el formato no es válido. */
export function pesosToCents(value) {
  const t = String(value).trim()
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  const [int, dec = ''] = t.split('.')
  return Number(int) * 100 + Number(dec.padEnd(2, '0'))
}

// Total estimado en caja (el servidor calcula el oficial).
export const cartTotalCents = (items) => items.reduce((acc, it) => acc + it.priceCents * it.quantity, 0)

export const cartCount = (items) => items.reduce((acc, it) => acc + it.quantity, 0)

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1)

// Fecha compacta para el header, p. ej. "Vie, 11 Dic 2026".
export function formatShortDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('es-MX', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(date)
  const get = (type) => (parts.find((p) => p.type === type)?.value ?? '').replace('.', '')
  return `${capitalize(get('weekday'))}, ${get('day')} ${capitalize(get('month'))} ${get('year')}`
}

// Normaliza texto para búsquedas sin acentos ni mayúsculas.
export const normalizeText = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

export function formatDateTime(value) {
  const d = value ? new Date(value) : new Date()
  const date = Number.isNaN(d.getTime()) ? new Date() : d
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}
