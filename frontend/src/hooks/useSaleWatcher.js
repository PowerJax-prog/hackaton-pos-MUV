import { useCallback, useEffect, useRef, useState } from 'react'
import { getSale, isAuthError } from '../services/api'
import { addWatched, classifyWatched, pruneWatched, removeWatched } from '../utils/watchedSales'
import { loadPaidOffscreen, loadWatched, savePaidOffscreen, saveWatched } from '../utils/userStorage'

const POLL_MS = 20_000
const REQUEST_TIMEOUT_MS = 10_000

/**
 * Seguimiento recuperable de ventas con QR emitido. Cerrar el modal o cancelar en caja NO invalida el QR
 * (no hay endpoint de cancelación) y GET /payment-alerts NO informa de un pago tardío que liquida la venta,
 * así que estas ventas se siguen consultando con GET /sales/:id hasta que se pagan o pasa su ventana.
 * La lista vive en localStorage POR CAJERO: sobrevive a recargas y a una sesión vencida.
 *
 * onPaid(sale) → true si la app ya mostró el pago (p. ej. abrió el recibo); si no, se guarda como
 * "pagada fuera de la pantalla de cobro" para que el cajero la revise.
 */
export default function useSaleWatcher({ userId, onPaid }) {
  const [watched, setWatched] = useState(() => loadWatched(userId))
  const [paidOffscreen, setPaidOffscreen] = useState(() => loadPaidOffscreen(userId))
  const watchedRef = useRef(watched)
  const onPaidRef = useRef(onPaid)

  useEffect(() => {
    onPaidRef.current = onPaid
  })

  const commit = useCallback(
    (next) => {
      watchedRef.current = next
      setWatched(next)
      saveWatched(userId, next)
    },
    [userId],
  )

  const watch = useCallback((sale) => commit(addWatched(watchedRef.current, sale)), [commit])
  const unwatch = useCallback((id) => commit(removeWatched(watchedRef.current, id)), [commit])

  const dismissPaid = useCallback(
    (id) => {
      setPaidOffscreen((prev) => {
        const next = prev.filter((p) => p.id !== id)
        savePaidOffscreen(userId, next)
        return next
      })
    },
    [userId],
  )

  useEffect(() => {
    let stopped = false
    let timer
    let running = false
    let nextDelay = POLL_MS

    const recordPaid = (sale) => {
      setPaidOffscreen((prev) => {
        if (prev.some((p) => p.id === sale.id)) return prev
        const next = [
          { id: sale.id, folio: sale.folio, totalCents: sale.totalCents, paidAt: sale.paidAt, paidLate: sale.paymentSummary?.paidLate === true },
          ...prev,
        ].slice(0, 20)
        savePaidOffscreen(userId, next)
        return next
      })
    }

    const cycle = async () => {
      if (stopped || running) return
      running = true
      nextDelay = POLL_MS
      try {
        let list = pruneWatched(watchedRef.current)
        if (list.length !== watchedRef.current.length) commit(list)
        for (const entry of list) {
          if (stopped || document.visibilityState === 'hidden') break
          try {
            const sale = await getSale(entry.id, { timeoutMs: REQUEST_TIMEOUT_MS })
            const verdict = classifyWatched(sale, entry)
            if (verdict === 'paid') {
              const handled = onPaidRef.current?.(sale) === true
              if (!handled) recordPaid(sale)
              commit(removeWatched(watchedRef.current, entry.id))
            } else if (verdict === 'done') {
              commit(removeWatched(watchedRef.current, entry.id))
            }
          } catch (err) {
            if (isAuthError(err)) return // sesión vencida/sin permiso: se conserva la lista y se retoma al volver a entrar
            if (err?.status === 404) commit(removeWatched(watchedRef.current, entry.id))
            else if (err?.status === 429) {
              nextDelay = Math.max(POLL_MS, err.retryAfterMs ?? 60_000)
              return
            }
            // red / 5xx: se reintenta en el siguiente ciclo
          }
        }
      } finally {
        running = false
        if (!stopped) timer = setTimeout(cycle, nextDelay)
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !running && watchedRef.current.length) {
        clearTimeout(timer)
        cycle()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    cycle()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId, commit])

  return { watched, paidOffscreen, watch, unwatch, dismissPaid }
}
