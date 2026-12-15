// Sesión del cajero con Supabase Auth (docs/auth-setup.md §4).
// supabase-js guarda y renueva la sesión; aquí no se guarda el token en variables globales ni en logs.
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config'

export const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      })
    : null

// Motivo del último cierre de sesión forzado (p. ej. 401), para explicarlo en el login.
let signOutReason = null

/** Lee y limpia el motivo del último cierre de sesión forzado. */
export function takeSignOutReason() {
  const reason = signOutReason
  signOutReason = null
  return reason
}

/** access_token vigente (supabase-js lo renueva si hace falta) o null si no hay sesión. */
export async function getAccessToken() {
  if (!supabase) return null
  try {
    const { data } = await supabase.auth.getSession()
    return data?.session?.access_token ?? null
  } catch {
    return null
  }
}

/** Cierra la sesión local (también si el servidor de Auth no responde). */
export async function signOut(reason = null) {
  signOutReason = reason
  if (!supabase) return
  try {
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // La sesión local se descarta igualmente.
  }
}

let expiring = null
/** 401 del backend: la sesión ya no sirve. Se cierra una sola vez aunque fallen varias peticiones a la vez. */
export function expireSession() {
  expiring ??= signOut('Tu sesión venció. Inicia sesión de nuevo; si había un cobro activo, se recuperará.').finally(
    () => {
      expiring = null
    },
  )
  return expiring
}

// 403 del backend: el usuario inició sesión pero no está autorizado (POS_ALLOWED_USER_IDS). La interfaz
// se suscribe para mostrar una pantalla bloqueante con "Cerrar sesión" en lugar de errores sueltos.
const forbiddenListeners = new Set()

export function subscribeForbidden(listener) {
  forbiddenListeners.add(listener)
  return () => forbiddenListeners.delete(listener)
}

export function notifyForbidden() {
  forbiddenListeners.forEach((l) => l())
}
