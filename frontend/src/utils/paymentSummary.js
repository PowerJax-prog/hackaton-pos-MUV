// paymentSummary de GET /api/sales/:id (contrato §2.5). Importes en centavos enteros: un valor inválido
// lanza error (nunca se asume 0 ni se muestra un resumen engañoso).

const CENT_FIELDS = ['receivedCents', 'extraPaymentCents', 'mismatchedPaymentCents']
const COUNT_FIELDS = ['extraPaymentCount', 'mismatchedPaymentCount', 'pendingReconciliationCount']

const EMPTY = Object.freeze({
  receivedCents: 0,
  extraPaymentCents: 0,
  extraPaymentCount: 0,
  mismatchedPaymentCents: 0,
  mismatchedPaymentCount: 0,
  paidLate: false,
  pendingReconciliationCount: 0,
  requiresReview: false,
})

function nonNegativeInt(value, field) {
  if (!Number.isInteger(value) || value < 0) throw new TypeError(`paymentSummary.${field} inválido`)
  return value
}

/** null/undefined (backend anterior sin el campo) → resumen vacío. */
export function normalizePaymentSummary(raw) {
  if (raw == null) return { ...EMPTY }
  if (typeof raw !== 'object') throw new TypeError('paymentSummary inválido')
  const out = { ...EMPTY }
  for (const f of [...CENT_FIELDS, ...COUNT_FIELDS]) out[f] = nonNegativeInt(raw[f] ?? 0, f)
  out.paidLate = raw.paidLate === true
  // requiresReview lo decide el backend; si falta se deriva de los contadores (contrato §2.5).
  out.requiresReview =
    typeof raw.requiresReview === 'boolean'
      ? raw.requiresReview
      : out.extraPaymentCount > 0 || out.mismatchedPaymentCount > 0 || out.pendingReconciliationCount > 0
  return out
}

/** Textos para el cajero (uno por situación; nunca se suman entre sí). */
export function summaryNotices(summary, formatCents) {
  if (!summary?.requiresReview) return []
  const notices = []
  if (summary.extraPaymentCount > 0) {
    notices.push({
      kind: 'extra',
      text: `Se recibieron ${summary.extraPaymentCount} pago(s) adicional(es) por ${formatCents(summary.extraPaymentCents)}. Es dinero a devolver al cliente fuera del sistema.`,
    })
  }
  if (summary.mismatchedPaymentCount > 0) {
    notices.push({
      kind: 'mismatch',
      text: `Se recibieron ${summary.mismatchedPaymentCount} pago(s) por un importe distinto al de la venta (${formatCents(summary.mismatchedPaymentCents)}). La venta no cambió; revísalo en el portal de pey.`,
    })
  }
  if (summary.pendingReconciliationCount > 0) {
    notices.push({
      kind: 'pending',
      text: 'Un intento de cobro tiene resultado incierto. No vuelvas a cobrar esta venta hasta revisarlo.',
    })
  }
  return notices
}
