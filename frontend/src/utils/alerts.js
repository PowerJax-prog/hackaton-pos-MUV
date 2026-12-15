// Alertas de GET /api/payment-alerts (contrato §2.5b) y estado "visto" LOCAL del dispositivo.
// "Visto" no resuelve nada en el servidor: solo deja de contar la alerta en el contador de este navegador.

export const ALERT_TYPES = {
  extra_payment: {
    title: 'Pago adicional',
    tone: 'coral',
    describe: (a, fmt) => `Se recibió un pago extra de ${fmt(a.amountCents)} sobre una venta ya pagada. Devuélvelo fuera del sistema.`,
  },
  amount_mismatch: {
    title: 'Importe distinto',
    tone: 'coral',
    describe: (a, fmt) => `Se recibió ${fmt(a.amountCents)} y la venta era de ${fmt(a.saleTotalCents)}. La venta no cambió.`,
  },
  unmatched_payment: {
    title: 'Pago sin venta',
    tone: 'sun',
    describe: (a, fmt) => `Llegó un pago de ${fmt(a.amountCents)} que no se pudo asociar a ninguna venta. Revísalo en el portal de pey.`,
  },
  pending_reconciliation: {
    title: 'Cobro por conciliar',
    tone: 'sun',
    describe: () => 'Un intento de generar el QR tuvo resultado incierto. No cobres de nuevo esta venta hasta revisarlo.',
  },
}

export const alertMeta = (type) =>
  ALERT_TYPES[type] ?? { title: 'Aviso de pago', tone: 'sun', describe: () => 'Revisa este aviso en el portal de pey.' }

/** Identificador estable de una alerta (transactionId de pey, o venta para los intentos inciertos). */
export const alertKey = (a) => `${a.type}:${a.transactionId ?? a.saleId ?? 'sin-id'}`

export function countUnseen(alerts, seen) {
  const set = seen instanceof Set ? seen : new Set(seen)
  return alerts.reduce((n, a) => n + (set.has(alertKey(a)) ? 0 : 1), 0)
}

/** Valida la respuesta del backend; descarta entradas mal formadas en lugar de mostrar importes inventados. */
export function normalizeAlerts(raw) {
  const list = Array.isArray(raw?.alerts) ? raw.alerts : []
  const alerts = list
    .filter((a) => a && typeof a.type === 'string' && (a.amountCents == null || Number.isInteger(a.amountCents)))
    .map((a) => ({
      type: a.type,
      saleId: a.saleId ?? null,
      folio: a.folio ?? null,
      saleTotalCents: Number.isInteger(a.saleTotalCents) ? a.saleTotalCents : null,
      amountCents: Number.isInteger(a.amountCents) ? a.amountCents : null,
      transactionId: a.transactionId ?? null,
      paidAt: a.paidAt ?? null,
      detectedAt: a.detectedAt ?? null,
    }))
  return { alerts, truncated: raw?.truncated === true, generatedAt: raw?.generatedAt ?? null }
}
