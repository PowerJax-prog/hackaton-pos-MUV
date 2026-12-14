import { useState } from 'react'
import { AlertCircle, Info, Loader2, LogIn, ScanBarcode } from 'lucide-react'

const inputClass =
  'h-12 w-full rounded-2xl bg-bg px-4 text-base text-white transition-colors duration-200 placeholder:text-subtle hover:bg-card-hover focus:bg-card-hover focus:outline-none focus-visible:outline-2 focus-visible:outline-primary'

/** Inicio de sesión del cajero (Supabase Auth, correo y contraseña; sin registro público). */
export default function LoginScreen({ onSignIn, notice }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (loading) return
    if (!email.trim() || !password) {
      setError('Escribe tu correo y contraseña.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      await onSignIn(email.trim(), password)
    } catch (err) {
      setError(err.message)
      setLoading(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 py-10">
      <div className="w-full max-w-sm animate-sheet-in">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-price">
            <ScanBarcode className="h-7 w-7" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-2xl font-bold text-white">Caja POS</h1>
          <p className="mt-1 text-sm text-muted">Inicia sesión para cobrar con CoDi</p>
        </div>

        <form onSubmit={submit} className="space-y-3 rounded-3xl bg-card p-6 shadow-card ring-1 ring-white/[0.06]" noValidate>
          {notice && (
            <p className="flex gap-2 rounded-2xl bg-cat-grocery/10 p-3 text-sm text-cat-grocery" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {notice}
            </p>
          )}
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">Correo</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              inputMode="email"
              placeholder="cajero@negocio.com"
              className={inputClass}
              required
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">Contraseña</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="••••••••"
              className={inputClass}
              required
            />
          </label>
          {error && (
            <p className="flex gap-2 rounded-2xl bg-danger/10 p-3 text-sm text-danger" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}
          <button type="submit" disabled={loading} className="btn-primary h-12 w-full">
            {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
            {loading ? 'Entrando…' : 'Iniciar sesión'}
          </button>
        </form>
        <p className="mt-4 text-center text-xs text-subtle">Solo cajeros autorizados. Pide tu acceso al administrador.</p>
      </div>
    </main>
  )
}
