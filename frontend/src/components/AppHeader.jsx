import { LogOut, Menu } from 'lucide-react'

const STATUS = {
  checking: { label: 'Conectando', dot: 'bg-slate-400 animate-soft-pulse' },
  waking: {
    label: 'Despertando servidor…',
    dot: 'bg-amber-400 animate-soft-pulse',
    hint: 'El servidor estaba en reposo; puede tardar hasta 1 minuto en responder.',
  },
  online: { label: 'En línea', dot: 'bg-online' },
  offline: { label: 'Sin conexión', dot: 'bg-red-500' },
  misconfigured: {
    label: 'Falta VITE_API_URL',
    dot: 'bg-red-500',
    hint: 'Configura VITE_API_URL en el despliegue y vuelve a construir.',
  },
}

/**
 * Barra superior: logotipo, buscador, estado real de la API (useApiHealth) y sesión.
 * `health`: { status: 'checking' | 'waking' | 'online' | 'offline' | 'misconfigured' }.
 */
export default function AppHeader({ health, search, userEmail, onSignOut, onToggleMenu }) {
  const s = STATUS[health?.status] ?? STATUS.checking
  return (
    <header className="sticky top-0 z-40 bg-topbar text-white shadow-lg shadow-black/10">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 md:h-16 md:flex-nowrap md:py-0 lg:px-6">
        {onToggleMenu && (
          <button
            type="button"
            onClick={onToggleMenu}
            aria-label="Abrir menú"
            className="grid h-9 w-9 place-items-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        <p className="text-lg font-extrabold tracking-wider" aria-label="KOBO POS">
          KOBO<span className="text-sky">POS</span>
        </p>

        <div className="order-last w-full md:order-none md:mx-auto md:w-auto md:max-w-xl md:flex-1">{search}</div>

        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <span
            className="flex items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-slate-200"
            role="status"
            aria-live="polite"
            title={s.hint}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${s.dot}`} aria-hidden="true" />
            <span className="max-w-40 truncate">{s.label}</span>
            {s.hint && <span className="sr-only">{s.hint}</span>}
          </span>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              aria-label={userEmail ? `Cerrar sesión (${userEmail})` : 'Cerrar sesión'}
              title={userEmail ? `Cerrar sesión · ${userEmail}` : 'Cerrar sesión'}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
