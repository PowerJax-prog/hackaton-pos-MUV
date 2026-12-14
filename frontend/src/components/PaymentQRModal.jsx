import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Loader2, ShieldCheck, Smartphone, X } from 'lucide-react'
import Modal from './Modal'
import { getSale, isAuthError, isExpired, isPaid } from '../services/api'
import { formatCents } from '../utils/format'
import useQrImage from '../hooks/useQrImage'

const POLL_MS = 3000
const POLL_TIMEOUT_MS = 10_000 // límite por consulta: una petición colgada no detiene el sondeo
// Pago tardío (contrato §3.1: expired → paid): tras vencer se sigue consultando un rato antes de darlo por perdido.
const LATE_GRACE_MS = 45_000
const LATE_POLL_MS = 5000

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
 * - `paid`: confirma y llama a onPaid (solo con la confirmación del backend).
 * - `expired`: sigue consultando LATE_GRACE_MS por si llega un pago tardío; después, `failed`.
 * - 401/403/404: error terminal (sin reintentos infinitos). Errores de red/5xx: se sigue intentando.
 * - Al volver a la pestaña o recuperar la red se consulta de inmediato.
 */
export default function PaymentQRModal({ open, sale, payment, onPaid, onCancel }) {
  const [status, setStatus] = useState('waiting') // waiting | late | paid | failed | blocked
  const [connectionIssue, setConnectionIssue] = useState(false)
  const [blockedMessage, setBlockedMessage] = useState(null)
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
    let inFlight = false
    let expiredAt = null

    const schedule = (ms) => {
      clearTimeout(timer)
      if (!stopped) timer = setTimeout(poll, ms)
    }

    const poll = async () => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const current = await getSale(saleId, { signal: controller.signal, timeoutMs: POLL_TIMEOUT_MS })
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
          expiredAt ??= Date.now()
          if (Date.now() - expiredAt >= LATE_GRACE_MS) {
            stopped = true
            setStatus('failed')
            return
          }
          setStatus('late')
          schedule(LATE_POLL_MS)
          return
        }
        setStatus('waiting')
      } catch (err) {
        if (err?.name === 'AbortError' || stopped) return
        if (isAuthError(err) || err?.status === 404) {
          // Sin sesión/permiso o venta inexistente: reintentar no sirve. La venta queda respaldada.
          stopped = true
          setBlockedMessage(
            err.status === 404 ? 'No se encontró la venta en el servidor.' : err.message || 'No se pudo verificar el pago.',
          )
          setStatus('blocked')
          return
        }
        setConnectionIssue(true) // Red, timeout o 5xx: seguimos intentando; el pago puede llegar igual.
      } finally {
        inFlight = false
      }
      schedule(expiredAt ? LATE_POLL_MS : POLL_MS)
    }

    // El celular congela los temporizadores en segundo plano: al volver se consulta de inmediato.
    const pollNow = () => {
      if (document.visibilityState === 'visible' && !stopped && !inFlight) {
        clearTimeout(timer)
        poll()
      }
    }
    document.addEventListener('visibilitychange', pollNow)
    window.addEventListener('online', pollNow)

    poll() // primera consulta inmediata (p. ej. al recuperar la venta tras recargar)
    return () => {
      stopped = true
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', pollNow)
      window.removeEventListener('online', pollNow)
    }
  }, [open, saleId])

  const amountCents = payment?.amountCents ?? sale?.totalCents ?? 0
  const remaining = useCountdown(payment?.expiresAt, open && status === 'waiting')

  const qr = useQrImage(payment)

  return (
    <Modal open={open} labelledBy="pay-title">
      <div className="flex items-start justify-between gap-3 bg-topbar px-6 py-5 text-white">
        <div className="min-w-0">
          <h2 id="pay-title" className="text-sm font-extrabold uppercase tracking-[0.05em]">
            Cobro con <span className="text-mint">CoDi</span>
          </h2>
          <p className="num mt-0.5 truncate text-[11px] font-medium text-subtle">
            {sale?.folio ? `Folio ${sale.folio}` : 'Venta pendiente'}
            {payment?.reference ? ` · ${payment.reference}` : ''}
          </p>
        </div>
        {status !== 'paid' && (
          <button
            type="button"
            onClick={() => onCancel?.(status)}
            aria-label="Cerrar"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-mint transition-colors hover:bg-white/20 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="px-6 pb-6 pt-5">
        <div className="text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted">Total a pagar</p>
          <p className="num mt-1 text-4xl font-extrabold text-ink">{formatCents(amountCents)}</p>
        </div>

        <div className="mt-5 flex justify-center">
          <div className="relative rounded-xl border border-slate-100 bg-white p-4 shadow-card">
            {qr.src ? (
              <img
                src={qr.src}
                alt="Código QR CoDi para realizar el pago"
                onError={qr.onError}
                className={`h-56 w-56 bg-white object-contain transition-opacity duration-300 [image-rendering:pixelated] ${status === 'paid' ? 'opacity-10' : ''}`}
              />
            ) : (
              <div className="grid h-56 w-56 place-items-center p-6 text-center text-xs text-muted">
                {qr.failed ? (
                  'No se recibió un código QR válido. Cierra esta ventana y vuelve a cobrar.'
                ) : (
                  <Loader2 className="h-8 w-8 animate-spin text-petrol" aria-label="Generando QR" />
                )}
              </div>
            )}
            {status === 'paid' && (
              <div className="absolute inset-0 grid place-items-center animate-pop">
                <span className="grid h-20 w-20 place-items-center rounded-full bg-mint text-white shadow-lg shadow-mint/30">
                  <CheckCircle2 className="h-11 w-11" strokeWidth={2.25} />
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5" aria-live="polite">
          {status === 'waiting' && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-mint/30 bg-mint/10 px-4 py-3">
              <p className="flex items-center gap-2.5 text-xs font-semibold text-petrol">
                <span className="h-2 w-2 rounded-full bg-mint animate-soft-pulse" aria-hidden="true" />
                Esperando el pago del cliente
              </p>
              {remaining && (
                <span className="num flex shrink-0 items-center gap-1.5 text-sm font-bold text-petrol">
                  <Clock className="h-4 w-4" aria-hidden="true" /> {remaining}
                </span>
              )}
            </div>
          )}
          {status === 'paid' && (
            <div className="flex items-center gap-2.5 rounded-lg border border-mint/30 bg-mint/10 px-4 py-3 text-xs font-semibold text-petrol animate-fade-in">
              <CheckCircle2 className="h-5 w-5 text-mint" /> Pago confirmado por el banco
            </div>
          )}
          {status === 'late' && (
            <div className="flex items-center gap-2.5 rounded-lg border border-sun/40 bg-sun/10 px-4 py-3 text-xs font-semibold text-ink">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sun" aria-hidden="true" />
              El QR venció. Verificando si llegó un pago de último momento…
            </div>
          )}
          {status === 'blocked' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-coral/30 bg-coral/10 px-4 py-3 text-xs font-medium text-coral" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{blockedMessage} El cobro sigue guardado en el ticket; verifica antes de cobrar de nuevo.</p>
            </div>
          )}
          {status === 'failed' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-coral/30 bg-coral/10 px-4 py-3 text-xs font-medium text-coral">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>El QR venció sin recibir el pago. Cierra esta ventana y genera un cobro nuevo.</p>
            </div>
          )}
          {connectionIssue && status === 'waiting' && (
            <p className="mt-2 text-center text-xs font-semibold text-sun">Conexión inestable, seguimos verificando…</p>
          )}
        </div>

        {status === 'waiting' && (
          <ul className="mt-4 space-y-2 text-xs text-muted">
            <li className="flex items-center gap-2.5">
              <Smartphone className="h-4 w-4 shrink-0 text-mint" /> El cliente escanea el QR desde la app de su banco.
            </li>
            <li className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-mint" /> La venta se confirma solo con el aviso del banco.
            </li>
          </ul>
        )}

        {status !== 'paid' && (
          <button type="button" onClick={() => onCancel?.(status)} className="btn-soft mt-5 h-11 w-full font-bold uppercase tracking-wider">
            {status === 'failed' ? 'Cerrar y crear venta nueva' : 'Volver al ticket'}
          </button>
        )}
      </div>
    </Modal>
  )
}
