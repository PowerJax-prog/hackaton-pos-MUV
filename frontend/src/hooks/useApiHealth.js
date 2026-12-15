import { useEffect, useState } from 'react'
import { API_URL } from '../services/config'

// GET /api/health es público (sin token). Además de informar el estado, el primer ping despierta
// el backend de Render Free, que puede tardar hasta ~60 s tras 15 min de inactividad.
const ONLINE_INTERVAL_MS = 15_000 // mantiene despierto el servicio mientras la caja está abierta
const RETRY_INTERVAL_MS = 3_000 // reintento rápido mientras despierta o si se cayó
const SLOW_AFTER_MS = 3_000 // si la respuesta tarda más, se muestra "Despertando servidor…"
const WAKE_WINDOW_MS = 90_000 // tiempo razonable de arranque en frío antes de declarar "Sin conexión"
const ONLINE_TIMEOUT_MS = 10_000
const WAKE_TIMEOUT_MS = 75_000

/**
 * Estado del backend: 'checking' | 'waking' | 'online' | 'offline' | 'misconfigured'.
 * 'waking' = arranque en frío probable (respuesta lenta, 502/503 o fallo de red dentro de la ventana de arranque).
 */
export default function useApiHealth() {
  const [state, setState] = useState(() =>
    API_URL ? { status: 'checking', latencyMs: null } : { status: 'misconfigured', latencyMs: null },
  )

  useEffect(() => {
    if (!API_URL) return
    let timer
    let slowTimer
    let controller
    let cancelled = false
    let lastStatus = 'checking'
    let wakeStartedAt = Date.now()
    let inFlight = false

    const set = (status, latencyMs = null) => {
      lastStatus = status
      if (!cancelled) setState({ status, latencyMs })
    }

    const failed = () => {
      // Si ya estaba en línea y falla, empieza una nueva ventana de arranque (Render pudo dormirse).
      if (lastStatus === 'online') wakeStartedAt = Date.now()
      set(Date.now() - wakeStartedAt < WAKE_WINDOW_MS ? 'waking' : 'offline')
    }

    const ping = async () => {
      inFlight = true
      controller = new AbortController()
      const wasOnline = lastStatus === 'online'
      const abort = setTimeout(() => controller.abort(), wasOnline ? ONLINE_TIMEOUT_MS : WAKE_TIMEOUT_MS)
      slowTimer = setTimeout(() => {
        if (lastStatus !== 'online' && lastStatus !== 'waking') set('waking')
      }, SLOW_AFTER_MS)
      const start = performance.now()
      try {
        const res = await fetch(`${API_URL}/health`, { signal: controller.signal, cache: 'no-store' })
        if (cancelled) return
        if (res.ok) {
          set('online', Math.round(performance.now() - start))
          wakeStartedAt = Date.now()
        } else {
          failed() // 502/503 de Render mientras arranca el servicio
        }
      } catch {
        if (!cancelled) failed()
      } finally {
        clearTimeout(abort)
        clearTimeout(slowTimer)
        inFlight = false
        if (!cancelled) timer = setTimeout(ping, lastStatus === 'online' ? ONLINE_INTERVAL_MS : RETRY_INTERVAL_MS)
      }
    }

    // Al volver a la pestaña o recuperar la red, se verifica de inmediato.
    const recheck = () => {
      if (document.visibilityState !== 'visible' || cancelled || inFlight) return
      clearTimeout(timer)
      ping()
    }
    window.addEventListener('online', recheck)
    document.addEventListener('visibilitychange', recheck)

    ping()
    return () => {
      cancelled = true
      clearTimeout(timer)
      clearTimeout(slowTimer)
      controller?.abort()
      window.removeEventListener('online', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [])

  return state
}
