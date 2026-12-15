import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bell, CheckCircle2, Eye, Loader2, RefreshCw, X } from 'lucide-react'
import { alertKey, alertMeta } from '../utils/alerts'
import { formatCents, formatDateTime } from '../utils/format'
import usePresence from '../hooks/usePresence'

/**
 * Campana de avisos de pago (en AppHeader). Reúne:
 *  - Alertas del servidor (GET /api/payment-alerts): pagos adicionales, importes distintos, pagos sin venta
 *    e intentos por conciliar. Se muestran aunque se haya cerrado la pantalla de cobro.
 *  - Ventas con QR emitido que se cobraron fuera de la pantalla de cobro (seguimiento local de la caja).
 * "Marcar como vista" solo afecta a este dispositivo: el servidor conserva la alerta.
 */
export default function NotificationsPanel({ open, onToggle, onClose, alerts, seen, unseenCount, paidOffscreen, status, error, truncated, updatedAt, onMarkSeen, onMarkAllSeen, onRefresh, onViewReceipt, onDismissPaid }) {
  const rootRef = useRef(null)
  const badge = unseenCount + paidOffscreen.length
  const { mounted, closing } = usePresence(open, 150)

  // La campana solo se agita cuando el contador SUBE (aviso nuevo), no al cargar ni al marcar como vistos.
  const [prevBadge, setPrevBadge] = useState(badge)
  const [ringKey, setRingKey] = useState(0)
  if (badge !== prevBadge) {
    setPrevBadge(badge)
    if (badge > prevBadge) setRingKey((k) => k + 1)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && onClose()
    const onDown = (e) => !rootRef.current?.contains(e.target) && onClose()
    window.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open, onClose])

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="notifications-panel"
        aria-label={badge ? `Avisos de pago: ${badge} sin revisar` : 'Avisos de pago'}
        className="relative grid h-9 w-9 place-items-center rounded-lg text-mint transition-all duration-200 hover:bg-white/10 active:scale-90"
      >
        <Bell key={ringKey} className={`h-[18px] w-[18px] origin-top ${ringKey > 0 ? 'animate-bell' : ''}`} aria-hidden="true" />
        {badge > 0 && (
          <span key={badge} className="num animate-pop absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-coral px-1 text-[9px] font-bold text-white ring-2 ring-topbar">
            {badge > 9 ? '9+' : badge}
          </span>
        )}
      </button>

      {mounted && (
        <section
          id="notifications-panel"
          role="dialog"
          aria-label="Avisos de pago"
          className={`fixed inset-x-3 top-16 z-[65] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-xl border border-slate-100 bg-white text-ink shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96 ${closing ? 'animate-panel-out pointer-events-none' : 'animate-panel-in'}`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <h2 className="text-xs font-extrabold uppercase tracking-[0.05em] text-petrol">Avisos de pago</h2>
            <div className="flex items-center gap-1">
              <button type="button" onClick={onRefresh} aria-label="Actualizar avisos" className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-field">
                {status === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
              </button>
              <button type="button" onClick={onClose} aria-label="Cerrar avisos" className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-field">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="space-y-2 p-4" aria-live="polite">
            {status === 'error' && (
              <p role="alert" className="rounded-lg bg-sun/10 p-3 text-xs text-ink">
                {error} Se reintentará automáticamente.
              </p>
            )}
            {status === 'blocked' && (
              <p role="alert" className="rounded-lg bg-coral/10 p-3 text-xs font-medium text-coral">
                No se pueden consultar los avisos: {error}
              </p>
            )}

            {paidOffscreen.map((p) => (
              <article key={p.id} className="animate-rise rounded-lg border border-mint/30 bg-mint/10 p-3 text-xs">
                <p className="flex items-center gap-2 font-bold text-petrol">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-mint" aria-hidden="true" /> Venta pagada fuera de la pantalla de cobro
                </p>
                <p className="mt-1 text-ink">
                  Folio <span className="num font-bold">{p.folio ?? '—'}</span> · <span className="num font-bold">{formatCents(p.totalCents)}</span>
                  {p.paidLate ? ' · el pago llegó después de vencer el QR' : ''}
                </p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={() => onViewReceipt(p)} className="btn-soft h-8 bg-white px-3 text-[11px]">
                    Ver recibo
                  </button>
                  <button type="button" onClick={() => onDismissPaid(p.id)} className="btn-soft h-8 bg-white px-3 text-[11px]">
                    Quitar de la lista
                  </button>
                </div>
              </article>
            ))}

            {alerts.map((a) => {
              const key = alertKey(a)
              const isSeen = seen.has(key)
              const meta = alertMeta(a.type)
              const danger = meta.tone === 'coral'
              return (
                <article key={key} className={`animate-rise rounded-lg border p-3 text-xs ${isSeen ? 'border-slate-100 bg-tile opacity-75' : danger ? 'border-coral/30 bg-coral/10' : 'border-sun/40 bg-sun/10'}`}>
                  <p className={`flex items-center gap-2 font-bold ${danger ? 'text-coral' : 'text-ink'}`}>
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {meta.title}
                    {a.folio && <span className="num ml-auto text-[11px] font-semibold text-muted">Folio {a.folio}</span>}
                  </p>
                  <p className="mt-1 text-ink">{meta.describe(a, formatCents)}</p>
                  <p className="mt-1 text-[11px] text-muted">{a.detectedAt ? `Detectado: ${formatDateTime(a.detectedAt)}` : ''}</p>
                  {isSeen ? (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-muted">
                      <Eye className="h-3 w-3" aria-hidden="true" /> Vista en este dispositivo · sigue registrada en el servidor
                    </p>
                  ) : (
                    <button type="button" onClick={() => onMarkSeen([key])} className="btn-soft mt-2 h-8 bg-white px-3 text-[11px]">
                      Marcar como vista (solo en este dispositivo)
                    </button>
                  )}
                </article>
              )
            })}

            {status !== 'loading' && alerts.length === 0 && paidOffscreen.length === 0 && status !== 'blocked' && (
              <p className="py-4 text-center text-xs text-muted">No hay avisos de pago.</p>
            )}
            {truncated && <p className="text-[11px] text-muted">Hay más avisos de los que se muestran; revisa el portal de pey.</p>}
          </div>

          <div className="border-t border-slate-100 px-4 py-3 text-[11px] leading-relaxed text-muted">
            {unseenCount > 1 && (
              <button type="button" onClick={onMarkAllSeen} className="mb-2 font-bold text-petrol underline">
                Marcar todas como vistas (solo en este dispositivo)
              </button>
            )}
            <p>El sistema no hace devoluciones: el dinero adicional se devuelve fuera del sistema. Las alertas no se pueden cerrar en el servidor todavía.</p>
            {updatedAt && <p className="mt-1">Actualizado: {formatDateTime(updatedAt)}</p>}
          </div>
        </section>
      )}
    </div>
  )
}
