import { useEffect, useState } from 'react'

// Mismo origen que services/api.js. GET /api/health es el endpoint existente del backend.
const BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api').replace(/\/+$/, '')
const INTERVAL_MS = 15_000
const TIMEOUT_MS = 5_000

/** Consulta periódica de GET /health. Devuelve { status: 'checking' | 'online' | 'offline', latencyMs }. */
export default function useApiHealth() {
  const [state, setState] = useState({ status: 'checking', latencyMs: null })

  useEffect(() => {
    let timer
    let controller
    let cancelled = false

    const ping = async () => {
      controller = new AbortController()
      const abort = setTimeout(() => controller.abort(), TIMEOUT_MS)
      const start = performance.now()
      try {
        const res = await fetch(`${BASE_URL}/health`, { signal: controller.signal, cache: 'no-store' })
        if (cancelled) return
        setState(
          res.ok
            ? { status: 'online', latencyMs: Math.round(performance.now() - start) }
            : { status: 'offline', latencyMs: null },
        )
      } catch {
        if (!cancelled) setState({ status: 'offline', latencyMs: null })
      } finally {
        clearTimeout(abort)
        if (!cancelled) timer = setTimeout(ping, INTERVAL_MS)
      }
    }

    ping()
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller?.abort()
    }
  }, [])

  return state
}
