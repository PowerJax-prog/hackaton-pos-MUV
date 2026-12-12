import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, QrCode, ShieldCheck, Smartphone, X } from 'lucide-react'
import Modal from './Modal'
import { getSale, isExpired, isPaid } from '../services/api'
import { formatCents } from '../utils/format'

const POLL_MS = 3000

function useCountdown(expiresAt, active) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || !expiresAt) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active, expiresAt])
  const end = expiresAt ? Date.parse(expiresAt) : NaN
  if (Number.isNaN(end)) return null
  const secs = Math.max(0, Math.round((end - now) / 1000))
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}

/**
 * Muestra el QR CoDi y consulta GET /api/sales/:id cada 3 s mientras la venta esté `pending`.
 * Se detiene en `paid` o `expired`. Solo llama a onPaid cuando el backend reporta la venta como pagada.
 */
export default function PaymentQRModal({ open, sale, payment, onPaid, onCancel }) {
  const [status, setStatus] = useState('waiting') // waiting | paid | failed
  const [connectionIssue, setConnectionIssue] = useState(false)
  const onPaidRef = useRef(onPaid)
  useEffect(() => {
    onPaidRef.current = onPaid
  }, [onPaid])

  const saleId = sale?.id

  useEffect(() => {
    if (!open || !saleId) return

    const controller = new AbortController()
    let timer
    let stopped = false

    const poll = async () => {
      try {
        const current = await getSale(saleId, { signal: controller.signal })
        if (stopped) return
        setConnectionIssue(false)
        if (isPaid(current)) {
          stopped = true
          setStatus('paid')
          // Breve confirmación visual antes de abrir el recibo.
          timer = setTimeout(() => onPaidRef.current?.(current), 1200)
          return
        }
        if (isExpired(current)) {
          stopped = true
          setStatus('failed')
          return
        }
      } catch (err) {
        if (err?.name === 'AbortError' || stopped) return
        setConnectionIssue(true) // Seguimos intentando: el pago puede llegar igual.
      }
      timer = setTimeout(poll, POLL_MS)
    }

    timer = setTimeout(poll, POLL_MS)
    return () => {
      stopped = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [open, saleId])

  const amountCents = payment?.amountCents ?? sale?.totalCents ?? 0
  const remaining = useCountdown(payment?.expiresAt, open && status === 'waiting')

  return (
    <Modal open={open} labelledBy="pay-title">
      <div className="flex items-center justify-between border-b border-line-subtle px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-mint text-mint-ink">
            <QrCode className="h-4 w-4" />
          </span>
          <div className="leading-tight">
            <h2 id="pay-title" className="text-[15px] font-semibold text-ink">
              Cobro digital
            </h2>
            <p className="text-xs text-muted num">{sale?.folio ? `Folio ${sale.folio}` : 'Terminal CoDi · Caja 01'}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-line bg-subtle px-2.5 py-1 text-[11px] font-semibold text-muted">
            CoDi · Banxico / pey
          </span>
          {status !== 'paid' && (
            <button
              type="button"
              onClick={() => onCancel?.(status)}
              aria-label="Cerrar"
              className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-canvas hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="px-5 pb-6 pt-5 sm:px-6">
        <div className="text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Monto a pagar</p>
          <p className="mt-1 text-4xl font-bold tracking-tight text-ink num">{formatCents(amountCents)}</p>
        </div>

        <div className="mt-5 flex justify-center">
          <div className="relative rounded-2xl border border-line bg-white p-5 shadow-card">
            {['left-2 top-2 rounded-tl-md border-l-2 border-t-2', 'right-2 top-2 rounded-tr-md border-r-2 border-t-2', 'bottom-2 left-2 rounded-bl-md border-b-2 border-l-2', 'bottom-2 right-2 rounded-br-md border-b-2 border-r-2'].map((pos) => (
              <span
                key={pos}
                className={`pointer-events-none absolute h-5 w-5 transition-colors ${pos} ${status === 'paid' ? 'border-brand' : 'border-ink'}`}
                aria-hidden="true"
              />
            ))}
            {payment?.qrSrc ? (
              <img
                src={payment.qrSrc}
                alt="Código QR CoDi para realizar el pago"
                className={`h-60 w-60 bg-white object-contain transition [image-rendering:pixelated] ${status === 'paid' ? 'opacity-10' : ''}`}
              />
            ) : (
              <div className="grid h-60 w-60 place-items-center p-6 text-center text-sm text-muted">
                El servidor no devolvió una imagen de QR válida. Revisa la respuesta del cobro.
              </div>
            )}
            {status === 'paid' && (
              <div className="absolute inset-0 grid place-items-center animate-fade-in">
                <div className="flex flex-col items-center gap-2">
                  <CheckCircle2 className="h-20 w-20 text-brand" strokeWidth={1.75} />
                  <p className="font-semibold text-mint-ink">¡Pago recibido!</p>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5" aria-live="polite">
          {status === 'waiting' && (
            <div className="flex items-center justify-center gap-2.5 rounded-xl bg-pending px-4 py-3 transition-colors">
              <span className="h-2 w-2 rounded-full bg-pending-ink animate-soft-pulse" aria-hidden="true" />
              <p className="text-sm font-semibold text-pending-ink">Esperando confirmación de pago...</p>
              {remaining && (
                <span className="ml-1 rounded-md bg-white/60 px-1.5 py-0.5 text-xs font-semibold text-pending-ink num">
                  Vence en {remaining}
                </span>
              )}
            </div>
          )}
          {status === 'paid' && (
            <div className="flex items-center justify-center gap-2.5 rounded-xl bg-mint px-4 py-3 animate-fade-in">
              <CheckCircle2 className="h-4 w-4 text-brand" />
              <p className="text-sm font-semibold text-mint-ink">Pago confirmado por el banco</p>
            </div>
          )}
          {status === 'failed' && (
            <div className="flex items-start gap-3 rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>El QR venció sin recibir el pago. Cierra esta ventana y genera un cobro nuevo.</p>
            </div>
          )}
          {connectionIssue && status === 'waiting' && (
            <p className="mt-2 text-center text-xs text-pending-ink">Problema de conexión, reintentando…</p>
          )}
        </div>

        {status === 'waiting' && (
          <ul className="mt-4 space-y-2 rounded-xl bg-subtle px-4 py-3 text-xs text-muted">
            <li className="flex items-center gap-2">
              <Smartphone className="h-3.5 w-3.5 shrink-0 text-faint" /> El cliente escanea el QR desde la app de su banco.
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-faint" /> La venta se confirma solo al recibir el aviso del banco.
            </li>
          </ul>
        )}

        {status !== 'paid' && (
          <button
            type="button"
            onClick={() => onCancel?.(status)}
            className="mt-5 h-12 w-full rounded-xl border border-line bg-surface text-sm font-semibold text-ink transition hover:bg-canvas"
          >
            {status === 'failed' ? 'Cerrar' : 'Volver a la orden'}
          </button>
        )}
      </div>
    </Modal>
  )
}
