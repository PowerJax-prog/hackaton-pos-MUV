import { AlertTriangle, Loader2 } from 'lucide-react'
import App from './App'
import LoginScreen from './components/LoginScreen'
import useAuth from './hooks/useAuth'
import { MISSING_CONFIG } from './services/config'

function ConfigError() {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4">
      <div className="w-full max-w-md rounded-3xl bg-card p-6 text-white shadow-card ring-1 ring-white/[0.06]" role="alert">
        <p className="flex items-center gap-2 text-lg font-bold text-danger">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" /> Falta configuración
        </p>
        <p className="mt-2 text-sm text-muted">
          Define estas variables en <code>frontend/.env</code> (local) o en el Environment del Static Site de Render y vuelve a construir:
        </p>
        <ul className="mt-3 space-y-1.5">
          {MISSING_CONFIG.map((name) => (
            <li key={name} className="rounded-xl bg-bg px-3 py-2 font-mono text-sm text-cat-grocery">
              {name}
            </li>
          ))}
        </ul>
      </div>
    </main>
  )
}

/** Puerta de entrada: configuración → sesión del cajero → caja. */
export default function AuthGate() {
  const auth = useAuth()

  if (MISSING_CONFIG.length) return <ConfigError />

  if (auth.status === 'loading') {
    return (
      <main className="grid min-h-dvh place-items-center bg-bg">
        <Loader2 className="h-8 w-8 animate-spin text-price" aria-label="Cargando sesión" />
      </main>
    )
  }

  if (auth.status !== 'signedIn') return <LoginScreen onSignIn={auth.signIn} notice={auth.notice} />

  return <App key={auth.user?.id} userId={auth.user?.id} userEmail={auth.user?.email ?? null} onSignOut={auth.signOut} />
}
