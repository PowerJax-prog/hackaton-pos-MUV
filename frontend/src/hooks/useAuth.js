import { useCallback, useEffect, useState } from 'react'
import { signOut as endSession, supabase, takeSignOutReason } from '../services/supabase'

/**
 * Sesión del cajero. status: 'loading' | 'signedOut' | 'signedIn'.
 * `notice`: motivo del último cierre forzado (p. ej. sesión vencida tras un 401).
 */
export default function useAuth() {
  const [state, setState] = useState({ status: 'loading', user: null, notice: null })

  useEffect(() => {
    if (!supabase) return
    let active = true

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return
        const session = data?.session
        setState({ status: session ? 'signedIn' : 'signedOut', user: session?.user ?? null, notice: null })
      })
      .catch(() => active && setState({ status: 'signedOut', user: null, notice: null }))

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return
      if (session) setState({ status: 'signedIn', user: session.user, notice: null })
      else if (event === 'SIGNED_OUT') setState({ status: 'signedOut', user: null, notice: takeSignOutReason() })
    })

    return () => {
      active = false
      data?.subscription?.unsubscribe()
    }
  }, [])

  const signIn = useCallback(async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      const invalid = error.status === 400 || /invalid/i.test(error.message ?? '')
      throw new Error(
        invalid ? 'Correo o contraseña incorrectos.' : 'No se pudo iniciar sesión. Revisa tu conexión e intenta de nuevo.',
      )
    }
  }, [])

  const signOut = useCallback(() => endSession(), [])

  return { ...state, signIn, signOut }
}
