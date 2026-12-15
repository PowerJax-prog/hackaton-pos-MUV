// Configuración pública del frontend (las variables VITE_ quedan visibles en el bundle: nunca secretos).
// En producción NO hay valores por defecto: si falta una variable, la app muestra un aviso en lugar
// de apuntar en silencio a localhost.
const env = import.meta.env

const clean = (v) => (typeof v === 'string' ? v.trim() : '')

const rawApiUrl = clean(env.VITE_API_URL)

/** URL del backend con "/api" incluido y sin barra final. null si falta en producción. */
// `import.meta.env.DEV` se escribe literal para que Vite elimine el fallback del bundle de producción.
export const API_URL = rawApiUrl ? rawApiUrl.replace(/\/+$/, '') : import.meta.env.DEV ? 'http://localhost:3000/api' : null

export const SUPABASE_URL = clean(env.VITE_SUPABASE_URL) || null
export const SUPABASE_ANON_KEY = clean(env.VITE_SUPABASE_ANON_KEY) || null

/** Variables obligatorias que faltan (para la pantalla de configuración). */
export const MISSING_CONFIG = [
  !API_URL && 'VITE_API_URL',
  !SUPABASE_URL && 'VITE_SUPABASE_URL',
  !SUPABASE_ANON_KEY && 'VITE_SUPABASE_ANON_KEY',
].filter(Boolean)
