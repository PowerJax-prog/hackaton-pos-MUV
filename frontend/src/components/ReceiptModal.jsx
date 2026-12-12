import { Check, Mail, MessageCircle, Plus } from 'lucide-react'
import Modal from './Modal'
import { formatCents, formatDateTime } from '../utils/format'

function buildShareText(receipt) {
  const lines = [
    `Comprobante de pago${receipt.folio ? ` · Folio ${receipt.folio}` : ''}`,
    `Fecha: ${formatDateTime(receipt.paidAt)}`,
    ...(receipt.customerName ? [`Cliente: ${receipt.customerName}`] : []),
    '',
    ...receipt.items.map((it) => `${it.quantity} x ${it.name} — ${formatCents(it.subtotalCents)}`),
    '',
    `Total pagado con CoDi: ${formatCents(receipt.totalCents)}`,
    ...(receipt.reference ? [`Referencia: ${receipt.reference}`] : []),
    '¡Gracias por su compra!',
  ]
  return lines.join('\n')
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="num min-w-0 truncate text-right text-sm font-medium text-white">{children}</dd>
    </div>
  )
}

/**
 * Recibo digital. Debe abrirse solo con datos de una venta confirmada como pagada por el backend.
 * receipt: { id, folio, paidAt, reference, customerName, totalCents,
 *            items: [{ name, quantity, unitPriceCents, subtotalCents }] }
 * `customerName` vive solo en el frontend: la API no recibe ni devuelve datos del cliente.
 */
export default function ReceiptModal({ open, receipt, onNewSale }) {
  if (!receipt) return null
  const text = buildShareText(receipt)
  const subject = `Comprobante de pago${receipt.folio ? ` ${receipt.folio}` : ''}`
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(text)}`
  const mailUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`

  return (
    <Modal open={open} labelledBy="receipt-title">
      <div className="px-6 pb-6 pt-7">
        <div className="flex flex-col items-center text-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-success text-white shadow-lg shadow-emerald-500/30 animate-pop">
            <Check className="h-8 w-8" strokeWidth={3} />
          </span>
          <h2 id="receipt-title" className="mt-4 text-xl font-bold text-white">
            Pago confirmado
          </h2>
          <p className="num mt-1 text-4xl font-bold text-white">{formatCents(receipt.totalCents)}</p>
        </div>

        <article className="mt-6 rounded-2xl bg-white/[0.04]">
          <dl className="divide-y divide-white/[0.06] px-4 py-1">
            <Row label="Folio">{receipt.folio ?? receipt.id ?? '—'}</Row>
            <Row label="Fecha">{formatDateTime(receipt.paidAt)}</Row>
            <Row label="Método">CoDi · Pagado</Row>
            {receipt.customerName && <Row label="Cliente">{receipt.customerName}</Row>}
            {receipt.reference && <Row label="Referencia">{receipt.reference}</Row>}
          </dl>

          <div className="border-t border-white/[0.06] px-4 py-3">
            <ul className="space-y-2 text-sm">
              {receipt.items.map((it, i) => (
                <li key={`${it.productId ?? it.name}-${i}`} className="flex justify-between gap-3">
                  <span className="min-w-0 text-muted">
                    <span className="num mr-2 font-semibold text-white">{it.quantity}×</span>
                    {it.name}
                  </span>
                  <span className="num shrink-0 font-semibold text-price">{formatCents(it.subtotalCents)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-baseline justify-between border-t border-white/[0.06] pt-3">
              <span className="text-base font-semibold text-white">Total</span>
              <span className="num text-xl font-bold text-white">{formatCents(receipt.totalCents)}</span>
            </div>
          </div>
        </article>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn-soft h-12">
            <MessageCircle className="h-5 w-5 text-success" /> WhatsApp
          </a>
          <a href={mailUrl} className="btn-soft h-12">
            <Mail className="h-5 w-5 text-price" /> Correo
          </a>
        </div>

        <button type="button" onClick={onNewSale} className="btn-primary mt-3 h-13 w-full">
          <Plus className="h-5 w-5" strokeWidth={2.5} /> Nueva venta
        </button>
      </div>
    </Modal>
  )
}
