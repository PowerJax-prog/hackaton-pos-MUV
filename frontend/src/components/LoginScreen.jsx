import { useState } from 'react'
import { AlertCircle, Info, Loader2, Lock, User } from 'lucide-react'
import BrandLogo from './BrandLogo'

const inputClass =
  'h-11 w-full rounded-lg border-0 bg-field pl-11 pr-4 text-xs text-slate-700 transition-[box-shadow,background-color] duration-200 placeholder:text-subtle focus:bg-white focus:shadow-sm focus:outline-none focus:ring-2 focus:ring-mint/50'

/** Inicio de sesión del cajero (Supabase Auth, correo y contraseña; sin registro público). */
export default function LoginScreen({ onSignIn, notice }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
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
    <main className="grid min-h-dvh place-items-center bg-gradient-to-br from-sidebar via-topbar to-petrol px-4 py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl animate-sheet-in md:grid-cols-2">
        {/* Panel petróleo con recorte curvo y esferas 3D */}
        <section className="relative overflow-hidden rounded-b-[3rem] bg-gradient-to-br from-sidebar via-topbar to-petrol px-8 pb-40 pt-10 text-white md:rounded-b-none md:rounded-r-[4rem] md:px-12 md:pb-12 md:pt-16">
          <div className="relative z-10">
            <div className="animate-logo-in">
              <BrandLogo className="text-4xl" />
            </div>
            <h1 className="mt-5 text-2xl font-extrabold uppercase tracking-[0.04em] text-white animate-rise [animation-delay:120ms]">Bienvenido</h1>
            <p className="mt-1 text-xs font-bold uppercase tracking-[0.08em] text-white [text-shadow:0_1px_6px_rgb(11_34_45/0.6)] animate-rise [animation-delay:180ms]">Escanea. Cobra. Listo.</p>
            <p className="mt-4 max-w-xs text-xs leading-relaxed text-slate-200/85 animate-rise [animation-delay:240ms]">
              Punto de venta con escaneo por cámara y cobro instantáneo mediante códigos QR CoDi.
            </p>
          </div>
          <span className="orb pointer-events-none absolute -bottom-20 -left-16 h-56 w-56 animate-blob-a [animation-delay:-7s]" aria-hidden="true" />
          <span className="orb pointer-events-none absolute -bottom-10 left-1/2 h-28 w-28 opacity-90 animate-blob-b [animation-delay:-3s]" aria-hidden="true" />
          <span className="orb pointer-events-none absolute bottom-28 left-28 h-10 w-10 opacity-80 animate-blob-c [animation-delay:-9s]" aria-hidden="true" />
        </section>

        {/* Formulario */}
        <section className="relative overflow-hidden bg-white p-8 md:p-12">
          <span className="orb pointer-events-none absolute -bottom-12 -right-12 h-32 w-32 opacity-90 animate-blob-b [animation-delay:-11s] [animation-duration:24s]" aria-hidden="true" />
          <div className="relative z-10 animate-rise [animation-delay:200ms]">
            <h2 className="text-2xl font-bold text-ink">Iniciar sesión</h2>
            <p className="mb-6 text-xs text-subtle">Acceso exclusivo para cajeros autorizados.</p>

            <form onSubmit={submit} className="space-y-4" noValidate>
              {notice && (
                <p className="flex gap-2 rounded-lg bg-coral/10 p-3 text-xs font-medium text-coral" role="status">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {notice}
                </p>
              )}

              <label className="relative block animate-rise [animation-delay:280ms]">
                <span className="sr-only">Correo electrónico</span>
                <User className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="username"
                  inputMode="email"
                  placeholder="Correo electrónico"
                  className={inputClass}
                  required
                />
              </label>

              <label className="relative block animate-rise [animation-delay:340ms]">
                <span className="sr-only">Contraseña</span>
                <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Contraseña"
                  className={`${inputClass} pr-24`}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-petrol hover:bg-mint/10"
                >
                  {showPassword ? 'Ocultar' : 'Mostrar'}
                </button>
              </label>

              {error && (
                <p key={error} className="flex gap-2 rounded-lg bg-coral/10 p-3 text-xs font-medium text-coral animate-shake" role="alert">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-petrol text-xs font-bold uppercase tracking-wider text-white shadow-sm transition-all duration-200 animate-rise [animation-delay:400ms] hover:bg-petrol-deep hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? 'Entrando…' : 'Iniciar sesión'}
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  )
}
