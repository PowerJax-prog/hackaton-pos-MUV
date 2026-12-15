import { useCallback, useEffect, useRef, useState } from 'react'
import { getPaymentAlerts, isAuthError } from '../services/api'
import { alertKey, countUnseen } from '../utils/alerts'
import { loadSeenAlerts, saveSeenAlerts } from '../utils/userStorage'

const INTERVAL_MS = 60_000 // ≈ 1 por minuto (el servidor permite 30 por minuto por cajero)
const MIN_GAP_MS = 30_000 // al volver a la pestaña no se consulta si la última lectura es reciente
const MAX_BACKOFF_MS = 5 * 60_000

/**
 * GET /api/payment-alerts: se consulta al iniciar la caja y cada ~60 s, solo con la pestaña visible.
 * Respeta Retry-After (429) y se detiene con 401/403. "Vista" es un estado LOCAL de este dispositivo:
 * el servidor aún no permite cerrar alertas, así que siguen registradas aunque aquí se marquen como vistas.
 */
export default function usePaymentAlerts({ userId }) {
  const [state, setState] = useState({ alerts: [], truncated: false, status: 'loading', error: null, updatedAt: null })
  const [seen, setSeen] = useState(() => loadSeenAlerts(userId))
  const refreshRef = useRef(() => {})

  useEffect(() => {
    const controller = new AbortController()
    let timer
    let stopped = false
    let inFlight = false
    let lastAt = 0
    let failures = 0

    const schedule = (ms) => {
      clearTimeout(timer)
      if (!stopped) timer = setTimeout(load, ms)
    }

    async function load() {
      if (stopped || inFlight) return
      if (document.visibilityState === 'hidden') return // se reanuda con visibilitychange
      inFlight = true
      let delay = INTERVAL_MS
      try {
        const result = await getPaymentAlerts({ signal: controller.signal })
        if (stopped) return
        failures = 0
        lastAt = Date.now()
        setState({ alerts: result.alerts, truncated: result.truncated, status: 'ok', error: null, updatedAt: Date.now() })
      } catch (err) {
        if (stopped || err?.name === 'AbortError') return
        if (isAuthError(err)) {
          stopped = true
          setState((s) => ({ ...s, status: 'blocked', error: err.message }))
          return
        }
        failures += 1
        delay = err?.status === 429 && err.retryAfterMs ? Math.max(INTERVAL_MS, err.retryAfterMs) : Math.min(MAX_BACKOFF_MS, INTERVAL_MS * 2 ** Math.min(failures, 3))
        setState((s) => ({ ...s, status: 'error', error: err?.message || 'No se pudieron consultar los avisos de pago.' }))
      } finally {
        inFlight = false
        schedule(delay)
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastAt >= MIN_GAP_MS) {
        clearTimeout(timer)
        load()
      }
    }
    refreshRef.current = () => {
      if (Date.now() - lastAt >= 5000) {
        clearTimeout(timer)
        load()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    load()
    return () => {
      stopped = true
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])

  const markSeen = useCallback(
    (keys) => {
      setSeen((prev) => {
        const next = new Set(prev)
        for (const k of keys) next.add(k)
        saveSeenAlerts(userId, next)
        return next
      })
    },
    [userId],
  )

  return {
    ...state,
    seen,
    unseenCount: countUnseen(state.alerts, seen),
    markSeen,
    markAllSeen: () => markSeen(state.alerts.map(alertKey)),
    refresh: () => refreshRef.current(),
  }
}
