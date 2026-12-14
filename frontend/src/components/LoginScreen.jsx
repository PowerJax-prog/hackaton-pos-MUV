import { useState } from 'react'
import { AlertCircle, Info, Loader2, Lock, User } from 'lucide-react'

const inputClass =
  'h-12 w-full rounded-xl border-0 bg-field pl-11 pr-4 text-sm text-slate-700 transition-shadow placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/40'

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
    <main className="grid min-h-dvh place-items-center bg-gradient-to-br from-[#0077E6] via-[#0062CC] to-[#004499] px-4 py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl bg-white shadow-2xl animate-sheet-in md:grid-cols-2">
        {/* Panel azul con esferas 3D */}
        <section className="relative overflow-hidden bg-gradient-to-br from-[#0072E5] to-[#004A9F] px-8 pb-36 pt-10 text-white md:rounded-r-[3rem] md:px-12 md:pb-12 md:pt-16">
          <div className="relative z-10">
            <h1 className="text-3xl font-extrabold tracking-wide">BIENVENIDO</h1>
            <p className="mt-1 text-sm font-bold uppercase tracking-wider text-sky-100">KOBO POS · Cobro digital CoDi</p>
            <p className="mt-4 max-w-xs text-xs leading-relaxed text-sky-100/85">
              Sistema de punto de venta con escaneo rápido por cámara y cobro instantáneo mediante códigos QR CoDi.
            </p>
          </div>
          <span className="orb pointer-events-none absolute -bottom-20 -left-16 h-56 w-56" aria-hidden="true" />
          <span className="orb pointer-events-none absolute -bottom-10 left-36 h-28 w-28 opacity-90" aria-hidden="true" />
          <span className="orb pointer-events-none absolute bottom-24 left-24 h-10 w-10 opacity-80" aria-hidden="true" />
        </section>

        {/* Formulario */}
        <section className="relative overflow-hidden bg-white p-8 md:p-12">
          <span className="orb pointer-events-none absolute -bottom-12 -right-12 h-32 w-32 opacity-90" aria-hidden="true" />
          <div className="relative z-10">
            <h2 className="text-2xl font-bold text-ink">Iniciar sesión</h2>
            <p className="mb-6 text-xs text-slate-400">Acceso exclusivo para cajeros autorizados.</p>

            <form onSubmit={submit} className="space-y-4" noValidate>
              {notice && (
                <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs font-medium text-amber-700" role="status">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {notice}
                </p>
              )}

              <label className="relative block">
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

              <label className="relative block">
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-bold text-[#0066CC] hover:bg-sky-50"
                >
                  {showPassword ? 'OCULTAR' : 'MOSTRAR'}
                </button>
              </label>

              {error && (
                <p className="flex gap-2 rounded-xl bg-red-50 p-3 text-xs font-medium text-red-600" role="alert">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#00478F] font-semibold text-white shadow-md transition hover:bg-[#003670] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {loading && <Loader2 className="h-5 w-5 animate-spin" />}
                {loading ? 'Entrando…' : 'Iniciar sesión'}
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  )
}
