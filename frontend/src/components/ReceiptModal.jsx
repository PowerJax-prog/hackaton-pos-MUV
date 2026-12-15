import { AlertTriangle, Mail, MessageCircle, Plus } from 'lucide-react'
import SuccessCheck from './SuccessCheck'
import Modal from './Modal'
import { formatCents, formatDateTime } from '../utils/format'
import { summaryNotices } from '../utils/paymentSummary'

const paidDate = (receipt) => (receipt.paidAt ? formatDateTime(receipt.paidAt) : '—')

function buildShareText(receipt) {
  const lines = [
    `Comprobante de pago${receipt.folio ? ` · Folio ${receipt.folio}` : ''}`,
    `Fecha: ${paidDate(receipt)}`,
    ...(receipt.customerName ? [`Cliente: ${receipt.customerName}`] : []),
    '',
    ...receipt.items.map((it) => `${it.quantity} x ${it.name} — ${formatCents(it.subtotalCents)}`),
    '',
    `Total pagado con CoDi: ${formatCents(receipt.totalCents)}`,
    '¡Gracias por su compra!',
  ]
  return lines.join('\n')
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num min-w-0 truncate text-right text-xs font-semibold text-ink">{children}</dd>
    </div>
  )
}

/**
 * Recibo digital. Debe abrirse solo con datos de una venta confirmada como pagada por el backend.
 * receipt: { id, folio, paidAt, reference, customerName, totalCents, paymentSummary,
 *            items: [{ name, quantity, unitPriceCents, subtotalCents }] }  — todo del backend salvo customerName/reference.
 * Para el cliente (WhatsApp/correo) no se comparte la referencia interna ni ningún transactionId.
 * `customerName` vive solo en el frontend: la API no recibe ni devuelve datos del cliente.
 */
export default function ReceiptModal({ open, receipt, onNewSale }) {
  if (!receipt) return null
  const text = buildShareText(receipt)
  const subject = `Comprobante de pago${receipt.folio ? ` ${receipt.folio}` : ''}`
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(text)}`
  const notices = summaryNotices(receipt.paymentSummary, formatCents)
  const mailUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`

  return (
    <Modal open={open} labelledBy="receipt-title">
      <div className="flex flex-col items-center bg-topbar px-6 pb-6 pt-7 text-center text-white">
        <SuccessCheck size={64} />
        <h2 id="receipt-title" className="mt-4 text-sm font-extrabold uppercase tracking-[0.05em] text-mint">
          Pago confirmado
        </h2>
        <p className="num mt-1 text-4xl font-extrabold">{formatCents(receipt.totalCents)}</p>
        <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.1em] text-subtle">MUVPOS · CoDi</p>
      </div>
      <div className="px-6 pb-6">
        <article className="mt-5 rounded-xl border border-slate-100 bg-tile">
          <dl className="divide-y divide-slate-100 px-4 py-1">
            <Row label="Folio">{receipt.folio ?? receipt.id ?? '—'}</Row>
            <Row label="Fecha">{paidDate(receipt)}</Row>
            <Row label="Método">CoDi · Pagado</Row>
            {receipt.customerName && <Row label="Cliente">{receipt.customerName}</Row>}
            {receipt.reference && <Row label="Referencia">{receipt.reference}</Row>}
          </dl>

          <div className="border-t border-slate-100 px-4 py-3">
            {receipt.items.length === 0 && <p className="text-xs text-muted">El detalle de artículos no está disponible; el total es el confirmado por el servidor.</p>}
            <ul className="space-y-2 text-xs">
              {receipt.items.map((it, i) => (
                <li key={`${it.productId ?? it.name}-${i}`} className="flex justify-between gap-3">
                  <span className="min-w-0 text-muted">
                    <span className="num mr-2 font-bold text-ink">{it.quantity}×</span>
                    {it.name}
                  </span>
                  <span className="num shrink-0 font-bold text-petrol">{formatCents(it.subtotalCents)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-baseline justify-between border-t border-slate-100 pt-3">
              <span className="text-sm font-bold uppercase tracking-[0.05em] text-ink">Total</span>
              <span className="num text-xl font-extrabold text-ink">{formatCents(receipt.totalCents)}</span>
            </div>
          </div>
        </article>

        {notices.length > 0 && (
          <div role="alert" className="mt-4 space-y-2 rounded-lg border border-coral/30 bg-coral/10 p-3.5 text-xs font-medium text-coral">
            {notices.map((n) => (
              <p key={n.kind} className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span>{n.text}</span>
              </p>
            ))}
          </div>
        )}
        {receipt.paymentSummary?.paidLate && (
          <p className="mt-3 text-center text-[11px] text-muted">El pago llegó después de vencer el QR.</p>
        )}

        <div className="mt-5 grid grid-cols-2 gap-2">
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn-soft h-11">
            <MessageCircle className="h-5 w-5 text-online" /> WhatsApp
          </a>
          <a href={mailUrl} className="btn-soft h-11">
            <Mail className="h-5 w-5 text-petrol" /> Correo
          </a>
        </div>

        <button type="button" onClick={onNewSale} className="btn-primary mt-3 h-11 w-full">
          <Plus className="h-5 w-5" strokeWidth={2.5} /> Nueva venta
        </button>
      </div>
    </Modal>
  )
}
