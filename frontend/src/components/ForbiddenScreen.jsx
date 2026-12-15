import { LogOut, ShieldAlert } from 'lucide-react'

/** 403 del backend: sesión válida pero usuario fuera de POS_ALLOWED_USER_IDS. Permite cerrar sesión. */
export default function ForbiddenScreen({ userEmail, onSignOut }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 text-ink shadow-card" role="alert">
        <p className="flex items-center gap-2 text-lg font-bold text-coral">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" /> Sin acceso a la caja
        </p>
        <p className="mt-2 text-sm text-muted">
          {userEmail ? <span className="font-semibold text-ink">{userEmail}</span> : 'Tu usuario'} inició sesión, pero no está autorizado para usar esta caja.
          Pide al responsable que lo agregue a la lista de cajeros autorizados o entra con otra cuenta.
        </p>
        <button type="button" onClick={onSignOut} className="btn-primary mt-5 h-11 w-full">
          <LogOut className="h-4 w-4" aria-hidden="true" /> Cerrar sesión
        </button>
      </div>
    </main>
  )
}
