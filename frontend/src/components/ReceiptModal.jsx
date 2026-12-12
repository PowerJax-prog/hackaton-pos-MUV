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

function Row({ label, children, mono = false }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`min-w-0 truncate text-right text-sm font-medium text-ink num ${mono ? 'font-mono text-[13px]' : ''}`}>
        {children}
      </dd>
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
      <div className="px-5 pb-6 pt-7 sm:px-6">
        <div className="flex flex-col items-center text-center">
          <div className="grid h-14 w-14 place-items-center rounded-full bg-mint ring-8 ring-brand-tint">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-brand text-white">
              <Check className="h-5 w-5" strokeWidth={3} />
            </span>
          </div>
          <h2 id="receipt-title" className="mt-4 text-lg font-bold text-ink">
            Pago confirmado
          </h2>
          <p className="mt-0.5 text-3xl font-bold tracking-tight text-ink num">{formatCents(receipt.totalCents)}</p>
        </div>

        <article className="mt-6 rounded-xl border border-line-subtle bg-subtle">
          <dl className="divide-y divide-line-subtle px-4 py-1.5">
            <Row label="Folio" mono>
              {receipt.folio ?? receipt.id ?? '—'}
            </Row>
            <Row label="Fecha">{formatDateTime(receipt.paidAt)}</Row>
            <Row label="Método">
              <span className="rounded-full bg-mint px-2 py-0.5 text-xs font-semibold text-mint-ink">CoDi · Pagado</span>
            </Row>
            {receipt.customerName && <Row label="Cliente">{receipt.customerName}</Row>}
            {receipt.reference && (
              <Row label="Referencia" mono>
                {receipt.reference}
              </Row>
            )}
          </dl>

          <div className="border-t border-line-subtle bg-surface px-4 py-3 rounded-b-xl">
            <ul className="space-y-2 text-sm">
              {receipt.items.map((it, i) => (
                <li key={`${it.productId ?? it.name}-${i}`} className="flex justify-between gap-3">
                  <span className="min-w-0 text-ink">
                    <span className="mr-1.5 text-muted num">{it.quantity}×</span>
                    {it.name}
                  </span>
                  <span className="shrink-0 font-medium text-ink num">{formatCents(it.subtotalCents)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-baseline justify-between border-t border-dashed border-slate-300 pt-3">
              <span className="text-sm font-semibold text-ink">Total</span>
              <span className="text-lg font-bold text-ink num">{formatCents(receipt.totalCents)}</span>
            </div>
          </div>
        </article>

        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-whatsapp text-sm font-semibold text-white shadow-sm transition hover:bg-whatsapp-hover"
          >
            <MessageCircle className="h-4 w-4" /> WhatsApp
          </a>
          <a
            href={mailUrl}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-surface text-sm font-semibold text-ink transition hover:bg-canvas"
          >
            <Mail className="h-4 w-4 text-muted" /> Correo
          </a>
        </div>

        <button
          type="button"
          onClick={onNewSale}
          className="mt-2.5 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink text-base font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99]"
        >
          <Plus className="h-5 w-5" /> Nueva venta
        </button>
      </div>
    </Modal>
  )
}
