import { LogOut } from 'lucide-react'

const STATUS = {
  checking: { label: 'Conectando', dot: 'bg-white/50 animate-soft-pulse', text: 'text-muted' },
  waking: {
    label: 'Despertando servidor…',
    dot: 'bg-cat-grocery animate-soft-pulse',
    text: 'text-cat-grocery',
    hint: 'El servidor estaba en reposo; puede tardar hasta 1 minuto en responder.',
  },
  online: { label: 'En línea', dot: 'bg-success', text: 'text-success' },
  offline: { label: 'Sin conexión', dot: 'bg-danger', text: 'text-danger' },
  misconfigured: {
    label: 'Falta VITE_API_URL',
    dot: 'bg-danger',
    text: 'text-danger',
    hint: 'Configura VITE_API_URL en el despliegue y vuelve a construir.',
  },
}

/**
 * Encabezado del área de venta: título, estado real de la API (useApiHealth), sesión y buscador.
 * `health`: { status: 'checking' | 'waking' | 'online' | 'offline' | 'misconfigured' }.
 */
export default function AppHeader({ health, search, userEmail, onSignOut }) {
  const s = STATUS[health?.status] ?? STATUS.checking
  return (
    <header className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-white">Nueva Venta</h1>
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex min-w-0 items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5 text-sm font-medium ${s.text}`}
            role="status"
            aria-live="polite"
            title={s.hint}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${s.dot}`} aria-hidden="true" />
            <span className="truncate">{s.label}</span>
            {s.hint && <span className="sr-only">{s.hint}</span>}
          </span>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              aria-label={userEmail ? `Cerrar sesión (${userEmail})` : 'Cerrar sesión'}
              title={userEmail ? `Cerrar sesión · ${userEmail}` : 'Cerrar sesión'}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-muted transition-colors hover:bg-white/[0.12] hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {search}
    </header>
  )
}
